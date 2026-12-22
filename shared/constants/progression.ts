import type { GameModeId, GameSettings, KeybindMap, MobileLayoutConfig, RankTier } from '../types/game.ts';

export interface GameModeDisplaySpec {
  id: 'ai_tdm' | 'custom' | 'practice';
  uniqueName: string;
  badge: string;
  subtitle: string;
}

export const GAME_MODES: readonly GameModeDisplaySpec[] = [
  {
    id: 'ai_tdm',
    uniqueName: 'Crossfire Blitz',
    badge: 'AI TDM · Solo / Co-op',
    subtitle: 'Instant TDM match populated with AI combat bots for solo or practice play (First to 40)',
  },
  {
    id: 'custom',
    uniqueName: 'Syndicate Skirmish',
    badge: 'Custom TDM · Friends',
    subtitle: 'Custom 5v5 multiplayer lobby with VAL friend invites and pre-match waiting room (First to 40)',
  },
  {
    id: 'practice',
    uniqueName: 'Iron Sight Range',
    badge: 'Practice Arena · Solo',
    subtitle: 'Live target range, spawnable combat bots, and rapid ability cooldown drills',
  },
] as const;

export function getModeDisplayInfo(mode: GameModeId | string | undefined): GameModeDisplaySpec {
  if (mode === 'practice') return GAME_MODES[2];
  if (mode === 'custom') return GAME_MODES[1];
  return GAME_MODES[0];
}

export function getModeDisplayName(mode: GameModeId | string | undefined): string {
  return getModeDisplayInfo(mode).uniqueName;
}

export interface WeaponSkinSpec {
  id: string;
  name: string;
  collection: string;
  rarity: 'Standard' | 'Tactical' | 'Protocol' | 'Apex';
  primaryHex: string;
  accentHex: string;
  metalness: number;
  roughness: number;
  costCredits: number;
  description: string;
}

export const WEAPON_SKINS: WeaponSkinSpec[] = [
  {
    id: 'standard_matte',
    name: 'Factory Matte',
    collection: 'Service Issue',
    rarity: 'Standard',
    primaryHex: '#2A313D',
    accentHex: '#64748B',
    metalness: 0.45,
    roughness: 0.55,
    costCredits: 0,
    description: 'Standard tungsten-polymer finish issued to all Valence operatives.',
  },
  {
    id: 'cobalt_protocol',
    name: 'Cobalt Protocol',
    collection: 'Orbital Ops',
    rarity: 'Tactical',
    primaryHex: '#1D3557',
    accentHex: '#00D1B2',
    metalness: 0.72,
    roughness: 0.28,
    costCredits: 400,
    description: 'Anodized deep navy chassis with teal telemetry accents.',
  },
  {
    id: 'crimson_kinetic',
    name: 'Crimson Kinetic',
    collection: 'Vanguard',
    rarity: 'Protocol',
    primaryHex: '#18181B',
    accentHex: '#FF3B4E',
    metalness: 0.8,
    roughness: 0.22,
    costCredits: 750,
    description: 'Carbon-forged receiver trimmed with kinetic crimson racing inlays.',
  },
  {
    id: 'helios_gold',
    name: 'Helios Sovereign',
    collection: 'Sovereign',
    rarity: 'Apex',
    primaryHex: '#F3F4F6',
    accentHex: '#F59E0B',
    metalness: 0.9,
    roughness: 0.16,
    costCredits: 1200,
    description: 'Ceramic-ivory finish paired with brushed gold anisotropic receiver plating.',
  },
  {
    id: 'obsidian_prism',
    name: 'Obsidian Prism',
    collection: 'Nightfall',
    rarity: 'Protocol',
    primaryHex: '#0F172A',
    accentHex: '#A855F7',
    metalness: 0.85,
    roughness: 0.2,
    costCredits: 850,
    description: 'Stealth matte titanium infused with ultraviolet optical trim.',
  },
  {
    id: 'dune_sandstorm',
    name: 'Kharak Sandstorm',
    collection: 'Frontier',
    rarity: 'Tactical',
    primaryHex: '#785A40',
    accentHex: '#FBBF24',
    metalness: 0.4,
    roughness: 0.6,
    costCredits: 350,
    description: 'Cerakote arid tactical coating engineered for desert relay deployments.',
  },
];

export const STARTER_AGENT_IDS: readonly string[] = ['kael', 'aegis', 'umbra'];
export const STARTER_WEAPON_IDS: readonly import('../types/game.ts').WeaponId[] = [
  'tactical_knife',
  'kestrel_9',
  'viper_c9',
  'vanguard_ar',
  'breacher_12',
];

export const DAILY_STREAK_REWARDS: readonly number[] = [150, 200, 250, 300, 350, 400, 500];
export const FIRST_WIN_DAILY_BONUS_COINS = 150;
export const LEVEL_UP_BONUS_COINS = 100;
export const MATCH_MVP_BONUS_COINS = 60;
export const MULTIPLAYER_SQUAD_BONUS_COINS = 50;
export const HIGH_DAMAGE_BONUS_COINS = 40;
export const REFLEX_DRILL_BASE_COINS = 75;
export const REFLEX_DRILL_ACCURACY_BONUS_COINS = 25;
export const REFLEX_DRILL_DAILY_LIMIT = 3;
export const REFLEX_DRILL_TARGET_GOAL = 12;

export function getDailyCheckInReward(streakDay: number): number {
  const idx = Math.max(0, Math.min(DAILY_STREAK_REWARDS.length - 1, streakDay - 1));
  return DAILY_STREAK_REWARDS[idx];
}

export type MissionMetric = 'kills' | 'headshots' | 'matches' | 'wins' | 'damage' | 'drills';

export interface DailyMissionSpec {
  id: string;
  title: string;
  target: number;
  rewardXp: number;
  rewardCredits: number;
  metric: MissionMetric;
}

export const DAILY_MISSIONS: DailyMissionSpec[] = [
  { id: 'm_kills', title: 'Score 10 Eliminations in Any Mode', target: 10, rewardXp: 350, rewardCredits: 180, metric: 'kills' },
  { id: 'm_hs', title: 'Land 4 Headshot Eliminations', target: 4, rewardXp: 400, rewardCredits: 220, metric: 'headshots' },
  { id: 'm_dmg', title: 'Deal 800 Combat Damage Today', target: 800, rewardXp: 350, rewardCredits: 200, metric: 'damage' },
  { id: 'm_drills', title: 'Complete 2 Aim Calibration Drills', target: 2, rewardXp: 250, rewardCredits: 160, metric: 'drills' },
  { id: 'm_play', title: 'Complete 2 Tactical Matches', target: 2, rewardXp: 300, rewardCredits: 160, metric: 'matches' },
  { id: 'm_win', title: 'Win 1 Crossfire Blitz or Skirmish Match', target: 1, rewardXp: 500, rewardCredits: 300, metric: 'wins' },
];

export interface AchievementSpec {
  id: string;
  name: string;
  description: string;
  requirement: string;
  rewardCoins: number;
}

export const ACHIEVEMENTS: AchievementSpec[] = [
  { id: 'first_blood', name: 'First Contact', description: 'Record your first match elimination.', requirement: '1+ Kill', rewardCoins: 100 },
  { id: 'sharpshooter', name: 'Surgical Precision', description: 'Land 10 career headshot eliminations.', requirement: '10+ Headshots', rewardCoins: 200 },
  { id: 'centurion', name: 'Vanguard Striker', description: 'Record 25 total match eliminations.', requirement: '25+ Kills', rewardCoins: 250 },
  { id: 'headhunter', name: 'Deadeye Protocol', description: 'Land 25 career headshot eliminations.', requirement: '25+ Headshots', rewardCoins: 300 },
  { id: 'veteran', name: 'Field Veteran', description: 'Complete 5 online matches.', requirement: '5+ Matches', rewardCoins: 250 },
  { id: 'victor', name: 'Sector Commander', description: 'Secure 3 match victories.', requirement: '3+ Wins', rewardCoins: 300 },
  { id: 'mvp_ace', name: 'Match MVP', description: 'Finish top combat performer (MVP) in a match.', requirement: '1+ Match MVP', rewardCoins: 200 },
  { id: 'collector', name: 'Armory Specialist', description: 'Unlock 3 weapon finishes, weapons, or agents.', requirement: '3+ Unlocks', rewardCoins: 200 },
  { id: 'arsenal_master', name: 'Vault Collector', description: 'Unlock 5 weapon finishes, weapons, or agents.', requirement: '5+ Unlocks', rewardCoins: 350 },
];

export const RANK_TIERS: Array<{ tier: RankTier; minRp: number; color: string }> = [
  { tier: 'Ironplate', minRp: 0, color: '#64748B' },
  { tier: 'Bronze', minRp: 200, color: '#B45309' },
  { tier: 'Silver', minRp: 450, color: '#CBD5E1' },
  { tier: 'Gold', minRp: 750, color: '#F59E0B' },
  { tier: 'Platinum', minRp: 1100, color: '#06B6D4' },
  { tier: 'Diamond', minRp: 1500, color: '#6366F1' },
  { tier: 'Ascendant', minRp: 1950, color: '#10B981' },
  { tier: 'Apex', minRp: 2400, color: '#FF3B4E' },
];

export function computeRankTier(rp: number): RankTier {
  let current: RankTier = 'Ironplate';
  for (const item of RANK_TIERS) {
    if (rp >= item.minRp) current = item.tier;
  }
  return current;
}

export function xpForNextLevel(level: number): number {
  return 500 + (level - 1) * 250;
}

export const DEFAULT_KEYBINDS: KeybindMap = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  crouch: 'ControlLeft',
  sprint: 'ShiftLeft',
  reload: 'KeyR',
  buy: 'KeyB',
  drop: 'KeyG',
  inspect: 'KeyY',
  ping: 'KeyZ',
  core: 'KeyF',
  ptt: 'KeyV',
  abilityQ: 'KeyQ',
  abilityE: 'KeyE',
  abilityC: 'KeyC',
  abilityX: 'KeyX',
};

export const MOBILE_LAYOUT_PRESETS: Record<'two_thumb' | 'claw_4', MobileLayoutConfig['positions']> = {
  two_thumb: {
    joystick: { x: 0.035, y: 0.51, scale: 0.95 },
    fire: { x: 0.84, y: 0.53, scale: 0.95 },
    leftFire: { x: 0.19, y: 0.18, scale: 0.9 },
    ads: { x: 0.72, y: 0.49, scale: 0.95 },
    jump: { x: 0.86, y: 0.30, scale: 0.95 },
    crouch: { x: 0.032, y: 0.33, scale: 0.9 },
    reload: { x: 0.72, y: 0.73, scale: 0.95 },
    abilities: { x: 0.33, y: 0.62, scale: 0.95 },
    weapons: { x: 0.33, y: 0.85, scale: 1.0 },
    core: { x: 0.74, y: 0.25, scale: 0.95 },
  },
  claw_4: {
    joystick: { x: 0.035, y: 0.51, scale: 0.95 },
    fire: { x: 0.19, y: 0.16, scale: 0.95 },
    leftFire: { x: 0.84, y: 0.54, scale: 0.95 },
    ads: { x: 0.78, y: 0.17, scale: 0.95 },
    jump: { x: 0.86, y: 0.36, scale: 0.95 },
    crouch: { x: 0.70, y: 0.52, scale: 0.9 },
    reload: { x: 0.72, y: 0.74, scale: 0.95 },
    abilities: { x: 0.33, y: 0.62, scale: 0.95 },
    weapons: { x: 0.33, y: 0.85, scale: 1.0 },
    core: { x: 0.63, y: 0.24, scale: 0.95 },
  },
};

export const DEFAULT_MOBILE_LAYOUT: MobileLayoutConfig = {
  preset: 'two_thumb',
  autoFire: false,
  tapAdsFire: false,
  leftFireButton: false,
  hapticsEnabled: true,
  positions: MOBILE_LAYOUT_PRESETS.two_thumb,
};

export const DEFAULT_SETTINGS: GameSettings = {
  mouseSensitivity: 1.0,
  adsSensitivityMultiplier: 0.72,
  touchSensitivity: 1.15,
  gyroEnabled: false,
  mobileAimAssist: true,
  invertY: false,
  fov: 82,
  crosshairColor: '#FFFFFF',
  crosshairSize: 9,
  crosshairGap: 5,
  crosshairDot: false,
  graphicsPreset: 'High',
  renderScale: 1.0,
  shadowsEnabled: true,
  effectsQuality: 'high',
  antialiasing: true,
  viewDistance: 160,
  fpsLimit: 0,
  masterVolume: 0.75,
  sfxVolume: 0.85,
  musicVolume: 0.45,
  voiceVolume: 0.8,
  muted: false,
  mobileHudOpacity: 0.82,
  mobileHudScale: 1.0,
  keybinds: DEFAULT_KEYBINDS,
  mobileLayout: DEFAULT_MOBILE_LAYOUT,
};

export const PLAYER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizePlayerCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  const urlMatch = /[?&](?:partyInvite|playerCode|code)=([a-zA-Z0-9_-]+)/i.exec(trimmed);
  if (urlMatch?.[1]) {
    candidate = urlMatch[1];
  }
  const embeddedMatch = /\bVAL[-\s]?([A-HJ-NP-Z2-9]{6})\b/i.exec(candidate);
  if (embeddedMatch?.[1]) {
    return `VAL-${embeddedMatch[1].toUpperCase()}`;
  }
  const stripped = candidate.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const six = stripped.startsWith('VAL') && stripped.length === 9 ? stripped.slice(3) : stripped;
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(six)) return null;
  return `VAL-${six}`;
}

export function generateDeterministicPlayerCode(seed: string): string {
  let code = '';
  let h1 = 2166136261;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 16777619);
    h2 = Math.imul(h2 ^ (ch + i * 31), 2246822519);
  }
  for (let idx = 0; idx < 6; idx++) {
    const mixed = (idx % 2 === 0 ? h1 : h2) >>> (idx * 4);
    const charIndex = Math.abs((mixed ^ (idx * 7)) % PLAYER_CODE_ALPHABET.length);
    code += PLAYER_CODE_ALPHABET[charIndex];
    h1 = Math.imul(h1 ^ 0x85ebca6b, 16777619);
    h2 = Math.imul(h2 ^ 0xc2b2ae35, 2246822519);
  }
  return `VAL-${code}`;
}

export function generateRandomGuestPlayerCode(): string {
  const bytes = new Uint8Array(6);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += PLAYER_CODE_ALPHABET[bytes[i] % PLAYER_CODE_ALPHABET.length];
  }
  return `VAL-${suffix}`;
}

export interface ProfileBannerSpec {
  id: string;
  name: string;
  subtitle: string;
  gradient: string;
  accentHex: string;
  gridColor: string;
}

export const PROFILE_BANNERS: ProfileBannerSpec[] = [
  {
    id: 'orbital_crimson',
    name: 'Orbital Vanguard',
    subtitle: 'Helios Orbital Strike Wing',
    gradient: 'linear-gradient(135deg, #1E1018 0%, #3F1222 45%, #0D131F 100%)',
    accentHex: '#FF3B4E',
    gridColor: 'rgba(255, 59, 78, 0.14)',
  },
  {
    id: 'cobalt_telemetry',
    name: 'Cobalt Telemetry',
    subtitle: 'Recon Signal Division',
    gradient: 'linear-gradient(135deg, #091B26 0%, #103846 48%, #0C121D 100%)',
    accentHex: '#00D1B2',
    gridColor: 'rgba(0, 209, 178, 0.14)',
  },
  {
    id: 'helios_gold',
    name: 'Helios Sovereign',
    subtitle: 'Apex Command Directive',
    gradient: 'linear-gradient(135deg, #1C160C 0%, #3E2D10 48%, #0E121B 100%)',
    accentHex: '#F59E0B',
    gridColor: 'rgba(245, 158, 11, 0.14)',
  },
  {
    id: 'void_prism',
    name: 'Nightfall Phase',
    subtitle: 'Experimental Warp Corps',
    gradient: 'linear-gradient(135deg, #161026 0%, #2D184A 50%, #0B0F19 100%)',
    accentHex: '#A855F7',
    gridColor: 'rgba(168, 85, 247, 0.15)',
  },
  {
    id: 'jade_sentinel',
    name: 'Bastion Line',
    subtitle: 'Perimeter Defense Core',
    gradient: 'linear-gradient(135deg, #0A1E1A 0%, #123B31 48%, #0C121C 100%)',
    accentHex: '#10B981',
    gridColor: 'rgba(16, 185, 129, 0.14)',
  },
  {
    id: 'kharak_dusk',
    name: 'Kharak Relay',
    subtitle: 'Frontier Desert Ops',
    gradient: 'linear-gradient(135deg, #21150F 0%, #44291A 48%, #0E121A 100%)',
    accentHex: '#FB923C',
    gridColor: 'rgba(251, 146, 60, 0.14)',
  },
];

export interface OperativeTitleSpec {
  id: string;
  label: string;
  requirement: string;
}

export const OPERATIVE_TITLES: OperativeTitleSpec[] = [
  { id: 'vanguard_initiate', label: 'Vanguard Operative', requirement: 'Default Service Title' },
  { id: 'sector_tactician', label: 'Sector Tactician', requirement: 'Strategy & Plant Specialist' },
  { id: 'sharpshooter_prime', label: 'Surgical Marksman', requirement: 'Precision Aim Division' },
  { id: 'orbital_breacher', label: 'Orbital Breacher', requirement: 'First-Entry Vanguard' },
  { id: 'nightfall_ghost', label: 'Nightfall Phantom', requirement: 'Stealth Flank Protocol' },
  { id: 'bastion_anchor', label: 'Bastion Anchor', requirement: 'Site Lockdown Specialist' },
  { id: 'squad_commander', label: 'Squad Commander', requirement: 'Party Lead Designation' },
  { id: 'apex_contender', label: 'Apex Contender', requirement: 'Competitive Circuit' },
];

