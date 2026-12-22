import { computePostMatchAccolades } from '../../shared/constants/accolades.ts';
import { AGENT_BY_ID, AGENTS } from '../../shared/constants/agents.ts';
import { MAPS } from '../../shared/constants/maps.ts';
import { WEAPONS } from '../../shared/constants/weapons.ts';
import {
  getFloorYAt,
  PLAYER_EYE_CROUCH,
  PLAYER_EYE_STAND,
  raycastPlayerHitbox,
  raycastSphereTarget,
  raycastWorld,
  raycastWorldPenetration,
  rayIntersectsAABB,
  resolvePlayerPhysics,
} from '../../shared/physics/collision.ts';
import type {
  AbilityEffectType,
  AbilitySlot,
  ActiveAbilityObject,
  BotDifficulty,
  BuyRequestItem,
  CombatLogEntry,
  DroppedWeaponState,
  GameModeId,
  KillFeedItem,
  MapId,
  MapSpec,
  PlayerNetState,
  PracticeTargetState,
  RoomMatchState,
  RoundPhase,
  SurrenderVoteState,
  TacticalPing,
  TeamId,
  WeaponId,
} from '../../shared/types/game.ts';
import { BotController } from '../ai/BotController.ts';
import { BOT_CALLSIGNS, findNearestWalkablePoint } from '../ai/BotNavigation.ts';

interface InternalPlayer extends PlayerNetState {
  primaryAmmoInMag: number;
  primaryReserveAmmo: number;
  secondaryAmmoInMag: number;
  secondaryReserveAmmo: number;
  lastShotAt: number;
  reloadEndsAt: number;
  respawnAt: number;
  lastValidMoveAt: number;
  violationCount: number;
  disconnectedAt: number | null;
  roundKills: number;
  lastDamagedAt: number;
  lastAbilityCastAt: number;
  lastImpulseAt: number;
  lastUltGainAt: number;
  lastArmorRegenAt: number;
  slowedUntil: number;
  objectiveCaptures: number;
  recentDamagers: Map<string, number>;
  posHistory: Array<{ ts: number; x: number; y: number; z: number; crouching: boolean }>;
}

export interface BannerEvent {
  title: string;
  subtitle: string;
  kind: 'ace' | 'clutch' | 'multi' | 'plant' | 'defuse' | 'win';
}

export interface FireEventResult {
  broadcastShot: {
    shooterId: string;
    weaponId: WeaponId;
    origin: [number, number, number];
    hits: Array<{ point: [number, number, number]; hitPlayerId?: string; headshot?: boolean; targetId?: string; surfaceHit?: boolean }>;
  };
  hitConfirms: Array<{
    shooterId: string;
    targetId: string;
    damage: number;
    headshot: boolean;
    killed: boolean;
  }>;
  damageAlerts: Array<{
    victimId: string;
    attackerId: string;
    damage: number;
    dirX: number;
    dirZ: number;
  }>;
}

export class RoomSimulation {
  readonly roomId: string;
  roomName: string;
  mode: GameModeId;
  mapId: MapId;
  map: MapSpec;
  isPrivate: boolean;
  inviteCode: string;
  hostId: string;

  phase: RoundPhase = 'WAITING';
  roundNumber = 1;
  maxRounds = 13;
  phaseEndsAt = 0;
  scoreAttacker = 0;
  scoreDefender = 0;
  attackerLossStreak = 0;
  defenderLossStreak = 0;
  overtimeRound = false;

  corePlanted = false;
  coreSite: 'A' | 'B' | null = null;
  corePos: { x: number; y: number; z: number } | null = null;
  coreCarrierId: string | null = null;
  coreDroppedPos: { x: number; y: number; z: number } | null = null;
  coreDetonateAt = 0;
  plantProgress = 0;
  plantingPlayerId: string | null = null;
  defuseProgress = 0;
  defuseHalfSaved = false;
  defusingPlayerId: string | null = null;

  winnerTeam: TeamId | 'DRAW' | null = null;
  lastRoundReason = '';
  mvpPlayerId: string | null = null;
  botFill: boolean;
  botDifficulty: BotDifficulty;
  practiceBotCount = 0;

  players = new Map<string, InternalPlayer>();
  abilities: ActiveAbilityObject[] = [];
  targets: PracticeTargetState[] = [];
  droppedWeapons: DroppedWeaponState[] = [];
  buyRequests: BuyRequestItem[] = [];
  pings: TacticalPing[] = [];
  combatLog: CombatLogEntry[] = [];
  surrenderVote: SurrenderVoteState | null = null;
  killFeed: KillFeedItem[] = [];
  pendingBanners: BannerEvent[] = [];
  pendingNotices: string[] = [];

  private botController = new BotController();
  private pendingFireEvents: FireEventResult[] = [];
  private pendingAbilityFeedback: {
    hitConfirms: FireEventResult['hitConfirms'];
    damageAlerts: FireEventResult['damageAlerts'];
  } = { hitConfirms: [], damageAlerts: [] };
  private pendingAbilityCasts: Array<{
    casterId: string;
    effectType: AbilityEffectType;
    x: number;
    y: number;
    z: number;
  }> = [];
  private nextAbilitySeq = 1;
  private nextKillSeq = 1;
  private nextDropSeq = 1;
  private nextPingSeq = 1;
  private nextBotSeq = 1;
  private lastTickAt = Date.now();
  private lastTurretFireAt = new Map<string, number>();
  private dropGraceById = new Map<string, { playerId: string; until: number }>();
  private targetRespawnAt = new Map<string, number>();
  private lastDotTickAt = 0;
  private atkAliveStart = 0;
  private defAliveStart = 0;

  constructor(opts: {
    roomId: string;
    roomName: string;
    mode: GameModeId;
    mapId: MapId;
    isPrivate: boolean;
    inviteCode: string;
    hostId: string;
    botFill?: boolean;
    botDifficulty?: BotDifficulty;
  }) {
    this.roomId = opts.roomId;
    this.roomName = opts.roomName;
    const effectiveMode: GameModeId = opts.mode === 'ai_tdm' ? 'tdm' : opts.mode;
    this.mode = effectiveMode;
    this.mapId = opts.mapId;
    this.map = MAPS[opts.mapId] ?? MAPS.helios_foundry;
    this.isPrivate = opts.isPrivate;
    this.inviteCode = opts.inviteCode;
    this.hostId = opts.hostId;
    this.botFill = opts.botFill ?? (effectiveMode === 'tdm' || opts.mode === 'ai_tdm');
    if (opts.mode === 'ai_tdm') {
      this.botFill = true;
    }
    this.botDifficulty = opts.botDifficulty ?? 'medium';

    // Only legacy tactical modes use 13-round Plant/Defuse; Custom is Custom TDM, AI TDM is TDM, Practice is Arena
    this.maxRounds = (this.mode === 'competitive' || this.mode === 'unrated') ? 13 : 1;

    if (this.mode === 'practice') {
      this.spawnPracticeTargets();
      this.phase = 'LIVE';
      this.phaseEndsAt = Date.now() + 3600_000;
    } else if (this.mode === 'tdm' || this.mode === 'deathmatch') {
      this.phase = 'LIVE';
      this.phaseEndsAt = Date.now() + 300_000;
    } else {
      this.phase = 'WAITING';
      this.phaseEndsAt = Date.now() + 300_000;
    }
  }

  getHumanCount(): number {
    let n = 0;
    for (const p of this.players.values()) {
      if (!p.isBot) n++;
    }
    return n;
  }

  getBotCount(): number {
    let n = 0;
    for (const p of this.players.values()) {
      if (p.isBot) n++;
    }
    return n;
  }

  getMaxPlayers(): number {
    return this.mode === 'deathmatch' ? 12 : 10;
  }

  private getTargetBotFillPopulation(): number {
    if (this.mode === 'practice') return 1 + this.practiceBotCount;
    return this.mode === 'deathmatch' ? 8 : 10;
  }

  evictOneBotForHuman(preferredTeam?: TeamId): string | null {
    const bots = [...this.players.values()].filter((p) => p.isBot);
    if (bots.length === 0) return null;
    // Strongly prefer evicting a bot on the same team as the incoming human (dead bots first, avoid Core carrier)
    bots.sort((a, b) => {
      const score = (p: InternalPlayer) =>
        (preferredTeam && p.team !== preferredTeam ? 100 : 0) +
        (p.alive ? 10 : 0) +
        (p.hasCore ? 20 : 0);
      return score(a) - score(b);
    });
    const victim = bots[0];
    const victimName = victim.name;
    this.removePlayer(victim.id);
    return victimName;
  }

  updateBotSettings(botFill: boolean, botDifficulty: BotDifficulty): void {
    this.botFill = botFill;
    this.botDifficulty = botDifficulty;
    this.syncBots();
  }

  handlePracticeBotCommand(
    action: 'spawn_bots' | 'clear_bots' | 'set_difficulty',
    botDifficulty?: BotDifficulty,
    count?: number
  ): void {
    if (this.mode !== 'practice') return;
    if (botDifficulty) this.botDifficulty = botDifficulty;
    if (action === 'clear_bots') {
      this.practiceBotCount = 0;
    } else if (action === 'spawn_bots') {
      this.practiceBotCount = Math.max(1, Math.min(5, count ?? 4));
    }
    this.syncBots();
  }

  syncBots(): void {
    const humanCount = this.getHumanCount();
    if (humanCount === 0) {
      // Clear bots when all humans leave
      for (const p of [...this.players.values()]) {
        if (p.isBot) {
          this.botController.removeBrain(p.id);
          this.players.delete(p.id);
        }
      }
      return;
    }

    if (this.mode === 'practice') {
      const currentBots = [...this.players.values()].filter((p) => p.isBot);
      while (currentBots.length > this.practiceBotCount) {
        const b = currentBots.pop()!;
        this.removePlayer(b.id);
      }
      while (currentBots.length < this.practiceBotCount) {
        const bot = this.spawnBotPlayer('DEFENDER');
        currentBots.push(bot);
      }
      return;
    }

    if (!this.botFill) {
      for (const p of [...this.players.values()]) {
        if (p.isBot) this.removePlayer(p.id);
      }
      return;
    }

    const targetTotal = this.getTargetBotFillPopulation();
    while (this.players.size > targetTotal) {
      if (!this.evictOneBotForHuman()) break;
    }
    while (this.players.size < targetTotal) {
      if (this.mode === 'deathmatch') {
        this.spawnBotPlayer('NONE');
      } else {
        const atk = [...this.players.values()].filter((p) => p.team === 'ATTACKER').length;
        const def = [...this.players.values()].filter((p) => p.team === 'DEFENDER').length;
        this.spawnBotPlayer(atk <= def ? 'ATTACKER' : 'DEFENDER');
      }
    }
  }

  private spawnBotPlayer(team: TeamId): InternalPlayer {
    const usedNames = new Set([...this.players.values()].map((p) => p.name));
    const baseCallsign =
      BOT_CALLSIGNS.find((c) => !usedNames.has(`${c} [BOT]`)) ?? `Unit-${this.nextBotSeq}`;
    const takenAgents = new Set(
      [...this.players.values()].filter((p) => p.team === team).map((p) => p.agentId)
    );
    const agent = AGENTS.find((a) => !takenAgents.has(a.id)) ?? AGENTS[this.nextBotSeq % AGENTS.length];
    const botId = `bot_${this.nextBotSeq++}`;
    return this.addPlayer({
      id: botId,
      name: `${baseCallsign} [BOT]`,
      agentId: agent.id,
      preferredTeam: team,
      isBot: true,
    });
  }

  private spawnPracticeTargets(): void {
    const spots: Array<{ x: number; y?: number; z: number; range: number; speed: number }> = [
      { x: -6.5, z: 10.5, range: 0, speed: 0 },
      { x: 0, z: 11.5, range: 3.5, speed: 2.0 },
      { x: 6.5, z: 10.5, range: 0, speed: 0 },
      { x: -8.5, z: 6.5, range: 2.2, speed: 2.5 },
      { x: 8.5, z: 6.5, range: 2.2, speed: 2.5 },
      { x: -21, z: 11, range: 3.0, speed: 2.2 },
      { x: 21, z: 11, range: 3.0, speed: 2.2 },
    ];
    this.targetRespawnAt.clear();
    this.targets = spots.map((s, idx) => ({
      id: `target_${idx + 1}`,
      x: s.x,
      y: s.y ?? 0,
      z: s.z,
      baseX: s.x,
      range: s.range,
      strafeSpeed: s.speed,
      hp: 150,
      maxHp: 150,
      alive: true,
    }));
  }

  private pickTeam(preferred?: TeamId): TeamId {
    if (this.mode === 'deathmatch') return 'NONE';
    if (this.mode === 'practice') return 'ATTACKER';
    if (preferred === 'ATTACKER' || preferred === 'DEFENDER') {
      const count = [...this.players.values()].filter((p) => p.team === preferred).length;
      if (count < 5) return preferred;
    }
    const atk = [...this.players.values()].filter((p) => p.team === 'ATTACKER').length;
    const def = [...this.players.values()].filter((p) => p.team === 'DEFENDER').length;
    return atk <= def ? 'ATTACKER' : 'DEFENDER';
  }

  private getSpawnPoint(team: TeamId, index: number): { x: number; y: number; z: number; yaw: number } {
    if (this.mode === 'deathmatch') {
      const list = this.map.spawns.FFA;
      return list[index % list.length];
    }
    if (this.mode === 'practice') {
      return { x: 0, y: 0, z: 18, yaw: 0 };
    }
    const list = team === 'DEFENDER' ? this.map.spawns.DEFENDER : this.map.spawns.ATTACKER;
    return list[index % list.length];
  }

  private initAgentCharges(agentId: string): Record<AbilitySlot, number> {
    const agent = AGENT_BY_ID[agentId] ?? AGENT_BY_ID.kael;
    const charges: Record<AbilitySlot, number> = { Q: 1, E: 1, C: 1, X: 0 };
    const fullStart = this.mode === 'practice' || this.mode === 'tdm' || this.mode === 'custom';
    for (const ab of agent.abilities) {
      if (!ab.isUltimate) {
        charges[ab.slot] = fullStart ? ab.maxCharges : Math.min(1, ab.maxCharges);
      }
    }
    return charges;
  }

  private pickTeamForHuman(preferred?: TeamId): TeamId {
    if (this.mode === 'deathmatch') return 'NONE';
    if (this.mode === 'practice') return 'ATTACKER';
    if (preferred === 'ATTACKER' || preferred === 'DEFENDER') {
      const humanCountOnPref = [...this.players.values()].filter((p) => !p.isBot && p.team === preferred).length;
      if (humanCountOnPref < 5) return preferred;
    }
    const humanAtk = [...this.players.values()].filter((p) => !p.isBot && p.team === 'ATTACKER').length;
    const humanDef = [...this.players.values()].filter((p) => !p.isBot && p.team === 'DEFENDER').length;
    return humanAtk <= humanDef ? 'ATTACKER' : 'DEFENDER';
  }

  addPlayer(opts: {
    id: string;
    name: string;
    agentId: string;
    preferredTeam?: TeamId;
    skinId?: string;
    isBot?: boolean;
  }): InternalPlayer {
    const existing = this.players.get(opts.id);
    if (existing) {
      existing.disconnectedAt = null;
      return existing;
    }

    let team: TeamId;
    if (!opts.isBot) {
      team = this.pickTeamForHuman(opts.preferredTeam);
      const targetCap = this.mode === 'deathmatch' ? 12 : 10;
      const teamCount = [...this.players.values()].filter((p) => p.team === team).length;
      if (
        teamCount >= 5 ||
        this.players.size >= targetCap ||
        (this.botFill && this.players.size >= this.getTargetBotFillPopulation())
      ) {
        const evictedBotName = this.evictOneBotForHuman(team);
        if (evictedBotName) {
          this.pendingNotices.push(`${opts.name} joined — replaced AI bot ${evictedBotName}`);
        }
      }
      const hostPlayer = this.players.get(this.hostId);
      if (!hostPlayer || hostPlayer.isBot) {
        this.hostId = opts.id;
      }
    } else {
      team = this.pickTeam(opts.preferredTeam);
    }

    const agent = AGENT_BY_ID[opts.agentId] ?? AGENT_BY_ID.kael;
    const teamIdx = [...this.players.values()].filter((p) => p.team === team).length;
    let spawn = this.getSpawnPoint(team, teamIdx);
    if (opts.isBot && this.mode === 'practice') {
      const safePt = findNearestWalkablePoint(
        this.mapId,
        -10 + (teamIdx % 5) * 5,
        -3 + (teamIdx % 2) * 8,
        this.abilities,
        false,
        0
      );
      spawn = { x: safePt.x, y: 0, z: safePt.z, yaw: 0 };
    }
    const infiniteMoney =
      this.mode === 'practice' ||
      this.mode === 'deathmatch' ||
      this.mode === 'tdm' ||
      this.mode === 'custom';
    const startWeapon: WeaponId = infiniteMoney ? 'vanguard_ar' : 'kestrel_9';
    const maxArmor = agent.id === 'aegis' ? 75 : 50;
    const now = Date.now();

    const p: InternalPlayer = {
      id: opts.id,
      name: opts.name,
      team,
      agentId: agent.id,
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: spawn.yaw,
      pitch: 0,
      crouching: false,
      sprinting: false,
      alive:
        this.phase === 'WAITING' ||
        this.phase === 'DRAFT' ||
        this.phase === 'BUY' ||
        this.mode === 'practice' ||
        this.mode === 'deathmatch' ||
        this.mode === 'tdm' ||
        this.mode === 'custom',
      hp: 100,
      maxHp: 100,
      armor: infiniteMoney ? maxArmor : 0,
      maxArmor,
      credits: infiniteMoney ? 12000 : 800,
      primaryWeapon: infiniteMoney ? 'vanguard_ar' : null,
      secondaryWeapon: 'kestrel_9',
      activeSlot: infiniteMoney ? 1 : 2,
      ammoInMag: WEAPONS[startWeapon].magSize,
      reserveAmmo: WEAPONS[startWeapon].reserveAmmo,
      primaryAmmoInMag: infiniteMoney ? WEAPONS.vanguard_ar.magSize : 0,
      primaryReserveAmmo: infiniteMoney ? WEAPONS.vanguard_ar.reserveAmmo : 0,
      secondaryAmmoInMag: WEAPONS.kestrel_9.magSize,
      secondaryReserveAmmo: WEAPONS.kestrel_9.reserveAmmo,
      reloading: false,
      kills: 0,
      deaths: 0,
      assists: 0,
      headshots: 0,
      damageDealt: 0,
      ultPoints: this.mode === 'practice' ? 6 : 0,
      ultRequired: 6,
      abilityCharges: this.initAgentCharges(agent.id),
      abilityCooldowns: { Q: 0, E: 0, C: 0, X: 0 },
      flashedUntil: 0,
      revealedUntil: 0,
      overdriveUntil: 0,
      cloakedUntil: 0,
      equippedSkin: opts.skinId || 'standard_matte',
      hasCore: false,
      lockedAgent: false,
      voiceSpeaking: false,
      isBot: Boolean(opts.isBot),
      lastShotAt: 0,
      reloadEndsAt: 0,
      respawnAt: 0,
      lastValidMoveAt: now,
      violationCount: 0,
      disconnectedAt: null,
      roundKills: 0,
      lastDamagedAt: 0,
      lastAbilityCastAt: 0,
      lastImpulseAt: 0,
      lastUltGainAt: now,
      lastArmorRegenAt: now,
      slowedUntil: 0,
      objectiveCaptures: 0,
      recentDamagers: new Map(),
      posHistory: [],
    };

    this.players.set(opts.id, p);

    if (!opts.isBot) {
      this.syncBots();
    }

    return p;
  }

  private startDraft(): void {
    this.phase = 'DRAFT';
    this.phaseEndsAt = Date.now() + 35_000;
    for (const p of this.players.values()) {
      p.lockedAgent = false;
    }
  }

  markDisconnected(playerId: string): void {
    const p = this.players.get(playerId);
    if (p) {
      p.disconnectedAt = Date.now();
      if (this.defusingPlayerId === playerId) this.interruptDefuse();
      if (this.plantingPlayerId === playerId) this.interruptPlant();
      if (this.coreCarrierId === playerId && !this.corePlanted) {
        this.dropCoreAt(p.x, p.y, p.z);
      }
    }
  }

  removePlayer(playerId: string): void {
    const p = this.players.get(playerId);
    if (p && this.coreCarrierId === playerId && !this.corePlanted) {
      this.dropCoreAt(p.x, p.y, p.z);
    }
    if (this.defusingPlayerId === playerId) this.interruptDefuse();
    if (this.plantingPlayerId === playerId) this.interruptPlant();
    if (p?.isBot) this.botController.removeBrain(playerId);
    this.players.delete(playerId);
    this.buyRequests = this.buyRequests.filter((r) => r.requesterId !== playerId);
    if (this.hostId === playerId) {
      const nextConnected = [...this.players.values()].find((x) => !x.isBot && !x.disconnectedAt);
      const nextHuman = nextConnected ?? [...this.players.values()].find((x) => !x.isBot);
      const nextAny = this.players.keys().next().value;
      if (nextHuman) this.hostId = nextHuman.id;
      else if (nextAny) this.hostId = nextAny;
    }
    if (p && !p.isBot) {
      this.syncBots();
    }
  }

  switchTeam(playerId: string, team: TeamId): void {
    if (this.mode === 'deathmatch' || this.mode === 'practice') return;
    if (this.phase !== 'WAITING' && this.phase !== 'DRAFT') return;
    const p = this.players.get(playerId);
    if (!p || (team !== 'ATTACKER' && team !== 'DEFENDER')) return;
    const count = [...this.players.values()].filter((x) => x.team === team).length;
    if (count >= 5) return;
    p.team = team;
    const spawn = this.getSpawnPoint(team, count);
    p.x = spawn.x;
    p.y = spawn.y;
    p.z = spawn.z;
    p.yaw = spawn.yaw;
  }

  selectAgent(playerId: string, agentId: string): void {
    const p = this.players.get(playerId);
    const agent = AGENT_BY_ID[agentId];
    if (!p || !agent) return;
    if (this.phase === 'DRAFT' && p.lockedAgent) return;
    p.agentId = agent.id;
    p.maxArmor = agent.id === 'aegis' ? 75 : 50;
    if (this.mode === 'practice' || this.mode === 'tdm' || this.mode === 'custom') {
      p.armor = p.maxArmor;
    } else {
      p.armor = Math.min(p.armor, p.maxArmor);
    }
    p.abilityCharges = this.initAgentCharges(agent.id);
    p.abilityCooldowns = { Q: 0, E: 0, C: 0, X: 0 };
  }

  lockAgent(playerId: string, agentId: string): boolean {
    const p = this.players.get(playerId);
    const agent = AGENT_BY_ID[agentId];
    if (!p || !agent) return false;
    if (this.phase !== 'DRAFT' && this.phase !== 'WAITING') return false;

    // Enforce unique agent per team
    const takenByTeammate = [...this.players.values()].some(
      (other) => other.id !== p.id && other.team === p.team && other.lockedAgent && other.agentId === agent.id
    );
    if (takenByTeammate) return false;

    p.agentId = agent.id;
    p.lockedAgent = true;
    p.maxArmor = agent.id === 'aegis' ? 75 : 50;
    p.abilityCharges = this.initAgentCharges(agent.id);

    // If all players have locked in, start Round 1 immediately
    const allLocked = this.players.size > 0 && [...this.players.values()].every((x) => x.lockedAgent);
    if (allLocked && this.phase === 'DRAFT') {
      this.startRound(1);
    }
    return true;
  }

  private finalizeDraftAgents(): void {
    for (const p of this.players.values()) {
      if (p.lockedAgent) continue;
      const taken = new Set(
        [...this.players.values()]
          .filter((o) => o.id !== p.id && o.team === p.team && o.lockedAgent)
          .map((o) => o.agentId)
      );
      if (taken.has(p.agentId)) {
        const free = AGENTS.find((a) => !taken.has(a.id));
        if (free) p.agentId = free.id;
      }
      p.lockedAgent = true;
      p.maxArmor = p.agentId === 'aegis' ? 75 : 50;
      p.abilityCharges = this.initAgentCharges(p.agentId);
    }
  }

  startMatchNow(requesterId: string): void {
    if (this.hostId !== requesterId || this.phase !== 'WAITING') return;
    if (this.mode === 'custom') {
      this.scoreAttacker = 0;
      this.scoreDefender = 0;
      this.winnerTeam = null;
      this.overtimeRound = false;
      this.surrenderVote = null;
      this.abilities = [];
      this.killFeed = [];
      this.phase = 'LIVE';
      this.phaseEndsAt = Date.now() + 300_000;
      let atkIdx = 0;
      let defIdx = 0;
      for (const p of this.players.values()) {
        const idx = p.team === 'ATTACKER' ? atkIdx++ : defIdx++;
        const spawn = this.getSpawnPoint(p.team, idx);
        p.x = spawn.x;
        p.y = spawn.y;
        p.z = spawn.z;
        p.vx = 0;
        p.vy = 0;
        p.vz = 0;
        p.yaw = spawn.yaw;
        p.pitch = 0;
        p.alive = true;
        p.hp = 100;
        p.maxArmor = p.agentId === 'aegis' ? 75 : 50;
        p.armor = p.maxArmor;
        p.credits = 12000;
        p.kills = 0;
        p.deaths = 0;
        p.assists = 0;
        p.headshots = 0;
        p.damageDealt = 0;
        p.objectiveCaptures = 0;
        p.recentDamagers.clear();
        p.ultPoints = 0;
        p.abilityCharges = this.initAgentCharges(p.agentId);
        p.abilityCooldowns = { Q: 0, E: 0, C: 0, X: 0 };
        p.flashedUntil = 0;
        p.revealedUntil = 0;
        p.overdriveUntil = 0;
        p.cloakedUntil = 0;
        p.slowedUntil = 0;
        p.lastImpulseAt = 0;
        p.reloading = false;
        p.reloadEndsAt = 0;
        if (!p.primaryWeapon) p.primaryWeapon = 'vanguard_ar';
        const pw = WEAPONS[p.primaryWeapon];
        p.primaryAmmoInMag = pw.magSize;
        p.primaryReserveAmmo = pw.reserveAmmo;
        const sw = WEAPONS[p.secondaryWeapon];
        p.secondaryAmmoInMag = sw.magSize;
        p.secondaryReserveAmmo = sw.reserveAmmo;
        p.activeSlot = 1;
        this.loadSlotAmmoFromFields(p);
      }
      this.pendingNotices.push('Syndicate Skirmish (Custom TDM) launched! First squad to 40 eliminations wins.');
      return;
    }
    if (this.mode === 'competitive' || this.mode === 'unrated') {
      this.scoreAttacker = 0;
      this.scoreDefender = 0;
      this.winnerTeam = null;
      this.overtimeRound = false;
      this.surrenderVote = null;
      this.startDraft();
    }
  }

  private startRound(roundNum: number): void {
    this.roundNumber = roundNum;
    this.phase = 'BUY';
    this.phaseEndsAt = Date.now() + 14_000;
    this.corePlanted = false;
    this.coreSite = null;
    this.corePos = null;
    this.coreCarrierId = null;
    this.coreDroppedPos = null;
    this.coreDetonateAt = 0;
    this.plantProgress = 0;
    this.plantingPlayerId = null;
    this.defuseProgress = 0;
    this.defuseHalfSaved = false;
    this.defusingPlayerId = null;
    this.abilities = [];
    this.droppedWeapons = [];
    this.dropGraceById.clear();
    this.lastTurretFireAt.clear();
    this.buyRequests = [];
    this.combatLog = [];

    // Halftime side swap in 5v5 modes
    const halfRound = Math.floor(this.maxRounds / 2) + 1;
    const swapSides =
      (this.mode === 'competitive' || this.mode === 'unrated' || this.mode === 'custom') && roundNum === halfRound;
    const enterOt = this.mode === 'competitive' && roundNum > this.maxRounds;

    let atkIdx = 0;
    let defIdx = 0;
    const attackers: InternalPlayer[] = [];
    for (const p of this.players.values()) {
      if (swapSides) {
        p.team = p.team === 'ATTACKER' ? 'DEFENDER' : 'ATTACKER';
        p.credits = 800;
        p.primaryWeapon = null;
        p.primaryAmmoInMag = 0;
        p.primaryReserveAmmo = 0;
        p.secondaryWeapon = 'kestrel_9';
        p.activeSlot = 2;
        p.armor = 0;
      }
      if (enterOt) {
        p.credits = 5000;
      }
      const idx = p.team === 'ATTACKER' ? atkIdx++ : defIdx++;
      const spawn = this.getSpawnPoint(p.team, idx);
      p.x = spawn.x;
      p.y = spawn.y;
      p.z = spawn.z;
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      p.yaw = spawn.yaw;
      p.pitch = 0;
      p.alive = true;
      p.hp = 100;
      p.reloading = false;
      p.reloadEndsAt = 0;
      p.flashedUntil = 0;
      p.revealedUntil = 0;
      p.overdriveUntil = 0;
      p.cloakedUntil = 0;
      p.slowedUntil = 0;
      p.lastImpulseAt = 0;
      p.hasCore = false;
      p.roundKills = 0;
      p.recentDamagers.clear();
      if (roundNum === 1) {
        p.objectiveCaptures = 0;
      }
      p.posHistory = [];
      p.abilityCooldowns = { Q: 0, E: 0, C: 0, X: 0 };
      p.abilityCharges.E = Math.max(1, p.abilityCharges.E);

      if (p.primaryWeapon) {
        const pw = WEAPONS[p.primaryWeapon];
        p.primaryAmmoInMag = pw.magSize;
        p.primaryReserveAmmo = pw.reserveAmmo;
      } else {
        p.primaryAmmoInMag = 0;
        p.primaryReserveAmmo = 0;
      }
      const sw = WEAPONS[p.secondaryWeapon];
      p.secondaryAmmoInMag = sw.magSize;
      p.secondaryReserveAmmo = sw.reserveAmmo;
      this.loadSlotAmmoFromFields(p);

      if (p.team === 'ATTACKER') attackers.push(p);
    }

    if (attackers.length > 0) {
      const carrier = attackers[(roundNum - 1) % attackers.length];
      carrier.hasCore = true;
      this.coreCarrierId = carrier.id;
    }

    if (swapSides) {
      const tmp = this.scoreAttacker;
      this.scoreAttacker = this.scoreDefender;
      this.scoreDefender = tmp;
    }

    this.atkAliveStart = [...this.players.values()].filter((p) => p.team === 'ATTACKER' && p.alive).length;
    this.defAliveStart = [...this.players.values()].filter((p) => p.team === 'DEFENDER' && p.alive).length;
    this.botController.resetRoundDecisions(roundNum, Date.now());
  }

  private syncSlotAmmoToFields(p: InternalPlayer): void {
    if (p.activeSlot === 1 && p.primaryWeapon) {
      p.primaryAmmoInMag = p.ammoInMag;
      p.primaryReserveAmmo = p.reserveAmmo;
    } else if (p.activeSlot === 2) {
      p.secondaryAmmoInMag = p.ammoInMag;
      p.secondaryReserveAmmo = p.reserveAmmo;
    }
  }

  private loadSlotAmmoFromFields(p: InternalPlayer): void {
    if (p.activeSlot === 1 && p.primaryWeapon) {
      p.ammoInMag = p.primaryAmmoInMag;
      p.reserveAmmo = p.primaryReserveAmmo;
    } else if (p.activeSlot === 3) {
      p.ammoInMag = 0;
      p.reserveAmmo = 0;
    } else {
      p.activeSlot = p.activeSlot === 1 ? 2 : p.activeSlot;
      p.ammoInMag = p.secondaryAmmoInMag;
      p.reserveAmmo = p.secondaryReserveAmmo;
    }
  }

  getActiveWeaponId(p: PlayerNetState): WeaponId {
    if (p.activeSlot === 1 && p.primaryWeapon) return p.primaryWeapon;
    if (p.activeSlot === 3) return 'tactical_knife';
    return p.secondaryWeapon;
  }

  handlePlayerInput(
    playerId: string,
    input: {
      x: number;
      y: number;
      z: number;
      vx: number;
      vy: number;
      vz: number;
      yaw: number;
      pitch: number;
      crouching: boolean;
      sprinting: boolean;
      activeSlot: 1 | 2 | 3;
    }
  ): void {
    const p = this.players.get(playerId);
    if (!p || !p.alive) return;
    if (this.phase === 'DRAFT') return;

    const now = Date.now();
    const dt = Math.max(0.016, Math.min(0.3, (now - p.lastValidMoveAt) / 1000));
    p.lastValidMoveAt = now;

    // Anti-speedhack / anti-teleport validation (accounts for agent passives)
    const dx = input.x - p.x;
    const dz = input.z - p.z;
    const horizDist = Math.hypot(dx, dz);
    const inUmbraSmoke =
      p.agentId === 'umbra' &&
      this.abilities.some((ab) => ab.effectType === 'smoke' && Math.hypot(p.x - ab.x, p.z - ab.z) <= ab.radius);
    const passiveSpeedMult = p.agentId === 'kael' ? 1.1 : inUmbraSmoke ? 1.2 : 1.0;
    const maxAllowedSpeed = (p.overdriveUntil > now ? 16.5 : 13.0) * passiveSpeedMult;
    const maxStep = maxAllowedSpeed * dt + 1.8;
    const impulseGrace = now - p.lastImpulseAt < 450;

    let nextX = input.x;
    let nextZ = input.z;
    if (horizDist > maxStep && !impulseGrace) {
      p.violationCount++;
      const ratio = maxStep / horizDist;
      nextX = p.x + dx * ratio;
      nextZ = p.z + dz * ratio;
    } else if (impulseGrace && horizDist > 9.5) {
      const ratio = 9.5 / horizDist;
      nextX = p.x + dx * ratio;
      nextZ = p.z + dz * ratio;
    }

    // Enforce Buy-Phase energy barriers authoritatively
    if (this.phase === 'BUY' && this.map.buyBarriers.length > 0) {
      const checkPos = { x: nextX, y: Math.max(0, input.y), z: nextZ };
      const checkVel = { x: 0, y: 0, z: 0 };
      resolvePlayerPhysics(checkPos, checkVel, 0.016, this.map, input.crouching, this.abilities, true);
      nextX = checkPos.x;
      nextZ = checkPos.z;
    }

    p.x = Math.max(this.map.bounds.minX + 0.42, Math.min(this.map.bounds.maxX - 0.42, nextX));
    p.z = Math.max(this.map.bounds.minZ + 0.42, Math.min(this.map.bounds.maxZ - 0.42, nextZ));
    p.y = Math.max(0, Math.min(12, input.y));
    p.vx = Math.max(-20, Math.min(20, input.vx));
    p.vy = Math.max(-30, Math.min(30, input.vy));
    p.vz = Math.max(-20, Math.min(20, input.vz));
    p.yaw = input.yaw;
    p.pitch = Math.max(-1.55, Math.min(1.55, input.pitch));
    p.crouching = input.crouching;
    p.sprinting = input.sprinting;

    if (input.activeSlot !== p.activeSlot) {
      this.syncSlotAmmoToFields(p);
      if (input.activeSlot === 1 && !p.primaryWeapon) {
        p.activeSlot = 2;
      } else {
        p.activeSlot = input.activeSlot;
      }
      p.reloading = false;
      p.reloadEndsAt = 0;
      this.loadSlotAmmoFromFields(p);
    }

    // Store position snapshot for lag compensation
    p.posHistory.push({ ts: now, x: p.x, y: p.y, z: p.z, crouching: p.crouching });
    while (p.posHistory.length > 0 && now - p.posHistory[0].ts > 550) {
      p.posHistory.shift();
    }
  }

  private getRewoundPlayer(target: InternalPlayer, targetTs: number): { x: number; y: number; z: number; crouching: boolean } {
    if (target.posHistory.length === 0) return target;
    let best = target.posHistory[target.posHistory.length - 1];
    let bestDiff = Math.abs(best.ts - targetTs);
    for (let i = target.posHistory.length - 1; i >= 0; i--) {
      const sample = target.posHistory[i];
      const diff = Math.abs(sample.ts - targetTs);
      if (diff < bestDiff) {
        best = sample;
        bestDiff = diff;
      }
    }
    return best;
  }

  handleBuy(
    playerId: string,
    payload: { itemType: 'weapon' | 'armor_light' | 'armor_heavy' | 'ability'; weaponId?: WeaponId; abilitySlot?: AbilitySlot }
  ): void {
    const p = this.players.get(playerId);
    if (!p || !p.alive) return;
    const canBuy =
      this.phase === 'BUY' ||
      this.phase === 'WAITING' ||
      this.mode === 'practice' ||
      this.mode === 'deathmatch' ||
      this.mode === 'tdm' ||
      this.mode === 'custom';
    if (!canBuy) return;

    if (payload.itemType === 'armor_light') {
      if (p.credits >= 400 && p.armor < 25) {
        p.credits -= 400;
        p.armor = 25;
      }
      return;
    }

    if (payload.itemType === 'armor_heavy') {
      if (p.credits >= 1000 && p.armor < p.maxArmor) {
        p.credits -= 1000;
        p.armor = p.maxArmor;
      }
      return;
    }

    if (payload.itemType === 'ability' && payload.abilitySlot) {
      const agent = AGENT_BY_ID[p.agentId];
      const spec = agent?.abilities.find((a) => a.slot === payload.abilitySlot);
      if (!spec || spec.isUltimate) return;
      if (p.abilityCharges[spec.slot] < spec.maxCharges && p.credits >= spec.cost) {
        p.credits -= spec.cost;
        p.abilityCharges[spec.slot] += 1;
      }
      return;
    }

    if (payload.itemType === 'weapon' && payload.weaponId) {
      const w = WEAPONS[payload.weaponId];
      if (!w || w.id === 'tactical_knife') return;
      if (p.credits < w.cost) return;
      p.credits -= w.cost;
      this.syncSlotAmmoToFields(p);
      if (w.slot === 1) {
        if (p.primaryWeapon && p.primaryWeapon !== w.id) {
          const oldW = WEAPONS[p.primaryWeapon];
          this.spawnDroppedWeapon(
            p.primaryWeapon,
            Math.min(oldW.magSize, p.primaryAmmoInMag),
            p.primaryReserveAmmo,
            p.equippedSkin,
            p.x,
            p.y,
            p.z,
            p.yaw
          );
        }
        p.primaryWeapon = w.id;
        p.primaryAmmoInMag = w.magSize;
        p.primaryReserveAmmo = w.reserveAmmo;
        p.activeSlot = 1;
      } else if (w.slot === 2) {
        p.secondaryWeapon = w.id;
        p.secondaryAmmoInMag = w.magSize;
        p.secondaryReserveAmmo = w.reserveAmmo;
        p.activeSlot = 2;
      }
      p.reloading = false;
      p.reloadEndsAt = 0;
      this.loadSlotAmmoFromFields(p);
    }
  }

  private spawnDroppedWeapon(
    weaponId: WeaponId,
    ammoInMag: number,
    reserveAmmo: number,
    skinId: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
    dropperId?: string
  ): void {
    const dropX = Math.max(this.map.bounds.minX + 1, Math.min(this.map.bounds.maxX - 1, x - Math.sin(yaw) * 1.8));
    const dropZ = Math.max(this.map.bounds.minZ + 1, Math.min(this.map.bounds.maxZ - 1, z - Math.cos(yaw) * 1.8));
    const id = `drop_${this.nextDropSeq++}`;
    this.droppedWeapons.push({
      id,
      weaponId,
      ammoInMag,
      reserveAmmo,
      skinId,
      x: dropX,
      y,
      z: dropZ,
    });
    if (dropperId) {
      this.dropGraceById.set(id, { playerId: dropperId, until: Date.now() + 1500 });
    }
    if (this.droppedWeapons.length > 20) {
      const removed = this.droppedWeapons.shift();
      if (removed) this.dropGraceById.delete(removed.id);
    }
  }

  handleDropWeapon(playerId: string): void {
    const p = this.players.get(playerId);
    if (!p || !p.alive || this.phase === 'DRAFT') return;
    if (p.primaryWeapon && p.activeSlot === 1) {
      this.syncSlotAmmoToFields(p);
      const w = WEAPONS[p.primaryWeapon];
      this.spawnDroppedWeapon(
        p.primaryWeapon,
        Math.min(w.magSize, p.primaryAmmoInMag),
        p.primaryReserveAmmo,
        p.equippedSkin,
        p.x,
        p.y,
        p.z,
        p.yaw,
        p.id
      );
      p.primaryWeapon = null;
      p.primaryAmmoInMag = 0;
      p.primaryReserveAmmo = 0;
      p.activeSlot = 2;
      p.reloading = false;
      p.reloadEndsAt = 0;
      this.loadSlotAmmoFromFields(p);
    }
  }

  handlePickupWeapon(playerId: string, dropId: string): void {
    const p = this.players.get(playerId);
    if (!p || !p.alive || this.phase === 'DRAFT') return;
    const idx = this.droppedWeapons.findIndex((d) => d.id === dropId);
    if (idx === -1) return;
    const drop = this.droppedWeapons[idx];
    if (Math.hypot(p.x - drop.x, p.z - drop.z) > 2.8) return;

    this.droppedWeapons.splice(idx, 1);
    this.dropGraceById.delete(drop.id);
    const w = WEAPONS[drop.weaponId];
    if (!w) return;
    this.syncSlotAmmoToFields(p);
    if (w.slot === 1) {
      if (p.primaryWeapon) {
        this.spawnDroppedWeapon(
          p.primaryWeapon,
          p.primaryAmmoInMag,
          p.primaryReserveAmmo,
          p.equippedSkin,
          p.x,
          p.y,
          p.z,
          p.yaw,
          p.id
        );
      }
      p.primaryWeapon = w.id;
      p.primaryAmmoInMag = drop.ammoInMag;
      p.primaryReserveAmmo = drop.reserveAmmo;
      p.activeSlot = 1;
      p.reloading = false;
      p.reloadEndsAt = 0;
      this.loadSlotAmmoFromFields(p);
    } else if (w.slot === 2) {
      p.secondaryWeapon = w.id;
      p.secondaryAmmoInMag = drop.ammoInMag;
      p.secondaryReserveAmmo = drop.reserveAmmo;
      p.activeSlot = 2;
      p.reloading = false;
      p.reloadEndsAt = 0;
      this.loadSlotAmmoFromFields(p);
    }
  }

  handleRequestBuy(playerId: string, weaponId: WeaponId): void {
    const p = this.players.get(playerId);
    if (!p || !p.alive) return;
    if (this.phase !== 'BUY' && this.phase !== 'WAITING') return;
    const w = WEAPONS[weaponId];
    if (!w || w.cost <= 0 || w.id === 'tactical_knife') return;
    this.buyRequests = this.buyRequests.filter((r) => r.requesterId !== playerId);
    this.buyRequests.push({
      requesterId: p.id,
      requesterName: p.name,
      team: p.team,
      weaponId: w.id,
      cost: w.cost,
    });
  }

  handleFulfillBuy(donorId: string, requesterId: string): void {
    const donor = this.players.get(donorId);
    const reqIdx = this.buyRequests.findIndex((r) => r.requesterId === requesterId);
    if (!donor || reqIdx === -1) return;
    const req = this.buyRequests[reqIdx];
    const target = this.players.get(requesterId);
    if (!target || !target.alive || donor.team !== target.team || donor.credits < req.cost) return;

    const w = WEAPONS[req.weaponId];
    if (!w) return;
    donor.credits -= req.cost;
    this.buyRequests.splice(reqIdx, 1);

    this.syncSlotAmmoToFields(target);
    if (w.slot === 1) {
      if (target.primaryWeapon) {
        this.spawnDroppedWeapon(
          target.primaryWeapon,
          target.primaryAmmoInMag,
          target.primaryReserveAmmo,
          target.equippedSkin,
          target.x,
          target.y,
          target.z,
          target.yaw
        );
      }
      target.primaryWeapon = w.id;
      target.primaryAmmoInMag = w.magSize;
      target.primaryReserveAmmo = w.reserveAmmo;
      target.activeSlot = 1;
    } else {
      target.secondaryWeapon = w.id;
      target.secondaryAmmoInMag = w.magSize;
      target.secondaryReserveAmmo = w.reserveAmmo;
      target.activeSlot = 2;
    }
    target.reloading = false;
    target.reloadEndsAt = 0;
    this.loadSlotAmmoFromFields(target);
  }

  handlePing(playerId: string, payload: { kind: TacticalPing['kind']; x: number; y: number; z: number }): void {
    const p = this.players.get(playerId);
    if (!p) return;
    const now = Date.now();
    this.pings = this.pings.filter((pg) => pg.expiresAt > now);
    this.pings.push({
      id: `pg_${this.nextPingSeq++}`,
      senderId: p.id,
      senderName: p.name,
      team: p.team,
      kind: payload.kind,
      x: payload.x,
      y: payload.y,
      z: payload.z,
      expiresAt: now + 4500,
    });
    if (this.pings.length > 8) this.pings.shift();
  }

  handleSurrenderVote(playerId: string, vote: 'start' | 'yes' | 'no'): void {
    const p = this.players.get(playerId);
    if (!p || (this.mode !== 'competitive' && this.mode !== 'unrated')) return;
    if (this.phase === 'MATCH_END' || this.phase === 'WAITING' || this.phase === 'DRAFT') return;
    const now = Date.now();

    if (vote === 'start') {
      if (this.surrenderVote && this.surrenderVote.endsAt > now) return;
      this.surrenderVote = {
        team: p.team,
        yesIds: [p.id],
        noIds: [],
        endsAt: now + 20_000,
      };
    } else if (this.surrenderVote && this.surrenderVote.team === p.team) {
      this.surrenderVote.yesIds = this.surrenderVote.yesIds.filter((id) => id !== p.id);
      this.surrenderVote.noIds = this.surrenderVote.noIds.filter((id) => id !== p.id);
      if (vote === 'yes') this.surrenderVote.yesIds.push(p.id);
      else this.surrenderVote.noIds.push(p.id);
    }

    if (this.surrenderVote) {
      const teammates = [...this.players.values()].filter((x) => x.team === this.surrenderVote!.team && !x.disconnectedAt);
      if (teammates.length > 0 && this.surrenderVote.yesIds.length >= teammates.length) {
        const enemy: TeamId = this.surrenderVote.team === 'ATTACKER' ? 'DEFENDER' : 'ATTACKER';
        this.computeMvp();
        this.phase = 'MATCH_END';
        this.winnerTeam = enemy;
        this.lastRoundReason = `${this.surrenderVote.team === 'ATTACKER' ? 'Attackers' : 'Defenders'} surrendered`;
        this.phaseEndsAt = now + 20_000;
        this.surrenderVote = null;
      } else if (this.surrenderVote.noIds.length > 0) {
        this.surrenderVote = null;
      }
    }
  }

  handleReload(playerId: string): void {
    const p = this.players.get(playerId);
    if (!p || !p.alive || p.reloading) return;
    const w = WEAPONS[this.getActiveWeaponId(p)];
    if (w.magSize === 0 || p.ammoInMag >= w.magSize || p.reserveAmmo <= 0) return;
    p.reloading = true;
    const reloadMult = p.agentId === 'valkyrie' ? 0.75 : 1.0;
    p.reloadEndsAt = Date.now() + w.reloadSeconds * 1000 * reloadMult;
  }

  handleFire(
    playerId: string,
    payload: {
      originX: number;
      originY: number;
      originZ: number;
      dirX: number;
      dirY: number;
      dirZ: number;
      ads: boolean;
      clientTime: number;
    }
  ): FireEventResult | null {
    const shooter = this.players.get(playerId);
    if (!shooter || !shooter.alive) return null;
    if (this.phase === 'DRAFT' || this.phase === 'BUY' || this.phase === 'POST_ROUND' || this.phase === 'MATCH_END') return null;
    if (this.mode === 'custom' && this.phase === 'WAITING') return null;

    const now = Date.now();
    const weapon = WEAPONS[this.getActiveWeaponId(shooter)];
    const fireRateMult = shooter.overdriveUntil > now ? 1.25 : 1.0;
    const minIntervalMs = (1000 / (weapon.fireRateRps * fireRateMult)) * 0.85;

    if (now - shooter.lastShotAt < minIntervalMs) return null;

    if (weapon.magSize > 0) {
      if (shooter.reloading || shooter.ammoInMag <= 0) return null;
      shooter.ammoInMag -= 1;
      this.syncSlotAmmoToFields(shooter);
    }
    shooter.lastShotAt = now;
    // Firing breaks Nyx's Phase Shroud stealth cloak
    if (shooter.cloakedUntil > now) {
      shooter.cloakedUntil = 0;
    }

    const eyeY = shooter.y + (shooter.crouching ? PLAYER_EYE_CROUCH : PLAYER_EYE_STAND);
    const origin = {
      x: Math.abs(payload.originX - shooter.x) < 1.2 ? payload.originX : shooter.x,
      y: Math.abs(payload.originY - eyeY) < 1.2 ? payload.originY : eyeY,
      z: Math.abs(payload.originZ - shooter.z) < 1.2 ? payload.originZ : shooter.z,
    };

    const dirLen = Math.hypot(payload.dirX, payload.dirY, payload.dirZ) || 1;
    const baseDir = {
      x: payload.dirX / dirLen,
      y: payload.dirY / dirLen,
      z: payload.dirZ / dirLen,
    };

    const rewindTs = Math.max(now - 150, Math.min(now, payload.clientTime || now));

    const hitsOut: FireEventResult['broadcastShot']['hits'] = [];
    const hitConfirms: FireEventResult['hitConfirms'] = [];
    const damageAlerts: FireEventResult['damageAlerts'] = [];

    this.botController.onWeaponFired(
      shooter.id,
      shooter.team,
      this.mode,
      origin.x,
      origin.y,
      origin.z,
      baseDir.x,
      baseDir.y,
      baseDir.z,
      weapon.rangeMeters,
      this.players.values(),
      now
    );

    for (let pellet = 0; pellet < weapon.pellets; pellet++) {
      const spreadAngle =
        weapon.pellets > 1
          ? weapon.baseSpread * (payload.ads ? weapon.adsSpreadMultiplier : 1)
          : 0;
      const sx = baseDir.x + (Math.random() - 0.5) * spreadAngle;
      const sy = baseDir.y + (Math.random() - 0.5) * spreadAngle;
      const sz = baseDir.z + (Math.random() - 0.5) * spreadAngle;
      const sLen = Math.hypot(sx, sy, sz) || 1;
      const dir = { x: sx / sLen, y: sy / sLen, z: sz / sLen };

      const penResult = raycastWorldPenetration(origin, dir, weapon.rangeMeters, this.map, this.abilities, false);
      const maxSolidDist = penResult.solidHit ? penResult.solidHit.distance : weapon.rangeMeters;

      // Record penetrable wall hit decal points
      for (const ph of penResult.penetrableHits) {
        hitsOut.push({
          point: [ph.point.x, ph.point.y, ph.point.z],
          surfaceHit: true,
        });
      }

      let bestPlayer: InternalPlayer | null = null;
      let bestPlayerHit: ReturnType<typeof raycastPlayerHitbox> = null;
      let bestPenMult = 1;

      for (const target of this.players.values()) {
        if (target.id === shooter.id || !target.alive) continue;
        if (this.mode !== 'deathmatch' && shooter.team === target.team) continue;

        const rewound = this.getRewoundPlayer(target, rewindTs);
        const hit = raycastPlayerHitbox(origin, dir, maxSolidDist, rewound);
        if (hit) {
          const mult = penResult.getMultiplierAtDistance(hit.distance, weapon.wallPenetration);
          if (mult > 0 && (!bestPlayerHit || hit.distance < bestPlayerHit.distance)) {
            bestPlayer = target;
            bestPlayerHit = hit;
            bestPenMult = mult;
          }
        }
      }

      let bestTarget: PracticeTargetState | null = null;
      let bestTargetHit: ReturnType<typeof raycastPlayerHitbox> = null;
      let bestTargetPenMult = 1;
      if (this.mode === 'practice') {
        for (const t of this.targets) {
          if (!t.alive) continue;
          const hit = raycastSphereTarget(origin, dir, maxSolidDist, t.x, t.y, t.z);
          if (hit) {
            const mult = penResult.getMultiplierAtDistance(hit.distance, weapon.wallPenetration);
            if (mult > 0 && (!bestTargetHit || hit.distance < bestTargetHit.distance)) {
              bestTarget = t;
              bestTargetHit = hit;
              bestTargetPenMult = mult;
            }
          }
        }
      }

      let bestTurret: ActiveAbilityObject | null = null;
      let bestTurretDist = maxSolidDist;
      for (const ab of this.abilities) {
        if (ab.effectType !== 'turret' || ab.hp <= 0 || ab.ownerId === shooter.id) continue;
        if (this.mode !== 'deathmatch' && ab.team === shooter.team) continue;
        const turretBox = {
          id: ab.id,
          minX: ab.x - 0.42,
          minY: ab.y,
          minZ: ab.z - 0.42,
          maxX: ab.x + 0.42,
          maxY: ab.y + 1.15,
          maxZ: ab.z + 0.42,
          material: 'metal' as const,
        };
        const tHit = rayIntersectsAABB(origin, dir, turretBox, bestTurretDist);
        if (tHit !== null && tHit < bestTurretDist) {
          const mult = penResult.getMultiplierAtDistance(tHit, weapon.wallPenetration);
          if (mult > 0) {
            bestTurret = ab;
            bestTurretDist = tHit;
          }
        }
      }

      if (
        bestPlayer &&
        bestPlayerHit &&
        (!bestTargetHit || bestPlayerHit.distance <= bestTargetHit.distance) &&
        (!bestTurret || bestPlayerHit.distance <= bestTurretDist)
      ) {
        const isHead = bestPlayerHit.zone === 'head';
        let dmg =
          bestPlayerHit.zone === 'head'
            ? weapon.damageHead
            : bestPlayerHit.zone === 'leg'
              ? weapon.damageLeg
              : weapon.damageBody;
        if (bestPlayerHit.distance > weapon.falloffStartMeters) {
          dmg = Math.round(dmg * weapon.falloffMultiplier);
        }
        dmg = Math.max(1, Math.round(dmg * bestPenMult));

        const killed = this.applyDamage(bestPlayer, shooter, dmg, weapon.id, isHead, bestPlayerHit.zone);
        hitsOut.push({
          point: [bestPlayerHit.point.x, bestPlayerHit.point.y, bestPlayerHit.point.z],
          hitPlayerId: bestPlayer.id,
          headshot: isHead,
        });
        hitConfirms.push({
          shooterId: shooter.id,
          targetId: bestPlayer.id,
          damage: dmg,
          headshot: isHead,
          killed,
        });
        damageAlerts.push({
          victimId: bestPlayer.id,
          attackerId: shooter.id,
          damage: dmg,
          dirX: origin.x - bestPlayer.x,
          dirZ: origin.z - bestPlayer.z,
        });
      } else if (bestTarget && bestTargetHit && (!bestTurret || bestTargetHit.distance <= bestTurretDist)) {
        const isHead = bestTargetHit.zone === 'head';
        const dmg = Math.max(1, Math.round((isHead ? weapon.damageHead : weapon.damageBody) * bestTargetPenMult));
        shooter.damageDealt += dmg;
        bestTarget.hp = Math.max(0, bestTarget.hp - dmg);
        const killed = bestTarget.hp <= 0;
        if (killed) {
          bestTarget.alive = false;
          shooter.kills += 1;
          shooter.ultPoints = Math.min(shooter.ultRequired, shooter.ultPoints + 1);
          if (isHead) shooter.headshots += 1;
          this.targetRespawnAt.set(bestTarget.id, now + 2200);
        }
        hitsOut.push({
          point: [bestTargetHit.point.x, bestTargetHit.point.y, bestTargetHit.point.z],
          targetId: bestTarget.id,
          headshot: isHead,
        });
        hitConfirms.push({
          shooterId: shooter.id,
          targetId: bestTarget.id,
          damage: dmg,
          headshot: isHead,
          killed,
        });
      } else if (bestTurret) {
        const dmg = Math.max(1, weapon.damageBody);
        bestTurret.hp = Math.max(0, bestTurret.hp - dmg);
        const killed = bestTurret.hp <= 0;
        shooter.damageDealt += dmg;
        hitsOut.push({
          point: [
            origin.x + dir.x * bestTurretDist,
            origin.y + dir.y * bestTurretDist,
            origin.z + dir.z * bestTurretDist,
          ],
          surfaceHit: true,
        });
        hitConfirms.push({
          shooterId: shooter.id,
          targetId: bestTurret.id,
          damage: dmg,
          headshot: false,
          killed,
        });
      } else if (penResult.solidHit) {
        if (penResult.solidHit.colliderId.startsWith('wall_')) {
          const abId = penResult.solidHit.colliderId.slice(5);
          const ab = this.abilities.find((a) => a.id === abId);
          if (ab) ab.hp = Math.max(0, ab.hp - weapon.damageBody);
        }
        hitsOut.push({
          point: [penResult.solidHit.point.x, penResult.solidHit.point.y, penResult.solidHit.point.z],
          surfaceHit: penResult.solidHit.colliderId !== 'floor' || penResult.solidHit.point.y <= 0.05,
        });
      } else {
        hitsOut.push({
          point: [
            origin.x + dir.x * weapon.rangeMeters,
            origin.y + dir.y * weapon.rangeMeters,
            origin.z + dir.z * weapon.rangeMeters,
          ],
        });
      }
    }

    const result: FireEventResult = {
      broadcastShot: {
        shooterId: shooter.id,
        weaponId: weapon.id,
        origin: [origin.x, origin.y, origin.z],
        hits: hitsOut,
      },
      hitConfirms,
      damageAlerts,
    };
    if (shooter.isBot) {
      this.pendingFireEvents.push(result);
    }
    return result;
  }

  private recordCombatLog(
    attacker: InternalPlayer,
    victim: InternalPlayer,
    damage: number,
    weaponId: WeaponId | 'ability' | 'core',
    zone: 'head' | 'body' | 'leg'
  ): void {
    let entry = this.combatLog.find((c) => c.attackerId === attacker.id && c.victimId === victim.id);
    if (!entry) {
      entry = {
        attackerId: attacker.id,
        attackerName: attacker.name,
        victimId: victim.id,
        victimName: victim.name,
        damage: 0,
        hitsHead: 0,
        hitsBody: 0,
        hitsLeg: 0,
        weaponId,
      };
      this.combatLog.push(entry);
    }
    entry.damage += damage;
    entry.weaponId = weaponId;
    if (zone === 'head') entry.hitsHead += 1;
    else if (zone === 'leg') entry.hitsLeg += 1;
    else entry.hitsBody += 1;
  }

  private dropCoreAt(x: number, y: number, z: number): void {
    this.coreCarrierId = null;
    this.coreDroppedPos = { x, y, z };
    for (const pl of this.players.values()) {
      pl.hasCore = false;
    }
  }

  private applyDamage(
    victim: InternalPlayer,
    attacker: InternalPlayer | null,
    rawDamage: number,
    weaponId: WeaponId | 'ability' | 'core',
    headshot: boolean,
    zone: 'head' | 'body' | 'leg' = headshot ? 'head' : 'body'
  ): boolean {
    if (!victim.alive) return false;
    const now = Date.now();

    let hpDamage = rawDamage;
    if (victim.armor > 0) {
      const absorbed = Math.min(victim.armor, Math.round(rawDamage * 0.52));
      victim.armor -= absorbed;
      hpDamage = Math.max(1, rawDamage - Math.round(absorbed * 0.65));
    }

    victim.hp = Math.max(0, victim.hp - hpDamage);
    victim.lastDamagedAt = now;
    if (attacker && attacker.id !== victim.id) {
      attacker.damageDealt += hpDamage;
      victim.recentDamagers.set(attacker.id, now);
      this.recordCombatLog(attacker, victim, hpDamage, weaponId, zone);
      if (victim.isBot && victim.hp > 0) {
        this.botController.onPlayerDamaged(victim.id, attacker.x, attacker.y, attacker.z, now);
      }
      // Agent combat passives: Ward (Target Lock Grid) & Sonar (Echo Telemetry)
      if (victim.hp > 0) {
        if (attacker.agentId === 'ward') {
          victim.revealedUntil = Math.max(victim.revealedUntil, now + 2500);
        } else if (attacker.agentId === 'sonar') {
          victim.revealedUntil = Math.max(victim.revealedUntil, now + 3000);
        }
      }
    }

    if (victim.hp <= 0) {
      victim.alive = false;
      victim.deaths += 1;
      // Credit combat assists to recent teammates who damaged the victim within 10s
      for (const [assisterId, hitAt] of victim.recentDamagers.entries()) {
        if (assisterId === attacker?.id || now - hitAt > 10_000) continue;
        const assister = this.players.get(assisterId);
        if (assister && (this.mode === 'deathmatch' || assister.team !== victim.team)) {
          assister.assists += 1;
        }
      }
      victim.recentDamagers.clear();
      if (this.defusingPlayerId === victim.id) this.interruptDefuse();
      if (this.plantingPlayerId === victim.id) this.interruptPlant();
      if (this.coreCarrierId === victim.id && !this.corePlanted) {
        this.dropCoreAt(victim.x, victim.y, victim.z);
      }

      // Drop victim's primary weapon only in tactical Plant/Defuse
      this.syncSlotAmmoToFields(victim);
      if (victim.primaryWeapon && (this.mode === 'competitive' || this.mode === 'unrated')) {
        const w = WEAPONS[victim.primaryWeapon];
        this.spawnDroppedWeapon(
          victim.primaryWeapon,
          Math.min(w.magSize, victim.primaryAmmoInMag),
          victim.primaryReserveAmmo,
          victim.equippedSkin,
          victim.x,
          victim.y,
          victim.z,
          victim.yaw
        );
      }

      if (attacker && attacker.id !== victim.id) {
        attacker.kills += 1;
        attacker.roundKills += 1;
        if (headshot) attacker.headshots += 1;
        attacker.credits = Math.min(16000, attacker.credits + 200);
        attacker.ultPoints = Math.min(attacker.ultRequired, attacker.ultPoints + 1);

        // Agent on-kill passives: Kael (heal + Dash reset) & Valkyrie (kill surge)
        if (attacker.agentId === 'kael') {
          attacker.hp = Math.min(attacker.maxHp, attacker.hp + 20);
          const qSpec = AGENT_BY_ID.kael.abilities.find((a) => a.slot === 'Q');
          const maxQ = qSpec?.maxCharges ?? 2;
          attacker.abilityCharges.Q = Math.min(maxQ, (attacker.abilityCharges.Q ?? 0) + 1);
          if (attacker.abilityCharges.Q >= maxQ) {
            attacker.abilityCooldowns.Q = 0;
          }
        } else if (attacker.agentId === 'valkyrie') {
          attacker.overdriveUntil = Math.max(attacker.overdriveUntil, now + 3500);
        }
      }

      this.killFeed.unshift({
        id: `kf_${this.nextKillSeq++}`,
        killerId: attacker?.id ?? 'env',
        killerName: attacker?.name ?? 'Core Detonation',
        killerTeam: attacker?.team ?? 'NONE',
        victimId: victim.id,
        victimName: victim.name,
        victimTeam: victim.team,
        weaponId,
        headshot,
        timestamp: now,
      });
      if (this.killFeed.length > 6) this.killFeed.pop();

      if (this.mode === 'deathmatch' || this.mode === 'tdm' || this.mode === 'custom' || (this.mode === 'practice' && victim.isBot)) {
        victim.respawnAt = now + (this.mode === 'practice' ? 2000 : 2800);
        if ((this.mode === 'tdm' || this.mode === 'custom') && attacker && attacker.id !== victim.id) {
          if (attacker.team === 'ATTACKER') this.scoreAttacker++;
          else if (attacker.team === 'DEFENDER') this.scoreDefender++;
        }
      }
      return true;
    }
    return false;
  }

  handleUseAbility(
    playerId: string,
    payload: { slot: AbilitySlot; targetX: number; targetY: number; targetZ: number; dirX: number; dirY: number; dirZ: number }
  ): void {
    const p = this.players.get(playerId);
    if (
      !p ||
      !p.alive ||
      this.phase === 'BUY' ||
      this.phase === 'DRAFT' ||
      this.phase === 'POST_ROUND' ||
      this.phase === 'MATCH_END' ||
      (this.mode === 'custom' && this.phase === 'WAITING')
    ) {
      return;
    }
    const agent = AGENT_BY_ID[p.agentId];
    const spec = agent?.abilities.find((a) => a.slot === payload.slot);
    if (!spec) return;

    const now = Date.now();
    if (now - p.lastAbilityCastAt < 350) return;

    const cdMs = this.mode === 'practice' ? 3500 : spec.cooldownSeconds * 1000;
    if (spec.isUltimate) {
      if (p.ultPoints < p.ultRequired) return;
      p.ultPoints = this.mode === 'practice' ? 0 : 0;
    } else {
      if (p.abilityCharges[spec.slot] <= 0) return;
      p.abilityCharges[spec.slot] -= 1;
      if (p.abilityCharges[spec.slot] < spec.maxCharges && p.abilityCooldowns[spec.slot] <= now) {
        p.abilityCooldowns[spec.slot] = now + cdMs;
      }
    }
    p.lastAbilityCastAt = now;

    const rawDx = Number.isFinite(payload.dirX) ? payload.dirX : 0;
    const rawDy = Number.isFinite(payload.dirY) ? payload.dirY : 0;
    const rawDz = Number.isFinite(payload.dirZ) ? payload.dirZ : -1;
    const rawLen = Math.hypot(rawDx, rawDy, rawDz);
    const dx = rawLen > 1e-5 ? rawDx / rawLen : 0;
    const dy = rawLen > 1e-5 ? rawDy / rawLen : 0;
    const dz = rawLen > 1e-5 ? rawDz / rawLen : -1;

    if (spec.effectType === 'overdrive' || spec.effectType === 'stim') {
      const durationMs = spec.durationSeconds * 1000;
      const buffRecipients: InternalPlayer[] = [p];
      if (spec.effectType === 'stim' && spec.radius > 0 && p.team !== 'NONE' && this.mode !== 'deathmatch') {
        for (const ally of this.players.values()) {
          if (ally.id === p.id || !ally.alive || ally.team !== p.team) continue;
          if (Math.hypot(ally.x - p.x, ally.z - p.z) <= spec.radius) {
            buffRecipients.push(ally);
          }
        }
      }
      for (const rec of buffRecipients) {
        rec.overdriveUntil = Math.max(rec.overdriveUntil, now + durationMs);
        rec.reloading = false;
        rec.reloadEndsAt = 0;
        const wid = this.getActiveWeaponId(rec);
        rec.ammoInMag = WEAPONS[wid].magSize;
        this.syncSlotAmmoToFields(rec);
        if (p.agentId === 'valkyrie' && spec.effectType === 'stim') {
          rec.hp = Math.min(rec.maxHp, rec.hp + (rec.id === p.id ? 25 : 15));
        }
      }
      if (p.agentId === 'nyx') {
        p.cloakedUntil = Math.max(p.cloakedUntil, now + 4000);
      }
      this.pendingAbilityCasts.push({ casterId: p.id, effectType: spec.effectType, x: p.x, y: p.y, z: p.z });
      return;
    }

    if (spec.effectType === 'heal') {
      for (const ally of this.players.values()) {
        if (!ally.alive || (this.mode !== 'deathmatch' ? ally.team !== p.team : ally.id !== p.id)) continue;
        const d = Math.hypot(ally.x - p.x, ally.z - p.z);
        if (d <= spec.radius + 1) {
          if (spec.isUltimate) {
            ally.hp = ally.maxHp;
            ally.armor = ally.maxArmor;
          } else {
            ally.hp = Math.min(ally.maxHp, ally.hp + 45);
            if (p.agentId === 'aegis') {
              ally.armor = Math.min(ally.maxArmor, ally.armor + 20);
            }
          }
        }
      }
      this.abilities.push({
        id: `ab_${this.nextAbilitySeq++}`,
        ownerId: p.id,
        agentId: p.agentId,
        isUltimate: Boolean(spec.isUltimate),
        team: p.team,
        effectType: 'heal',
        x: p.x,
        y: p.y,
        z: p.z,
        radius: spec.radius,
        hp: 100,
        expiresAt: now + (spec.isUltimate ? spec.durationSeconds * 1000 : 1800),
        yaw: p.yaw,
      });
      this.pendingAbilityCasts.push({ casterId: p.id, effectType: 'heal', x: p.x, y: p.y, z: p.z });
      return;
    }

    if (spec.effectType === 'dash' || spec.effectType === 'blink') {
      const dist = spec.effectType === 'blink' ? 7.5 : 5.5;
      const hLen = Math.hypot(dx, dz);
      const hx = hLen > 1e-4 ? dx / hLen : -Math.sin(p.yaw);
      const hz = hLen > 1e-4 ? dz / hLen : -Math.cos(p.yaw);
      const newPos = { x: p.x, y: p.y, z: p.z };
      const vel = { x: (hx * dist) / 0.1, y: 0, z: (hz * dist) / 0.1 };
      for (let i = 0; i < 4; i++) {
        resolvePlayerPhysics(newPos, vel, 0.025, this.map, p.crouching, this.abilities, false);
      }
      p.x = newPos.x;
      p.y = newPos.y;
      p.z = newPos.z;
      p.lastImpulseAt = now;
      if (p.agentId === 'nyx') {
        p.cloakedUntil = Math.max(p.cloakedUntil, now + 2500);
      }
      this.pendingAbilityCasts.push({ casterId: p.id, effectType: spec.effectType, x: p.x, y: p.y, z: p.z });
      return;
    }

    const eyeY = p.y + (p.crouching ? PLAYER_EYE_CROUCH : PLAYER_EYE_STAND);
    const castDist = spec.effectType === 'wall' ? 5.2 : spec.effectType === 'turret' ? 4.5 : 14;
    const worldHit = raycastWorld({ x: p.x, y: eyeY, z: p.z }, { x: dx, y: dy, z: dz }, castDist, this.map, this.abilities, false);
    const tx = worldHit ? worldHit.point.x - dx * 0.55 : p.x + dx * castDist;
    const tz = worldHit ? worldHit.point.z - dz * 0.55 : p.z + dz * castDist;
    const groundY = getFloorYAt(tx, p.y + 0.65, tz, this.map, this.abilities, false);
    const isGroundedDeployable =
      spec.effectType === 'wall' ||
      spec.effectType === 'turret' ||
      spec.effectType === 'molotov' ||
      spec.effectType === 'smoke' ||
      spec.effectType === 'recon';
    const ty = isGroundedDeployable
      ? groundY
      : worldHit
        ? Math.max(groundY, Math.min(eyeY + 3.5, worldHit.point.y))
        : groundY;

    if (spec.effectType === 'flash') {
      const flashOrigin = { x: tx, y: ty + 1.15, z: tz };
      for (const target of this.players.values()) {
        if (!target.alive || target.id === p.id) continue;
        if (this.mode !== 'deathmatch' && target.team === p.team) continue;
        const targetEyeY = target.y + (target.crouching ? PLAYER_EYE_CROUCH : PLAYER_EYE_STAND);
        const fdx = target.x - flashOrigin.x;
        const fdy = targetEyeY - flashOrigin.y;
        const fdz = target.z - flashOrigin.z;
        const d = Math.hypot(fdx, fdy, fdz);
        if (d <= spec.radius && d > 0.01) {
          const blocked = raycastWorld(
            flashOrigin,
            { x: fdx / d, y: fdy / d, z: fdz / d },
            Math.max(0.1, d - 0.35),
            this.map,
            this.abilities,
            false
          );
          if (blocked) continue;
          const lookX = -Math.sin(target.yaw);
          const lookZ = -Math.cos(target.yaw);
          const toFlashHoriz = Math.hypot(fdx, fdz) || 1;
          const lookDot = (lookX * (-fdx / toFlashHoriz)) + (lookZ * (-fdz / toFlashHoriz));
          const durationScale = lookDot > 0.15 ? 1.0 : 0.35;
          target.flashedUntil = Math.max(target.flashedUntil, now + spec.durationSeconds * 1000 * durationScale);
        }
      }
    }

    if (spec.effectType === 'grenade') {
      const solarisBonus = p.agentId === 'solaris' ? 1.15 : 1.0;
      for (const target of this.players.values()) {
        if (!target.alive) continue;
        if (target.id === p.id && p.agentId === 'solaris') continue;
        if (this.mode !== 'deathmatch' && target.team === p.team && target.id !== p.id) continue;
        if (Math.abs(target.y - ty) > 4.5) continue;
        const d = Math.hypot(target.x - tx, target.z - tz);
        if (d <= spec.radius) {
          const dmg = Math.round((spec.isUltimate ? 110 : 75) * solarisBonus * (1 - (d / spec.radius) * 0.65));
          const killed = this.applyDamage(target, p, dmg, 'ability', false, 'body');
          if (target.id !== p.id) {
            this.pendingAbilityFeedback.hitConfirms.push({
              shooterId: p.id,
              targetId: target.id,
              damage: dmg,
              headshot: false,
              killed,
            });
          }
          this.pendingAbilityFeedback.damageAlerts.push({
            victimId: target.id,
            attackerId: p.id,
            damage: dmg,
            dirX: tx - target.x,
            dirZ: tz - target.z,
          });
        }
      }
      if (this.mode === 'practice') {
        for (const t of this.targets) {
          if (!t.alive || Math.abs(t.y - ty) > 4.5) continue;
          const d = Math.hypot(t.x - tx, t.z - tz);
          if (d <= spec.radius) {
            const dmg = Math.round((spec.isUltimate ? 110 : 75) * solarisBonus * (1 - (d / spec.radius) * 0.65));
            p.damageDealt += dmg;
            t.hp = Math.max(0, t.hp - dmg);
            const killed = t.hp <= 0;
            if (killed) {
              t.alive = false;
              p.kills += 1;
              p.ultPoints = Math.min(p.ultRequired, p.ultPoints + 1);
              this.targetRespawnAt.set(t.id, now + 2200);
            }
            this.pendingAbilityFeedback.hitConfirms.push({
              shooterId: p.id,
              targetId: t.id,
              damage: dmg,
              headshot: false,
              killed,
            });
          }
        }
      }
    }

    if (spec.effectType === 'recon') {
      for (const target of this.players.values()) {
        if (!target.alive || target.id === p.id) continue;
        if (this.mode !== 'deathmatch' && target.team === p.team) continue;
        if (Math.abs(target.y - ty) > 5.5) continue;
        const d = Math.hypot(target.x - tx, target.z - tz);
        if (d <= spec.radius) {
          target.revealedUntil = Math.max(target.revealedUntil, now + spec.durationSeconds * 1000);
        }
      }
    }

    const quantizedYaw =
      spec.effectType === 'wall'
        ? Math.abs(Math.sin(p.yaw)) < 0.707
          ? 0
          : Math.PI / 2
        : p.yaw;

    this.abilities.push({
      id: `ab_${this.nextAbilitySeq++}`,
      ownerId: p.id,
      agentId: p.agentId,
      isUltimate: Boolean(spec.isUltimate),
      team: p.team,
      effectType: spec.effectType,
      x: tx,
      y: ty,
      z: tz,
      radius: spec.radius,
      hp: spec.effectType === 'wall' ? 400 : 100,
      expiresAt: now + Math.max(900, spec.durationSeconds * 1000),
      yaw: quantizedYaw,
    });

    if (spec.effectType === 'wall') {
      for (const pl of this.players.values()) {
        if (!pl.alive) continue;
        if (Math.hypot(pl.x - tx, pl.z - tz) <= spec.radius + 1.5) {
          resolvePlayerPhysics(pl, { x: 0, y: 0, z: 0 }, 0.016, this.map, pl.crouching, this.abilities, false, true);
          pl.lastImpulseAt = now;
        }
      }
    }

    this.pendingAbilityCasts.push({ casterId: p.id, effectType: spec.effectType, x: tx, y: ty, z: tz });
  }

  private interruptPlant(): void {
    this.plantingPlayerId = null;
    this.plantProgress = 0;
  }

  private interruptDefuse(): void {
    this.defusingPlayerId = null;
    if (this.defuseProgress >= 0.5) {
      this.defuseHalfSaved = true;
      this.defuseProgress = 0.5;
    } else if (!this.defuseHalfSaved) {
      this.defuseProgress = 0;
    } else {
      this.defuseProgress = 0.5;
    }
  }

  private completeCorePlant(p: InternalPlayer, siteId: 'A' | 'B'): void {
    this.corePlanted = true;
    this.coreSite = siteId;
    this.corePos = { x: p.x, y: p.y, z: p.z };
    this.coreCarrierId = null;
    this.coreDroppedPos = null;
    p.hasCore = false;
    this.plantingPlayerId = null;
    this.plantProgress = 1;
    this.phase = 'PLANTED';
    this.coreDetonateAt = Date.now() + 45_000;
    this.phaseEndsAt = this.coreDetonateAt;
    p.credits = Math.min(16000, p.credits + 300);
    p.objectiveCaptures += 1;
    p.ultPoints = Math.min(p.ultRequired, p.ultPoints + 1);
    this.pendingBanners.push({
      title: `CORE PLANTED · SITE ${siteId}`,
      subtitle: `${p.name} initiated Core detonation sequence`,
      kind: 'plant',
    });
  }

  handleCoreAction(playerId: string, action: 'plant' | 'plant_start' | 'plant_stop' | 'defuse_start' | 'defuse_stop'): void {
    const p = this.players.get(playerId);
    if (!p || !p.alive) return;
    if (this.mode !== 'competitive' && this.mode !== 'unrated') return;

    if ((action === 'plant_start' || action === 'plant') && p.team === 'ATTACKER' && this.phase === 'LIVE' && !this.corePlanted) {
      if (!p.hasCore || this.coreCarrierId !== p.id) return;
      for (const site of this.map.bombSites) {
        if (Math.hypot(p.x - site.x, p.z - site.z) <= site.radius) {
          this.plantingPlayerId = p.id;
          return;
        }
      }
    }

    if (action === 'plant_stop' && this.plantingPlayerId === p.id) {
      this.interruptPlant();
      return;
    }

    if (action === 'defuse_start' && p.team === 'DEFENDER' && this.phase === 'PLANTED' && this.corePos) {
      if (Math.hypot(p.x - this.corePos.x, p.z - this.corePos.z) <= 3.5) {
        this.defusingPlayerId = p.id;
        this.defuseProgress = this.defuseHalfSaved ? Math.max(0.5, this.defuseProgress) : this.defuseProgress;
      }
    }

    if (action === 'defuse_stop' && this.defusingPlayerId === p.id) {
      this.interruptDefuse();
    }
  }

  tick(): void {
    const now = Date.now();
    const dt = Math.min(0.1, (now - this.lastTickAt) / 1000);
    this.lastTickAt = now;

    // Expire old pings & surrender vote timeout
    this.pings = this.pings.filter((pg) => pg.expiresAt > now);
    if (this.surrenderVote && now >= this.surrenderVote.endsAt) {
      this.surrenderVote = null;
    }

    // Update reloads, respawns, ability cooldown recharge, passives, and auto-pickups
    for (const p of this.players.values()) {
      if (p.reloading && now >= p.reloadEndsAt) {
        const w = WEAPONS[this.getActiveWeaponId(p)];
        const needed = Math.max(0, w.magSize - p.ammoInMag);
        const loaded = Math.min(needed, p.reserveAmmo);
        p.ammoInMag += loaded;
        p.reserveAmmo -= loaded;
        p.reloading = false;
        p.reloadEndsAt = 0;
        this.syncSlotAmmoToFields(p);
      }

      if (
        !p.alive &&
        p.respawnAt > 0 &&
        now >= p.respawnAt &&
        (this.mode === 'deathmatch' || this.mode === 'tdm' || this.mode === 'custom' || (this.mode === 'practice' && p.isBot))
      ) {
        p.respawnAt = 0;
        p.alive = true;
        p.hp = 100;
        p.maxArmor = p.agentId === 'aegis' ? 75 : 50;
        p.armor = p.maxArmor;
        let spawn = this.getSpawnPoint(p.team, Math.floor(Math.random() * 8));
        if (this.mode === 'practice' && p.isBot) {
          const safePt = findNearestWalkablePoint(
            this.mapId,
            (Math.random() - 0.5) * 22,
            -6 + Math.random() * 10,
            this.abilities,
            false,
            0
          );
          spawn = { x: safePt.x, y: 0, z: safePt.z, yaw: 0 };
        }
        p.x = spawn.x;
        p.y = spawn.y;
        p.z = spawn.z;
        p.vx = 0;
        p.vy = 0;
        p.vz = 0;
        p.crouching = false;
        p.yaw = spawn.yaw;
        p.reloading = false;
        p.reloadEndsAt = 0;
        p.flashedUntil = 0;
        p.revealedUntil = 0;
        p.overdriveUntil = 0;
        p.cloakedUntil = 0;
        p.slowedUntil = 0;
        p.lastImpulseAt = 0;
        // Guarantee at least 1 charge per basic ability on TDM respawn
        const respAgent = AGENT_BY_ID[p.agentId] ?? AGENT_BY_ID.kael;
        for (const ab of respAgent.abilities) {
          if (!ab.isUltimate && p.abilityCharges[ab.slot] <= 0) {
            p.abilityCharges[ab.slot] = 1;
            if (ab.maxCharges <= 1) p.abilityCooldowns[ab.slot] = 0;
          }
        }
        if (p.primaryWeapon) {
          const pw = WEAPONS[p.primaryWeapon];
          p.primaryAmmoInMag = pw.magSize;
          p.primaryReserveAmmo = pw.reserveAmmo;
        }
        const sw = WEAPONS[p.secondaryWeapon];
        p.secondaryAmmoInMag = sw.magSize;
        p.secondaryReserveAmmo = sw.reserveAmmo;
        this.loadSlotAmmoFromFields(p);
      }

      // Automatic ability cooldown recharge & passive Ult progression during live combat
      if (p.alive && (this.phase === 'LIVE' || this.phase === 'PLANTED')) {
        const agentSpec = AGENT_BY_ID[p.agentId] ?? AGENT_BY_ID.kael;
        for (const ab of agentSpec.abilities) {
          if (ab.isUltimate) continue;
          const cdMs = this.mode === 'practice' ? 3500 : ab.cooldownSeconds * 1000;
          if (p.abilityCharges[ab.slot] < ab.maxCharges) {
            if (p.abilityCooldowns[ab.slot] <= 0) {
              p.abilityCooldowns[ab.slot] = now + cdMs;
            } else if (now >= p.abilityCooldowns[ab.slot]) {
              p.abilityCharges[ab.slot] += 1;
              p.abilityCooldowns[ab.slot] = p.abilityCharges[ab.slot] < ab.maxCharges ? now + cdMs : 0;
            }
          } else if (p.abilityCooldowns[ab.slot] !== 0) {
            p.abilityCooldowns[ab.slot] = 0;
          }
        }

        const ultIntervalMs = this.mode === 'practice' ? 3500 : 14000;
        if (p.ultPoints < p.ultRequired && now - p.lastUltGainAt >= ultIntervalMs) {
          p.lastUltGainAt = now;
          p.ultPoints += 1;
        }

        // Aegis Passive: Hardlight Plating regenerates armor out of combat (after 4s without damage)
        if (p.agentId === 'aegis' && p.armor < p.maxArmor && now - p.lastDamagedAt >= 4000 && now - p.lastArmorRegenAt >= 1000) {
          p.lastArmorRegenAt = now;
          p.armor = Math.min(p.maxArmor, p.armor + 3);
        }
      }

      // Auto-pickup dropped Core when an Attacker steps over it
      if (p.alive && p.team === 'ATTACKER' && !this.corePlanted && !this.coreCarrierId && this.coreDroppedPos) {
        if (Math.hypot(p.x - this.coreDroppedPos.x, p.z - this.coreDroppedPos.z) <= 1.8) {
          this.coreCarrierId = p.id;
          p.hasCore = true;
          this.coreDroppedPos = null;
        }
      }

      // Auto-pickup dropped primary weapon when walking over it with empty primary slot
      if (p.alive && !p.primaryWeapon && this.phase !== 'DRAFT') {
        const dropIdx = this.droppedWeapons.findIndex((d) => {
          if (WEAPONS[d.weaponId]?.slot !== 1) return false;
          const grace = this.dropGraceById.get(d.id);
          if (grace && grace.playerId === p.id && now < grace.until) return false;
          return Math.hypot(p.x - d.x, p.z - d.z) <= 1.5;
        });
        if (dropIdx !== -1) {
          const drop = this.droppedWeapons[dropIdx];
          this.droppedWeapons.splice(dropIdx, 1);
          this.dropGraceById.delete(drop.id);
          this.syncSlotAmmoToFields(p);
          p.primaryWeapon = drop.weaponId;
          p.primaryAmmoInMag = drop.ammoInMag;
          p.primaryReserveAmmo = drop.reserveAmmo;
          p.activeSlot = 1;
          p.reloading = false;
          p.reloadEndsAt = 0;
          this.loadSlotAmmoFromFields(p);
        }
      }
    }

    if (this.mode === 'practice') {
      const tSec = now / 1000;
      for (const t of this.targets) {
        if (!t.alive) {
          const respAt = this.targetRespawnAt.get(t.id);
          if (respAt && now >= respAt) {
            this.targetRespawnAt.delete(t.id);
            t.hp = t.maxHp;
            t.alive = true;
          }
        }
        if (t.range > 0) {
          t.x = t.baseX + Math.sin(tSec * t.strafeSpeed) * t.range;
        }
      }
    }

    this.botController.tick(this, dt, now);

    this.abilities = this.abilities.filter((a) => a.expiresAt > now && a.hp > 0);

    // Tick molotov/cryo/shock DoT, heal aura, Umbra smoke heal, continuous recon pulses, & Ward turrets every 500ms
    if (now - this.lastDotTickAt >= 500) {
      this.lastDotTickAt = now;
      for (const ab of this.abilities) {
        if (ab.effectType === 'molotov') {
          const owner = this.players.get(ab.ownerId) ?? null;
          const solarisMult = owner?.agentId === 'solaris' ? 1.15 : 1.0;
          const baseDot = ab.agentId === 'aegis' || ab.agentId === 'ward' ? 11 : 14;
          for (const target of this.players.values()) {
            if (!target.alive || Math.abs(target.y - ab.y) > 3.5) continue;
            if (Math.hypot(target.x - ab.x, target.z - ab.z) <= ab.radius) {
              if (target.id === owner?.id && target.agentId === 'solaris') {
                // Solaris Thermal Core passive: heals +8 HP/sec inside own Magma Pool
                target.hp = Math.min(target.maxHp, target.hp + 4);
              } else if (this.mode !== 'deathmatch' && target.team === ab.team && target.id !== owner?.id) {
                continue;
              } else {
                if (ab.agentId === 'aegis' || ab.agentId === 'ward') {
                  target.slowedUntil = Math.max(target.slowedUntil, now + 900);
                }
                if (ab.agentId === 'ward') {
                  target.revealedUntil = Math.max(target.revealedUntil, now + 2000);
                }
                const dmg = Math.round(baseDot * solarisMult);
                const killed = this.applyDamage(target, owner, dmg, 'ability', false, 'body');
                if (owner && target.id !== owner.id) {
                  this.pendingAbilityFeedback.hitConfirms.push({
                    shooterId: owner.id,
                    targetId: target.id,
                    damage: dmg,
                    headshot: false,
                    killed,
                  });
                }
                this.pendingAbilityFeedback.damageAlerts.push({
                  victimId: target.id,
                  attackerId: ab.ownerId,
                  damage: dmg,
                  dirX: ab.x - target.x,
                  dirZ: ab.z - target.z,
                });
              }
            }
          }
          if (this.mode === 'practice') {
            for (const t of this.targets) {
              if (!t.alive || Math.abs(t.y - ab.y) > 3.5) continue;
              if (Math.hypot(t.x - ab.x, t.z - ab.z) <= ab.radius) {
                const dmg = Math.round(baseDot * solarisMult);
                if (owner) owner.damageDealt += dmg;
                t.hp = Math.max(0, t.hp - dmg);
                const killed = t.hp <= 0;
                if (killed) {
                  t.alive = false;
                  if (owner) {
                    owner.kills += 1;
                    owner.ultPoints = Math.min(owner.ultRequired, owner.ultPoints + 1);
                  }
                  this.targetRespawnAt.set(t.id, now + 2200);
                }
                if (owner) {
                  this.pendingAbilityFeedback.hitConfirms.push({
                    shooterId: owner.id,
                    targetId: t.id,
                    damage: dmg,
                    headshot: false,
                    killed,
                  });
                }
              }
            }
          }
        } else if (ab.effectType === 'heal' && ab.isUltimate) {
          for (const ally of this.players.values()) {
            if (!ally.alive) continue;
            if (this.mode !== 'deathmatch' ? ally.team !== ab.team : ally.id !== ab.ownerId) continue;
            if (Math.hypot(ally.x - ab.x, ally.z - ab.z) <= ab.radius) {
              ally.hp = Math.min(ally.maxHp, ally.hp + 6);
              ally.armor = Math.min(ally.maxArmor, ally.armor + 4);
            }
          }
        } else if (ab.effectType === 'smoke') {
          for (const target of this.players.values()) {
            if (!target.alive || target.agentId !== 'umbra') continue;
            if (Math.hypot(target.x - ab.x, target.z - ab.z) <= ab.radius) {
              target.hp = Math.min(target.maxHp, target.hp + 4);
            }
          }
        } else if (ab.effectType === 'recon') {
          for (const target of this.players.values()) {
            if (!target.alive || target.id === ab.ownerId) continue;
            if (this.mode !== 'deathmatch' && target.team === ab.team) continue;
            if (Math.abs(target.y - ab.y) > 5.5) continue;
            if (Math.hypot(target.x - ab.x, target.z - ab.z) <= ab.radius) {
              target.revealedUntil = Math.max(target.revealedUntil, now + 1500);
            }
          }
        } else if (ab.effectType === 'turret') {
          const lastFire = this.lastTurretFireAt.get(ab.id) ?? 0;
          if (now - lastFire >= 850) {
            const owner = this.players.get(ab.ownerId) ?? null;
            const turretEye = { x: ab.x, y: ab.y + 0.78, z: ab.z };
            let fired = false;
            for (const target of this.players.values()) {
              if (!target.alive || target.id === ab.ownerId) continue;
              if (this.mode !== 'deathmatch' && target.team === ab.team) continue;
              if (target.cloakedUntil > now && target.revealedUntil <= now) continue;
              const tdx = target.x - turretEye.x;
              const tdy = target.y + 1.15 - turretEye.y;
              const tdz = target.z - turretEye.z;
              const d = Math.hypot(tdx, tdy, tdz);
              if (d <= ab.radius && d > 0.1) {
                const blocked = raycastWorld(
                  turretEye,
                  { x: tdx / d, y: tdy / d, z: tdz / d },
                  Math.max(0.1, d - 0.35),
                  this.map,
                  this.abilities,
                  false
                );
                if (blocked) continue;
                if (target.revealedUntil <= now && d > 2.5) {
                  let blockedBySmoke = false;
                  for (const smoke of this.abilities) {
                    if (smoke.effectType !== 'smoke') continue;
                    const segX = target.x - turretEye.x;
                    const segZ = target.z - turretEye.z;
                    const segLenSq = segX * segX + segZ * segZ || 1;
                    const sT = Math.max(0, Math.min(1, ((smoke.x - turretEye.x) * segX + (smoke.z - turretEye.z) * segZ) / segLenSq));
                    const cx = turretEye.x + segX * sT;
                    const cz = turretEye.z + segZ * sT;
                    if (Math.hypot(smoke.x - cx, smoke.z - cz) <= smoke.radius * 0.9) {
                      blockedBySmoke = true;
                      break;
                    }
                  }
                  if (blockedBySmoke) continue;
                }
                ab.yaw = Math.atan2(-tdx, -tdz);
                this.lastTurretFireAt.set(ab.id, now);
                target.revealedUntil = Math.max(target.revealedUntil, now + 2500);
                const killed = this.applyDamage(target, owner, 12, 'ability', false, 'body');
                this.pendingFireEvents.push({
                  broadcastShot: {
                    shooterId: ab.ownerId,
                    weaponId: 'kestrel_9',
                    origin: [turretEye.x, turretEye.y, turretEye.z],
                    hits: [{ point: [target.x, target.y + 1.15, target.z], hitPlayerId: target.id }],
                  },
                  hitConfirms: owner
                    ? [{ shooterId: owner.id, targetId: target.id, damage: 12, headshot: false, killed }]
                    : [],
                  damageAlerts: [
                    { victimId: target.id, attackerId: ab.ownerId, damage: 12, dirX: turretEye.x - target.x, dirZ: turretEye.z - target.z },
                  ],
                });
                fired = true;
                break;
              }
            }
            if (!fired && this.mode === 'practice') {
              for (const t of this.targets) {
                if (!t.alive) continue;
                const tdx = t.x - turretEye.x;
                const tdy = t.y + 1.15 - turretEye.y;
                const tdz = t.z - turretEye.z;
                const d = Math.hypot(tdx, tdy, tdz);
                if (d <= ab.radius && d > 0.1) {
                  ab.yaw = Math.atan2(-tdx, -tdz);
                  this.lastTurretFireAt.set(ab.id, now);
                  t.hp = Math.max(0, t.hp - 14);
                  const killed = t.hp <= 0;
                  if (killed) {
                    t.alive = false;
                    if (owner) {
                      owner.kills += 1;
                      owner.ultPoints = Math.min(owner.ultRequired, owner.ultPoints + 1);
                    }
                    this.targetRespawnAt.set(t.id, now + 2200);
                  }
                  this.pendingFireEvents.push({
                    broadcastShot: {
                      shooterId: ab.ownerId,
                      weaponId: 'kestrel_9',
                      origin: [turretEye.x, turretEye.y, turretEye.z],
                      hits: [{ point: [t.x, t.y + 1.15, t.z], targetId: t.id }],
                    },
                    hitConfirms: owner
                      ? [{ shooterId: owner.id, targetId: t.id, damage: 14, headshot: false, killed }]
                      : [],
                    damageAlerts: [],
                  });
                  break;
                }
              }
            }
          }
        }
      }
    }

    // Legacy Tactical round state machine (only for competitive/unrated)
    if (this.mode === 'competitive' || this.mode === 'unrated') {
      if (this.phase === 'DRAFT' && now >= this.phaseEndsAt) {
        this.finalizeDraftAgents();
        this.startRound(1);
      } else if (this.phase === 'BUY' && now >= this.phaseEndsAt) {
        this.phase = 'LIVE';
        this.phaseEndsAt = now + 100_000;
      } else if (this.phase === 'LIVE') {
        // Hold-to-plant 4.0s progress
        if (this.plantingPlayerId) {
          const planter = this.players.get(this.plantingPlayerId);
          const site = planter
            ? this.map.bombSites.find((s) => Math.hypot(planter.x - s.x, planter.z - s.z) <= s.radius)
            : undefined;
          if (!planter || !planter.alive || !planter.hasCore || this.coreCarrierId !== planter.id || !site) {
            this.interruptPlant();
          } else {
            this.plantProgress += dt / 4.0;
            if (this.plantProgress >= 1) {
              this.completeCorePlant(planter, site.id);
              return;
            }
          }
        }

        const atkAlive = [...this.players.values()].some((p) => p.team === 'ATTACKER' && p.alive);
        const defAlive = [...this.players.values()].some((p) => p.team === 'DEFENDER' && p.alive);
        const hasBothTeams =
          [...this.players.values()].some((p) => p.team === 'ATTACKER') &&
          [...this.players.values()].some((p) => p.team === 'DEFENDER');

        if (hasBothTeams && !atkAlive) {
          this.finishRound('DEFENDER', 'Attackers eliminated');
        } else if (hasBothTeams && !defAlive) {
          this.finishRound('ATTACKER', 'Defenders eliminated');
        } else if (now >= this.phaseEndsAt) {
          this.finishRound('DEFENDER', 'Round time expired');
        }
      } else if (this.phase === 'PLANTED') {
        const defAlive = [...this.players.values()].some((p) => p.team === 'DEFENDER' && p.alive);

        if (this.defusingPlayerId && this.corePos) {
          const defuser = this.players.get(this.defusingPlayerId);
          if (!defuser || !defuser.alive || Math.hypot(defuser.x - this.corePos.x, defuser.z - this.corePos.z) > 3.8) {
            this.interruptDefuse();
          } else {
            this.defuseProgress += dt / 7.0;
            if (this.defuseProgress >= 0.5) {
              this.defuseHalfSaved = true;
            }
            if (this.defuseProgress >= 1) {
              defuser.objectiveCaptures += 1;
              this.pendingBanners.push({
                title: 'CORE DEFUSED',
                subtitle: `${defuser.name} saved the sector`,
                kind: 'defuse',
              });
              this.finishRound('DEFENDER', 'Core defused');
              return;
            }
          }
        }

        if (!defAlive) {
          this.finishRound('ATTACKER', 'Defenders eliminated');
        } else if (now >= this.coreDetonateAt) {
          if (this.corePos) {
            for (const p of this.players.values()) {
              if (p.alive && Math.hypot(p.x - this.corePos.x, p.z - this.corePos.z) < 20) {
                this.applyDamage(p, null, 250, 'core', false, 'body');
              }
            }
          }
          this.finishRound('ATTACKER', 'Core detonated');
        }
      } else if (this.phase === 'POST_ROUND' && now >= this.phaseEndsAt) {
        const winTarget = Math.floor(this.maxRounds / 2) + 1;

        if (this.mode === 'competitive' && this.scoreAttacker === 12 && this.scoreDefender === 12) {
          this.overtimeRound = true;
          this.startRound(this.roundNumber + 1);
          return;
        }

        if (this.overtimeRound) {
          if (Math.abs(this.scoreAttacker - this.scoreDefender) >= 2) {
            this.endMatch();
          } else {
            this.startRound(this.roundNumber + 1);
          }
          return;
        }

        if (this.scoreAttacker >= winTarget || this.scoreDefender >= winTarget || this.roundNumber >= this.maxRounds) {
          this.endMatch();
        } else {
          this.startRound(this.roundNumber + 1);
        }
      }
    } else if ((this.mode === 'deathmatch' || this.mode === 'tdm' || this.mode === 'custom') && this.phase === 'LIVE') {
      const topKills = Math.max(0, ...[...this.players.values()].map((p) => p.kills));
      const winLimit = this.mode === 'deathmatch' ? 30 : 40;
      const isTeamTdm = this.mode === 'tdm' || this.mode === 'custom';
      if (
        now >= this.phaseEndsAt ||
        (this.mode === 'deathmatch' && topKills >= winLimit) ||
        (isTeamTdm && (this.scoreAttacker >= winLimit || this.scoreDefender >= winLimit))
      ) {
        this.computeMvp();
        this.phase = 'MATCH_END';
        this.winnerTeam = isTeamTdm
          ? this.scoreAttacker > this.scoreDefender
            ? 'ATTACKER'
            : this.scoreDefender > this.scoreAttacker
              ? 'DEFENDER'
              : 'DRAW'
          : 'NONE';
        this.lastRoundReason = isTeamTdm ? 'Target eliminations reached' : 'Time expired';
        this.phaseEndsAt = now + 15_000;
      }
    }
  }

  private computeMvp(): void {
    let best: InternalPlayer | null = null;
    let bestScore = -1;
    for (const p of this.players.values()) {
      const s = p.kills * 100 + p.damageDealt * 0.25 + p.assists * 30;
      if (s > bestScore) {
        bestScore = s;
        best = p;
      }
    }
    this.mvpPlayerId = best?.id ?? null;
  }

  private endMatch(): void {
    this.computeMvp();
    this.phase = 'MATCH_END';
    this.winnerTeam =
      this.scoreAttacker > this.scoreDefender
        ? 'ATTACKER'
        : this.scoreDefender > this.scoreAttacker
          ? 'DEFENDER'
          : 'DRAW';
    this.phaseEndsAt = Date.now() + 20_000;
  }

  private finishRound(winner: TeamId, reason: string): void {
    this.phase = 'POST_ROUND';
    this.phaseEndsAt = Date.now() + 5000;
    this.lastRoundReason = reason;

    if (winner === 'ATTACKER') {
      this.scoreAttacker += 1;
      this.attackerLossStreak = 0;
      this.defenderLossStreak = Math.min(2, this.defenderLossStreak + 1);
    } else {
      this.scoreDefender += 1;
      this.defenderLossStreak = 0;
      this.attackerLossStreak = Math.min(2, this.attackerLossStreak + 1);
    }

    // Check Ace / 4K / Clutch highlights
    const topRoundKiller = [...this.players.values()].sort((a, b) => b.roundKills - a.roundKills)[0];
    const winningAlive = [...this.players.values()].filter((p) => p.team === winner && p.alive);
    const enemyTotal = winner === 'ATTACKER' ? this.defAliveStart : this.atkAliveStart;

    if (topRoundKiller && topRoundKiller.roundKills >= 5) {
      this.pendingBanners.push({ title: 'ACE!', subtitle: `${topRoundKiller.name} eliminated the entire squad`, kind: 'ace' });
    } else if (winningAlive.length === 1 && enemyTotal >= 2 && winningAlive[0].roundKills >= 2) {
      this.pendingBanners.push({ title: 'CLUTCH!', subtitle: `${winningAlive[0].name} won a 1vX situation`, kind: 'clutch' });
    } else if (topRoundKiller && topRoundKiller.roundKills >= 4) {
      this.pendingBanners.push({ title: '4K QUADRA', subtitle: `${topRoundKiller.name} dominated the round`, kind: 'multi' });
    } else {
      this.pendingBanners.push({
        title: `${winner === 'ATTACKER' ? 'ATTACKERS' : 'DEFENDERS'} WIN`,
        subtitle: reason,
        kind: 'win',
      });
    }

    for (const p of this.players.values()) {
      const won = p.team === winner;
      const bonus = won
        ? 3000
        : 1900 + (p.team === 'ATTACKER' ? this.attackerLossStreak : this.defenderLossStreak) * 500;
      p.credits = Math.min(9000, p.credits + bonus);
      p.ultPoints = Math.min(p.ultRequired, p.ultPoints + 1);
    }
    this.computeMvp();
  }

  drainBanners(): BannerEvent[] {
    if (this.pendingBanners.length === 0) return [];
    const copy = [...this.pendingBanners];
    this.pendingBanners = [];
    return copy;
  }

  drainNotices(): string[] {
    if (this.pendingNotices.length === 0) return [];
    const copy = [...this.pendingNotices];
    this.pendingNotices = [];
    return copy;
  }

  drainFireEvents(): FireEventResult[] {
    if (this.pendingFireEvents.length === 0) return [];
    const copy = [...this.pendingFireEvents];
    this.pendingFireEvents = [];
    return copy;
  }

  drainAbilityCasts(): Array<{ casterId: string; effectType: AbilityEffectType; x: number; y: number; z: number }> {
    if (this.pendingAbilityCasts.length === 0) return [];
    const copy = [...this.pendingAbilityCasts];
    this.pendingAbilityCasts = [];
    return copy;
  }

  drainAbilityFeedback(): {
    hitConfirms: FireEventResult['hitConfirms'];
    damageAlerts: FireEventResult['damageAlerts'];
  } {
    if (this.pendingAbilityFeedback.hitConfirms.length === 0 && this.pendingAbilityFeedback.damageAlerts.length === 0) {
      return { hitConfirms: [], damageAlerts: [] };
    }
    const copy = this.pendingAbilityFeedback;
    this.pendingAbilityFeedback = { hitConfirms: [], damageAlerts: [] };
    return copy;
  }

  toSnapshot(): RoomMatchState {
    const publicPlayers: PlayerNetState[] = [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      team: p.team,
      agentId: p.agentId,
      x: Math.round(p.x * 1000) * 0.001,
      y: Math.round(p.y * 1000) * 0.001,
      z: Math.round(p.z * 1000) * 0.001,
      vx: Math.round(p.vx * 100) * 0.01,
      vy: Math.round(p.vy * 100) * 0.01,
      vz: Math.round(p.vz * 100) * 0.01,
      yaw: Math.round(p.yaw * 10000) * 0.0001,
      pitch: Math.round(p.pitch * 10000) * 0.0001,
      crouching: p.crouching,
      sprinting: p.sprinting,
      alive: p.alive,
      hp: p.hp,
      maxHp: p.maxHp,
      armor: p.armor,
      maxArmor: p.maxArmor,
      credits: p.credits,
      primaryWeapon: p.primaryWeapon,
      secondaryWeapon: p.secondaryWeapon,
      activeSlot: p.activeSlot,
      ammoInMag: p.ammoInMag,
      reserveAmmo: p.reserveAmmo,
      reloading: p.reloading,
      kills: p.kills,
      deaths: p.deaths,
      assists: p.assists,
      headshots: p.headshots,
      damageDealt: p.damageDealt,
      objectiveCaptures: p.objectiveCaptures,
      ultPoints: p.ultPoints,
      ultRequired: p.ultRequired,
      abilityCharges: { ...p.abilityCharges },
      abilityCooldowns: { ...p.abilityCooldowns },
      flashedUntil: p.flashedUntil,
      revealedUntil: p.revealedUntil,
      overdriveUntil: p.overdriveUntil,
      cloakedUntil: p.cloakedUntil,
      slowedUntil: p.slowedUntil,
      equippedSkin: p.equippedSkin,
      hasCore: p.hasCore,
      lockedAgent: p.lockedAgent,
      voiceSpeaking: p.voiceSpeaking,
      isBot: Boolean(p.isBot),
      pingMs: p.pingMs,
    }));

    return {
      roomId: this.roomId,
      roomName: this.roomName,
      mode: this.mode,
      mapId: this.mapId,
      isPrivate: this.isPrivate,
      inviteCode: this.inviteCode,
      hostId: this.hostId,
      phase: this.phase,
      roundNumber: this.roundNumber,
      maxRounds: this.maxRounds,
      phaseEndsAt: this.phaseEndsAt,
      scoreAttacker: this.scoreAttacker,
      scoreDefender: this.scoreDefender,
      corePlanted: this.corePlanted,
      coreSite: this.coreSite,
      corePos: this.corePos,
      coreCarrierId: this.coreCarrierId,
      coreDroppedPos: this.coreDroppedPos,
      coreDetonateAt: this.coreDetonateAt,
      plantProgress: Math.round(this.plantProgress * 1000) * 0.001,
      plantingPlayerId: this.plantingPlayerId,
      defuseProgress: Math.round(this.defuseProgress * 1000) * 0.001,
      defuseHalfSaved: this.defuseHalfSaved,
      defusingPlayerId: this.defusingPlayerId,
      winnerTeam: this.winnerTeam,
      lastRoundReason: this.lastRoundReason,
      mvpPlayerId: this.mvpPlayerId,
      accolades: this.phase === 'MATCH_END' ? computePostMatchAccolades(publicPlayers, this.mode) : undefined,
      overtimeRound: this.overtimeRound,
      botFill: this.botFill,
      botDifficulty: this.botDifficulty,
      players: publicPlayers,
      abilities: this.abilities,
      targets: this.targets,
      droppedWeapons: this.droppedWeapons,
      buyRequests: this.buyRequests,
      pings: this.pings,
      combatLog: this.combatLog,
      surrenderVote: this.surrenderVote,
      killFeed: this.killFeed,
      serverTime: Date.now(),
    };
  }
}
