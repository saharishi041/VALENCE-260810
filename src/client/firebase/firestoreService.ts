import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { AGENTS } from '../../../shared/constants/agents.ts';
import { WEAPONS } from '../../../shared/constants/weapons.ts';
import {
  ACHIEVEMENTS,
  DAILY_MISSIONS,
  DEFAULT_KEYBINDS,
  DEFAULT_MOBILE_LAYOUT,
  DEFAULT_SETTINGS,
  FIRST_WIN_DAILY_BONUS_COINS,
  HIGH_DAMAGE_BONUS_COINS,
  LEVEL_UP_BONUS_COINS,
  MATCH_MVP_BONUS_COINS,
  MOBILE_LAYOUT_PRESETS,
  MULTIPLAYER_SQUAD_BONUS_COINS,
  REFLEX_DRILL_ACCURACY_BONUS_COINS,
  REFLEX_DRILL_BASE_COINS,
  REFLEX_DRILL_DAILY_LIMIT,
  REFLEX_DRILL_TARGET_GOAL,
  STARTER_AGENT_IDS,
  STARTER_WEAPON_IDS,
  WEAPON_SKINS,
  computeRankTier,
  generateDeterministicPlayerCode,
  generateRandomGuestPlayerCode,
  getDailyCheckInReward,
  normalizePlayerCode,
  xpForNextLevel,
  type MissionMetric,
} from '../../../shared/constants/progression.ts';
import type {
  CloudLobbyInvite,
  FriendPresenceItem,
  FriendRecord,
  GameModeId,
  GameSettings,
  LeaderboardRow,
  MapId,
  MatchHistoryRecord,
  NotificationItem,
  PlayerProfile,
  PublicOperativeCard,
  WeaponId,
} from '../../../shared/types/game.ts';
import { OperationType, auth, db, handleFirestoreError } from './firebase.ts';

const GUEST_PROFILE_STORAGE_KEY = 'valence_guest_profile_v1';
const GUEST_FRIENDS_STORAGE_KEY = 'valence_guest_friends_v1';
const GUEST_PRIMARY_LOCK_KEY = 'valence_guest_primary_lock_v1';
const TAB_ID_SESSION_KEY = 'valence_tab_id_v1';
const TAB_GUEST_PROFILE_KEY = 'valence_tab_guest_profile_v1';
const TAB_GUEST_FRIENDS_KEY = 'valence_tab_guest_friends_v1';

let guestLockHeartbeatStarted = false;

function getTabId(): string {
  if (typeof window === 'undefined' || !window.sessionStorage) return 'tab_default';
  let id = window.sessionStorage.getItem(TAB_ID_SESSION_KEY);
  if (!id) {
    id = `tab_${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(TAB_ID_SESSION_KEY, id);
  }
  return id;
}

function isIsolatedGuestTab(): boolean {
  if (typeof window === 'undefined' || !window.sessionStorage) return false;
  return Boolean(window.sessionStorage.getItem(TAB_GUEST_PROFILE_KEY));
}

function startPrimaryGuestHeartbeat(tabId: string): void {
  if (guestLockHeartbeatStarted || typeof window === 'undefined' || !window.localStorage) return;
  guestLockHeartbeatStarted = true;
  const writeLock = () => {
    try {
      window.localStorage.setItem(GUEST_PRIMARY_LOCK_KEY, JSON.stringify({ tabId, ts: Date.now() }));
    } catch {
      // Ignore
    }
  };
  writeLock();
  window.setInterval(writeLock, 2500);
  window.addEventListener('beforeunload', () => {
    try {
      const raw = window.localStorage.getItem(GUEST_PRIMARY_LOCK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { tabId?: string };
        if (parsed.tabId === tabId) {
          window.localStorage.removeItem(GUEST_PRIMARY_LOCK_KEY);
        }
      }
    } catch {
      // Ignore
    }
  });
}

function sanitizePlayerName(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\- ]/g, '').trim().slice(0, 24);
  return cleaned.length >= 2 ? cleaned : 'Player';
}

function sanitizeTag(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8);
  return cleaned.length >= 2 ? cleaned : 'VAL1';
}

function sanitizeBio(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim().slice(0, 140);
}

function sanitizeSafeId(raw: string | undefined, fallback: string, maxLen = 32): string {
  if (!raw) return fallback;
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, maxLen);
  return cleaned.length >= 1 ? cleaned : fallback;
}

export function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

const VALID_RANK_TIERS: readonly PlayerProfile['rankTier'][] = [
  'Ironplate',
  'Bronze',
  'Silver',
  'Gold',
  'Platinum',
  'Diamond',
  'Ascendant',
  'Apex',
];

function normalizeRankTier(raw: unknown, rankPoints: number): PlayerProfile['rankTier'] {
  if (typeof raw === 'string' && (VALID_RANK_TIERS as readonly string[]).includes(raw)) {
    return raw as PlayerProfile['rankTier'];
  }
  return computeRankTier(rankPoints);
}

function normalizeDateKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const candidate = raw.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(candidate) ? candidate : '';
}

function normalizeBoundedStringArray(raw: unknown, maxLen = 32, fallback: string[] = []): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string') {
      const clean = item.trim().slice(0, 64);
      if (clean.length >= 1) seen.add(clean);
    }
  }
  const out = Array.from(seen).slice(0, maxLen);
  return out.length > 0 ? out : [...fallback];
}

function normalizeEquippedSkins(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (Object.keys(out).length >= 32) break;
      if (typeof v === 'string') {
        const cleanKey = sanitizeSafeId(k, '', 32);
        const cleanVal = sanitizeSafeId(v, '', 48);
        if (cleanKey && cleanVal) out[cleanKey] = cleanVal;
      }
    }
  }
  if (!out.vanguard_ar) out.vanguard_ar = 'standard_matte';
  return out;
}

function emptyMissionProgress(): Record<MissionMetric, number> {
  return { kills: 0, headshots: 0, matches: 0, wins: 0, damage: 0, drills: 0 };
}

function normalizeMissions(
  missionDate?: unknown,
  rawProgress?: unknown,
  rawClaimed?: unknown
): {
  missionDate: string;
  missionProgress: Record<MissionMetric, number>;
  claimedMissions: string[];
} {
  const today = getTodayDateKey();
  if (typeof missionDate === 'string' && normalizeDateKey(missionDate) === today) {
    const p = (rawProgress && typeof rawProgress === 'object' ? rawProgress : {}) as Record<string, unknown>;
    return {
      missionDate: today,
      missionProgress: {
        kills: Math.max(0, Math.round(Number(p.kills || 0))),
        headshots: Math.max(0, Math.round(Number(p.headshots || 0))),
        matches: Math.max(0, Math.round(Number(p.matches || 0))),
        wins: Math.max(0, Math.round(Number(p.wins || 0))),
        damage: Math.max(0, Math.round(Number(p.damage || 0))),
        drills: Math.max(0, Math.round(Number(p.drills || 0))),
      },
      claimedMissions: normalizeBoundedStringArray(rawClaimed, 16, []),
    };
  }
  return {
    missionDate: today,
    missionProgress: emptyMissionProgress(),
    claimedMissions: [],
  };
}

export function getYesterdayDateKey(): string {
  return new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
}

function normalizeUnlockedAgents(raw: unknown, equippedAgent?: string): string[] {
  const validIds = new Set(AGENTS.map((a) => a.id));
  const out = new Set<string>(STARTER_AGENT_IDS);
  if (Array.isArray(raw)) {
    for (const id of raw) {
      if (typeof id === 'string' && validIds.has(id)) out.add(id);
    }
  }
  if (equippedAgent && validIds.has(equippedAgent)) {
    out.add(equippedAgent);
  }
  return Array.from(out).slice(0, 32);
}

function normalizeUnlockedWeapons(raw: unknown): WeaponId[] {
  const out = new Set<WeaponId>(STARTER_WEAPON_IDS);
  if (Array.isArray(raw)) {
    for (const id of raw) {
      if (typeof id === 'string' && id in WEAPONS) out.add(id as WeaponId);
    }
  }
  return Array.from(out).slice(0, 32);
}

function countNonStarterUnlocks(profile: {
  unlockedSkins?: string[];
  unlockedAgents?: string[];
  unlockedWeapons?: WeaponId[];
}): number {
  const paidSkins = (profile.unlockedSkins || []).filter((id) => id !== 'standard_matte').length;
  const paidAgents = (profile.unlockedAgents || []).filter((id) => !STARTER_AGENT_IDS.includes(id)).length;
  const paidWeapons = (profile.unlockedWeapons || []).filter((id) => !STARTER_WEAPON_IDS.includes(id)).length;
  return paidSkins + paidAgents + paidWeapons;
}

function awardCollectorAchievements(totalUnlocks: number, nextAchievements: string[]): number {
  let bonus = 0;
  if (totalUnlocks >= 3 && !nextAchievements.includes('collector')) {
    nextAchievements.push('collector');
    bonus += ACHIEVEMENTS.find((a) => a.id === 'collector')?.rewardCoins ?? 200;
  }
  if (totalUnlocks >= 5 && !nextAchievements.includes('arsenal_master')) {
    nextAchievements.push('arsenal_master');
    bonus += ACHIEVEMENTS.find((a) => a.id === 'arsenal_master')?.rewardCoins ?? 350;
  }
  return bonus;
}

function buildGuestPayload(profile: PlayerProfile): string {
  return JSON.stringify({
    playerCode: profile.playerCode,
    username: profile.username,
    tag: profile.tag,
    bio: profile.bio || '',
    bannerId: profile.bannerId || 'cobalt_telemetry',
    titleId: profile.titleId || 'vanguard_initiate',
    showcaseAgentId: profile.showcaseAgentId || profile.equippedAgent || 'kael',
    showcaseWeaponId: profile.showcaseWeaponId || 'vanguard_ar',
    level: profile.level,
    xp: profile.xp,
    credits: profile.credits,
    rankTier: profile.rankTier,
    rankPoints: profile.rankPoints,
    wins: profile.wins,
    losses: profile.losses,
    kills: profile.kills,
    deaths: profile.deaths,
    headshots: profile.headshots,
    matchesPlayed: profile.matchesPlayed,
    equippedAgent: profile.equippedAgent,
    unlockedAgents: normalizeUnlockedAgents(profile.unlockedAgents, profile.equippedAgent),
    unlockedWeapons: normalizeUnlockedWeapons(profile.unlockedWeapons),
    unlockedSkins: profile.unlockedSkins,
    achievements: profile.achievements,
    equippedSkins: profile.equippedSkins,
    missionDate: profile.missionDate,
    missionProgress: profile.missionProgress,
    claimedMissions: profile.claimedMissions,
    lastDailyClaimDate: profile.lastDailyClaimDate || '',
    loginStreak: profile.loginStreak ?? 0,
    firstWinDate: profile.firstWinDate || '',
  });
}

function saveGuestProfileToStorage(profile: PlayerProfile): void {
  if (typeof window === 'undefined') return;
  const payload = buildGuestPayload(profile);
  try {
    if (isIsolatedGuestTab() && window.sessionStorage) {
      window.sessionStorage.setItem(TAB_GUEST_PROFILE_KEY, payload);
    } else if (window.localStorage) {
      window.localStorage.setItem(GUEST_PROFILE_STORAGE_KEY, payload);
    }
  } catch {
    // Ignore storage quota errors
  }
}

const AUTH_PROFILE_BACKUP_KEY_PREFIX = 'valence_auth_profile_';

export function saveAuthProfileBackup(profile: PlayerProfile): void {
  if (typeof window === 'undefined' || !window.localStorage || !profile.uid || profile.uid === 'guest_local') return;
  try {
    window.localStorage.setItem(`${AUTH_PROFILE_BACKUP_KEY_PREFIX}${profile.uid}`, JSON.stringify(profile));
  } catch {
    // Ignore storage quota
  }
}

export function getAuthProfileBackup(uid: string): Partial<PlayerProfile> | null {
  if (typeof window === 'undefined' || !window.localStorage || !uid || uid === 'guest_local') return null;
  try {
    const raw = window.localStorage.getItem(`${AUTH_PROFILE_BACKUP_KEY_PREFIX}${uid}`);
    if (raw) return JSON.parse(raw) as Partial<PlayerProfile>;
  } catch {
    return null;
  }
  return null;
}

export function createDefaultGuestProfile(name?: string): PlayerProfile {
  let saved: Record<string, unknown> | null = null;
  let useTabSession = false;

  if (typeof window !== 'undefined') {
    const tabId = getTabId();
    // 1. If this tab already has an isolated per-tab guest session (2nd tab in same browser), keep it
    if (window.sessionStorage) {
      try {
        const tabRaw = window.sessionStorage.getItem(TAB_GUEST_PROFILE_KEY);
        if (tabRaw) {
          saved = JSON.parse(tabRaw) as Record<string, unknown>;
          useTabSession = true;
        }
      } catch {
        saved = null;
      }
    }

    // 2. Otherwise check if another live tab owns the primary localStorage guest profile
    if (!useTabSession && window.localStorage) {
      let ownedByAnotherLiveTab = false;
      try {
        const lockRaw = window.localStorage.getItem(GUEST_PRIMARY_LOCK_KEY);
        if (lockRaw) {
          const lock = JSON.parse(lockRaw) as { tabId?: string; ts?: number };
          if (lock.tabId && lock.tabId !== tabId && typeof lock.ts === 'number' && Date.now() - lock.ts < 8000) {
            ownedByAnotherLiveTab = true;
          }
        }
      } catch {
        ownedByAnotherLiveTab = false;
      }

      if (ownedByAnotherLiveTab) {
        useTabSession = true;
        saved = null;
      } else {
        startPrimaryGuestHeartbeat(tabId);
        try {
          const raw = window.localStorage.getItem(GUEST_PROFILE_STORAGE_KEY);
          if (raw) saved = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          saved = null;
        }
      }
    }
  }

  const persistedCode = normalizePlayerCode(String(saved?.playerCode || '')) || generateRandomGuestPlayerCode();
  const defaultName = name || `Player-${persistedCode.slice(-4)}`;
  const rawSavedName = typeof saved?.username === 'string' ? saved.username : '';
  const savedName =
    rawSavedName &&
    rawSavedName !== 'VanguardOp' &&
    rawSavedName !== 'Operative' &&
    !rawSavedName.startsWith('Vanguard-')
      ? rawSavedName
      : '';
  const equippedAgent = sanitizeSafeId(saved?.equippedAgent as string | undefined, 'kael');
  const missions = normalizeMissions(saved?.missionDate, saved?.missionProgress, saved?.claimedMissions);

  const profile: PlayerProfile = {
    uid: 'guest_local',
    playerCode: persistedCode,
    username: sanitizePlayerName(savedName || defaultName),
    tag: 'VAL1',
    bio: sanitizeBio(String(saved?.bio || '')),
    bannerId: sanitizeSafeId(saved?.bannerId as string | undefined, 'cobalt_telemetry'),
    titleId: sanitizeSafeId(saved?.titleId as string | undefined, 'vanguard_initiate'),
    showcaseAgentId: sanitizeSafeId(saved?.showcaseAgentId as string | undefined, equippedAgent),
    showcaseWeaponId: sanitizeSafeId(saved?.showcaseWeaponId as string | undefined, 'vanguard_ar') as WeaponId,
    level: Math.max(1, Number(saved?.level || 1)),
    xp: Math.max(0, Number(saved?.xp || 0)),
    credits: saved?.credits !== undefined ? Math.max(0, Number(saved.credits)) : 500,
    rankTier: (saved?.rankTier as PlayerProfile['rankTier']) || 'Silver',
    rankPoints: saved?.rankPoints !== undefined ? Math.max(0, Number(saved.rankPoints)) : 500,
    wins: Math.max(0, Number(saved?.wins || 0)),
    losses: Math.max(0, Number(saved?.losses || 0)),
    kills: Math.max(0, Number(saved?.kills || 0)),
    deaths: Math.max(0, Number(saved?.deaths || 0)),
    headshots: Math.max(0, Number(saved?.headshots || 0)),
    matchesPlayed: Math.max(0, Number(saved?.matchesPlayed || 0)),
    equippedAgent,
    unlockedAgents: normalizeUnlockedAgents(saved?.unlockedAgents, equippedAgent),
    unlockedWeapons: normalizeUnlockedWeapons(saved?.unlockedWeapons),
    unlockedSkins: Array.isArray(saved?.unlockedSkins)
      ? (saved!.unlockedSkins as string[]).slice(0, 32)
      : ['standard_matte'],
    achievements: Array.isArray(saved?.achievements) ? (saved!.achievements as string[]).slice(0, 32) : [],
    equippedSkins:
      saved?.equippedSkins && typeof saved.equippedSkins === 'object'
        ? (saved.equippedSkins as Record<string, string>)
        : { vanguard_ar: 'standard_matte' },
    missionDate: missions.missionDate,
    missionProgress: missions.missionProgress,
    claimedMissions: missions.claimedMissions,
    lastDailyClaimDate: typeof saved?.lastDailyClaimDate === 'string' ? saved.lastDailyClaimDate : '',
    loginStreak: Math.max(0, Number(saved?.loginStreak || 0)),
    firstWinDate: typeof saved?.firstWinDate === 'string' ? saved.firstWinDate : '',
  };
  if (useTabSession && typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.setItem(TAB_GUEST_PROFILE_KEY, buildGuestPayload(profile));
    } catch {
      // Ignore
    }
  } else {
    saveGuestProfileToStorage(profile);
  }
  return profile;
}

function buildPlayerDirectoryPayload(profile: PlayerProfile) {
  const showcaseWeaponId = sanitizeSafeId(profile.showcaseWeaponId, 'vanguard_ar') as WeaponId;
  const showcaseSkinId = sanitizeSafeId(profile.equippedSkins?.[showcaseWeaponId], 'standard_matte', 48);
  const safeRp = clampInt(profile.rankPoints, 500, 0, 10000);
  return {
    playerCode: normalizePlayerCode(profile.playerCode || '') || generateDeterministicPlayerCode(profile.uid),
    uid: profile.uid,
    username: sanitizePlayerName(profile.username),
    tag: sanitizeTag(profile.tag || 'VAL1'),
    level: clampInt(profile.level, 1, 1, 999),
    rankTier: normalizeRankTier(profile.rankTier, safeRp),
    rankPoints: safeRp,
    bio: sanitizeBio(profile.bio || ''),
    bannerId: sanitizeSafeId(profile.bannerId, 'cobalt_telemetry'),
    titleId: sanitizeSafeId(profile.titleId, 'vanguard_initiate'),
    showcaseAgentId: sanitizeSafeId(profile.showcaseAgentId || profile.equippedAgent, 'kael'),
    showcaseWeaponId,
    showcaseSkinId,
    wins: clampInt(profile.wins, 0, 0, 1000000),
    kills: clampInt(profile.kills, 0, 0, 10000000),
    deaths: clampInt(profile.deaths, 0, 0, 10000000),
    matchesPlayed: clampInt(profile.matchesPlayed, 0, 0, 1000000),
    updatedAt: serverTimestamp(),
  };
}

function buildUserProfileDocumentPayload(profile: PlayerProfile, includeCreatedAt = false): Record<string, unknown> {
  const safeRp = clampInt(profile.rankPoints, 500, 0, 10000);
  const safeEquippedAgent = sanitizeSafeId(profile.equippedAgent, 'kael');
  const missions = normalizeMissions(profile.missionDate, profile.missionProgress, profile.claimedMissions);
  return {
    uid: profile.uid,
    playerCode: normalizePlayerCode(profile.playerCode || '') || generateDeterministicPlayerCode(profile.uid),
    username: sanitizePlayerName(profile.username || 'Player'),
    tag: sanitizeTag(profile.tag || 'VAL1'),
    bio: sanitizeBio(profile.bio || ''),
    bannerId: sanitizeSafeId(profile.bannerId, 'cobalt_telemetry'),
    titleId: sanitizeSafeId(profile.titleId, 'vanguard_initiate'),
    showcaseAgentId: sanitizeSafeId(profile.showcaseAgentId || safeEquippedAgent, safeEquippedAgent),
    showcaseWeaponId: sanitizeSafeId(profile.showcaseWeaponId, 'vanguard_ar'),
    level: clampInt(profile.level, 1, 1, 999),
    xp: clampInt(profile.xp, 0, 0, 100000000),
    credits: clampInt(profile.credits, 500, 0, 10000000),
    rankTier: normalizeRankTier(profile.rankTier, safeRp),
    rankPoints: safeRp,
    wins: clampInt(profile.wins, 0, 0, 1000000),
    losses: clampInt(profile.losses, 0, 0, 1000000),
    kills: clampInt(profile.kills, 0, 0, 10000000),
    deaths: clampInt(profile.deaths, 0, 0, 10000000),
    headshots: clampInt(profile.headshots, 0, 0, 10000000),
    matchesPlayed: clampInt(profile.matchesPlayed, 0, 0, 1000000),
    equippedAgent: safeEquippedAgent,
    unlockedAgents: normalizeUnlockedAgents(profile.unlockedAgents, safeEquippedAgent),
    unlockedWeapons: normalizeUnlockedWeapons(profile.unlockedWeapons),
    unlockedSkins: normalizeBoundedStringArray(profile.unlockedSkins, 32, ['standard_matte']),
    achievements: normalizeBoundedStringArray(profile.achievements, 32, []),
    equippedSkins: normalizeEquippedSkins(profile.equippedSkins),
    missionDate: missions.missionDate,
    missionProgress: missions.missionProgress,
    claimedMissions: missions.claimedMissions,
    lastDailyClaimDate: normalizeDateKey(profile.lastDailyClaimDate),
    loginStreak: clampInt(profile.loginStreak, 0, 0, 3650),
    firstWinDate: normalizeDateKey(profile.firstWinDate),
    ...(includeCreatedAt ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  };
}

async function updateUserDocumentWithRecovery(
  profile: PlayerProfile,
  patch: Record<string, unknown>,
  contextLabel: string
): Promise<void> {
  if (!profile.uid || profile.uid === 'guest_local') return;
  if (!auth.currentUser || auth.currentUser.uid !== profile.uid) return;
  const path = `users/${profile.uid}`;
  const userRef = doc(db, 'users', profile.uid);
  try {
    await updateDoc(userRef, {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const errCode = (error as { code?: string })?.code;
    if (errCode === 'not-found') {
      try {
        await setDoc(userRef, buildUserProfileDocumentPayload(profile, true));
        return;
      } catch (createErr) {
        try {
          handleFirestoreError(createErr, OperationType.WRITE, path);
        } catch (loggingError) {
          console.warn(`Firestore ${contextLabel} auto-create deferred:`, loggingError);
        }
        return;
      }
    }
    try {
      handleFirestoreError(error, OperationType.UPDATE, path);
    } catch (loggingError) {
      console.warn(`Firestore ${contextLabel} deferred sync:`, loggingError);
    }
  }
}

export async function ensureUserProfile(user: User): Promise<{ profile: PlayerProfile; settings: GameSettings }> {
  const userPath = `users/${user.uid}`;
  const privatePath = `users/${user.uid}/private/account`;
  const lbPath = `leaderboard/${user.uid}`;

  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      let loadedSettings: GameSettings = {
        ...DEFAULT_SETTINGS,
        keybinds: { ...DEFAULT_KEYBINDS },
        mobileLayout: {
          ...DEFAULT_MOBILE_LAYOUT,
          positions: { ...DEFAULT_MOBILE_LAYOUT.positions },
        },
      };
      try {
        const privSnap = await getDoc(doc(db, 'users', user.uid, 'private', 'account'));
        if (privSnap.exists() && privSnap.data().settings) {
          const raw = privSnap.data().settings as Partial<GameSettings>;
          const loadedPreset = raw.mobileLayout?.preset;
          const basePositions =
            loadedPreset === 'claw_4'
              ? MOBILE_LAYOUT_PRESETS.claw_4
              : DEFAULT_MOBILE_LAYOUT.positions;
          loadedSettings = {
            ...DEFAULT_SETTINGS,
            ...raw,
            keybinds: {
              ...DEFAULT_KEYBINDS,
              ...(raw.keybinds || {}),
            },
            mobileLayout: {
              ...DEFAULT_MOBILE_LAYOUT,
              ...(raw.mobileLayout || {}),
              positions:
                loadedPreset === 'custom'
                  ? { ...basePositions, ...(raw.mobileLayout?.positions || {}) }
                  : { ...basePositions },
            },
          };
        }
      } catch {
        // Ignore private settings read failure
      }

      const missions = normalizeMissions(data.missionDate, data.missionProgress, data.claimedMissions);
      const existingCode = normalizePlayerCode(String(data.playerCode || ''));
      const resolvedCode = existingCode || generateDeterministicPlayerCode(user.uid);
      const backup = getAuthProfileBackup(user.uid);
      const equippedAgent = sanitizeSafeId(
        String(data.equippedAgent || backup?.equippedAgent || 'kael'),
        'kael'
      );
      const baseUnlockedAgents = normalizeUnlockedAgents(data.unlockedAgents, equippedAgent);
      const mergedUnlockedAgents = Array.from(
        new Set([
          ...baseUnlockedAgents,
          ...(Array.isArray(backup?.unlockedAgents) ? backup.unlockedAgents : []),
        ])
      ).slice(0, 32);

      const baseUnlockedWeapons = normalizeUnlockedWeapons(data.unlockedWeapons);
      const mergedUnlockedWeapons = Array.from(
        new Set([
          ...baseUnlockedWeapons,
          ...(Array.isArray(backup?.unlockedWeapons) ? backup.unlockedWeapons : []),
        ])
      ).slice(0, 32);

      const baseUnlockedSkins = normalizeBoundedStringArray(data.unlockedSkins, 32, ['standard_matte']);
      const mergedUnlockedSkins = normalizeBoundedStringArray(
        [
          ...baseUnlockedSkins,
          ...(Array.isArray(backup?.unlockedSkins) ? backup.unlockedSkins : []),
        ],
        32,
        ['standard_matte']
      );

      const baseAchievements = normalizeBoundedStringArray(data.achievements, 32, []);
      const mergedAchievements = normalizeBoundedStringArray(
        [
          ...baseAchievements,
          ...(Array.isArray(backup?.achievements) ? backup.achievements : []),
        ],
        32,
        []
      );

      const safeRp = clampInt(data.rankPoints ?? backup?.rankPoints ?? 500, 500, 0, 10000);
      const cleanUsername = sanitizePlayerName(
        String(data.username || user.displayName || user.email?.split('@')[0] || 'Player')
      );
      const cleanTag = sanitizeTag(String(data.tag || 'VAL1'));
      const cleanRankTier = normalizeRankTier(data.rankTier, safeRp);
      const cleanLastDaily = normalizeDateKey(data.lastDailyClaimDate);
      const cleanFirstWin = normalizeDateKey(data.firstWinDate);

      const profile: PlayerProfile = {
        uid: user.uid,
        playerCode: resolvedCode,
        username: cleanUsername,
        tag: cleanTag,
        bio: sanitizeBio(String(data.bio || '')),
        bannerId: sanitizeSafeId(data.bannerId as string | undefined, 'cobalt_telemetry'),
        titleId: sanitizeSafeId(data.titleId as string | undefined, 'vanguard_initiate'),
        showcaseAgentId: sanitizeSafeId(data.showcaseAgentId as string | undefined, equippedAgent),
        showcaseWeaponId: sanitizeSafeId(data.showcaseWeaponId as string | undefined, 'vanguard_ar') as WeaponId,
        level: clampInt(data.level, 1, 1, 999),
        xp: clampInt(data.xp, 0, 0, 100000000),
        credits: clampInt(data.credits ?? (backup?.credits ?? 500), 500, 0, 10000000),
        rankTier: cleanRankTier,
        rankPoints: safeRp,
        wins: clampInt(data.wins, 0, 0, 1000000),
        losses: clampInt(data.losses, 0, 0, 1000000),
        kills: clampInt(data.kills, 0, 0, 10000000),
        deaths: clampInt(data.deaths, 0, 0, 10000000),
        headshots: clampInt(data.headshots, 0, 0, 10000000),
        matchesPlayed: clampInt(data.matchesPlayed, 0, 0, 1000000),
        equippedAgent,
        unlockedAgents: mergedUnlockedAgents,
        unlockedWeapons: mergedUnlockedWeapons,
        unlockedSkins: mergedUnlockedSkins,
        achievements: mergedAchievements,
        equippedSkins: normalizeEquippedSkins(data.equippedSkins),
        ...missions,
        lastDailyClaimDate: cleanLastDaily,
        loginStreak: clampInt(data.loginStreak, 0, 0, 3650),
        firstWinDate: cleanFirstWin,
      };

      // Repair missing/legacy fields on existing accounts cleanly without triggering permission rejections
      const repairPatch: Record<string, unknown> = {};
      if (data.uid !== user.uid) repairPatch.uid = user.uid;
      if (!existingCode) repairPatch.playerCode = resolvedCode;
      if (data.username !== profile.username) repairPatch.username = profile.username;
      if (data.tag !== profile.tag) repairPatch.tag = profile.tag;
      if (typeof data.bio !== 'string') repairPatch.bio = profile.bio || '';
      if (typeof data.bannerId !== 'string' || !data.bannerId) repairPatch.bannerId = profile.bannerId;
      if (typeof data.titleId !== 'string' || !data.titleId) repairPatch.titleId = profile.titleId;
      if (typeof data.showcaseAgentId !== 'string' || !data.showcaseAgentId) {
        repairPatch.showcaseAgentId = profile.showcaseAgentId;
      }
      if (typeof data.showcaseWeaponId !== 'string' || !data.showcaseWeaponId) {
        repairPatch.showcaseWeaponId = profile.showcaseWeaponId;
      }
      if (data.rankTier !== profile.rankTier) repairPatch.rankTier = profile.rankTier;
      if (!Number.isInteger(data.level)) repairPatch.level = profile.level;
      if (!Number.isInteger(data.xp)) repairPatch.xp = profile.xp;
      if (!Number.isInteger(data.credits)) repairPatch.credits = profile.credits;
      if (!Number.isInteger(data.rankPoints)) repairPatch.rankPoints = profile.rankPoints;
      if (data.lastDailyClaimDate !== undefined && data.lastDailyClaimDate !== cleanLastDaily) {
        repairPatch.lastDailyClaimDate = cleanLastDaily;
      }
      if (data.firstWinDate !== undefined && data.firstWinDate !== cleanFirstWin) {
        repairPatch.firstWinDate = cleanFirstWin;
      }

      if (Object.keys(repairPatch).length > 0) {
        repairPatch.updatedAt = serverTimestamp();
        await updateDoc(doc(db, 'users', user.uid), repairPatch).catch((err) => {
          console.warn('Profile backfill non-fatal error:', err);
        });
      }
      setDoc(doc(db, 'playerDirectory', resolvedCode), buildPlayerDirectoryPayload(profile)).catch(() => {});
      saveAuthProfileBackup(profile);

      return { profile, settings: loadedSettings };
    }

    // Create initial profile atomically with private PII doc + leaderboard entry + playerDirectory lookup card
    const baseName = sanitizePlayerName(user.displayName || user.email?.split('@')[0] || 'Player');
    const tag = 'VAL1';
    const playerCode = generateDeterministicPlayerCode(user.uid);
    const initial: PlayerProfile = {
      uid: user.uid,
      playerCode,
      username: baseName,
      tag,
      bio: '',
      bannerId: 'cobalt_telemetry',
      titleId: 'vanguard_initiate',
      showcaseAgentId: 'kael',
      showcaseWeaponId: 'vanguard_ar',
      level: 1,
      xp: 0,
      credits: 500,
      rankTier: 'Silver',
      rankPoints: 500,
      wins: 0,
      losses: 0,
      kills: 0,
      deaths: 0,
      headshots: 0,
      matchesPlayed: 0,
      equippedAgent: 'kael',
      unlockedAgents: [...STARTER_AGENT_IDS],
      unlockedWeapons: [...STARTER_WEAPON_IDS],
      unlockedSkins: ['standard_matte'],
      achievements: [],
      equippedSkins: { vanguard_ar: 'standard_matte' },
      missionDate: getTodayDateKey(),
      missionProgress: emptyMissionProgress(),
      claimedMissions: [],
      loginStreak: 0,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'users', user.uid), {
      ...initial,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', user.uid, 'private', 'account'), {
      uid: user.uid,
      email: (user.email || 'player@valence.gg').slice(0, 254),
      settings: DEFAULT_SETTINGS,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'leaderboard', user.uid), {
      uid: user.uid,
      username: initial.username,
      tag: initial.tag,
      rankTier: initial.rankTier,
      rankPoints: initial.rankPoints,
      wins: 0,
      kills: 0,
      deaths: 0,
      level: 1,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'playerDirectory', playerCode), buildPlayerDirectoryPayload(initial));
    batch.set(doc(db, 'users', user.uid, 'notifications', 'welcome_1'), {
      ownerUid: user.uid,
      title: 'Welcome to VALENCE',
      body: `Your permanent Player Code (${playerCode}) and 500 Valence Coins (VC) are ready.`,
      type: 'system',
      read: false,
      createdAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch {
      await setDoc(doc(db, 'users', user.uid), buildUserProfileDocumentPayload(initial, true));
    }
    saveAuthProfileBackup(initial);
    return {
      profile: initial,
      settings: {
        ...DEFAULT_SETTINGS,
        keybinds: { ...DEFAULT_KEYBINDS },
        mobileLayout: {
          ...DEFAULT_MOBILE_LAYOUT,
          positions: { ...DEFAULT_MOBILE_LAYOUT.positions },
        },
      },
    };
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, `${userPath} | ${privatePath} | ${lbPath}`);
    } catch (loggingError) {
      console.warn('Firestore ensureUserProfile fallback active:', loggingError);
    }
    const backup = getAuthProfileBackup(user.uid);
    const fallbackCode = normalizePlayerCode(String(backup?.playerCode || '')) || generateDeterministicPlayerCode(user.uid);
    const fallbackProfile: PlayerProfile = {
      uid: user.uid,
      playerCode: fallbackCode,
      username: backup?.username || sanitizePlayerName(user.displayName || user.email?.split('@')[0] || 'Player'),
      tag: backup?.tag || 'VAL1',
      bio: backup?.bio || '',
      bannerId: backup?.bannerId || 'cobalt_telemetry',
      titleId: backup?.titleId || 'vanguard_initiate',
      showcaseAgentId: backup?.showcaseAgentId || backup?.equippedAgent || 'kael',
      showcaseWeaponId: backup?.showcaseWeaponId || 'vanguard_ar',
      level: backup?.level ?? 1,
      xp: backup?.xp ?? 0,
      credits: backup?.credits ?? 500,
      rankTier: backup?.rankTier || 'Silver',
      rankPoints: backup?.rankPoints ?? 500,
      wins: backup?.wins ?? 0,
      losses: backup?.losses ?? 0,
      kills: backup?.kills ?? 0,
      deaths: backup?.deaths ?? 0,
      headshots: backup?.headshots ?? 0,
      matchesPlayed: backup?.matchesPlayed ?? 0,
      equippedAgent: backup?.equippedAgent || 'kael',
      unlockedAgents: normalizeUnlockedAgents(backup?.unlockedAgents, backup?.equippedAgent || 'kael'),
      unlockedWeapons: normalizeUnlockedWeapons(backup?.unlockedWeapons),
      unlockedSkins: backup?.unlockedSkins || ['standard_matte'],
      achievements: backup?.achievements || [],
      equippedSkins: backup?.equippedSkins || { vanguard_ar: 'standard_matte' },
      missionDate: backup?.missionDate || getTodayDateKey(),
      missionProgress: backup?.missionProgress || emptyMissionProgress(),
      claimedMissions: backup?.claimedMissions || [],
      lastDailyClaimDate: backup?.lastDailyClaimDate || '',
      loginStreak: backup?.loginStreak ?? 0,
      firstWinDate: backup?.firstWinDate || '',
    };
    return {
      profile: fallbackProfile,
      settings: {
        ...DEFAULT_SETTINGS,
        keybinds: { ...DEFAULT_KEYBINDS },
        mobileLayout: {
          ...DEFAULT_MOBILE_LAYOUT,
          positions: { ...DEFAULT_MOBILE_LAYOUT.positions },
        },
      },
    };
  }
}

export interface ProfileUpdateInput {
  username?: string;
  tag?: string;
  bio?: string;
  bannerId?: string;
  titleId?: string;
  showcaseAgentId?: string;
  showcaseWeaponId?: WeaponId;
  equippedAgent?: string;
  equippedSkins?: Record<string, string>;
}

export async function updatePlayerProfileInFirestore(
  currentProfile: PlayerProfile,
  updates: ProfileUpdateInput
): Promise<PlayerProfile> {
  const nextProfile: PlayerProfile = {
    ...currentProfile,
    ...(updates.username !== undefined ? { username: sanitizePlayerName(updates.username) } : {}),
    ...(updates.tag !== undefined ? { tag: sanitizeTag(updates.tag) } : {}),
    ...(updates.bio !== undefined ? { bio: sanitizeBio(updates.bio) } : {}),
    ...(updates.bannerId !== undefined ? { bannerId: sanitizeSafeId(updates.bannerId, 'cobalt_telemetry') } : {}),
    ...(updates.titleId !== undefined ? { titleId: sanitizeSafeId(updates.titleId, 'vanguard_initiate') } : {}),
    ...(updates.showcaseAgentId !== undefined
      ? { showcaseAgentId: sanitizeSafeId(updates.showcaseAgentId, currentProfile.equippedAgent) }
      : {}),
    ...(updates.showcaseWeaponId !== undefined
      ? { showcaseWeaponId: sanitizeSafeId(updates.showcaseWeaponId, 'vanguard_ar') as WeaponId }
      : {}),
    ...(updates.equippedAgent !== undefined
      ? { equippedAgent: sanitizeSafeId(updates.equippedAgent, currentProfile.equippedAgent) }
      : {}),
    ...(updates.equippedSkins !== undefined ? { equippedSkins: normalizeEquippedSkins(updates.equippedSkins) } : {}),
  };

  if (currentProfile.uid === 'guest_local') {
    saveGuestProfileToStorage(nextProfile);
    return nextProfile;
  }

  saveAuthProfileBackup(nextProfile);
  const path = `users/${currentProfile.uid}`;
  const cleanPayload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.username !== undefined) cleanPayload.username = nextProfile.username;
  if (updates.tag !== undefined) cleanPayload.tag = nextProfile.tag;
  if (updates.bio !== undefined) cleanPayload.bio = nextProfile.bio || '';
  if (updates.bannerId !== undefined) cleanPayload.bannerId = nextProfile.bannerId;
  if (updates.titleId !== undefined) cleanPayload.titleId = nextProfile.titleId;
  if (updates.showcaseAgentId !== undefined) cleanPayload.showcaseAgentId = nextProfile.showcaseAgentId;
  if (updates.showcaseWeaponId !== undefined) cleanPayload.showcaseWeaponId = nextProfile.showcaseWeaponId;
  if (updates.equippedAgent !== undefined) cleanPayload.equippedAgent = nextProfile.equippedAgent;
  if (updates.equippedSkins !== undefined) cleanPayload.equippedSkins = nextProfile.equippedSkins;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', currentProfile.uid), cleanPayload);
    if (updates.username !== undefined || updates.tag !== undefined) {
      const safeRp = clampInt(nextProfile.rankPoints, 500, 0, 10000);
      batch.set(doc(db, 'leaderboard', currentProfile.uid), {
        uid: nextProfile.uid,
        username: sanitizePlayerName(nextProfile.username),
        tag: sanitizeTag(nextProfile.tag),
        rankTier: normalizeRankTier(nextProfile.rankTier, safeRp),
        rankPoints: safeRp,
        wins: clampInt(nextProfile.wins, 0, 0, 1000000),
        kills: clampInt(nextProfile.kills, 0, 0, 10000000),
        deaths: clampInt(nextProfile.deaths, 0, 0, 10000000),
        level: clampInt(nextProfile.level, 1, 1, 999),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    if (nextProfile.playerCode) {
      setDoc(doc(db, 'playerDirectory', nextProfile.playerCode), buildPlayerDirectoryPayload(nextProfile)).catch(() => {});
    }
    return nextProfile;
  } catch (error) {
    const errCode = (error as { code?: string })?.code;
    if (errCode === 'not-found') {
      await updateUserDocumentWithRecovery(nextProfile, cleanPayload, 'updatePlayerProfile');
      return nextProfile;
    }
    try {
      handleFirestoreError(error, OperationType.UPDATE, path);
    } catch (loggingError) {
      console.warn('Firestore updatePlayerProfile deferred sync:', loggingError);
    }
    return nextProfile;
  }
}

export async function updateLoadoutInFirestore(
  uid: string,
  updates: { username?: string; tag?: string; equippedAgent?: string; equippedSkins?: Record<string, string> }
): Promise<void> {
  if (!uid || uid === 'guest_local') return;
  const path = `users/${uid}`;
  try {
    const cleanPayload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.username) cleanPayload.username = sanitizePlayerName(updates.username);
    if (updates.tag) cleanPayload.tag = sanitizeTag(updates.tag);
    if (updates.equippedAgent) cleanPayload.equippedAgent = sanitizeSafeId(updates.equippedAgent, 'kael');
    if (updates.equippedSkins) cleanPayload.equippedSkins = normalizeEquippedSkins(updates.equippedSkins);

    await updateDoc(doc(db, 'users', uid), cleanPayload);
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.UPDATE, path);
    } catch (loggingError) {
      console.warn('Firestore updateLoadout deferred sync:', loggingError);
    }
  }
}

const PRESENCE_ONLINE_TTL_MS = 75_000;
const ALLOWED_ROOM_MODES: readonly string[] = [
  'competitive',
  'unrated',
  'deathmatch',
  'tdm',
  'ai_tdm',
  'practice',
  'custom',
];

function interpretDirectoryPresence(x: Record<string, unknown>): {
  online: boolean;
  onlineStatus: 'online' | 'offline';
  presenceHeartbeatMs: number;
  inRoom: boolean;
  roomId?: string;
  roomName?: string;
  roomMode?: GameModeId;
  roomInviteCode?: string;
  joinable: boolean;
  serverOrigin?: string;
} {
  const onlineStatus = x.onlineStatus === 'online' ? 'online' : 'offline';
  const hb = typeof x.presenceHeartbeatMs === 'number' ? x.presenceHeartbeatMs : 0;
  const online = onlineStatus === 'online' && hb > 0 && Date.now() - hb < PRESENCE_ONLINE_TTL_MS;
  const inRoom = online && Boolean(x.inRoom);
  const rawRoomId = typeof x.roomId === 'string' && x.roomId.trim() ? x.roomId.trim() : undefined;
  const rawRoomName = typeof x.roomName === 'string' && x.roomName.trim() ? x.roomName.trim() : undefined;
  const rawRoomMode =
    typeof x.roomMode === 'string' && ALLOWED_ROOM_MODES.includes(x.roomMode)
      ? (x.roomMode as GameModeId)
      : undefined;
  const rawInvite =
    typeof x.roomInviteCode === 'string' && x.roomInviteCode.trim() ? x.roomInviteCode.trim() : undefined;
  const rawOrigin =
    typeof x.serverOrigin === 'string' && x.serverOrigin.trim() ? x.serverOrigin.trim() : undefined;

  return {
    online,
    onlineStatus,
    presenceHeartbeatMs: hb,
    inRoom,
    roomId: inRoom ? rawRoomId : undefined,
    roomName: inRoom ? rawRoomName : undefined,
    roomMode: inRoom ? rawRoomMode : undefined,
    roomInviteCode: inRoom ? rawInvite : undefined,
    joinable: inRoom && Boolean(x.joinable),
    serverOrigin: online ? rawOrigin : undefined,
  };
}

export async function lookupPlayerByCodeInFirestore(rawCode: string): Promise<PublicOperativeCard | null> {
  const code = normalizePlayerCode(rawCode);
  if (!code || !auth.currentUser) return null;
  const path = `playerDirectory/${code}`;
  try {
    const snap = await getDoc(doc(db, 'playerDirectory', code));
    if (!snap.exists()) return null;
    const x = snap.data() as Record<string, unknown>;
    const presence = interpretDirectoryPresence(x);
    return {
      playerCode: String(x.playerCode || code),
      uid: String(x.uid || ''),
      username: String(x.username || 'Player'),
      tag: String(x.tag || 'VAL1'),
      level: Number(x.level || 1),
      rankTier: (x.rankTier as PublicOperativeCard['rankTier']) || 'Silver',
      rankPoints: Number(x.rankPoints ?? 500),
      bio: String(x.bio || ''),
      bannerId: String(x.bannerId || 'cobalt_telemetry'),
      titleId: String(x.titleId || 'vanguard_initiate'),
      showcaseAgentId: String(x.showcaseAgentId || 'kael'),
      showcaseWeaponId: (String(x.showcaseWeaponId || 'vanguard_ar') as WeaponId),
      showcaseSkinId: String(x.showcaseSkinId || 'standard_matte'),
      wins: Number(x.wins || 0),
      kills: Number(x.kills || 0),
      deaths: Number(x.deaths || 0),
      matchesPlayed: Number(x.matchesPlayed || 0),
      online: presence.online,
      onlineStatus: presence.onlineStatus,
      presenceHeartbeatMs: presence.presenceHeartbeatMs,
      inRoom: presence.inRoom,
      roomId: presence.roomId,
      roomName: presence.roomName,
      roomMode: presence.roomMode,
      roomInviteCode: presence.roomInviteCode,
      joinable: presence.joinable,
      serverOrigin: presence.serverOrigin,
    };
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.GET, path);
    } catch (loggingError) {
      console.warn('Firestore lookupPlayerByCode skipped:', loggingError);
    }
    return null;
  }
}

export async function syncPresenceToFirestore(
  profile: PlayerProfile,
  presence: {
    onlineStatus: 'online' | 'offline';
    inRoom?: boolean;
    roomId?: string;
    roomName?: string;
    roomMode?: GameModeId | '';
    roomInviteCode?: string;
    joinable?: boolean;
    serverOrigin?: string;
  }
): Promise<void> {
  if (
    profile.uid === 'guest_local' ||
    !profile.playerCode ||
    !auth.currentUser ||
    auth.currentUser.uid !== profile.uid ||
    !auth.currentUser.emailVerified
  ) {
    return;
  }
  const cleanCode = normalizePlayerCode(profile.playerCode);
  if (!cleanCode) return;

  const cleanRoomId = presence.roomId ? presence.roomId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : '';
  const cleanRoomName = presence.roomName ? presence.roomName.replace(/[\r\n]+/g, ' ').trim().slice(0, 48) : '';
  const cleanRoomMode =
    presence.roomMode && ALLOWED_ROOM_MODES.includes(presence.roomMode) ? presence.roomMode : '';
  const cleanInvite = presence.roomInviteCode
    ? presence.roomInviteCode.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16)
    : '';
  const cleanOrigin = presence.serverOrigin ? presence.serverOrigin.trim().slice(0, 160) : '';

  const presencePatch = {
    onlineStatus: presence.onlineStatus,
    presenceHeartbeatMs: Math.round(Date.now()),
    inRoom: Boolean(presence.inRoom),
    roomId: cleanRoomId,
    roomName: cleanRoomName,
    roomMode: cleanRoomMode,
    roomInviteCode: cleanInvite,
    joinable: Boolean(presence.joinable),
    serverOrigin: cleanOrigin,
    updatedAt: serverTimestamp(),
  };

  const path = `playerDirectory/${cleanCode}`;
  const ref = doc(db, 'playerDirectory', cleanCode);
  try {
    await updateDoc(ref, presencePatch);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'not-found') {
      try {
        await setDoc(ref, { ...buildPlayerDirectoryPayload(profile), ...presencePatch });
      } catch (createErr) {
        try {
          handleFirestoreError(createErr, OperationType.WRITE, path);
        } catch (loggingError) {
          console.warn('Firestore presence create skipped:', loggingError);
        }
      }
    } else {
      try {
        handleFirestoreError(err, OperationType.UPDATE, path);
      } catch (loggingError) {
        console.warn('Firestore presence update skipped:', loggingError);
      }
    }
  }
}

export async function fetchFriendsPresenceFromFirestore(friends: FriendRecord[]): Promise<FriendPresenceItem[]> {
  if (!auth.currentUser || friends.length === 0) return [];
  const targets = friends
    .map((fr) => ({
      fr,
      code: fr.playerCode ? normalizePlayerCode(fr.playerCode) : null,
    }))
    .filter((item): item is { fr: FriendRecord; code: string } => Boolean(item.code))
    .slice(0, 25);

  if (targets.length === 0) return [];

  const settled = await Promise.allSettled(
    targets.map(async ({ fr, code }) => {
      const snap = await getDoc(doc(db, 'playerDirectory', code));
      if (!snap.exists()) return null;
      const x = snap.data() as Record<string, unknown>;
      const p = interpretDirectoryPresence(x);
      return {
        key: fr.friendUid || code,
        playerCode: String(x.playerCode || code),
        uid: String(x.uid || fr.friendUid || ''),
        username: String(x.username || fr.username),
        online: p.online,
        inRoom: p.inRoom,
        roomId: p.roomId,
        roomName: p.roomName,
        roomMode: p.roomMode,
        roomInviteCode: p.roomInviteCode,
        joinable: p.joinable,
        serverOrigin: p.serverOrigin,
      } satisfies FriendPresenceItem;
    })
  );

  const out: FriendPresenceItem[] = [];
  for (const r of settled) {
    if (r.status === 'fulfilled' && r.value) {
      out.push(r.value);
    }
  }
  return out;
}

export async function saveSettingsInFirestore(uid: string, email: string, settings: GameSettings): Promise<void> {
  if (uid === 'guest_local') return;
  const path = `users/${uid}/private/account`;
  try {
    const safeEmail = (email && email.length >= 3 ? email : 'player@valence.gg').slice(0, 254);
    await setDoc(
      doc(db, 'users', uid, 'private', 'account'),
      {
        uid,
        email: safeEmail,
        settings,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.UPDATE, path);
    } catch (loggingError) {
      console.warn('Firestore saveSettings deferred sync:', loggingError);
    }
  }
}

export async function unlockSkinInFirestore(profile: PlayerProfile, skinId: string): Promise<PlayerProfile> {
  const skin = WEAPON_SKINS.find((s) => s.id === skinId);
  if (!skin) throw new Error('Unknown weapon finish');
  const currentSkins = normalizeBoundedStringArray(profile.unlockedSkins, 32, ['standard_matte']);
  if (currentSkins.includes(skinId)) return profile;
  if (profile.credits < skin.costCredits) throw new Error('Insufficient Valence Coins');

  const nextUnlocked = normalizeBoundedStringArray([...currentSkins, skinId], 32, ['standard_matte']);
  const nextAchievements = normalizeBoundedStringArray(profile.achievements, 32, []);
  const totalUnlocks = countNonStarterUnlocks({
    unlockedSkins: nextUnlocked,
    unlockedAgents: profile.unlockedAgents,
    unlockedWeapons: profile.unlockedWeapons,
  });
  const collectorBonus = awardCollectorAchievements(totalUnlocks, nextAchievements);

  const nextProfile: PlayerProfile = {
    ...profile,
    credits: clampInt(profile.credits - skin.costCredits + collectorBonus, 0, 0, 10000000),
    unlockedSkins: nextUnlocked,
    achievements: normalizeBoundedStringArray(nextAchievements, 32, []),
  };

  if (profile.uid === 'guest_local') {
    saveGuestProfileToStorage(nextProfile);
    return nextProfile;
  }

  saveAuthProfileBackup(nextProfile);
  await updateUserDocumentWithRecovery(
    nextProfile,
    {
      credits: nextProfile.credits,
      unlockedSkins: nextProfile.unlockedSkins,
      achievements: nextProfile.achievements,
    },
    'unlockSkin'
  );
  return nextProfile;
}

export async function unlockAgentInFirestore(profile: PlayerProfile, agentId: string): Promise<PlayerProfile> {
  const agent = AGENTS.find((a) => a.id === agentId);
  if (!agent) throw new Error('Unknown agent');
  const currentAgents = normalizeUnlockedAgents(profile.unlockedAgents, profile.equippedAgent);
  if (currentAgents.includes(agentId)) return profile;
  const cost = agent.unlockCostCoins ?? 0;
  if (profile.credits < cost) throw new Error('Insufficient Valence Coins');

  const nextAgents = normalizeUnlockedAgents([...currentAgents, agentId], agentId);
  const nextAchievements = normalizeBoundedStringArray(profile.achievements, 32, []);
  const totalUnlocks = countNonStarterUnlocks({
    unlockedSkins: profile.unlockedSkins,
    unlockedAgents: nextAgents,
    unlockedWeapons: profile.unlockedWeapons,
  });
  const collectorBonus = awardCollectorAchievements(totalUnlocks, nextAchievements);

  const nextProfile: PlayerProfile = {
    ...profile,
    credits: clampInt(profile.credits - cost + collectorBonus, 0, 0, 10000000),
    unlockedAgents: nextAgents,
    equippedAgent: sanitizeSafeId(agentId, 'kael'),
    achievements: normalizeBoundedStringArray(nextAchievements, 32, []),
  };

  if (profile.uid === 'guest_local') {
    saveGuestProfileToStorage(nextProfile);
    return nextProfile;
  }

  saveAuthProfileBackup(nextProfile);
  await updateUserDocumentWithRecovery(
    nextProfile,
    {
      credits: nextProfile.credits,
      unlockedAgents: nextProfile.unlockedAgents,
      equippedAgent: nextProfile.equippedAgent,
      achievements: nextProfile.achievements,
    },
    'unlockAgent'
  );
  return nextProfile;
}

export async function unlockWeaponInFirestore(profile: PlayerProfile, weaponId: WeaponId): Promise<PlayerProfile> {
  const weapon = WEAPONS[weaponId];
  if (!weapon) throw new Error('Unknown Arsenal weapon');
  const currentWeapons = normalizeUnlockedWeapons(profile.unlockedWeapons);
  if (currentWeapons.includes(weaponId)) return profile;
  const cost = weapon.unlockCostCoins ?? 0;
  if (profile.credits < cost) throw new Error('Insufficient Valence Coins');

  const nextWeapons = normalizeUnlockedWeapons([...currentWeapons, weaponId]);
  const nextAchievements = normalizeBoundedStringArray(profile.achievements, 32, []);
  const totalUnlocks = countNonStarterUnlocks({
    unlockedSkins: profile.unlockedSkins,
    unlockedAgents: profile.unlockedAgents,
    unlockedWeapons: nextWeapons,
  });
  const collectorBonus = awardCollectorAchievements(totalUnlocks, nextAchievements);

  const nextProfile: PlayerProfile = {
    ...profile,
    credits: clampInt(profile.credits - cost + collectorBonus, 0, 0, 10000000),
    unlockedWeapons: nextWeapons,
    achievements: normalizeBoundedStringArray(nextAchievements, 32, []),
  };

  if (profile.uid === 'guest_local') {
    saveGuestProfileToStorage(nextProfile);
    return nextProfile;
  }

  saveAuthProfileBackup(nextProfile);
  await updateUserDocumentWithRecovery(
    nextProfile,
    {
      credits: nextProfile.credits,
      unlockedWeapons: nextProfile.unlockedWeapons,
      achievements: nextProfile.achievements,
    },
    'unlockWeapon'
  );
  return nextProfile;
}

export async function claimDailyCheckInInFirestore(
  profile: PlayerProfile
): Promise<{ updatedProfile: PlayerProfile; rewardCoins: number; streak: number }> {
  const today = getTodayDateKey();
  if (profile.lastDailyClaimDate === today) {
    throw new Error('Daily Valence Supply Drop already claimed today');
  }
  const yesterday = getYesterdayDateKey();
  const nextStreak =
    profile.lastDailyClaimDate === yesterday ? clampInt((profile.loginStreak ?? 0) + 1, 1, 1, 3650) : 1;
  const rewardCoins = getDailyCheckInReward(nextStreak);

  const nextProfile: PlayerProfile = {
    ...profile,
    credits: clampInt(profile.credits + rewardCoins, 0, 0, 10000000),
    lastDailyClaimDate: today,
    loginStreak: nextStreak,
  };

  if (profile.uid === 'guest_local') {
    saveGuestProfileToStorage(nextProfile);
    return { updatedProfile: nextProfile, rewardCoins, streak: nextStreak };
  }

  saveAuthProfileBackup(nextProfile);
  await updateUserDocumentWithRecovery(
    nextProfile,
    {
      credits: nextProfile.credits,
      lastDailyClaimDate: nextProfile.lastDailyClaimDate,
      loginStreak: nextProfile.loginStreak,
    },
    'claimDailyCheckIn'
  );
  return { updatedProfile: nextProfile, rewardCoins, streak: nextStreak };
}

export interface MatchProgressionBreakdown {
  updatedProfile: PlayerProfile;
  savedRecord: MatchHistoryRecord;
  xpEarned: number;
  creditsEarned: number;
  bonusReasons: string[];
  rpDelta: number;
  leveledUp: boolean;
  previousLevel: number;
  newLevel: number;
}

export async function claimDailyMissionInFirestore(
  profile: PlayerProfile,
  missionId: string
): Promise<{ updatedProfile: PlayerProfile; coinsEarned: number; xpEarned: number; leveledUp: boolean }> {
  const mission = DAILY_MISSIONS.find((m) => m.id === missionId);
  if (!mission) throw new Error('Unknown daily mission');

  const normalized = normalizeMissions(profile.missionDate, profile.missionProgress, profile.claimedMissions);
  if (normalized.claimedMissions.includes(missionId)) {
    throw new Error('Daily mission already claimed today');
  }
  const progressVal = normalized.missionProgress[mission.metric] ?? 0;
  if (progressVal < mission.target) {
    throw new Error('Mission objective not yet completed');
  }

  const prevLevel = profile.level;
  let nextLevel = profile.level;
  let nextXp = profile.xp + mission.rewardXp;
  while (nextXp >= xpForNextLevel(nextLevel) && nextLevel < 999) {
    nextXp -= xpForNextLevel(nextLevel);
    nextLevel += 1;
  }
  const levelCoins = (nextLevel - prevLevel) * LEVEL_UP_BONUS_COINS;
  const coinsEarned = mission.rewardCredits + levelCoins;

  const nextProfile: PlayerProfile = {
    ...profile,
    level: clampInt(nextLevel, 1, 1, 999),
    xp: clampInt(nextXp, 0, 0, 100000000),
    credits: clampInt(profile.credits + coinsEarned, 0, 0, 10000000),
    missionDate: normalized.missionDate,
    missionProgress: normalized.missionProgress,
    claimedMissions: normalizeBoundedStringArray([...normalized.claimedMissions, missionId], 16, []),
  };

  if (profile.uid === 'guest_local') {
    saveGuestProfileToStorage(nextProfile);
    return { updatedProfile: nextProfile, coinsEarned, xpEarned: mission.rewardXp, leveledUp: nextLevel > prevLevel };
  }

  saveAuthProfileBackup(nextProfile);
  await updateUserDocumentWithRecovery(
    nextProfile,
    {
      level: nextProfile.level,
      xp: nextProfile.xp,
      credits: nextProfile.credits,
      missionDate: nextProfile.missionDate,
      missionProgress: nextProfile.missionProgress,
      claimedMissions: nextProfile.claimedMissions,
    },
    'claimDailyMission'
  );
  return { updatedProfile: nextProfile, coinsEarned, xpEarned: mission.rewardXp, leveledUp: nextLevel > prevLevel };
}

export async function recordPracticeSessionReward(
  profile: PlayerProfile,
  kills: number,
  headshots: number,
  damage = 0
): Promise<{ updatedProfile: PlayerProfile; coinsEarned: number; xpEarned: number } | null> {
  if (kills <= 0 && damage < 120) return null;
  const safeKills = Math.max(0, Math.round(kills));
  const safeHs = Math.max(0, Math.round(headshots));
  const safeDmg = Math.max(0, Math.round(damage));
  const xpEarned = Math.min(250, Math.max(40, safeKills * 15 + safeHs * 5));
  const drillCoins = Math.min(150, Math.max(15, safeKills * 10 + safeHs * 5));

  const prevLevel = profile.level;
  let nextLevel = profile.level;
  let nextXp = profile.xp + xpEarned;
  while (nextXp >= xpForNextLevel(nextLevel) && nextLevel < 999) {
    nextXp -= xpForNextLevel(nextLevel);
    nextLevel += 1;
  }
  const levelCoins = (nextLevel - prevLevel) * LEVEL_UP_BONUS_COINS;

  const normalized = normalizeMissions(profile.missionDate, profile.missionProgress, profile.claimedMissions);
  const nextMissionProgress = {
    ...normalized.missionProgress,
    kills: normalized.missionProgress.kills + safeKills,
    headshots: normalized.missionProgress.headshots + safeHs,
    damage: normalized.missionProgress.damage + safeDmg,
  };

  const nextProfile: PlayerProfile = {
    ...profile,
    level: clampInt(nextLevel, 1, 1, 999),
    xp: clampInt(nextXp, 0, 0, 100000000),
    credits: clampInt(profile.credits + drillCoins + levelCoins, 0, 0, 10000000),
    missionDate: normalized.missionDate,
    missionProgress: nextMissionProgress,
    claimedMissions: normalized.claimedMissions,
  };

  if (profile.uid === 'guest_local') {
    saveGuestProfileToStorage(nextProfile);
    return { updatedProfile: nextProfile, coinsEarned: drillCoins + levelCoins, xpEarned };
  }

  saveAuthProfileBackup(nextProfile);
  await updateUserDocumentWithRecovery(
    nextProfile,
    {
      level: nextProfile.level,
      xp: nextProfile.xp,
      credits: nextProfile.credits,
      missionDate: nextProfile.missionDate,
      missionProgress: nextProfile.missionProgress,
      claimedMissions: nextProfile.claimedMissions,
    },
    'practiceReward'
  );
  return { updatedProfile: nextProfile, coinsEarned: drillCoins + levelCoins, xpEarned };
}

export async function recordReflexDrillReward(
  profile: PlayerProfile,
  hits: number,
  shots: number
): Promise<{ updatedProfile: PlayerProfile; coinsEarned: number; xpEarned: number; accuracyPct: number }> {
  const safeHits = Math.max(0, Math.round(hits));
  const safeShots = Math.max(safeHits, Math.round(shots));
  if (safeHits < REFLEX_DRILL_TARGET_GOAL) {
    throw new Error(`Hit at least ${REFLEX_DRILL_TARGET_GOAL} targets in 12s to earn Valence Coins.`);
  }
  const normalized = normalizeMissions(profile.missionDate, profile.missionProgress, profile.claimedMissions);
  if (normalized.missionProgress.drills >= REFLEX_DRILL_DAILY_LIMIT) {
    throw new Error(`Daily Aim Calibration limit reached (${REFLEX_DRILL_DAILY_LIMIT}/${REFLEX_DRILL_DAILY_LIMIT} today).`);
  }

  const accuracyPct = safeShots > 0 ? Math.min(100, Math.round((safeHits / safeShots) * 100)) : 100;
  const accBonus = accuracyPct >= 90 ? REFLEX_DRILL_ACCURACY_BONUS_COINS : 0;
  const xpEarned = 120;

  const prevLevel = profile.level;
  let nextLevel = profile.level;
  let nextXp = profile.xp + xpEarned;
  while (nextXp >= xpForNextLevel(nextLevel) && nextLevel < 999) {
    nextXp -= xpForNextLevel(nextLevel);
    nextLevel += 1;
  }
  const levelCoins = (nextLevel - prevLevel) * LEVEL_UP_BONUS_COINS;
  const coinsEarned = REFLEX_DRILL_BASE_COINS + accBonus + levelCoins;

  const nextProfile: PlayerProfile = {
    ...profile,
    level: clampInt(nextLevel, 1, 1, 999),
    xp: clampInt(nextXp, 0, 0, 100000000),
    credits: clampInt(profile.credits + coinsEarned, 0, 0, 10000000),
    missionDate: normalized.missionDate,
    missionProgress: {
      ...normalized.missionProgress,
      drills: normalized.missionProgress.drills + 1,
    },
    claimedMissions: normalized.claimedMissions,
  };

  if (profile.uid === 'guest_local') {
    saveGuestProfileToStorage(nextProfile);
    return { updatedProfile: nextProfile, coinsEarned, xpEarned, accuracyPct };
  }

  saveAuthProfileBackup(nextProfile);
  await updateUserDocumentWithRecovery(
    nextProfile,
    {
      level: nextProfile.level,
      xp: nextProfile.xp,
      credits: nextProfile.credits,
      missionDate: nextProfile.missionDate,
      missionProgress: nextProfile.missionProgress,
      claimedMissions: nextProfile.claimedMissions,
    },
    'reflexDrill'
  );
  return { updatedProfile: nextProfile, coinsEarned, xpEarned, accuracyPct };
}

export async function recordMatchResult(
  profile: PlayerProfile,
  match: Omit<MatchHistoryRecord, 'matchId' | 'ownerUid' | 'createdAt' | 'xpEarned' | 'rpDelta'>,
  extras?: { isMvp?: boolean; hasOtherHumans?: boolean }
): Promise<MatchProgressionBreakdown> {
  const isWin = match.result === 'WIN';
  const today = getTodayDateKey();
  const safeKills = Math.max(0, Math.round(match.kills));
  const safeDeaths = Math.max(0, Math.round(match.deaths));
  const safeAssists = Math.max(0, Math.round(match.assists));
  const safeHeadshots = Math.max(0, Math.round(match.headshots));
  const safeDamage = Math.max(0, Math.round(match.damage));
  const xpEarned = Math.min(
    10000,
    Math.round(140 + safeKills * 25 + safeHeadshots * 10 + (isWin ? 180 : 60) + (extras?.isMvp ? 60 : 0))
  );
  const bonusReasons: string[] = [];

  const previousLevel = profile.level;
  let nextLevel = profile.level;
  let nextXp = profile.xp + xpEarned;
  while (nextXp >= xpForNextLevel(nextLevel) && nextLevel < 999) {
    nextXp -= xpForNextLevel(nextLevel);
    nextLevel += 1;
  }

  let creditsEarned = Math.round(75 + safeKills * 12 + safeHeadshots * 8 + safeAssists * 6 + (isWin ? 150 : 45));
  if (isWin && profile.firstWinDate !== today) {
    creditsEarned += FIRST_WIN_DAILY_BONUS_COINS;
    bonusReasons.push(`First Win Daily +${FIRST_WIN_DAILY_BONUS_COINS} VC`);
  }
  if (extras?.isMvp) {
    creditsEarned += MATCH_MVP_BONUS_COINS;
    bonusReasons.push(`Match MVP +${MATCH_MVP_BONUS_COINS} VC`);
  }
  if (extras?.hasOtherHumans) {
    creditsEarned += MULTIPLAYER_SQUAD_BONUS_COINS;
    bonusReasons.push(`Multiplayer Bonus +${MULTIPLAYER_SQUAD_BONUS_COINS} VC`);
  }
  if (safeDamage >= 800) {
    creditsEarned += HIGH_DAMAGE_BONUS_COINS;
    bonusReasons.push(`800+ Combat Damage +${HIGH_DAMAGE_BONUS_COINS} VC`);
  }
  if (nextLevel > previousLevel) {
    const levelBonus = (nextLevel - previousLevel) * LEVEL_UP_BONUS_COINS;
    creditsEarned += levelBonus;
    bonusReasons.push(`Level Up +${levelBonus} VC`);
  }

  const rpDelta =
    match.mode === 'competitive'
      ? isWin
        ? 24 + Math.min(12, safeKills)
        : match.result === 'DRAW'
          ? 2
          : -16
      : 0;

  const nextRp = Math.max(0, Math.min(10000, Math.round(profile.rankPoints + rpDelta)));
  const nextRankTier = computeRankTier(nextRp);
  const nextKills = profile.kills + safeKills;
  const nextDeaths = profile.deaths + safeDeaths;
  const nextHs = profile.headshots + safeHeadshots;
  const nextWins = profile.wins + (isWin ? 1 : 0);
  const nextLosses = profile.losses + (match.result === 'LOSS' ? 1 : 0);
  const nextMatches = profile.matchesPlayed + 1;

  const normalized = normalizeMissions(profile.missionDate, profile.missionProgress, profile.claimedMissions);
  const isCompetitiveOrTeam =
    match.mode === 'competitive' ||
    match.mode === 'unrated' ||
    match.mode === 'custom' ||
    match.mode === 'tdm' ||
    match.mode === 'ai_tdm';
  const nextMissionProgress: Record<MissionMetric, number> = {
    kills: normalized.missionProgress.kills + safeKills,
    headshots: normalized.missionProgress.headshots + safeHeadshots,
    matches: normalized.missionProgress.matches + (isCompetitiveOrTeam ? 1 : 0),
    wins: normalized.missionProgress.wins + (isWin && isCompetitiveOrTeam ? 1 : 0),
    damage: normalized.missionProgress.damage + safeDamage,
    drills: normalized.missionProgress.drills,
  };

  const nextAchievements = [...profile.achievements];
  const awardAchievement = (id: string) => {
    if (!nextAchievements.includes(id)) {
      nextAchievements.push(id);
      const spec = ACHIEVEMENTS.find((a) => a.id === id);
      if (spec && spec.rewardCoins > 0) {
        creditsEarned += spec.rewardCoins;
        bonusReasons.push(`${spec.name} +${spec.rewardCoins} VC`);
      }
    }
  };
  if (nextKills >= 1) awardAchievement('first_blood');
  if (nextHs >= 10) awardAchievement('sharpshooter');
  if (nextKills >= 25) awardAchievement('centurion');
  if (nextHs >= 25) awardAchievement('headhunter');
  if (nextMatches >= 5) awardAchievement('veteran');
  if (nextWins >= 3) awardAchievement('victor');
  if (extras?.isMvp) awardAchievement('mvp_ace');

  const updatedProfile: PlayerProfile = {
    ...profile,
    level: clampInt(nextLevel, 1, 1, 999),
    xp: clampInt(nextXp, 0, 0, 100000000),
    credits: clampInt(profile.credits + creditsEarned, 0, 0, 10000000),
    rankPoints: nextRp,
    rankTier: nextRankTier,
    wins: clampInt(nextWins, 0, 0, 1000000),
    losses: clampInt(nextLosses, 0, 0, 1000000),
    kills: clampInt(nextKills, 0, 0, 10000000),
    deaths: clampInt(nextDeaths, 0, 0, 10000000),
    headshots: clampInt(nextHs, 0, 0, 10000000),
    matchesPlayed: clampInt(nextMatches, 0, 0, 1000000),
    achievements: normalizeBoundedStringArray(nextAchievements, 32, []),
    missionDate: normalized.missionDate,
    missionProgress: nextMissionProgress,
    claimedMissions: normalized.claimedMissions,
    firstWinDate: isWin ? today : normalizeDateKey(profile.firstWinDate),
  };

  const matchId = `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const savedRecord: MatchHistoryRecord = {
    ...match,
    matchId,
    ownerUid: profile.uid,
    xpEarned,
    rpDelta,
    createdAt: new Date().toISOString(),
  };

  if (profile.uid === 'guest_local') {
    saveGuestProfileToStorage(updatedProfile);
  } else {
    saveAuthProfileBackup(updatedProfile);
    const path = `matches/${matchId}`;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'matches', matchId), {
        matchId,
        ownerUid: profile.uid,
        mode: match.mode,
        mapId: match.mapId,
        agentId: sanitizeSafeId(match.agentId, 'kael'),
        result: match.result,
        scoreTeamA: clampInt(match.scoreTeamA, 0, 0, 100),
        scoreTeamB: clampInt(match.scoreTeamB, 0, 0, 100),
        kills: clampInt(safeKills, 0, 0, 200),
        deaths: clampInt(safeDeaths, 0, 0, 200),
        assists: clampInt(safeAssists, 0, 0, 200),
        headshots: clampInt(safeHeadshots, 0, 0, 200),
        damage: clampInt(safeDamage, 0, 0, 100000),
        xpEarned: clampInt(xpEarned, 0, 0, 10000),
        rpDelta: clampInt(rpDelta, 0, -100, 100),
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'users', profile.uid), {
        level: updatedProfile.level,
        xp: updatedProfile.xp,
        credits: updatedProfile.credits,
        rankTier: updatedProfile.rankTier,
        rankPoints: updatedProfile.rankPoints,
        wins: updatedProfile.wins,
        losses: updatedProfile.losses,
        kills: updatedProfile.kills,
        deaths: updatedProfile.deaths,
        headshots: updatedProfile.headshots,
        matchesPlayed: updatedProfile.matchesPlayed,
        achievements: updatedProfile.achievements,
        missionDate: updatedProfile.missionDate,
        missionProgress: updatedProfile.missionProgress,
        claimedMissions: updatedProfile.claimedMissions,
        ...(updatedProfile.firstWinDate ? { firstWinDate: updatedProfile.firstWinDate } : {}),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'leaderboard', profile.uid), {
        uid: updatedProfile.uid,
        username: sanitizePlayerName(updatedProfile.username),
        tag: sanitizeTag(updatedProfile.tag),
        rankTier: updatedProfile.rankTier,
        rankPoints: updatedProfile.rankPoints,
        wins: updatedProfile.wins,
        kills: updatedProfile.kills,
        deaths: updatedProfile.deaths,
        level: updatedProfile.level,
        updatedAt: serverTimestamp(),
      });
      if (updatedProfile.playerCode) {
        batch.set(doc(db, 'playerDirectory', updatedProfile.playerCode), buildPlayerDirectoryPayload(updatedProfile));
      }
      await batch.commit();
    } catch (error) {
      const errCode = (error as { code?: string })?.code;
      if (errCode === 'not-found') {
        await updateUserDocumentWithRecovery(updatedProfile, {}, 'recordMatchResult');
      } else {
        try {
          handleFirestoreError(error, OperationType.WRITE, path);
        } catch (loggingError) {
          console.warn('Firestore recordMatchResult deferred sync:', loggingError);
        }
      }
    }
  }

  return {
    updatedProfile,
    savedRecord,
    xpEarned,
    creditsEarned,
    bonusReasons,
    rpDelta,
    leveledUp: nextLevel > previousLevel,
    previousLevel,
    newLevel: nextLevel,
  };
}

export async function fetchLeaderboard(): Promise<LeaderboardRow[]> {
  const path = 'leaderboard';
  try {
    const q = query(collection(db, path), orderBy('rankPoints', 'desc'), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        uid: String(x.uid || d.id),
        username: String(x.username || 'Player'),
        tag: String(x.tag || 'VAL1'),
        rankTier: (x.rankTier as LeaderboardRow['rankTier']) || 'Silver',
        rankPoints: Number(x.rankPoints || 0),
        wins: Number(x.wins || 0),
        kills: Number(x.kills || 0),
        deaths: Number(x.deaths || 0),
        level: Number(x.level || 1),
      };
    });
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.LIST, path);
    } catch (loggingError) {
      console.warn('Firestore fetchLeaderboard unavailable:', loggingError);
    }
    return [];
  }
}

export async function fetchMatchHistory(uid: string): Promise<MatchHistoryRecord[]> {
  if (uid === 'guest_local') return [];
  const path = 'matches';
  try {
    const q = query(collection(db, path), where('ownerUid', '==', uid), limit(20));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const x = d.data();
        const ts = x.createdAt && typeof x.createdAt.toDate === 'function' ? x.createdAt.toDate().toISOString() : new Date().toISOString();
        return {
          matchId: String(x.matchId || d.id),
          ownerUid: String(x.ownerUid),
          mode: x.mode as MatchHistoryRecord['mode'],
          mapId: x.mapId as MatchHistoryRecord['mapId'],
          agentId: String(x.agentId || 'kael'),
          result: x.result as MatchHistoryRecord['result'],
          scoreTeamA: Number(x.scoreTeamA || 0),
          scoreTeamB: Number(x.scoreTeamB || 0),
          kills: Number(x.kills || 0),
          deaths: Number(x.deaths || 0),
          assists: Number(x.assists || 0),
          headshots: Number(x.headshots || 0),
          damage: Number(x.damage || 0),
          xpEarned: Number(x.xpEarned || 0),
          rpDelta: Number(x.rpDelta || 0),
          createdAt: ts,
        };
      })
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.LIST, path);
    } catch (loggingError) {
      console.warn('Firestore fetchMatchHistory unavailable:', loggingError);
    }
    return [];
  }
}

export async function fetchFriends(uid: string): Promise<FriendRecord[]> {
  if (uid === 'guest_local') {
    if (typeof window === 'undefined') return [];
    try {
      if (isIsolatedGuestTab() && window.sessionStorage) {
        const raw = window.sessionStorage.getItem(TAB_GUEST_FRIENDS_KEY);
        return raw ? (JSON.parse(raw) as FriendRecord[]) : [];
      }
      if (window.localStorage) {
        const raw = window.localStorage.getItem(GUEST_FRIENDS_STORAGE_KEY);
        return raw ? (JSON.parse(raw) as FriendRecord[]) : [];
      }
      return [];
    } catch {
      return [];
    }
  }
  const path = `users/${uid}/friends`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'friends'));
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        friendUid: String(x.friendUid || d.id),
        username: String(x.username || 'Player'),
        tag: String(x.tag || 'VAL1'),
        playerCode: typeof x.playerCode === 'string' ? x.playerCode : undefined,
        status: (x.status as 'accepted' | 'pending') || 'accepted',
      };
    });
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.LIST, path);
    } catch (loggingError) {
      console.warn('Firestore fetchFriends unavailable:', loggingError);
    }
    return [];
  }
}

export async function addFriendRecord(
  uid: string,
  username: string,
  playerCode?: string,
  explicitFriendUid?: string
): Promise<FriendRecord> {
  const cleanName = sanitizePlayerName(username);
  const cleanTag = 'VAL1';
  const cleanCode = playerCode ? normalizePlayerCode(playerCode) ?? undefined : undefined;
  const friendUid =
    sanitizeSafeId(explicitFriendUid, '', 128) ||
    (cleanCode ? `fr_${cleanCode.replace(/[^A-Z0-9]/g, '').toLowerCase()}` : `fr_${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '')}`);

  const entry: FriendRecord = {
    friendUid,
    username: cleanName,
    tag: cleanTag,
    ...(cleanCode ? { playerCode: cleanCode } : {}),
    status: 'accepted',
  };

  if (uid === 'guest_local') {
    if (typeof window !== 'undefined') {
      try {
        const existing = await fetchFriends('guest_local');
        const next = [entry, ...existing.filter((f) => f.friendUid !== friendUid)].slice(0, 50);
        if (isIsolatedGuestTab() && window.sessionStorage) {
          window.sessionStorage.setItem(TAB_GUEST_FRIENDS_KEY, JSON.stringify(next));
        } else if (window.localStorage) {
          window.localStorage.setItem(GUEST_FRIENDS_STORAGE_KEY, JSON.stringify(next));
        }
      } catch {
        // Ignore storage errors
      }
    }
    return entry;
  }

  const path = `users/${uid}/friends/${friendUid}`;
  try {
    await setDoc(doc(db, 'users', uid, 'friends', friendUid), {
      ownerUid: uid,
      friendUid,
      username: cleanName,
      tag: cleanTag,
      ...(cleanCode ? { playerCode: cleanCode } : {}),
      status: 'accepted',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
  return entry;
}

export async function fetchNotifications(uid: string): Promise<NotificationItem[]> {
  if (uid === 'guest_local') {
    return [
      {
        id: 'guest_n1',
        title: 'Online Ready',
        body: 'Share your permanent VAL-XXXXXX player code with friends to play together, or sign in with Google to save progression.',
        type: 'system',
        read: false,
        createdAt: new Date().toISOString(),
      },
    ];
  }
  const path = `users/${uid}/notifications`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'notifications'));
    return snap.docs.map((d) => {
      const x = d.data();
      const ts = x.createdAt && typeof x.createdAt.toDate === 'function' ? x.createdAt.toDate().toISOString() : new Date().toISOString();
      return {
        id: d.id,
        title: String(x.title || 'Alert'),
        body: String(x.body || ''),
        type: (x.type as NotificationItem['type']) || 'system',
        read: Boolean(x.read),
        createdAt: ts,
      };
    });
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.LIST, path);
    } catch (loggingError) {
      console.warn('Firestore fetchNotifications unavailable:', loggingError);
    }
    return [];
  }
}

export async function markNotificationRead(uid: string, notifId: string): Promise<void> {
  if (uid === 'guest_local') return;
  const path = `users/${uid}/notifications/${notifId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'notifications', notifId), { read: true });
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.UPDATE, path);
    } catch (loggingError) {
      console.warn('Firestore markNotificationRead skipped:', loggingError);
    }
  }
}

export async function submitReportToFirestore(
  uid: string,
  targetName: string,
  reason: 'cheating' | 'toxicity' | 'griefing' | 'exploiting',
  details: string
): Promise<void> {
  if (uid === 'guest_local') return;
  const reportId = `rep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const path = `reports/${reportId}`;
  try {
    await setDoc(doc(db, 'reports', reportId), {
      reporterUid: uid,
      targetName: targetName.slice(0, 64),
      reason,
      details: details.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function sendLobbyInviteInFirestore(params: {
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
}): Promise<string | null> {
  if (
    !auth.currentUser ||
    !auth.currentUser.emailVerified ||
    auth.currentUser.uid !== params.fromUid ||
    params.targetUid === params.fromUid
  ) {
    return null;
  }
  const cleanFromCode = normalizePlayerCode(params.fromCode);
  const cleanTargetCode = normalizePlayerCode(params.targetCode);
  if (!cleanFromCode || !cleanTargetCode) return null;

  const cleanTargetUid = sanitizeSafeId(params.targetUid, '', 128);
  const cleanPartyId = sanitizeSafeId(params.partyId, `pty_${Date.now()}`, 64);
  if (!cleanTargetUid || cleanTargetUid.startsWith('fr_') || cleanTargetUid.startsWith('plr_')) return null;

  const inviteId = `inv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const safeFromName = params.fromName.replace(/[\r\n]+/g, ' ').trim().slice(0, 36);
  const normalizedFromName = safeFromName.length >= 2 ? safeFromName : 'Player';
  const safeMode: GameModeId = ALLOWED_ROOM_MODES.includes(params.mode) ? params.mode : 'ai_tdm';
  const safeMap: MapId =
    params.mapId === 'vespera_quay' || params.mapId === 'kharak_array' ? params.mapId : 'helios_foundry';
  const safeRoomId = params.roomId ? params.roomId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : '';
  const safeRoomName = params.roomName ? params.roomName.replace(/[\r\n]+/g, ' ').trim().slice(0, 48) : '';
  const safeRoomInvite = params.roomInviteCode
    ? params.roomInviteCode.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16)
    : '';
  const safeOrigin = params.serverOrigin ? params.serverOrigin.trim().slice(0, 160) : '';

  const path = `lobbyInvites/${inviteId}`;
  try {
    await setDoc(doc(db, 'lobbyInvites', inviteId), {
      inviteId,
      fromUid: params.fromUid,
      fromName: normalizedFromName,
      fromCode: cleanFromCode,
      targetUid: cleanTargetUid,
      targetCode: cleanTargetCode,
      partyId: cleanPartyId,
      mode: safeMode,
      mapId: safeMap,
      ...(safeRoomId ? { roomId: safeRoomId } : {}),
      ...(safeRoomName ? { roomName: safeRoomName } : {}),
      ...(safeRoomInvite ? { roomInviteCode: safeRoomInvite } : {}),
      ...(safeOrigin ? { serverOrigin: safeOrigin } : {}),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return inviteId;
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.CREATE, path);
    } catch (loggingError) {
      console.warn('Firestore sendLobbyInvite skipped:', loggingError);
    }
    return null;
  }
}

export function subscribeToLobbyInvites(
  uid: string,
  onInvites: (invites: CloudLobbyInvite[]) => void
): () => void {
  if (!uid || uid === 'guest_local' || !auth.currentUser || auth.currentUser.uid !== uid) {
    return () => {};
  }
  const path = 'lobbyInvites';
  const q = query(collection(db, path), where('targetUid', '==', uid), limit(20));
  return onSnapshot(
    q,
    (snap) => {
      const now = Date.now();
      const pending: CloudLobbyInvite[] = [];
      for (const d of snap.docs) {
        const x = d.data() as Record<string, unknown>;
        if (x.status !== 'pending') continue;
        const createdAtMs =
          x.createdAt && typeof (x.createdAt as { toMillis?: () => number }).toMillis === 'function'
            ? (x.createdAt as { toMillis: () => number }).toMillis()
            : now;
        if (now - createdAtMs > 5 * 60_000) continue;
        pending.push({
          inviteId: String(x.inviteId || d.id),
          fromUid: String(x.fromUid || ''),
          fromName: String(x.fromName || 'Player'),
          fromCode: String(x.fromCode || ''),
          targetUid: String(x.targetUid || uid),
          targetCode: String(x.targetCode || ''),
          partyId: String(x.partyId || ''),
          mode: (x.mode as GameModeId) || 'ai_tdm',
          mapId: (x.mapId as MapId) || 'helios_foundry',
          roomId: typeof x.roomId === 'string' && x.roomId ? x.roomId : undefined,
          roomName: typeof x.roomName === 'string' && x.roomName ? x.roomName : undefined,
          roomInviteCode: typeof x.roomInviteCode === 'string' && x.roomInviteCode ? x.roomInviteCode : undefined,
          serverOrigin: typeof x.serverOrigin === 'string' && x.serverOrigin ? x.serverOrigin : undefined,
          status: 'pending',
          createdAtMs,
        });
      }
      pending.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onInvites(pending);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (loggingError) {
        console.warn('Firestore lobbyInvites listener unavailable:', loggingError);
      }
    }
  );
}

export async function respondLobbyInviteInFirestore(
  inviteId: string,
  status: 'accepted' | 'declined'
): Promise<void> {
  if (!inviteId || !auth.currentUser || !auth.currentUser.emailVerified) return;
  const path = `lobbyInvites/${inviteId}`;
  try {
    await updateDoc(doc(db, 'lobbyInvites', inviteId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.UPDATE, path);
    } catch (loggingError) {
      console.warn('Firestore respondLobbyInvite skipped:', loggingError);
    }
  }
}
