export type TeamId = 'ATTACKER' | 'DEFENDER' | 'NONE';

export type GameModeId =
  | 'competitive'
  | 'unrated'
  | 'deathmatch'
  | 'tdm'
  | 'ai_tdm'
  | 'practice'
  | 'custom';

export type MapId = 'helios_foundry' | 'vespera_quay' | 'kharak_array';

export type BotDifficulty = 'easy' | 'medium' | 'hard';

export type WeaponCategory = 'pistol' | 'smg' | 'rifle' | 'sniper' | 'shotgun' | 'melee';

export type WeaponId =
  | 'tactical_knife'
  | 'kestrel_9'
  | 'monarch_44'
  | 'hornet_auto'
  | 'viper_c9'
  | 'bastion_pdw'
  | 'vanguard_ar'
  | 'eclipse_carbine'
  | 'titan_lm'
  | 'tempest_dmr'
  | 'apex_amr'
  | 'breacher_12'
  | 'cerberus_auto';

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  category: WeaponCategory;
  slot: 1 | 2 | 3; // 1 = primary, 2 = secondary, 3 = melee
  cost: number;
  damageBody: number;
  damageHead: number;
  damageLeg: number;
  fireRateRps: number; // rounds per second
  automatic: boolean;
  pellets: number;
  magSize: number;
  reserveAmmo: number;
  reloadSeconds: number;
  equipSeconds: number;
  baseSpread: number; // radians
  moveSpreadPenalty: number;
  recoilPitch: number;
  recoilYaw: number;
  adsFov: number;
  adsSpreadMultiplier: number;
  moveSpeedMultiplier: number;
  rangeMeters: number;
  falloffStartMeters: number;
  falloffMultiplier: number;
  wallPenetration: number;
  unlockCostCoins?: number;
  description: string;
}

export type AgentRole = 'Duelist' | 'Sentinel' | 'Controller' | 'Initiator';

export type AbilitySlot = 'Q' | 'E' | 'C' | 'X';

export type AbilityEffectType =
  | 'dash'
  | 'blink'
  | 'flash'
  | 'smoke'
  | 'wall'
  | 'molotov'
  | 'heal'
  | 'recon'
  | 'turret'
  | 'grenade'
  | 'stim'
  | 'overdrive';

export interface AbilitySpec {
  slot: AbilitySlot;
  name: string;
  description: string;
  cost: number; // credits for Q/E/C; ult points for X
  maxCharges: number;
  cooldownSeconds: number;
  durationSeconds: number;
  radius: number;
  effectType: AbilityEffectType;
  isUltimate?: boolean;
}

export interface AgentPassiveSpec {
  name: string;
  shortTag: string;
  description: string;
}

export interface AgentSpec {
  id: string;
  name: string;
  title: string;
  origin: string;
  role: AgentRole;
  primaryColor: string;
  accentColor: string;
  visorColor: string;
  backstory: string;
  passive: AgentPassiveSpec;
  voiceLines: {
    select: string;
    roundStart: string;
    ability: string;
    ultimate: string;
    victory: string;
  };
  unlockCostCoins?: number;
  abilities: AbilitySpec[];
}

export interface AABBCollider {
  id: string;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  material: 'concrete' | 'metal' | 'crate' | 'stone' | 'sandstone' | 'glass' | 'barrier';
  color?: string;
  penetrable?: boolean;
  isRamp?: boolean;
  rampAxis?: 'x' | 'z';
  rampDir?: 1 | -1;
}

export interface BuyBarrierBox {
  id: string;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface BombSiteZone {
  id: 'A' | 'B';
  label: string;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface MapCallout {
  name: string;
  x: number;
  z: number;
  elevated?: boolean;
}

export interface FloorStencil {
  text: string;
  x: number;
  z: number;
  rotY?: number;
  color?: string;
}

export interface MapSpec {
  id: MapId;
  name: string;
  location: string;
  description: string;
  thumbnail: string;
  theme: {
    skyColor: string;
    fogColor: string;
    fogDensity: number;
    sunColor: string;
    sunIntensity: number;
    sunPosition: [number, number, number];
    hemiSky: string;
    hemiGround: string;
    floorColor: string;
    accentColor: string;
    perimeterType: 'orbital' | 'coastal' | 'desert';
  };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  colliders: AABBCollider[];
  buyBarriers: BuyBarrierBox[];
  bombSites: BombSiteZone[];
  stencils?: FloorStencil[];
  spawns: {
    ATTACKER: Array<{ x: number; y: number; z: number; yaw: number }>;
    DEFENDER: Array<{ x: number; y: number; z: number; yaw: number }>;
    FFA: Array<{ x: number; y: number; z: number; yaw: number }>;
  };
  callouts: MapCallout[];
}

export type RoundPhase = 'WAITING' | 'DRAFT' | 'BUY' | 'LIVE' | 'PLANTED' | 'POST_ROUND' | 'MATCH_END';

export interface PlayerNetState {
  id: string;
  name: string;
  team: TeamId;
  agentId: string;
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
  alive: boolean;
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  credits: number;
  primaryWeapon: WeaponId | null;
  secondaryWeapon: WeaponId;
  activeSlot: 1 | 2 | 3;
  ammoInMag: number;
  reserveAmmo: number;
  reloading: boolean;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  damageDealt: number;
  objectiveCaptures?: number;
  ultPoints: number;
  ultRequired: number;
  abilityCharges: Record<AbilitySlot, number>;
  abilityCooldowns: Record<AbilitySlot, number>;
  flashedUntil: number;
  revealedUntil: number;
  overdriveUntil: number;
  cloakedUntil: number;
  slowedUntil?: number;
  equippedSkin: string;
  hasCore?: boolean;
  lockedAgent?: boolean;
  voiceSpeaking?: boolean;
  isBot?: boolean;
  pingMs?: number;
}

export interface DroppedWeaponState {
  id: string;
  weaponId: WeaponId;
  ammoInMag: number;
  reserveAmmo: number;
  skinId: string;
  x: number;
  y: number;
  z: number;
}

export interface BuyRequestItem {
  requesterId: string;
  requesterName: string;
  team: TeamId;
  weaponId: WeaponId;
  cost: number;
}

export interface TacticalPing {
  id: string;
  senderId: string;
  senderName: string;
  team: TeamId;
  kind: 'caution' | 'attack' | 'assist' | 'enemy_spotted' | 'holding_site' | 'rotating' | 'need_healing' | 'cover_me';
  x: number;
  y: number;
  z: number;
  expiresAt: number;
}

export interface CombatLogEntry {
  attackerId: string;
  attackerName: string;
  victimId: string;
  victimName: string;
  damage: number;
  hitsHead: number;
  hitsBody: number;
  hitsLeg: number;
  weaponId: WeaponId | 'ability' | 'core';
}

export interface SurrenderVoteState {
  team: TeamId;
  yesIds: string[];
  noIds: string[];
  endsAt: number;
}

export interface PartyMemberState {
  id: string;
  uid: string;
  name: string;
  ready: boolean;
  agentId: string;
}

export interface PartyState {
  partyId: string;
  leaderId: string;
  mode: GameModeId;
  mapId: MapId;
  members: PartyMemberState[];
}

export interface ActiveAbilityObject {
  id: string;
  ownerId: string;
  agentId?: string;
  isUltimate?: boolean;
  team: TeamId;
  effectType: AbilityEffectType;
  x: number;
  y: number;
  z: number;
  radius: number;
  hp: number;
  expiresAt: number;
  yaw: number;
}

export interface PracticeTargetState {
  id: string;
  x: number;
  y: number;
  z: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  strafeSpeed: number;
  baseX: number;
  range: number;
}

export interface KillFeedItem {
  id: string;
  killerId: string;
  killerName: string;
  killerTeam: TeamId;
  victimId: string;
  victimName: string;
  victimTeam: TeamId;
  weaponId: WeaponId | 'ability' | 'core';
  headshot: boolean;
  timestamp: number;
}

export interface PendingLobbyInvite {
  id: string;
  targetName: string;
  targetCode?: string;
  targetUid?: string;
  fromName: string;
  sentAt: number;
  expiresAt: number;
}

export interface RoomMatchState {
  roomId: string;
  roomName: string;
  mode: GameModeId;
  mapId: MapId;
  isPrivate: boolean;
  inviteCode: string;
  hostId: string;
  phase: RoundPhase;
  roundNumber: number;
  maxRounds: number;
  phaseEndsAt: number;
  scoreAttacker: number;
  scoreDefender: number;
  corePlanted: boolean;
  coreSite: 'A' | 'B' | null;
  corePos: { x: number; y: number; z: number } | null;
  coreCarrierId: string | null;
  coreDroppedPos: { x: number; y: number; z: number } | null;
  coreDetonateAt: number;
  plantProgress: number; // 0..1
  plantingPlayerId: string | null;
  defuseProgress: number; // 0..1
  defuseHalfSaved: boolean;
  defusingPlayerId: string | null;
  winnerTeam: TeamId | 'DRAW' | null;
  lastRoundReason: string;
  mvpPlayerId: string | null;
  accolades?: PostMatchAccolade[];
  pendingInvites?: PendingLobbyInvite[];
  overtimeRound: boolean;
  botFill: boolean;
  botDifficulty: BotDifficulty;
  players: PlayerNetState[];
  abilities: ActiveAbilityObject[];
  targets: PracticeTargetState[];
  droppedWeapons: DroppedWeaponState[];
  buyRequests: BuyRequestItem[];
  pings: TacticalPing[];
  combatLog: CombatLogEntry[];
  surrenderVote: SurrenderVoteState | null;
  killFeed: KillFeedItem[];
  serverTime: number;
}

export type AccoladeId =
  | 'highest_headshot_pct'
  | 'most_assists'
  | 'most_objective_captures'
  | 'damage_leader'
  | 'elimination_leader'
  | 'best_kd';

export interface PostMatchAccolade {
  id: AccoladeId;
  title: string;
  playerId: string;
  playerName: string;
  agentId: string;
  team: TeamId;
  primaryStat: string;
  detailText: string;
  isBot?: boolean;
}

export interface RoomSummary {
  roomId: string;
  roomName: string;
  mode: GameModeId;
  mapId: MapId;
  playerCount: number;
  humanCount: number;
  botCount: number;
  maxPlayers: number;
  isPrivate: boolean;
  inviteCode?: string;
  phase: RoundPhase;
  botFill: boolean;
  botDifficulty: BotDifficulty;
}

export interface QueueStatusPayload {
  inQueue: boolean;
  mode: GameModeId;
  mapId: MapId;
  botFill: boolean;
  botDifficulty: BotDifficulty;
  countdownSec: number;
  humanCount: number;
  botCount: number;
  maxPlayers: number;
}

export type GraphicsPreset = 'Low' | 'Balanced' | 'High' | 'Ultra';

export interface KeybindMap {
  forward: string;
  back: string;
  left: string;
  right: string;
  jump: string;
  crouch: string;
  sprint: string;
  reload: string;
  buy: string;
  drop: string;
  inspect: string;
  ping: string;
  core: string;
  ptt: string;
  abilityQ: string;
  abilityE: string;
  abilityC: string;
  abilityX: string;
}

export type MobileButtonId =
  | 'joystick'
  | 'fire'
  | 'leftFire'
  | 'ads'
  | 'jump'
  | 'crouch'
  | 'reload'
  | 'abilities'
  | 'weapons'
  | 'core';

export interface MobileButtonCoord {
  x: number; // normalized 0..1 left edge or center pct
  y: number; // normalized 0..1 top pct
  scale: number;
}

export interface MobileLayoutConfig {
  preset: 'two_thumb' | 'claw_4' | 'custom';
  autoFire: boolean;
  tapAdsFire: boolean;
  leftFireButton: boolean;
  hapticsEnabled: boolean;
  positions: Record<MobileButtonId, MobileButtonCoord>;
}

export interface GameSettings {
  mouseSensitivity: number;
  adsSensitivityMultiplier: number;
  touchSensitivity: number;
  gyroEnabled: boolean;
  mobileAimAssist: boolean;
  invertY: boolean;
  fov: number;
  crosshairColor: string;
  crosshairSize: number;
  crosshairGap: number;
  crosshairDot: boolean;
  graphicsPreset: GraphicsPreset;
  renderScale: number; // 0.5 .. 1.0
  shadowsEnabled: boolean;
  effectsQuality: 'low' | 'medium' | 'high';
  antialiasing: boolean;
  viewDistance: number; // 60 .. 200
  fpsLimit: 60 | 90 | 120 | 144 | 0;
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  voiceVolume: number;
  muted: boolean;
  mobileHudOpacity: number;
  mobileHudScale: number;
  keybinds: KeybindMap;
  mobileLayout: MobileLayoutConfig;
}

export type RankTier =
  | 'Ironplate'
  | 'Bronze'
  | 'Silver'
  | 'Gold'
  | 'Platinum'
  | 'Diamond'
  | 'Ascendant'
  | 'Apex';

export interface PlayerProfile {
  uid: string;
  playerCode: string;
  username: string;
  tag: string;
  bio?: string;
  bannerId?: string;
  titleId?: string;
  showcaseAgentId?: string;
  showcaseWeaponId?: WeaponId;
  level: number;
  xp: number;
  credits: number;
  rankTier: RankTier;
  rankPoints: number;
  wins: number;
  losses: number;
  kills: number;
  deaths: number;
  headshots: number;
  matchesPlayed: number;
  equippedAgent: string;
  unlockedAgents?: string[];
  unlockedWeapons?: WeaponId[];
  unlockedSkins: string[];
  achievements: string[];
  equippedSkins: Record<string, string>;
  missionDate?: string;
  missionProgress?: Record<'kills' | 'headshots' | 'matches' | 'wins' | 'damage' | 'drills', number>;
  claimedMissions?: string[];
  lastDailyClaimDate?: string;
  loginStreak?: number;
  firstWinDate?: string;
}

export interface PublicOperativeCard {
  playerCode: string;
  uid: string;
  username: string;
  tag: string;
  level: number;
  rankTier: RankTier;
  rankPoints: number;
  bio: string;
  bannerId: string;
  titleId: string;
  showcaseAgentId: string;
  showcaseWeaponId: WeaponId;
  showcaseSkinId: string;
  wins: number;
  kills: number;
  deaths: number;
  matchesPlayed: number;
  online?: boolean;
  onlineStatus?: 'online' | 'offline';
  presenceHeartbeatMs?: number;
  inRoom?: boolean;
  roomId?: string;
  roomName?: string;
  roomMode?: GameModeId;
  roomInviteCode?: string;
  joinable?: boolean;
  serverOrigin?: string;
}

export interface MatchHistoryRecord {
  matchId: string;
  ownerUid: string;
  mode: GameModeId;
  mapId: MapId;
  agentId: string;
  result: 'WIN' | 'LOSS' | 'DRAW';
  scoreTeamA: number;
  scoreTeamB: number;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  damage: number;
  xpEarned: number;
  rpDelta: number;
  createdAt: string;
}

export interface LeaderboardRow {
  uid: string;
  username: string;
  tag: string;
  rankTier: RankTier;
  rankPoints: number;
  wins: number;
  kills: number;
  deaths: number;
  level: number;
}

export interface FriendRecord {
  friendUid: string;
  username: string;
  tag: string;
  playerCode?: string;
  status: 'accepted' | 'pending';
  online?: boolean;
  activity?: string;
  inRoom?: boolean;
  roomId?: string;
  roomName?: string;
  roomMode?: GameModeId;
  roomInviteCode?: string;
  joinable?: boolean;
  serverOrigin?: string;
}

export interface FriendPresenceItem {
  key: string;
  playerCode?: string;
  uid?: string;
  username: string;
  online: boolean;
  inRoom: boolean;
  roomId?: string;
  roomName?: string;
  roomMode?: GameModeId;
  roomInviteCode?: string;
  joinable?: boolean;
  serverOrigin?: string;
}

export interface CloudLobbyInvite {
  inviteId: string;
  fromUid: string;
  fromName: string;
  fromCode: string;
  targetUid: string;
  targetCode: string;
  partyId: string;
  mode: GameModeId;
  mapId: MapId;
  roomId?: string;
  roomName?: string;
  roomInviteCode?: string;
  serverOrigin?: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAtMs: number;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  type: 'party' | 'friend' | 'reward' | 'system';
  read: boolean;
  createdAt: string;
  invitePayload?: {
    partyId: string;
    fromName: string;
    fromCode?: string;
    fromUid?: string;
    mode: GameModeId;
    mapId: MapId;
    roomId?: string;
    roomName?: string;
    roomInviteCode?: string;
    serverOrigin?: string;
    cloudInviteId?: string;
  };
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  channel: 'all' | 'team' | 'party';
  team: TeamId;
  text: string;
  timestamp: number;
}

// Client -> Server WebSocket Messages
export type ClientWsMessage =
  | {
      type: 'auth';
      token?: string;
      guestName?: string;
      uid?: string;
      playerCode?: string;
      profileSummary?: {
        tag?: string;
        level?: number;
        rankTier?: RankTier;
        rankPoints?: number;
        bio?: string;
        bannerId?: string;
        titleId?: string;
        showcaseAgentId?: string;
        showcaseWeaponId?: WeaponId;
        showcaseSkinId?: string;
        wins?: number;
        kills?: number;
        deaths?: number;
        matchesPlayed?: number;
      };
    }
  | { type: 'lookup_player_code'; code: string }
  | { type: 'query_friends_presence'; codes: string[]; uids: string[]; names: string[] }
  | { type: 'notify_friend_added'; targetCode?: string; targetUid?: string; targetName?: string }
  | { type: 'list_rooms' }
  | {
      type: 'create_room';
      roomName: string;
      mode: GameModeId;
      mapId: MapId;
      isPrivate: boolean;
      agentId: string;
      skinId?: string;
      botFill?: boolean;
      botDifficulty?: BotDifficulty;
    }
  | {
      type: 'join_room';
      roomId?: string;
      inviteCode?: string;
      mode?: GameModeId;
      mapId?: MapId;
      agentId: string;
      preferredTeam?: TeamId;
      skinId?: string;
      botFill?: boolean;
      botDifficulty?: BotDifficulty;
    }
  | {
      type: 'queue_enter';
      mode: GameModeId;
      mapId: MapId;
      agentId: string;
      skinId?: string;
      botFill: boolean;
      botDifficulty: BotDifficulty;
    }
  | { type: 'queue_cancel' }
  | { type: 'update_room_bots'; botFill: boolean; botDifficulty: BotDifficulty }
  | {
      type: 'practice_bot_cmd';
      action: 'spawn_bots' | 'clear_bots' | 'set_difficulty';
      botDifficulty?: BotDifficulty;
      count?: number;
    }
  | { type: 'leave_room' }
  | { type: 'switch_team'; team: TeamId }
  | { type: 'select_agent'; agentId: string }
  | { type: 'lock_agent'; agentId: string }
  | { type: 'start_match' }
  | {
      type: 'player_input';
      seq: number;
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
      clientTime: number;
    }
  | {
      type: 'fire';
      seq: number;
      originX: number;
      originY: number;
      originZ: number;
      dirX: number;
      dirY: number;
      dirZ: number;
      ads: boolean;
      clientTime: number;
    }
  | { type: 'reload' }
  | { type: 'buy_item'; itemType: 'weapon' | 'armor_light' | 'armor_heavy' | 'ability'; weaponId?: WeaponId; abilitySlot?: AbilitySlot }
  | { type: 'drop_weapon' }
  | { type: 'pickup_weapon'; dropId: string }
  | { type: 'request_buy'; weaponId: WeaponId }
  | { type: 'fulfill_buy'; requesterId: string }
  | { type: 'use_ability'; slot: AbilitySlot; targetX: number; targetY: number; targetZ: number; dirX: number; dirY: number; dirZ: number }
  | { type: 'core_action'; action: 'plant' | 'plant_start' | 'plant_stop' | 'defuse_start' | 'defuse_stop' }
  | { type: 'send_ping'; kind: TacticalPing['kind']; x: number; y: number; z: number }
  | { type: 'surrender_vote'; vote: 'start' | 'yes' | 'no' }
  | { type: 'chat'; channel: 'all' | 'team'; text: string }
  | { type: 'party_create'; mode: GameModeId; mapId: MapId; agentId: string }
  | { type: 'party_invite'; targetName: string; targetCode?: string; targetUid?: string; cloudRelayed?: boolean }
  | { type: 'party_respond'; partyId: string; accept: boolean; agentId: string; skinId?: string; roomId?: string; roomInviteCode?: string }
  | { type: 'party_leave' }
  | { type: 'party_ready'; ready: boolean; mode?: GameModeId; mapId?: MapId }
  | { type: 'party_queue'; botFill?: boolean; botDifficulty?: BotDifficulty; mode?: GameModeId; mapId?: MapId }
  | { type: 'party_chat'; text: string }
  | { type: 'rtc_signal'; targetPlayerId: string; signalType: 'offer' | 'answer' | 'ice'; data: unknown }
  | { type: 'voice_state'; speaking: boolean }
  | { type: 'ping'; ts: number };

// Server -> Client WebSocket Messages
export type ServerWsMessage =
  | { type: 'welcome'; playerId: string; serverTime: number; authVerified?: boolean }
  | { type: 'rooms_list'; rooms: RoomSummary[] }
  | { type: 'room_joined'; state: RoomMatchState; yourId: string }
  | { type: 'state_snapshot'; state: RoomMatchState }
  | {
      type: 'shot_fired';
      shooterId: string;
      weaponId: WeaponId;
      origin: [number, number, number];
      hits: Array<{ point: [number, number, number]; hitPlayerId?: string; headshot?: boolean; targetId?: string; surfaceHit?: boolean }>;
    }
  | {
      type: 'hit_confirm';
      targetId: string;
      damage: number;
      headshot: boolean;
      killed: boolean;
    }
  | { type: 'damage_taken'; attackerId: string; damage: number; dirX: number; dirZ: number }
  | { type: 'round_banner'; title: string; subtitle: string; kind: 'ace' | 'clutch' | 'multi' | 'plant' | 'defuse' | 'win' }
  | { type: 'chat_message'; message: ChatMessage }
  | { type: 'party_update'; party: PartyState | null }
  | {
      type: 'party_invite_received';
      partyId: string;
      fromName: string;
      fromCode?: string;
      fromUid?: string;
      mode: GameModeId;
      mapId: MapId;
      roomId?: string;
      roomName?: string;
      roomInviteCode?: string;
      serverOrigin?: string;
      cloudInviteId?: string;
    }
  | { type: 'party_chat_message'; message: ChatMessage }
  | { type: 'rtc_signal'; fromPlayerId: string; signalType: 'offer' | 'answer' | 'ice'; data: unknown }
  | { type: 'queue_status'; status: QueueStatusPayload }
  | { type: 'ability_cast'; casterId: string; effectType: AbilityEffectType; x: number; y: number; z: number }
  | { type: 'status_notice'; message: string }
  | { type: 'player_lookup_result'; found: boolean; code: string; player?: PublicOperativeCard; error?: string }
  | { type: 'friends_presence'; presences: FriendPresenceItem[] }
  | { type: 'friend_presence_resolved'; friend: FriendPresenceItem }
  | { type: 'friend_added_received'; fromUid: string; fromName: string; fromTag: string; fromCode: string }
  | { type: 'error'; message: string }
  | { type: 'pong'; ts: number; serverTime: number };
