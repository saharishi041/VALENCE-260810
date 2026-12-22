import type {
  AbilitySlot,
  BotDifficulty,
  ChatMessage,
  ClientWsMessage,
  FriendPresenceItem,
  GameModeId,
  MapId,
  PartyState,
  QueueStatusPayload,
  RoomMatchState,
  RoomSummary,
  ServerWsMessage,
  TeamId,
  WeaponId,
} from '../../../shared/types/game.ts';

export type ShotFiredPayload = Extract<ServerWsMessage, { type: 'shot_fired' }>;
export type HitConfirmPayload = Extract<ServerWsMessage, { type: 'hit_confirm' }>;
export type DamageTakenPayload = Extract<ServerWsMessage, { type: 'damage_taken' }>;
export type RoundBannerPayload = Extract<ServerWsMessage, { type: 'round_banner' }>;
export type PartyInvitePayload = Extract<ServerWsMessage, { type: 'party_invite_received' }>;
export type RtcSignalPayload = Extract<ServerWsMessage, { type: 'rtc_signal' }>;
export type AbilityCastPayload = Extract<ServerWsMessage, { type: 'ability_cast' }>;
export type PlayerLookupPayload = Extract<ServerWsMessage, { type: 'player_lookup_result' }>;
export type FriendAddedPayload = Extract<ServerWsMessage, { type: 'friend_added_received' }>;
export type AuthClientMessage = Extract<ClientWsMessage, { type: 'auth' }>;
export type AuthPayload = Omit<AuthClientMessage, 'type'>;

export interface MultiplayerCallbacks {
  onWelcome?: (playerId: string, authVerified?: boolean) => void;
  onRoomsList?: (rooms: RoomSummary[]) => void;
  onRoomJoined?: (state: RoomMatchState, yourId: string) => void;
  onStateSnapshot?: (state: RoomMatchState) => void;
  onShotFired?: (shot: ShotFiredPayload) => void;
  onAbilityCast?: (cast: AbilityCastPayload) => void;
  onQueueStatus?: (status: QueueStatusPayload) => void;
  onHitConfirm?: (hit: HitConfirmPayload) => void;
  onDamageTaken?: (dmg: DamageTakenPayload) => void;
  onRoundBanner?: (banner: RoundBannerPayload) => void;
  onChatMessage?: (msg: ChatMessage) => void;
  onPartyUpdate?: (party: PartyState | null) => void;
  onPartyInvite?: (invite: PartyInvitePayload) => void;
  onPartyChat?: (msg: ChatMessage) => void;
  onRtcSignal?: (sig: RtcSignalPayload) => void;
  onPlayerLookup?: (res: PlayerLookupPayload) => void;
  onFriendsPresence?: (presences: FriendPresenceItem[]) => void;
  onFriendPresenceResolved?: (friend: FriendPresenceItem) => void;
  onFriendAdded?: (evt: FriendAddedPayload) => void;
  onStatusNotice?: (message: string) => void;
  onError?: (message: string) => void;
  onConnectionChange?: (connected: boolean, pingMs: number) => void;
  onServerOriginChange?: (origin: string, isRemote: boolean) => void;
}

function normalizeHttpOrigin(origin?: string | null): string | null {
  if (!origin || typeof window === 'undefined') return null;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.origin === window.location.origin) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private callbacks: MultiplayerCallbacks = {};
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private intentionalClose = false;
  private lastPingMs = 24;
  private authPayload: AuthPayload = {};
  private pendingQueue: ClientWsMessage[] = [];
  private customServerOrigin: string | null = null;
  private welcomeWaiters: Array<(ok: boolean) => void> = [];
  public connected = false;
  public playerId = '';

  setCallbacks(cb: MultiplayerCallbacks): void {
    this.callbacks = cb;
  }

  getHttpOrigin(): string {
    if (this.customServerOrigin) return this.customServerOrigin;
    return typeof window !== 'undefined' ? window.location.origin : '';
  }

  isRemoteServer(): boolean {
    return Boolean(this.customServerOrigin);
  }

  private getWsUrl(): string {
    const origin = this.getHttpOrigin();
    if (!origin) return 'ws://127.0.0.1:3000/ws';
    const u = new URL(origin);
    const proto = u.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${u.host}/ws`;
  }

  private resolveWelcomeWaiters(ok: boolean): void {
    if (this.welcomeWaiters.length === 0) return;
    const waiters = [...this.welcomeWaiters];
    this.welcomeWaiters = [];
    for (const w of waiters) w(ok);
  }

  async switchServerOrigin(nextOrigin: string | null, timeoutMs = 4500): Promise<boolean> {
    const normalized = normalizeHttpOrigin(nextOrigin);
    if (normalized === this.customServerOrigin && this.ws?.readyState === WebSocket.OPEN && this.playerId) {
      return true;
    }

    const previousOrigin = this.customServerOrigin;
    this.customServerOrigin = normalized;
    this.callbacks.onServerOriginChange?.(this.getHttpOrigin(), this.isRemoteServer());

    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }

    const oldWs = this.ws;
    this.ws = null;
    this.connected = false;
    this.playerId = '';
    this.callbacks.onConnectionChange?.(false, this.lastPingMs);
    if (oldWs) {
      try {
        oldWs.close();
      } catch {
        // Ignore close error
      }
    }

    const waitForReady = new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => {
        resolve(false);
      }, timeoutMs);
      this.welcomeWaiters.push((ok) => {
        window.clearTimeout(timer);
        resolve(ok);
      });
    });

    this.connect(this.authPayload);
    const ok = await waitForReady;
    if (!ok) {
      // Revert cleanly if remote origin failed to handshake
      this.customServerOrigin = previousOrigin;
      this.callbacks.onServerOriginChange?.(this.getHttpOrigin(), this.isRemoteServer());
      const failedWs = this.ws as WebSocket | null;
      this.ws = null;
      if (failedWs) {
        try {
          failedWs.close();
        } catch {
          // Ignore
        }
      }
      this.connect(this.authPayload);
      return false;
    }
    return true;
  }

  connect(auth: AuthPayload): void {
    this.authPayload = auth;
    this.intentionalClose = false;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.send({ type: 'auth', ...auth });
      }
      return;
    }

    const url = this.getWsUrl();
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.connected = true;
      this.send({ type: 'auth', ...this.authPayload });
      this.send({ type: 'list_rooms' });
      while (this.pendingQueue.length > 0 && ws.readyState === WebSocket.OPEN) {
        const queued = this.pendingQueue.shift()!;
        ws.send(JSON.stringify(queued));
      }
      this.callbacks.onConnectionChange?.(true, this.lastPingMs);
      if (this.pingTimer) window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        this.send({ type: 'ping', ts: Date.now() });
      }, 3000);
    };

    ws.onmessage = (evt) => {
      if (this.ws !== ws) return;
      try {
        const msg = JSON.parse(String(evt.data)) as ServerWsMessage;
        switch (msg.type) {
          case 'welcome':
            this.playerId = msg.playerId;
            this.resolveWelcomeWaiters(true);
            this.callbacks.onWelcome?.(msg.playerId, msg.authVerified);
            break;
          case 'pong':
            this.lastPingMs = Math.max(1, Date.now() - msg.ts);
            this.callbacks.onConnectionChange?.(true, this.lastPingMs);
            break;
          case 'rooms_list':
            this.callbacks.onRoomsList?.(msg.rooms);
            break;
          case 'room_joined':
            this.callbacks.onRoomJoined?.(msg.state, msg.yourId);
            break;
          case 'state_snapshot':
            this.callbacks.onStateSnapshot?.(msg.state);
            break;
          case 'shot_fired':
            this.callbacks.onShotFired?.(msg);
            break;
          case 'ability_cast':
            this.callbacks.onAbilityCast?.(msg);
            break;
          case 'queue_status':
            this.callbacks.onQueueStatus?.(msg.status);
            break;
          case 'hit_confirm':
            this.callbacks.onHitConfirm?.(msg);
            break;
          case 'damage_taken':
            this.callbacks.onDamageTaken?.(msg);
            break;
          case 'round_banner':
            this.callbacks.onRoundBanner?.(msg);
            break;
          case 'chat_message':
            this.callbacks.onChatMessage?.(msg.message);
            break;
          case 'party_update':
            this.callbacks.onPartyUpdate?.(msg.party);
            break;
          case 'party_invite_received':
            this.callbacks.onPartyInvite?.(msg);
            break;
          case 'party_chat_message':
            this.callbacks.onPartyChat?.(msg.message);
            break;
          case 'rtc_signal':
            this.callbacks.onRtcSignal?.(msg);
            break;
          case 'player_lookup_result':
            this.callbacks.onPlayerLookup?.(msg);
            break;
          case 'friends_presence':
            this.callbacks.onFriendsPresence?.(msg.presences);
            break;
          case 'friend_presence_resolved':
            this.callbacks.onFriendPresenceResolved?.(msg.friend);
            break;
          case 'friend_added_received':
            this.callbacks.onFriendAdded?.(msg);
            break;
          case 'status_notice':
            this.callbacks.onStatusNotice?.(msg.message);
            break;
          case 'error':
            this.callbacks.onError?.(msg.message);
            break;
        }
      } catch {
        // Ignore malformed server payload
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.connected = false;
      this.resolveWelcomeWaiters(false);
      this.callbacks.onConnectionChange?.(false, this.lastPingMs);
      if (this.pingTimer) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (!this.intentionalClose) {
        this.reconnectTimer = window.setTimeout(() => this.connect(this.authPayload), 1500);
      }
    };
  }

  disconnect(): void {
    this.intentionalClose = true;
    this.pendingQueue = [];
    this.resolveWelcomeWaiters(false);
    if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
    if (this.pingTimer) window.clearInterval(this.pingTimer);
    this.ws?.close();
    this.ws = null;
    this.connected = false;
  }

  send(msg: ClientWsMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    // Queue important control messages while connecting/reconnecting (skip high-frequency movement/ping frames)
    if (
      msg.type !== 'player_input' &&
      msg.type !== 'fire' &&
      msg.type !== 'ping' &&
      msg.type !== 'rtc_signal' &&
      msg.type !== 'voice_state'
    ) {
      if (this.pendingQueue.length >= 16) this.pendingQueue.shift();
      this.pendingQueue.push(msg);
      if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
        this.connect(this.authPayload);
      }
    }
  }

  requestRoomList(): void {
    this.send({ type: 'list_rooms' });
  }

  createRoom(opts: {
    roomName: string;
    mode: GameModeId;
    mapId: MapId;
    isPrivate: boolean;
    agentId: string;
    skinId?: string;
    botFill?: boolean;
    botDifficulty?: BotDifficulty;
  }): void {
    this.send({ type: 'create_room', ...opts });
  }

  joinRoom(opts: {
    roomId?: string;
    inviteCode?: string;
    mode?: GameModeId;
    mapId?: MapId;
    agentId: string;
    preferredTeam?: TeamId;
    skinId?: string;
    botFill?: boolean;
    botDifficulty?: BotDifficulty;
  }): void {
    this.send({ type: 'join_room', ...opts });
  }

  enterQueue(opts: {
    mode: GameModeId;
    mapId: MapId;
    agentId: string;
    skinId?: string;
    botFill: boolean;
    botDifficulty: BotDifficulty;
  }): void {
    this.send({ type: 'queue_enter', ...opts });
  }

  cancelQueue(): void {
    this.send({ type: 'queue_cancel' });
  }

  updateRoomBots(botFill: boolean, botDifficulty: BotDifficulty): void {
    this.send({ type: 'update_room_bots', botFill, botDifficulty });
  }

  sendPracticeBotCmd(
    action: 'spawn_bots' | 'clear_bots' | 'set_difficulty',
    botDifficulty?: BotDifficulty,
    count?: number
  ): void {
    this.send({ type: 'practice_bot_cmd', action, botDifficulty, count });
  }

  leaveRoom(): void {
    this.send({ type: 'leave_room' });
  }

  switchTeam(team: TeamId): void {
    this.send({ type: 'switch_team', team });
  }

  selectAgent(agentId: string): void {
    this.send({ type: 'select_agent', agentId });
  }

  lockAgent(agentId: string): void {
    this.send({ type: 'lock_agent', agentId });
  }

  startMatch(): void {
    this.send({ type: 'start_match' });
  }

  buyItem(payload: {
    itemType: 'weapon' | 'armor_light' | 'armor_heavy' | 'ability';
    weaponId?: WeaponId;
    abilitySlot?: AbilitySlot;
  }): void {
    this.send({ type: 'buy_item', ...payload });
  }

  dropWeapon(): void {
    this.send({ type: 'drop_weapon' });
  }

  pickupWeapon(dropId: string): void {
    this.send({ type: 'pickup_weapon', dropId });
  }

  requestBuy(weaponId: WeaponId): void {
    this.send({ type: 'request_buy', weaponId });
  }

  fulfillBuy(requesterId: string): void {
    this.send({ type: 'fulfill_buy', requesterId });
  }

  reload(): void {
    this.send({ type: 'reload' });
  }

  useAbility(payload: {
    slot: AbilitySlot;
    targetX: number;
    targetY: number;
    targetZ: number;
    dirX: number;
    dirY: number;
    dirZ: number;
  }): void {
    this.send({ type: 'use_ability', ...payload });
  }

  coreAction(action: 'plant' | 'plant_start' | 'plant_stop' | 'defuse_start' | 'defuse_stop'): void {
    this.send({ type: 'core_action', action });
  }

  sendPing(
    kind: 'caution' | 'attack' | 'assist' | 'enemy_spotted' | 'holding_site' | 'rotating' | 'need_healing' | 'cover_me',
    x: number,
    y: number,
    z: number
  ): void {
    this.send({ type: 'send_ping', kind, x, y, z });
  }

  surrenderVote(vote: 'start' | 'yes' | 'no'): void {
    this.send({ type: 'surrender_vote', vote });
  }

  sendChat(channel: 'all' | 'team', text: string): void {
    this.send({ type: 'chat', channel, text });
  }

  createParty(mode: GameModeId, mapId: MapId, agentId: string): void {
    this.send({ type: 'party_create', mode, mapId, agentId });
  }

  lookupPlayerCode(code: string): void {
    this.send({ type: 'lookup_player_code', code });
  }

  queryFriendsPresence(codes: string[], uids: string[], names: string[]): void {
    this.send({ type: 'query_friends_presence', codes, uids, names });
  }

  notifyFriendAdded(opts: { targetCode?: string; targetUid?: string; targetName?: string }): void {
    this.send({ type: 'notify_friend_added', ...opts });
  }

  inviteToParty(targetName: string, targetCode?: string, targetUid?: string, cloudRelayed?: boolean): void {
    this.send({ type: 'party_invite', targetName, targetCode, targetUid, cloudRelayed });
  }

  respondPartyInvite(
    partyId: string,
    accept: boolean,
    agentId: string,
    skinId?: string,
    roomId?: string,
    roomInviteCode?: string
  ): void {
    this.send({ type: 'party_respond', partyId, accept, agentId, skinId, roomId, roomInviteCode });
  }

  leaveParty(): void {
    this.send({ type: 'party_leave' });
  }

  setPartyReady(ready: boolean, mode?: GameModeId, mapId?: MapId): void {
    this.send({ type: 'party_ready', ready, mode, mapId });
  }

  queueParty(botFill?: boolean, botDifficulty?: BotDifficulty, mode?: GameModeId, mapId?: MapId): void {
    this.send({ type: 'party_queue', botFill, botDifficulty, mode, mapId });
  }

  sendPartyChat(text: string): void {
    this.send({ type: 'party_chat', text });
  }

  sendRtcSignal(targetPlayerId: string, signalType: 'offer' | 'answer' | 'ice', data: unknown): void {
    this.send({ type: 'rtc_signal', targetPlayerId, signalType, data });
  }

  sendVoiceState(speaking: boolean): void {
    this.send({ type: 'voice_state', speaking });
  }
}

export const multiplayerClient = new MultiplayerClient();
