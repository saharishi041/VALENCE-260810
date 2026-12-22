import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import { MAPS } from '../../shared/constants/maps.ts';
import { generateDeterministicPlayerCode, getModeDisplayName, normalizePlayerCode } from '../../shared/constants/progression.ts';
import type {
  BotDifficulty,
  ClientWsMessage,
  FriendPresenceItem,
  GameModeId,
  MapId,
  PartyState,
  PublicOperativeCard,
  RankTier,
  RoomSummary,
  ServerWsMessage,
  TeamId,
  WeaponId,
} from '../../shared/types/game.ts';
import { RoomSimulation, type FireEventResult } from '../combat/RoomSimulation.ts';
import {
  SlidingWindowLimiter,
  createInviteCode,
  isFiniteNumber,
  sanitizeChatText,
  sanitizeRoomName,
  sanitizeUsername,
  verifyFirebaseIdToken,
} from '../validation/security.ts';

interface ConnectedClient {
  id: string;
  uid: string;
  name: string;
  playerCode: string;
  profileSummary: PublicOperativeCard;
  authVerified: boolean;
  ws: WebSocket;
  roomId: string | null;
  partyId: string | null;
  lastPingMs: number;
  isAlive: boolean;
  lastHeartbeatAt: number;
}

interface QueueEntry {
  clientId: string;
  mode: GameModeId;
  mapId: MapId;
  agentId: string;
  skinId?: string;
  botFill: boolean;
  botDifficulty: BotDifficulty;
  launchAt: number;
}

interface DisconnectedSlot {
  roomId: string;
  uid: string;
  playerCode: string;
  name: string;
  wasHost: boolean;
  expiresAt: number;
}

interface DisconnectedPartySlot {
  partyId: string;
  playerCode: string;
  wasLeader: boolean;
  agentId: string;
  ready: boolean;
  expiresAt: number;
}

interface PendingInvite {
  partyId: string;
  fromName: string;
  fromCode: string;
  fromUid: string;
  mode: GameModeId;
  mapId: MapId;
  roomId?: string;
  roomName?: string;
  roomInviteCode?: string;
  expiresAt: number;
}

function normalizeSelectedMode(raw?: unknown): GameModeId {
  if (raw === 'practice') return 'practice';
  if (raw === 'custom') return 'custom';
  return 'ai_tdm';
}

function parseInviteOrRoomTarget(rawInput: string): { raw: string; codeCandidates: string[]; roomIdCandidate?: string } {
  const raw = rawInput.trim();
  const candidates = new Set<string>();

  // Handle shared invite URLs (?join=CODE or ?partyInvite=VAL-XXXXXX)
  const urlMatch = /[?&](?:join|code|partyInvite)=([a-zA-Z0-9_-]+)/i.exec(raw);
  if (urlMatch?.[1]) {
    candidates.add(urlMatch[1].toUpperCase());
  }

  // Handle explicit room ID (rm_xxxxxxxx)
  const rmMatch = /\b(rm_[a-f0-9]{4,16})\b/i.exec(raw);
  const roomIdCandidate = rmMatch?.[1]?.toLowerCase();

  // Strip labels like "Invite Code: ABC123", hashes, spaces, hyphens
  const alnumRuns = raw.toUpperCase().match(/[A-Z0-9]{4,12}/g) ?? [];
  for (const tok of alnumRuns) {
    if (tok !== 'INVITE' && tok !== 'CODE' && tok !== 'ROOM' && tok !== 'HTTPS' && tok !== 'HTTP') {
      candidates.add(tok);
    }
  }
  const compact = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (compact.length >= 4 && compact.length <= 12) {
    candidates.add(compact);
  }
  const trailingSix = compact.slice(-6);
  if (trailingSix.length === 6) {
    candidates.add(trailingSix);
  }

  return {
    raw,
    codeCandidates: [...candidates],
    roomIdCandidate,
  };
}

export class RoomManager {
  private clients = new Map<WebSocket, ConnectedClient>();
  private clientsById = new Map<string, ConnectedClient>();
  private clientsByCode = new Map<string, ConnectedClient>();
  private clientsByRoom = new Map<string, Set<ConnectedClient>>();
  private rooms = new Map<string, RoomSimulation>();
  private parties = new Map<string, PartyState>();
  private queue = new Map<string, QueueEntry>();
  private disconnectedPlayers = new Map<string, DisconnectedSlot>();
  private disconnectedPartySlots = new Map<string, DisconnectedPartySlot>();
  private pendingInvitesByCode = new Map<string, PendingInvite[]>();
  private pendingInvitesByUid = new Map<string, PendingInvite[]>();
  private limiter = new SlidingWindowLimiter();
  private clientMessageQueues = new WeakMap<WebSocket, Promise<void>>();
  private tickTimer: NodeJS.Timeout;
  private cleanupTimer: NodeJS.Timeout;
  private lastQueueBroadcastAt = 0;

  constructor() {
    this.tickTimer = setInterval(() => this.tickAllRooms(), 50); // 20Hz authoritative snapshot tick
    this.cleanupTimer = setInterval(() => this.cleanup(), 5000);
  }

  getOnlineCount(): number {
    let count = 0;
    for (const c of this.clients.values()) {
      if (c.ws.readyState === c.ws.OPEN) count += 1;
    }
    return count;
  }

  handleConnection(ws: WebSocket): void {
    const id = `plr_${crypto.randomBytes(6).toString('hex')}`;
    const defaultName = `Player-${id.slice(-4).toUpperCase()}`;
    const defaultCode = generateDeterministicPlayerCode(id);
    const client: ConnectedClient = {
      id,
      uid: id,
      name: defaultName,
      playerCode: defaultCode,
      profileSummary: {
        playerCode: defaultCode,
        uid: id,
        username: defaultName,
        tag: 'VAL1',
        level: 1,
        rankTier: 'Silver',
        rankPoints: 500,
        bio: '',
        bannerId: 'cobalt_telemetry',
        titleId: 'vanguard_initiate',
        showcaseAgentId: 'kael',
        showcaseWeaponId: 'vanguard_ar',
        showcaseSkinId: 'standard_matte',
        wins: 0,
        kills: 0,
        deaths: 0,
        matchesPlayed: 0,
        online: true,
        inRoom: false,
      },
      authVerified: false,
      ws,
      roomId: null,
      partyId: null,
      lastPingMs: 20,
      isAlive: true,
      lastHeartbeatAt: Date.now(),
    };
    this.clients.set(ws, client);
    this.clientsById.set(id, client);
    this.clientsByCode.set(defaultCode, client);

    this.send(ws, { type: 'welcome', playerId: id, serverTime: Date.now(), authVerified: false });

    ws.on('pong', () => {
      client.isAlive = true;
      client.lastHeartbeatAt = Date.now();
    });

    ws.on('message', (raw) => {
      client.isAlive = true;
      client.lastHeartbeatAt = Date.now();
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        this.send(ws, { type: 'error', message: 'Invalid JSON message' });
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof (parsed as { type?: unknown }).type !== 'string') {
        this.send(ws, { type: 'error', message: 'Invalid message payload' });
        return;
      }
      const prev = this.clientMessageQueues.get(ws) ?? Promise.resolve();
      const next = prev
        .then(() => this.onMessage(client, parsed as ClientWsMessage))
        .catch((err) => {
          console.warn('WS message handler error:', err);
        });
      this.clientMessageQueues.set(ws, next);
    });

    ws.on('error', () => {
      this.onDisconnect(client);
    });

    ws.on('close', () => {
      this.onDisconnect(client);
    });
  }

  private send(ws: WebSocket, payload: ServerWsMessage): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  private setClientRoom(client: ConnectedClient, nextRoomId: string | null): void {
    const prevRoomId = client.roomId;
    if (prevRoomId && prevRoomId !== nextRoomId) {
      const prevSet = this.clientsByRoom.get(prevRoomId);
      if (prevSet) {
        prevSet.delete(client);
        if (prevSet.size === 0) this.clientsByRoom.delete(prevRoomId);
      }
    }
    client.roomId = nextRoomId;
    if (nextRoomId) {
      let nextSet = this.clientsByRoom.get(nextRoomId);
      if (!nextSet) {
        nextSet = new Set<ConnectedClient>();
        this.clientsByRoom.set(nextRoomId, nextSet);
      }
      nextSet.add(client);
    }
  }

  private broadcastToRoom(roomId: string, payload: ServerWsMessage, teamOnly?: string): void {
    const roomClients = this.clientsByRoom.get(roomId);
    if (!roomClients || roomClients.size === 0) return;
    const data = JSON.stringify(payload);
    const room = teamOnly ? this.rooms.get(roomId) : undefined;
    for (const c of roomClients) {
      if (c.ws.readyState !== c.ws.OPEN) continue;
      if (teamOnly) {
        const player = room?.players.get(c.id);
        if (!player || player.team !== teamOnly) continue;
      }
      c.ws.send(data);
    }
  }

  private broadcastParty(party: PartyState): void {
    for (const m of party.members) {
      const c = this.clientsById.get(m.id);
      if (c) this.send(c.ws, { type: 'party_update', party });
    }
  }

  private getClientRoomPresence(c: ConnectedClient): {
    inRoom: boolean;
    roomId?: string;
    roomName?: string;
    roomMode?: GameModeId;
    roomInviteCode?: string;
    joinable: boolean;
  } {
    if (!c.roomId) {
      return { inRoom: false, joinable: false };
    }
    const room = this.rooms.get(c.roomId);
    if (!room) {
      return { inRoom: false, joinable: false };
    }
    const occupied = room.botFill ? room.getHumanCount() : room.players.size;
    const joinable =
      room.mode !== 'practice' &&
      room.phase !== 'MATCH_END' &&
      occupied < room.getMaxPlayers();
    return {
      inRoom: true,
      roomId: room.roomId,
      roomName: room.roomName,
      roomMode: room.mode,
      roomInviteCode: room.inviteCode,
      joinable,
    };
  }

  private findOnlineClient(opts: { code?: string; uid?: string; name?: string; excludeId?: string }): ConnectedClient | undefined {
    const rawCode = opts.code ? String(opts.code).trim() : '';
    const normalizedCode =
      normalizePlayerCode(rawCode) ||
      (/^[A-HJ-NP-Z2-9]{6}$/i.test(rawCode) ? normalizePlayerCode(`VAL-${rawCode}`) : null);
    if (normalizedCode) {
      const byCode = this.clientsByCode.get(normalizedCode);
      if (byCode && byCode.id !== opts.excludeId && byCode.ws.readyState === byCode.ws.OPEN) {
        return byCode;
      }
      const matchesByCode = [...this.clients.values()].filter(
        (c) =>
          c.id !== opts.excludeId &&
          c.ws.readyState === c.ws.OPEN &&
          (c.playerCode === normalizedCode || normalizePlayerCode(c.playerCode) === normalizedCode)
      );
      if (matchesByCode.length > 0) {
        return matchesByCode[matchesByCode.length - 1];
      }
    }

    const uidNeedle = opts.uid && opts.uid !== 'guest_local' && !opts.uid.startsWith('fr_') ? opts.uid.trim() : '';
    if (uidNeedle) {
      const matchesByUid = [...this.clients.values()].filter(
        (c) => c.id !== opts.excludeId && c.ws.readyState === c.ws.OPEN && (c.uid === uidNeedle || c.id === uidNeedle)
      );
      if (matchesByUid.length > 0) {
        return matchesByUid[matchesByUid.length - 1];
      }
    }

    const rawName = opts.name ? String(opts.name).trim() : '';
    const cleanName = sanitizeUsername(rawName.split('#')[0], '').toLowerCase();
    if (cleanName) {
      const matchesByName = [...this.clients.values()].filter((c) => {
        if (c.id === opts.excludeId || c.ws.readyState !== c.ws.OPEN) return false;
        const cName = c.name.toLowerCase();
        const cBase = cName.split('#')[0].trim();
        const cProfile = c.profileSummary.username.toLowerCase();
        return cName === cleanName || cBase === cleanName || cProfile === cleanName;
      });
      if (matchesByName.length > 0) {
        return matchesByName[matchesByName.length - 1];
      }
    }

    return undefined;
  }

  private broadcastLobbyRooms(): void {
    const rooms = this.getRoomSummaries();
    const payload = JSON.stringify({ type: 'rooms_list', rooms } satisfies ServerWsMessage);
    for (const c of this.clients.values()) {
      if (!c.roomId && c.ws.readyState === c.ws.OPEN) {
        c.ws.send(payload);
      }
    }
  }

  getRoomSummaries(): RoomSummary[] {
    const list: RoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (room.isPrivate || room.mode === 'practice') continue;
      const humanCount = room.getHumanCount();
      if (humanCount === 0) continue;
      const botCount = room.getBotCount();
      list.push({
        roomId: room.roomId,
        roomName: room.roomName,
        mode: room.mode,
        mapId: room.mapId,
        playerCount: room.players.size,
        humanCount,
        botCount,
        maxPlayers: room.getMaxPlayers(),
        isPrivate: room.isPrivate,
        inviteCode: room.inviteCode,
        phase: room.phase,
        botFill: room.botFill,
        botDifficulty: room.botDifficulty,
      });
    }
    return list;
  }

  private broadcastFireResult(roomId: string, result: FireEventResult): void {
    this.broadcastToRoom(roomId, {
      type: 'shot_fired',
      ...result.broadcastShot,
    });
    for (const hc of result.hitConfirms) {
      const shooterClient = this.clientsById.get(hc.shooterId);
      if (shooterClient) {
        this.send(shooterClient.ws, {
          type: 'hit_confirm',
          targetId: hc.targetId,
          damage: hc.damage,
          headshot: hc.headshot,
          killed: hc.killed,
        });
      }
    }
    for (const da of result.damageAlerts) {
      const victimClient = this.clientsById.get(da.victimId);
      if (victimClient) {
        this.send(victimClient.ws, {
          type: 'damage_taken',
          attackerId: da.attackerId,
          damage: da.damage,
          dirX: da.dirX,
          dirZ: da.dirZ,
        });
      }
    }
  }

  private async onMessage(client: ConnectedClient, msg: ClientWsMessage): Promise<void> {
    switch (msg.type) {
      case 'auth': {
        client.name = sanitizeUsername(msg.guestName, client.name);
        if (typeof msg.uid === 'string' && /^[a-zA-Z0-9_-]{3,128}$/.test(msg.uid) && msg.uid !== 'guest_local') {
          client.uid = msg.uid;
        }
        const normalizedCode = typeof msg.playerCode === 'string' ? normalizePlayerCode(msg.playerCode) : null;
        if (normalizedCode && normalizedCode !== client.playerCode) {
          if (this.clientsByCode.get(client.playerCode) === client) {
            this.clientsByCode.delete(client.playerCode);
          }
          client.playerCode = normalizedCode;
          this.clientsByCode.set(normalizedCode, client);
        }
        let sendVerifiedWelcome = false;
        if (typeof msg.token === 'string' && msg.token.length > 20) {
          const verified = await verifyFirebaseIdToken(msg.token);
          if (verified) {
            client.uid = verified.uid;
            client.authVerified = true;
            sendVerifiedWelcome = true;
          }
        }
        const ps = msg.profileSummary;
        const allowedTiers: RankTier[] = ['Ironplate', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ascendant', 'Apex'];
        client.profileSummary = {
          ...client.profileSummary,
          playerCode: client.playerCode,
          uid: client.uid,
          username: client.name,
          tag: typeof ps?.tag === 'string' && /^[a-zA-Z0-9]{2,8}$/.test(ps.tag) ? ps.tag.toUpperCase() : client.profileSummary.tag,
          level: isFiniteNumber(ps?.level, 1, 999) ? Math.round(ps!.level!) : client.profileSummary.level,
          rankTier: ps?.rankTier && allowedTiers.includes(ps.rankTier) ? ps.rankTier : client.profileSummary.rankTier,
          rankPoints: isFiniteNumber(ps?.rankPoints, 0, 10000) ? Math.round(ps!.rankPoints!) : client.profileSummary.rankPoints,
          bio: typeof ps?.bio === 'string' ? ps.bio.replace(/[\r\n]+/g, ' ').trim().slice(0, 140) : client.profileSummary.bio,
          bannerId: typeof ps?.bannerId === 'string' && /^[a-z0-9_]{2,32}$/.test(ps.bannerId) ? ps.bannerId : client.profileSummary.bannerId,
          titleId: typeof ps?.titleId === 'string' && /^[a-z0-9_]{2,32}$/.test(ps.titleId) ? ps.titleId : client.profileSummary.titleId,
          showcaseAgentId:
            typeof ps?.showcaseAgentId === 'string' && /^[a-z0-9_]{2,32}$/.test(ps.showcaseAgentId)
              ? ps.showcaseAgentId
              : client.profileSummary.showcaseAgentId,
          showcaseWeaponId:
            typeof ps?.showcaseWeaponId === 'string' && /^[a-z0-9_]{2,32}$/.test(ps.showcaseWeaponId)
              ? (ps.showcaseWeaponId as WeaponId)
              : client.profileSummary.showcaseWeaponId,
          showcaseSkinId:
            typeof ps?.showcaseSkinId === 'string' && /^[a-z0-9_]{2,48}$/.test(ps.showcaseSkinId)
              ? ps.showcaseSkinId
              : client.profileSummary.showcaseSkinId,
          wins: isFiniteNumber(ps?.wins, 0, 1000000) ? Math.round(ps!.wins!) : client.profileSummary.wins,
          kills: isFiniteNumber(ps?.kills, 0, 10000000) ? Math.round(ps!.kills!) : client.profileSummary.kills,
          deaths: isFiniteNumber(ps?.deaths, 0, 10000000) ? Math.round(ps!.deaths!) : client.profileSummary.deaths,
          matchesPlayed: isFiniteNumber(ps?.matchesPlayed, 0, 1000000)
            ? Math.round(ps!.matchesPlayed!)
            : client.profileSummary.matchesPlayed,
          online: true,
          inRoom: Boolean(client.roomId),
        };
        if (sendVerifiedWelcome) {
          this.send(client.ws, { type: 'welcome', playerId: client.id, serverTime: Date.now(), authVerified: true });
        }

        // Rejoin party if disconnected briefly within the 30s grace window
        const savedPartySlot = this.disconnectedPartySlots.get(client.playerCode);
        if (savedPartySlot && !client.partyId) {
          this.disconnectedPartySlots.delete(client.playerCode);
          if (Date.now() < savedPartySlot.expiresAt) {
            const pty = this.parties.get(savedPartySlot.partyId);
            if (pty && pty.members.length < 5) {
              client.partyId = pty.partyId;
              const existingMember = pty.members.find((m) => m.id === client.id);
              if (!existingMember) {
                pty.members.push({
                  id: client.id,
                  uid: client.uid,
                  name: client.name,
                  ready: savedPartySlot.ready,
                  agentId: savedPartySlot.agentId,
                });
              }
              if (savedPartySlot.wasLeader || !this.clientsById.has(pty.leaderId)) {
                pty.leaderId = client.id;
              }
              this.broadcastParty(pty);
            }
          }
        }

        // Deliver any queued pending party/match invites sent while reconnecting/opening
        const codeInvites = this.pendingInvitesByCode.get(client.playerCode) ?? [];
        const uidInvites =
          client.uid && !client.uid.startsWith('plr_') ? (this.pendingInvitesByUid.get(client.uid) ?? []) : [];
        if (codeInvites.length > 0) this.pendingInvitesByCode.delete(client.playerCode);
        if (uidInvites.length > 0) this.pendingInvitesByUid.delete(client.uid);

        const combinedInvites = [...codeInvites, ...uidInvites];
        if (combinedInvites.length > 0) {
          const seenPartyIds = new Set<string>();
          const now = Date.now();
          for (const inv of combinedInvites) {
            if (now >= inv.expiresAt || seenPartyIds.has(inv.partyId)) continue;
            seenPartyIds.add(inv.partyId);
            const partyStillExists = this.parties.has(inv.partyId);
            const roomStillExists = inv.roomId ? this.rooms.has(inv.roomId) : false;
            if (!partyStillExists && !roomStillExists) continue;
            this.send(client.ws, {
              type: 'party_invite_received',
              partyId: inv.partyId,
              fromName: inv.fromName,
              fromCode: inv.fromCode,
              fromUid: inv.fromUid,
              mode: inv.mode,
              mapId: inv.mapId,
              roomId: inv.roomId,
              roomName: inv.roomName,
              roomInviteCode: inv.roomInviteCode,
            });
          }
        }
        return;
      }

      case 'lookup_player_code': {
        if (!this.limiter.allow(`lookup:${client.id}`, 15, 10_000)) {
          this.send(client.ws, {
            type: 'player_lookup_result',
            found: false,
            code: String(msg.code ?? ''),
            error: 'Too many lookups. Please wait a moment.',
          });
          return;
        }
        const normalized = normalizePlayerCode(String(msg.code ?? ''));
        if (!normalized) {
          this.send(client.ws, {
            type: 'player_lookup_result',
            found: false,
            code: String(msg.code ?? '').trim(),
            error: 'Invalid player code format. Expected VAL-XXXXXX (6 characters).',
          });
          return;
        }
        const target = this.findOnlineClient({ code: normalized });
        if (!target) {
          this.send(client.ws, {
            type: 'player_lookup_result',
            found: false,
            code: normalized,
          });
          return;
        }
        const presence = this.getClientRoomPresence(target);
        this.send(client.ws, {
          type: 'player_lookup_result',
          found: true,
          code: normalized,
          player: {
            ...target.profileSummary,
            playerCode: target.playerCode,
            uid: target.uid,
            username: target.name,
            online: true,
            ...presence,
          },
        });
        return;
      }

      case 'query_friends_presence': {
        const codes = Array.isArray(msg.codes) ? msg.codes.slice(0, 50) : [];
        const uids = Array.isArray(msg.uids) ? msg.uids.slice(0, 50) : [];
        const names = Array.isArray(msg.names) ? msg.names.slice(0, 50) : [];
        const count = Math.max(codes.length, uids.length, names.length);
        const presences: FriendPresenceItem[] = [];
        for (let i = 0; i < count; i++) {
          const code = typeof codes[i] === 'string' ? codes[i] : '';
          const uid = typeof uids[i] === 'string' ? uids[i] : '';
          const name = typeof names[i] === 'string' ? names[i] : '';
          const key = uid || code || name;
          if (!key) continue;
          const target = this.findOnlineClient({ code, uid, name, excludeId: client.id });
          if (!target) {
            presences.push({
              key,
              playerCode: normalizePlayerCode(code) ?? undefined,
              uid: uid || undefined,
              username: name,
              online: false,
              inRoom: false,
            });
          } else {
            const p = this.getClientRoomPresence(target);
            presences.push({
              key,
              playerCode: target.playerCode,
              uid: target.uid,
              username: target.name,
              online: true,
              ...p,
            });
          }
        }
        this.send(client.ws, { type: 'friends_presence', presences });
        return;
      }

      case 'notify_friend_added': {
        const target = this.findOnlineClient({
          code: msg.targetCode,
          uid: msg.targetUid,
          name: msg.targetName,
          excludeId: client.id,
        });
        if (target) {
          this.send(target.ws, {
            type: 'friend_added_received',
            fromUid: client.uid,
            fromName: client.name,
            fromTag: client.profileSummary.tag || 'VAL1',
            fromCode: client.playerCode,
          });
          const p = this.getClientRoomPresence(target);
          this.send(client.ws, {
            type: 'friend_presence_resolved',
            friend: {
              key: target.uid || target.playerCode,
              playerCode: target.playerCode,
              uid: target.uid,
              username: target.name,
              online: true,
              ...p,
            },
          });
        }
        return;
      }

      case 'ping': {
        this.send(client.ws, { type: 'pong', ts: msg.ts, serverTime: Date.now() });
        return;
      }

      case 'list_rooms': {
        this.send(client.ws, { type: 'rooms_list', rooms: this.getRoomSummaries() });
        return;
      }

      case 'create_room': {
        if (!this.limiter.allow(`create:${client.id}`, 4, 15_000)) {
          this.send(client.ws, { type: 'error', message: 'Please wait before creating another room.' });
          return;
        }
        this.queue.delete(client.id);
        this.leaveCurrentRoom(client);
        const roomId = `rm_${crypto.randomBytes(4).toString('hex')}`;
        const mapId: MapId = MAPS[msg.mapId] ? msg.mapId : 'helios_foundry';
        const mode = normalizeSelectedMode(msg.mode);
        const botFill = mode === 'ai_tdm' ? true : mode === 'practice' ? false : Boolean(msg.botFill);
        const room = new RoomSimulation({
          roomId,
          roomName: sanitizeRoomName(msg.roomName || getModeDisplayName(mode)),
          mode,
          mapId,
          isPrivate: mode === 'practice' ? true : Boolean(msg.isPrivate),
          inviteCode: createInviteCode(),
          hostId: client.id,
          botFill,
          botDifficulty: msg.botDifficulty === 'easy' || msg.botDifficulty === 'hard' ? msg.botDifficulty : 'medium',
        });
        this.rooms.set(roomId, room);
        this.joinRoomWithParty(client, room, msg.agentId, undefined, msg.skinId);
        return;
      }

      case 'join_room': {
        this.queue.delete(client.id);
        let targetRoom: RoomSimulation | undefined;
        let preferredTeam: TeamId | undefined = msg.preferredTeam;
        const allowedModes: GameModeId[] = ['unrated', 'competitive', 'deathmatch', 'tdm', 'ai_tdm', 'practice', 'custom'];
        const hasDirectTarget = Boolean((typeof msg.roomId === 'string' && msg.roomId.trim()) || (typeof msg.inviteCode === 'string' && msg.inviteCode.trim()));

        if (typeof msg.roomId === 'string' && msg.roomId.trim()) {
          targetRoom = this.rooms.get(msg.roomId.trim());
        } else if (typeof msg.inviteCode === 'string' && msg.inviteCode.trim()) {
          const rawInvite = msg.inviteCode.trim();
          const parsed = parseInviteOrRoomTarget(rawInvite);
          if (parsed.roomIdCandidate) {
            targetRoom = this.rooms.get(parsed.roomIdCandidate);
          }
          if (!targetRoom && parsed.codeCandidates.length > 0) {
            targetRoom = [...this.rooms.values()].find(
              (r) =>
                parsed.codeCandidates.includes(r.inviteCode.toUpperCase()) ||
                r.roomId.toLowerCase() === parsed.raw.toLowerCase()
            );
          }

          // Smart fallback: allow entering a friend's VAL-XXXXXX Player Code, ?partyInvite link, or online friend's Name!
          if (!targetRoom) {
            const playerCode = normalizePlayerCode(rawInvite);
            if (playerCode && playerCode === client.playerCode) {
              this.send(client.ws, {
                type: 'error',
                message: 'That is your own Player Code. Enter your friend\'s VAL-XXXXXX code, Name, or Room Code.',
              });
              return;
            }
            const friendByCode = playerCode ? this.findOnlineClient({ code: playerCode, excludeId: client.id }) : undefined;
            const friendByName = !playerCode ? this.findOnlineClient({ name: rawInvite, excludeId: client.id }) : undefined;
            const friendClient = friendByCode || friendByName;

            if (playerCode && !friendClient) {
              this.send(client.ws, {
                type: 'error',
                message: `Player ${playerCode} is offline right now. Ask them to open the game first.`,
              });
              return;
            }

            if (friendClient) {
              if (friendClient.id === client.id) {
                this.send(client.ws, { type: 'error', message: 'You are already logged in as that player.' });
                return;
              }
              if (friendClient.roomId) {
                const friendRoom = this.rooms.get(friendClient.roomId);
                if (friendRoom) {
                  if (friendRoom.mode === 'practice') {
                    this.send(client.ws, {
                      type: 'error',
                      message: `${friendClient.name} is in solo Practice. Send them an invite to play together.`,
                    });
                    return;
                  }
                  if (friendRoom.phase === 'MATCH_END') {
                    this.send(client.ws, {
                      type: 'error',
                      message: `${friendClient.name}'s match just finished. Send them an invite to play again.`,
                    });
                    return;
                  }
                  targetRoom = friendRoom;
                  const friendPlayer = friendRoom.players.get(friendClient.id);
                  if (!preferredTeam && friendPlayer && (friendPlayer.team === 'ATTACKER' || friendPlayer.team === 'DEFENDER')) {
                    preferredTeam = friendPlayer.team;
                  }
                }
              }
              if (!targetRoom) {
                // Friend is online in the Lobby: automatically invite them to play together!
                let party = client.partyId ? this.parties.get(client.partyId) : undefined;
                if (!party) {
                  const partyId = `pty_${crypto.randomBytes(4).toString('hex')}`;
                  party = {
                    partyId,
                    leaderId: client.id,
                    mode: normalizeSelectedMode(msg.mode),
                    mapId: msg.mapId && MAPS[msg.mapId] ? msg.mapId : 'helios_foundry',
                    members: [{ id: client.id, uid: client.uid, name: client.name, ready: true, agentId: msg.agentId || 'kael' }],
                  };
                  this.parties.set(partyId, party);
                  client.partyId = partyId;
                  this.send(client.ws, { type: 'party_update', party });
                }
                this.send(friendClient.ws, {
                  type: 'party_invite_received',
                  partyId: party.partyId,
                  fromName: `${client.name} (${client.playerCode})`,
                  fromCode: client.playerCode,
                  fromUid: client.uid,
                  mode: party.mode,
                  mapId: party.mapId,
                });
                this.send(client.ws, {
                  type: 'status_notice',
                  message: `${friendClient.name} is in the lobby — sent them an invite to play together!`,
                });
                return;
              }
            }
          }
        } else {
          const desiredMode = normalizeSelectedMode(msg.mode);
          const normalizedDesired: GameModeId = desiredMode === 'ai_tdm' ? 'tdm' : desiredMode;
          targetRoom = [...this.rooms.values()].find((r) => {
            if (r.isPrivate || r.mode !== normalizedDesired || r.mode === 'practice') return false;
            if (msg.mapId && r.mapId !== msg.mapId) return false;
            if (desiredMode === 'ai_tdm' && !r.botFill) return false;
            if (r.phase === 'MATCH_END') return false;
            const occupied = r.botFill ? r.getHumanCount() : r.players.size;
            return occupied < r.getMaxPlayers();
          });
        }

        if (!targetRoom) {
          if (hasDirectTarget || typeof msg.inviteCode === 'string' || typeof msg.roomId === 'string') {
            const rawInviteStr = typeof msg.inviteCode === 'string' ? msg.inviteCode.trim().toUpperCase() : '';
            const looksLikeMalformedValCode = rawInviteStr.startsWith('VAL-') && !normalizePlayerCode(rawInviteStr);
            this.send(client.ws, {
              type: 'error',
              message: looksLikeMalformedValCode
                ? 'Invalid Player Code format. Use VAL-XXXXXX (letters A-Z except I/O, digits 2-9).'
                : 'Not found or offline. Enter a Room Code (ABC123), a permanent Player Code (VAL-XXXXXX), or an online friend\'s Name.',
            });
            return;
          }
          const roomId = `rm_${crypto.randomBytes(4).toString('hex')}`;
          const mode = normalizeSelectedMode(msg.mode);
          const mapId: MapId = msg.mapId && MAPS[msg.mapId] ? msg.mapId : 'helios_foundry';
          targetRoom = new RoomSimulation({
            roomId,
            roomName: `${getModeDisplayName(mode)} · ${roomId.slice(-4).toUpperCase()}`,
            mode,
            mapId,
            isPrivate: mode === 'practice',
            inviteCode: createInviteCode(),
            hostId: client.id,
            botFill: mode === 'ai_tdm' ? true : mode === 'practice' ? false : Boolean(msg.botFill),
            botDifficulty: msg.botDifficulty === 'easy' || msg.botDifficulty === 'hard' ? msg.botDifficulty : 'medium',
          });
          this.rooms.set(roomId, targetRoom);
        }

        // Reclaim grace-period disconnected slot if this player reconnected to the same room
        let reclaimedWasHost = false;
        for (const [oldId, slot] of this.disconnectedPlayers.entries()) {
          if (slot.roomId !== targetRoom.roomId) continue;
          const sameVerifiedUid = client.authVerified && slot.uid === client.uid;
          const sameCode = Boolean(slot.playerCode && slot.playerCode === client.playerCode);
          const sameGuest = client.uid.startsWith('plr_') && slot.name.toLowerCase() === client.name.toLowerCase();
          if (sameVerifiedUid || sameCode || sameGuest) {
            this.disconnectedPlayers.delete(oldId);
            reclaimedWasHost = slot.wasHost;
            targetRoom.removePlayer(oldId);
            break;
          }
        }

        const roomCapacityCheck = targetRoom.botFill ? targetRoom.getHumanCount() : targetRoom.players.size;
        if (roomCapacityCheck >= targetRoom.getMaxPlayers()) {
          this.send(client.ws, { type: 'error', message: 'Room is currently full of human players.' });
          return;
        }

        this.leaveCurrentRoom(client);
        if (reclaimedWasHost) {
          targetRoom.hostId = client.id;
        }
        this.joinRoomWithParty(client, targetRoom, msg.agentId, preferredTeam, msg.skinId);
        return;
      }

      case 'queue_enter': {
        this.leaveCurrentRoom(client);
        const mode = normalizeSelectedMode(msg.mode);
        const mapId: MapId = MAPS[msg.mapId] ? msg.mapId : 'helios_foundry';
        const botFill = mode === 'ai_tdm' ? true : Boolean(msg.botFill);
        const botDifficulty: BotDifficulty = msg.botDifficulty === 'easy' || msg.botDifficulty === 'hard' ? msg.botDifficulty : 'medium';

        // Practice launches immediately without countdown
        if (mode === 'practice') {
          const roomId = `rm_${crypto.randomBytes(4).toString('hex')}`;
          const room = new RoomSimulation({
            roomId,
            roomName: `${client.name}'s ${getModeDisplayName('practice')}`,
            mode: 'practice',
            mapId,
            isPrivate: true,
            inviteCode: createInviteCode(),
            hostId: client.id,
            botFill: false,
            botDifficulty,
          });
          this.rooms.set(roomId, room);
          this.send(client.ws, {
            type: 'queue_status',
            status: {
              inQueue: false,
              mode,
              mapId,
              botFill: false,
              botDifficulty,
              countdownSec: 0,
              humanCount: 1,
              botCount: 0,
              maxPlayers: 1,
            },
          });
          this.joinRoomInstance(client, room, msg.agentId, undefined, msg.skinId);
          return;
        }

        const entry: QueueEntry = {
          clientId: client.id,
          mode,
          mapId,
          agentId: msg.agentId,
          skinId: msg.skinId,
          botFill,
          botDifficulty,
          launchAt: Date.now() + (botFill ? 2500 : 5000),
        };
        this.queue.set(client.id, entry);
        this.sendQueueStatusTo(entry);
        return;
      }

      case 'queue_cancel': {
        const prev = this.queue.get(client.id);
        this.queue.delete(client.id);
        this.send(client.ws, {
          type: 'queue_status',
          status: {
            inQueue: false,
            mode: prev?.mode ?? 'ai_tdm',
            mapId: prev?.mapId ?? 'helios_foundry',
            botFill: prev?.botFill ?? true,
            botDifficulty: prev?.botDifficulty ?? 'medium',
            countdownSec: 0,
            humanCount: 0,
            botCount: 0,
            maxPlayers: 10,
          },
        });
        return;
      }

      case 'update_room_bots': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (!room || room.hostId !== client.id) return;
        room.updateBotSettings(Boolean(msg.botFill), msg.botDifficulty ?? 'medium');
        this.broadcastLobbyRooms();
        return;
      }

      case 'practice_bot_cmd': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (!room || room.mode !== 'practice' || room.hostId !== client.id) return;
        room.handlePracticeBotCommand(msg.action, msg.botDifficulty, msg.count);
        return;
      }

      case 'leave_room': {
        this.queue.delete(client.id);
        this.leaveCurrentRoom(client);
        return;
      }

      case 'switch_team': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room) room.switchTeam(client.id, msg.team);
        return;
      }

      case 'select_agent': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room) room.selectAgent(client.id, msg.agentId);
        return;
      }

      case 'lock_agent': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room) {
          const ok = room.lockAgent(client.id, msg.agentId);
          if (!ok) {
            this.send(client.ws, { type: 'error', message: 'Agent already locked by a teammate or draft closed.' });
          }
        }
        return;
      }

      case 'start_match': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room) room.startMatchNow(client.id);
        return;
      }

      case 'player_input': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (!room) return;
        if (
          !isFiniteNumber(msg.x, -100, 100) ||
          !isFiniteNumber(msg.y, -5, 30) ||
          !isFiniteNumber(msg.z, -100, 100) ||
          !isFiniteNumber(msg.vx, -60, 60) ||
          !isFiniteNumber(msg.vy, -60, 60) ||
          !isFiniteNumber(msg.vz, -60, 60) ||
          !isFiniteNumber(msg.yaw, -100, 100) ||
          !isFiniteNumber(msg.pitch, -2, 2) ||
          (msg.activeSlot !== 1 && msg.activeSlot !== 2 && msg.activeSlot !== 3)
        ) {
          return;
        }
        room.handlePlayerInput(client.id, msg);
        return;
      }

      case 'fire': {
        if (!this.limiter.allow(`fire:${client.id}`, 35, 1000)) return;
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (!room) return;
        if (
          !isFiniteNumber(msg.originX, -100, 100) ||
          !isFiniteNumber(msg.originY, -5, 30) ||
          !isFiniteNumber(msg.originZ, -100, 100) ||
          !isFiniteNumber(msg.dirX, -2, 2) ||
          !isFiniteNumber(msg.dirY, -2, 2) ||
          !isFiniteNumber(msg.dirZ, -2, 2)
        ) {
          return;
        }
        const result = room.handleFire(client.id, msg);
        if (!result) return;
        this.broadcastFireResult(room.roomId, result);
        return;
      }

      case 'reload': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room) room.handleReload(client.id);
        return;
      }

      case 'buy_item': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room) room.handleBuy(client.id, msg);
        return;
      }

      case 'drop_weapon': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room) room.handleDropWeapon(client.id);
        return;
      }

      case 'pickup_weapon': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room) room.handlePickupWeapon(client.id, msg.dropId);
        return;
      }

      case 'request_buy': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room) room.handleRequestBuy(client.id, msg.weaponId);
        return;
      }

      case 'fulfill_buy': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room) room.handleFulfillBuy(client.id, msg.requesterId);
        return;
      }

      case 'use_ability': {
        if (!this.limiter.allow(`ab:${client.id}`, 8, 2000)) return;
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (
          room &&
          (msg.slot === 'Q' || msg.slot === 'E' || msg.slot === 'C' || msg.slot === 'X') &&
          isFiniteNumber(msg.dirX, -2, 2) &&
          isFiniteNumber(msg.dirY, -2, 2) &&
          isFiniteNumber(msg.dirZ, -2, 2)
        ) {
          room.handleUseAbility(client.id, msg);
        }
        return;
      }

      case 'core_action': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room) room.handleCoreAction(client.id, msg.action);
        return;
      }

      case 'send_ping': {
        if (!this.limiter.allow(`ping:${client.id}`, 6, 4000)) return;
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room && isFiniteNumber(msg.x, -100, 100) && isFiniteNumber(msg.y, -5, 30) && isFiniteNumber(msg.z, -100, 100)) {
          room.handlePing(client.id, msg);
        }
        return;
      }

      case 'surrender_vote': {
        if (!this.limiter.allow(`ff:${client.id}`, 4, 5000)) return;
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (room) room.handleSurrenderVote(client.id, msg.vote);
        return;
      }

      case 'chat': {
        if (!this.limiter.allow(`chat:${client.id}`, 5, 4000)) {
          this.send(client.ws, { type: 'error', message: 'Chat rate limit reached.' });
          return;
        }
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        if (!room) return;
        const clean = sanitizeChatText(msg.text);
        if (!clean) return;
        const player = room.players.get(client.id);
        if (!player) return;
        const chatPayload: ServerWsMessage = {
          type: 'chat_message',
          message: {
            id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            senderId: client.id,
            senderName: client.name,
            channel: msg.channel,
            team: player.team,
            text: clean,
            timestamp: Date.now(),
          },
        };
        this.broadcastToRoom(
          room.roomId,
          chatPayload,
          msg.channel === 'team' ? player.team : undefined
        );
        return;
      }

      // === REAL PARTY / SQUAD SYSTEM ===
      case 'party_create': {
        this.leaveParty(client);
        const partyId = `pty_${crypto.randomBytes(4).toString('hex')}`;
        const party: PartyState = {
          partyId,
          leaderId: client.id,
          mode: normalizeSelectedMode(msg.mode),
          mapId: MAPS[msg.mapId] ? msg.mapId : 'helios_foundry',
          members: [{ id: client.id, uid: client.uid, name: client.name, ready: true, agentId: msg.agentId || 'kael' }],
        };
        this.parties.set(partyId, party);
        client.partyId = partyId;
        this.send(client.ws, { type: 'party_update', party });
        return;
      }

      case 'party_invite': {
        if (!this.limiter.allow(`pinv:${client.id}`, 8, 10_000)) return;
        let party = client.partyId ? this.parties.get(client.partyId) : undefined;
        if (!party) {
          const activeRoom = client.roomId ? this.rooms.get(client.roomId) : undefined;
          const partyId = `pty_${crypto.randomBytes(4).toString('hex')}`;
          party = {
            partyId,
            leaderId: client.id,
            mode: activeRoom && activeRoom.mode !== 'practice' ? activeRoom.mode : 'ai_tdm',
            mapId: activeRoom ? activeRoom.mapId : 'helios_foundry',
            members: [{ id: client.id, uid: client.uid, name: client.name, ready: true, agentId: 'kael' }],
          };
          this.parties.set(partyId, party);
          client.partyId = partyId;
          this.send(client.ws, { type: 'party_update', party });
        }

        const targetCode = typeof msg.targetCode === 'string' ? msg.targetCode.trim() : '';
        const targetName = typeof msg.targetName === 'string' ? msg.targetName.trim() : '';
        const targetUid = typeof msg.targetUid === 'string' ? msg.targetUid.trim() : '';
        const codeCandidate = normalizePlayerCode(targetCode || targetName);

        const target = this.findOnlineClient({
          code: codeCandidate ?? (targetCode || undefined),
          uid: targetUid || undefined,
          name: !codeCandidate ? targetName : undefined,
          excludeId: client.id,
        });

        const inviterRoom = client.roomId ? this.rooms.get(client.roomId) : undefined;
        const joinableRoom =
          inviterRoom && inviterRoom.mode !== 'practice' && inviterRoom.phase !== 'MATCH_END'
            ? inviterRoom
            : undefined;

        if (!target) {
          if (codeCandidate && codeCandidate === client.playerCode) {
            this.send(client.ws, { type: 'error', message: 'You cannot invite yourself.' });
            return;
          }
          const queuedInvite: PendingInvite = {
            partyId: party.partyId,
            fromName: `${client.name} (${client.playerCode})`,
            fromCode: client.playerCode,
            fromUid: client.uid,
            mode: joinableRoom ? joinableRoom.mode : party.mode,
            mapId: joinableRoom ? joinableRoom.mapId : party.mapId,
            roomId: joinableRoom?.roomId,
            roomName: joinableRoom?.roomName,
            roomInviteCode: joinableRoom?.inviteCode,
            expiresAt: Date.now() + 90_000,
          };
          if (codeCandidate) {
            const list = this.pendingInvitesByCode.get(codeCandidate) ?? [];
            list.push(queuedInvite);
            this.pendingInvitesByCode.set(codeCandidate, list.slice(-5));
          }
          if (targetUid && !targetUid.startsWith('fr_') && !targetUid.startsWith('plr_')) {
            const uList = this.pendingInvitesByUid.get(targetUid) ?? [];
            uList.push(queuedInvite);
            this.pendingInvitesByUid.set(targetUid, uList.slice(-5));
          }

          if (msg.cloudRelayed) {
            this.send(client.ws, {
              type: 'status_notice',
              message: joinableRoom
                ? `Cloud match invite sent to ${targetName || codeCandidate}!`
                : `Cloud invite sent to ${targetName || codeCandidate}!`,
            });
            return;
          }
          if (codeCandidate) {
            this.send(client.ws, {
              type: 'status_notice',
              message: `Invite queued for ${codeCandidate} — they will receive it as soon as they connect.`,
            });
            return;
          }
          const label = codeCandidate || msg.targetName;
          this.send(client.ws, {
            type: 'error',
            message: `Player "${label}" is not on this server right now. Enter their permanent VAL-XXXXXX code so cloud invite can reach them.`,
          });
          return;
        }
        if (target.id === client.id) {
          this.send(client.ws, { type: 'error', message: 'You cannot invite yourself.' });
          return;
        }
        this.send(target.ws, {
          type: 'party_invite_received',
          partyId: party.partyId,
          fromName: `${client.name} (${client.playerCode})`,
          fromCode: client.playerCode,
          fromUid: client.uid,
          mode: joinableRoom ? joinableRoom.mode : party.mode,
          mapId: joinableRoom ? joinableRoom.mapId : party.mapId,
          roomId: joinableRoom?.roomId,
          roomName: joinableRoom?.roomName,
          roomInviteCode: joinableRoom?.inviteCode,
        });
        this.send(client.ws, {
          type: 'status_notice',
          message: joinableRoom
            ? `Match invite sent to ${target.name}.`
            : `Game invite sent to ${target.name}.`,
        });
        return;
      }

      case 'party_respond': {
        if (!msg.accept) return;
        const party = this.parties.get(msg.partyId);
        if (!party) {
          const fallbackRoom =
            (msg.roomId ? this.rooms.get(msg.roomId) : undefined) ??
            (msg.roomInviteCode
              ? [...this.rooms.values()].find(
                  (r) => r.inviteCode.toUpperCase() === msg.roomInviteCode!.trim().toUpperCase()
                )
              : undefined);
          if (fallbackRoom && fallbackRoom.mode !== 'practice' && fallbackRoom.phase !== 'MATCH_END') {
            const occupied = fallbackRoom.botFill ? fallbackRoom.getHumanCount() : fallbackRoom.players.size;
            if (occupied < fallbackRoom.getMaxPlayers()) {
              this.queue.delete(client.id);
              this.leaveCurrentRoom(client);
              this.joinRoomInstance(client, fallbackRoom, msg.agentId || 'kael', undefined, msg.skinId);
              return;
            }
          }
          this.send(client.ws, { type: 'error', message: 'Invite expired or host is no longer in a joinable lobby.' });
          return;
        }
        if (party.members.length >= 5) {
          this.send(client.ws, { type: 'error', message: 'Party is full (5/5).' });
          return;
        }
        this.leaveParty(client);
        client.partyId = party.partyId;
        if (!party.members.some((m) => m.id === client.id)) {
          party.members.push({
            id: client.id,
            uid: client.uid,
            name: client.name,
            ready: true,
            agentId: msg.agentId || 'kael',
          });
        }
        this.broadcastParty(party);

        // If the party leader or any squadmate is already inside a joinable match/waiting lobby, immediately pull this friend into that room!
        const leader = this.clientsById.get(party.leaderId);
        const hostMember =
          (leader?.roomId ? leader : undefined) ??
          party.members
            .map((m) => this.clientsById.get(m.id))
            .find((mc) => Boolean(mc?.roomId));
        if (hostMember?.roomId && hostMember.roomId !== client.roomId) {
          const leaderRoom = this.rooms.get(hostMember.roomId);
          if (leaderRoom && leaderRoom.mode !== 'practice' && leaderRoom.phase !== 'MATCH_END') {
            const occupied = leaderRoom.botFill ? leaderRoom.getHumanCount() : leaderRoom.players.size;
            if (occupied < leaderRoom.getMaxPlayers()) {
              this.queue.delete(client.id);
              this.leaveCurrentRoom(client);
              const leaderPlayer = leaderRoom.players.get(hostMember.id);
              const preferredTeam =
                leaderPlayer && (leaderPlayer.team === 'ATTACKER' || leaderPlayer.team === 'DEFENDER')
                  ? leaderPlayer.team
                  : undefined;
              this.joinRoomInstance(client, leaderRoom, msg.agentId || 'kael', preferredTeam, msg.skinId);
            }
          }
        }
        return;
      }

      case 'party_leave': {
        this.leaveParty(client);
        return;
      }

      case 'party_ready': {
        const party = client.partyId ? this.parties.get(client.partyId) : undefined;
        if (!party) return;
        const member = party.members.find((m) => m.id === client.id);
        if (member) member.ready = msg.ready;
        if (party.leaderId === client.id) {
          if (msg.mode) party.mode = normalizeSelectedMode(msg.mode);
          if (msg.mapId && MAPS[msg.mapId]) party.mapId = msg.mapId;
        }
        this.broadcastParty(party);
        return;
      }

      case 'party_queue': {
        const party = client.partyId ? this.parties.get(client.partyId) : undefined;
        if (!party || party.leaderId !== client.id) return;
        if (msg.mode) party.mode = normalizeSelectedMode(msg.mode);
        if (msg.mapId && MAPS[msg.mapId]) party.mapId = msg.mapId;
        this.broadcastParty(party);

        const desiredMode: GameModeId = party.mode === 'ai_tdm' || party.mode === 'practice' ? 'tdm' : party.mode;
        const botFill = party.mode === 'ai_tdm' || party.mode === 'practice' ? true : (msg.botFill ?? false);
        const botDifficulty: BotDifficulty = msg.botDifficulty ?? 'medium';
        let targetRoom =
          desiredMode === 'custom'
            ? undefined
            : [...this.rooms.values()].find((r) => {
                if (r.isPrivate || r.mode !== desiredMode || r.botFill !== botFill) return false;
                if (r.mapId !== party.mapId || r.phase === 'MATCH_END') return false;
                const humans = r.botFill ? r.getHumanCount() : r.players.size;
                return humans + party.members.length <= r.getMaxPlayers();
              });
        if (!targetRoom) {
          const roomId = `rm_${crypto.randomBytes(4).toString('hex')}`;
          targetRoom = new RoomSimulation({
            roomId,
            roomName: `${getModeDisplayName(party.mode)} · ${roomId.slice(-4).toUpperCase()}`,
            mode: desiredMode === 'tdm' ? 'ai_tdm' : desiredMode,
            mapId: party.mapId,
            isPrivate: desiredMode === 'custom',
            inviteCode: createInviteCode(),
            hostId: client.id,
            botFill,
            botDifficulty,
          });
          this.rooms.set(roomId, targetRoom);
        }
        const humanAtk = [...targetRoom.players.values()].filter((p) => !p.isBot && p.team === 'ATTACKER').length;
        const humanDef = [...targetRoom.players.values()].filter((p) => !p.isBot && p.team === 'DEFENDER').length;
        const squadTeam =
          desiredMode === 'deathmatch'
            ? 'NONE'
            : humanAtk + party.members.length <= 5
              ? 'ATTACKER'
              : humanDef + party.members.length <= 5
                ? 'DEFENDER'
                : 'ATTACKER';
        const joinedClients: ConnectedClient[] = [];
        for (const m of party.members) {
          const mc = this.clientsById.get(m.id);
          if (!mc) continue;
          this.queue.delete(mc.id);
          this.leaveCurrentRoom(mc);
          this.setClientRoom(mc, targetRoom.roomId);
          targetRoom.addPlayer({
            id: mc.id,
            name: mc.name,
            agentId: m.agentId,
            preferredTeam: squadTeam,
            skinId: mc.profileSummary.showcaseSkinId,
          });
          joinedClients.push(mc);
        }
        const snap = targetRoom.toSnapshot();
        for (const mc of joinedClients) {
          this.send(mc.ws, {
            type: 'room_joined',
            state: snap,
            yourId: mc.id,
          });
        }
        this.broadcastLobbyRooms();
        return;
      }

      case 'party_chat': {
        if (!this.limiter.allow(`pchat:${client.id}`, 6, 4000)) return;
        const party = client.partyId ? this.parties.get(client.partyId) : undefined;
        if (!party) return;
        const clean = sanitizeChatText(msg.text);
        if (!clean) return;
        const payload: ServerWsMessage = {
          type: 'party_chat_message',
          message: {
            id: `pmsg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            senderId: client.id,
            senderName: client.name,
            channel: 'party',
            team: 'NONE',
            text: clean,
            timestamp: Date.now(),
          },
        };
        for (const m of party.members) {
          const mc = this.clientsById.get(m.id);
          if (mc) this.send(mc.ws, payload);
        }
        return;
      }

      // === TEAM-SCOPED WEBRTC VOICE SIGNALING RELAY ===
      case 'rtc_signal': {
        if (!this.limiter.allow(`rtc:${client.id}`, 40, 2000)) return;
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        const target = this.clientsById.get(msg.targetPlayerId);
        if (!room || !target || target.roomId !== room.roomId) return;
        const senderPlayer = room.players.get(client.id);
        const targetPlayer = room.players.get(target.id);
        if (!senderPlayer || !targetPlayer || senderPlayer.team !== targetPlayer.team || senderPlayer.team === 'NONE') return;
        this.send(target.ws, {
          type: 'rtc_signal',
          fromPlayerId: client.id,
          signalType: msg.signalType,
          data: msg.data,
        });
        return;
      }

      case 'voice_state': {
        const room = client.roomId ? this.rooms.get(client.roomId) : undefined;
        const p = room?.players.get(client.id);
        if (p) p.voiceSpeaking = Boolean(msg.speaking);
        return;
      }
    }
  }

  private leaveParty(client: ConnectedClient): void {
    if (!client.partyId) return;
    const party = this.parties.get(client.partyId);
    client.partyId = null;
    this.send(client.ws, { type: 'party_update', party: null });
    if (!party) return;
    party.members = party.members.filter((m) => m.id !== client.id);
    if (party.members.length === 0) {
      this.parties.delete(party.partyId);
      return;
    }
    if (party.leaderId === client.id) {
      party.leaderId = party.members[0].id;
    }
    this.broadcastParty(party);
  }

  private joinRoomWithParty(
    client: ConnectedClient,
    room: RoomSimulation,
    agentId: string,
    preferredTeam?: TeamId,
    skinId?: string
  ): void {
    const party = client.partyId ? this.parties.get(client.partyId) : undefined;
    if (!party || party.leaderId !== client.id || party.members.length <= 1 || room.mode === 'practice') {
      this.joinRoomInstance(client, room, agentId, preferredTeam, skinId);
      return;
    }

    const joinedClients: ConnectedClient[] = [];
    // Add leader first so their team establishes the squad side
    this.setClientRoom(client, room.roomId);
    const leaderPlayer = room.addPlayer({
      id: client.id,
      name: client.name,
      agentId,
      preferredTeam,
      skinId,
    });
    joinedClients.push(client);
    const squadTeam: TeamId =
      room.mode === 'deathmatch'
        ? 'NONE'
        : leaderPlayer.team === 'ATTACKER' || leaderPlayer.team === 'DEFENDER'
          ? leaderPlayer.team
          : 'ATTACKER';

    for (const m of party.members) {
      if (m.id === client.id) continue;
      const mc = this.clientsById.get(m.id);
      if (!mc || mc.ws.readyState !== mc.ws.OPEN) continue;
      // Leave finished/orphaned rooms so squadmates stay together, but don't yank out of another live match
      if (mc.roomId && mc.roomId !== room.roomId) {
        const mcRoom = this.rooms.get(mc.roomId);
        if (mcRoom && mcRoom.phase !== 'MATCH_END') continue;
        this.leaveCurrentRoom(mc);
      }
      const occupied = room.botFill ? room.getHumanCount() : room.players.size;
      if (occupied >= room.getMaxPlayers()) break;
      this.queue.delete(mc.id);
      this.setClientRoom(mc, room.roomId);
      room.addPlayer({
        id: mc.id,
        name: mc.name,
        agentId: m.agentId || mc.profileSummary.showcaseAgentId || 'kael',
        preferredTeam: squadTeam,
        skinId: mc.profileSummary.showcaseSkinId,
      });
      joinedClients.push(mc);
    }

    const snap = room.toSnapshot();
    for (const jc of joinedClients) {
      this.send(jc.ws, {
        type: 'room_joined',
        state: snap,
        yourId: jc.id,
      });
    }
    this.broadcastLobbyRooms();
  }

  private joinRoomInstance(
    client: ConnectedClient,
    room: RoomSimulation,
    agentId: string,
    preferredTeam?: TeamId,
    skinId?: string
  ): void {
    this.setClientRoom(client, room.roomId);
    room.addPlayer({
      id: client.id,
      name: client.name,
      agentId,
      preferredTeam,
      skinId,
    });
    this.send(client.ws, {
      type: 'room_joined',
      state: room.toSnapshot(),
      yourId: client.id,
    });
    this.broadcastLobbyRooms();
  }

  private sendQueueStatusTo(entry: QueueEntry): void {
    const client = this.clientsById.get(entry.clientId);
    if (!client) return;
    const sameBucket = [...this.queue.values()].filter(
      (q) => q.mode === entry.mode && q.mapId === entry.mapId
    );
    const maxPlayers = entry.mode === 'deathmatch' ? 8 : 10;
    const humanCount = sameBucket.length;
    const botCount = entry.botFill ? Math.max(0, maxPlayers - humanCount) : 0;
    const countdownSec = Math.max(0, Math.ceil((entry.launchAt - Date.now()) / 1000));
    this.send(client.ws, {
      type: 'queue_status',
      status: {
        inQueue: true,
        mode: entry.mode,
        mapId: entry.mapId,
        botFill: entry.botFill,
        botDifficulty: entry.botDifficulty,
        countdownSec,
        humanCount,
        botCount,
        maxPlayers,
      },
    });
  }

  private processQueue(now: number): void {
    if (this.queue.size === 0) return;

    const readyEntries = [...this.queue.values()].filter((q) => now >= q.launchAt);
    for (const entry of readyEntries) {
      if (!this.queue.has(entry.clientId)) continue;
      this.queue.delete(entry.clientId);
      const client = this.clientsById.get(entry.clientId);
      if (!client) continue;

      const desiredMode: GameModeId = entry.mode === 'ai_tdm' ? 'tdm' : entry.mode;
      let targetRoom = [...this.rooms.values()].find((r) => {
        if (r.isPrivate || r.mode !== desiredMode || r.mapId !== entry.mapId || r.phase === 'MATCH_END') {
          return false;
        }
        if (entry.mode === 'ai_tdm' && !r.botFill) return false;
        const occupied = r.botFill ? r.getHumanCount() : r.players.size;
        return occupied < r.getMaxPlayers();
      });

      if (!targetRoom) {
        const roomId = `rm_${crypto.randomBytes(4).toString('hex')}`;
        targetRoom = new RoomSimulation({
          roomId,
          roomName: `${getModeDisplayName(entry.mode)} · ${roomId.slice(-4).toUpperCase()}`,
          mode: entry.mode,
          mapId: entry.mapId,
          isPrivate: entry.mode === 'custom',
          inviteCode: createInviteCode(),
          hostId: client.id,
          botFill: entry.botFill,
          botDifficulty: entry.botDifficulty,
        });
        this.rooms.set(roomId, targetRoom);
      }

      this.send(client.ws, {
        type: 'queue_status',
        status: {
          inQueue: false,
          mode: entry.mode,
          mapId: entry.mapId,
          botFill: entry.botFill,
          botDifficulty: entry.botDifficulty,
          countdownSec: 0,
          humanCount: targetRoom.getHumanCount() + 1,
          botCount: targetRoom.getBotCount(),
          maxPlayers: targetRoom.getMaxPlayers(),
        },
      });
      this.joinRoomInstance(client, targetRoom, entry.agentId, undefined, entry.skinId);
    }

    if (now - this.lastQueueBroadcastAt >= 450) {
      this.lastQueueBroadcastAt = now;
      for (const entry of this.queue.values()) {
        this.sendQueueStatusTo(entry);
      }
    }
  }

  private leaveCurrentRoom(client: ConnectedClient): void {
    this.disconnectedPlayers.delete(client.id);
    if (!client.roomId) return;
    const room = this.rooms.get(client.roomId);
    this.setClientRoom(client, null);
    if (room) {
      room.removePlayer(client.id);
      if (room.getHumanCount() === 0) {
        this.rooms.delete(room.roomId);
        this.clientsByRoom.delete(room.roomId);
      }
    }
    this.broadcastLobbyRooms();
  }

  private onDisconnect(client: ConnectedClient): void {
    if (!this.clients.has(client.ws)) return;
    this.queue.delete(client.id);
    if (client.partyId) {
      const party = this.parties.get(client.partyId);
      const member = party?.members.find((m) => m.id === client.id);
      if (party && member) {
        this.disconnectedPartySlots.set(client.playerCode, {
          partyId: party.partyId,
          playerCode: client.playerCode,
          wasLeader: party.leaderId === client.id,
          agentId: member.agentId,
          ready: member.ready,
          expiresAt: Date.now() + 30_000,
        });
      }
      this.leaveParty(client);
    }
    this.clients.delete(client.ws);
    this.clientsById.delete(client.id);
    if (this.clientsByCode.get(client.playerCode) === client) {
      this.clientsByCode.delete(client.playerCode);
      const remainingSameCode = [...this.clients.values()].find(
        (c) => c.playerCode === client.playerCode && c.ws.readyState === c.ws.OPEN
      );
      if (remainingSameCode) {
        this.clientsByCode.set(client.playerCode, remainingSameCode);
      }
    }
    if (client.roomId) {
      const room = this.rooms.get(client.roomId);
      this.setClientRoom(client, null);
      if (room) {
        // Keep room and player slot alive for 45s on unexpected WS disconnect (tab switch / mobile sleep / refresh)
        room.markDisconnected(client.id);
        this.disconnectedPlayers.set(client.id, {
          roomId: room.roomId,
          uid: client.uid,
          playerCode: client.playerCode,
          name: client.name,
          wasHost: room.hostId === client.id,
          expiresAt: Date.now() + 45_000,
        });
      }
      this.broadcastLobbyRooms();
    }
  }

  private tickAllRooms(): void {
    const now = Date.now();
    this.processQueue(now);

    for (const room of this.rooms.values()) {
      try {
        room.tick();
        const fireEvents = room.drainFireEvents();
        for (const fe of fireEvents) {
          this.broadcastFireResult(room.roomId, fe);
        }
        const abilityCasts = room.drainAbilityCasts();
        for (const ac of abilityCasts) {
          this.broadcastToRoom(room.roomId, {
            type: 'ability_cast',
            ...ac,
          });
        }
        const abilityFeedback = room.drainAbilityFeedback();
        for (const hc of abilityFeedback.hitConfirms) {
          const shooterClient = this.clientsById.get(hc.shooterId);
          if (shooterClient) {
            this.send(shooterClient.ws, {
              type: 'hit_confirm',
              targetId: hc.targetId,
              damage: hc.damage,
              headshot: hc.headshot,
              killed: hc.killed,
            });
          }
        }
        for (const da of abilityFeedback.damageAlerts) {
          const victimClient = this.clientsById.get(da.victimId);
          if (victimClient) {
            this.send(victimClient.ws, {
              type: 'damage_taken',
              attackerId: da.attackerId,
              damage: da.damage,
              dirX: da.dirX,
              dirZ: da.dirZ,
            });
          }
        }
        const notices = room.drainNotices();
        for (const message of notices) {
          this.broadcastToRoom(room.roomId, {
            type: 'status_notice',
            message,
          });
        }
        const banners = room.drainBanners();
        for (const b of banners) {
          this.broadcastToRoom(room.roomId, {
            type: 'round_banner',
            title: b.title,
            subtitle: b.subtitle,
            kind: b.kind,
          });
        }
        const snapshot = room.toSnapshot();
        this.broadcastToRoom(room.roomId, {
          type: 'state_snapshot',
          state: snapshot,
        });
      } catch (err) {
        console.warn(`Room tick isolated error (${room.roomId}):`, err);
      }
    }
  }

  private cleanup(): void {
    this.limiter.cleanup();
    const now = Date.now();
    let changed = false;

    for (const [ws, client] of [...this.clients.entries()]) {
      if (ws.readyState !== ws.OPEN) {
        this.onDisconnect(client);
        continue;
      }
      if (!client.isAlive && now - client.lastHeartbeatAt >= 20_000) {
        try {
          ws.terminate();
        } catch {
          // Ignore close error
        }
        this.onDisconnect(client);
        continue;
      }
      if (now - client.lastHeartbeatAt >= 12_000) {
        client.isAlive = false;
        try {
          ws.ping();
        } catch {
          this.onDisconnect(client);
        }
      }
    }

    for (const [oldId, slot] of this.disconnectedPlayers.entries()) {
      if (now >= slot.expiresAt) {
        this.disconnectedPlayers.delete(oldId);
        const room = this.rooms.get(slot.roomId);
        if (room) {
          room.removePlayer(oldId);
          changed = true;
        }
      }
    }

    for (const [code, slot] of this.disconnectedPartySlots.entries()) {
      if (now >= slot.expiresAt || !this.parties.has(slot.partyId)) {
        this.disconnectedPartySlots.delete(code);
      }
    }

    for (const [code, list] of this.pendingInvitesByCode.entries()) {
      const fresh = list.filter((i) => now < i.expiresAt);
      if (fresh.length === 0) this.pendingInvitesByCode.delete(code);
      else this.pendingInvitesByCode.set(code, fresh);
    }

    for (const [uid, list] of this.pendingInvitesByUid.entries()) {
      const fresh = list.filter((i) => now < i.expiresAt);
      if (fresh.length === 0) this.pendingInvitesByUid.delete(uid);
      else this.pendingInvitesByUid.set(uid, fresh);
    }

    for (const [id, room] of this.rooms.entries()) {
      if (room.getHumanCount() === 0) {
        this.rooms.delete(id);
        this.clientsByRoom.delete(id);
        changed = true;
      }
    }
    if (changed) this.broadcastLobbyRooms();
  }

  dispose(): void {
    clearInterval(this.tickTimer);
    clearInterval(this.cleanupTimer);
  }
}
