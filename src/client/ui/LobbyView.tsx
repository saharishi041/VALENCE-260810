import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Bell,
  Check,
  Coins,
  Copy,
  Cpu,
  Crosshair,
  Gift,
  Keyboard,
  Lock,
  LogIn,
  LogOut,
  Play,
  RefreshCw,
  Search,
  Send,
  Settings as SettingsIcon,
  Shield,
  ShoppingBag,
  Smartphone,
  Trophy,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AGENTS } from '../../../shared/constants/agents.ts';
import { MAP_LIST } from '../../../shared/constants/maps.ts';
import {
  ACHIEVEMENTS,
  DAILY_MISSIONS,
  DAILY_STREAK_REWARDS,
  DEFAULT_KEYBINDS,
  DEFAULT_MOBILE_LAYOUT,
  GAME_MODES,
  HIGH_DAMAGE_BONUS_COINS,
  MATCH_MVP_BONUS_COINS,
  MOBILE_LAYOUT_PRESETS,
  MULTIPLAYER_SQUAD_BONUS_COINS,
  PROFILE_BANNERS,
  RANK_TIERS,
  REFLEX_DRILL_ACCURACY_BONUS_COINS,
  REFLEX_DRILL_BASE_COINS,
  REFLEX_DRILL_DAILY_LIMIT,
  REFLEX_DRILL_TARGET_GOAL,
  STARTER_AGENT_IDS,
  STARTER_WEAPON_IDS,
  WEAPON_SKINS,
  getDailyCheckInReward,
  getModeDisplayName,
  xpForNextLevel,
} from '../../../shared/constants/progression.ts';
import { BUYABLE_WEAPONS } from '../../../shared/constants/weapons.ts';
import type {
  BotDifficulty,
  ChatMessage,
  FriendRecord,
  GameModeId,
  GameSettings,
  GraphicsPreset,
  KeybindMap,
  LeaderboardRow,
  MapId,
  MatchHistoryRecord,
  NotificationItem,
  PartyState,
  PlayerProfile,
  PublicOperativeCard,
  RoomSummary,
  WeaponId,
} from '../../../shared/types/game.ts';
import {
  getTodayDateKey,
  getYesterdayDateKey,
  type ProfileUpdateInput,
} from '../firebase/firestoreService.ts';
import { soundEngine } from '../audio/SoundEngine.ts';
import { detectRecommendedPreset } from '../engine/Renderer3D.ts';
import { Showcase3D } from '../engine/Showcase3D.ts';
import { multiplayerClient, type PartyInvitePayload } from '../networking/MultiplayerClient.ts';
import { PWAInstallButton } from '../pwa/PWAInstall.tsx';
import { ProfileView } from './ProfileView.tsx';

export type LobbyTab =
  | 'play'
  | 'agents'
  | 'arsenal'
  | 'store'
  | 'profile'
  | 'career'
  | 'leaderboard'
  | 'friends'
  | 'settings';

interface LobbyViewProps {
  profile: PlayerProfile;
  isSignedIn: boolean;
  wsConnected: boolean;
  pingMs: number;
  myPlayerId: string;
  activeTab: LobbyTab;
  onTabChange: (tab: LobbyTab) => void;
  selectedMode: GameModeId;
  onSelectMode: (mode: GameModeId) => void;
  selectedMap: MapId;
  onSelectMap: (mapId: MapId) => void;
  botFill: boolean;
  onToggleBotFill: (val: boolean) => void;
  selectedBotDifficulty: BotDifficulty;
  onSelectBotDifficulty: (diff: BotDifficulty) => void;
  rooms: RoomSummary[];
  onRefreshRooms: () => void;
  onPlayMatchmaking: () => void;
  onJoinRoomId: (roomId: string, serverOrigin?: string) => void;
  onCreateCustomRoom: (name: string, isPrivate: boolean, botDifficulty: BotDifficulty) => void;
  onJoinInviteCode: (code: string) => void;
  shareOrigin: string;
  sharedServerAvailable?: boolean;
  usingSharedServer?: boolean;
  onToggleSharedServer?: () => void;
  onSignInGoogle: () => void;
  onSignOut: () => void;
  onUpdateUsername: (name: string) => void;
  onSaveProfile: (updates: ProfileUpdateInput) => Promise<void>;
  onSelectAgent: (agentId: string) => void;
  onUnlockAgent: (agentId: string) => Promise<void> | void;
  onUnlockWeapon: (weaponId: WeaponId) => Promise<void> | void;
  onUnlockSkin: (skinId: string) => void;
  onEquipSkin: (weaponId: WeaponId, skinId: string) => void;
  onClaimDailyCheckIn: () => Promise<void> | void;
  onClaimDailyMission: (missionId: string) => Promise<void> | void;
  onCompleteReflexDrill: (hits: number, shots: number) => Promise<void> | void;
  leaderboard: LeaderboardRow[];
  matchHistory: MatchHistoryRecord[];
  friends: FriendRecord[];
  notifications: NotificationItem[];
  onAddFriend: (name: string, playerCode?: string) => void;
  onMarkNotifRead: (id: string) => void;
  lookupState: {
    loading: boolean;
    result: PublicOperativeCard | null;
    searchedCode: string | null;
    error: string | null;
  };
  initialLookupCode?: string;
  onLookupPlayerCode: (code: string) => void;
  onInvitePlayerByCode: (card: PublicOperativeCard) => void;
  onInviteFriend: (friend: FriendRecord) => void;
  onInviteInputTarget: (rawInput: string) => void;
  onAddFriendFromCard: (card: PublicOperativeCard) => Promise<void>;
  party: PartyState | null;
  partyInvite: PartyInvitePayload | null;
  partyChat: ChatMessage[];
  onAcceptPartyInvite: () => void;
  onDeclinePartyInvite: () => void;
  settings: GameSettings;
  onUpdateSettings: (patch: Partial<GameSettings>) => void;
  statusMessage: string | null;
}

const MODES = GAME_MODES;

export const LobbyView: React.FC<LobbyViewProps> = ({
  profile,
  isSignedIn,
  wsConnected,
  pingMs,
  myPlayerId,
  activeTab,
  onTabChange,
  selectedMode,
  onSelectMode,
  selectedMap,
  onSelectMap,
  botFill,
  onToggleBotFill,
  selectedBotDifficulty,
  onSelectBotDifficulty,
  rooms,
  onRefreshRooms,
  onPlayMatchmaking,
  onJoinRoomId,
  onCreateCustomRoom,
  onJoinInviteCode,
  shareOrigin,
  sharedServerAvailable,
  usingSharedServer,
  onToggleSharedServer,
  onSignInGoogle,
  onSignOut,
  onUpdateUsername,
  onSaveProfile,
  onSelectAgent,
  onUnlockAgent,
  onUnlockWeapon,
  onUnlockSkin,
  onEquipSkin,
  onClaimDailyCheckIn,
  onClaimDailyMission,
  onCompleteReflexDrill,
  leaderboard,
  matchHistory,
  friends,
  notifications,
  onAddFriend,
  onMarkNotifRead,
  lookupState,
  initialLookupCode,
  onLookupPlayerCode,
  onInvitePlayerByCode,
  onInviteFriend,
  onInviteInputTarget,
  onAddFriendFromCard,
  party,
  partyInvite,
  partyChat,
  onAcceptPartyInvite,
  onDeclinePartyInvite,
  settings,
  onUpdateSettings,
  statusMessage,
}) => {
  const [inspectAgentId, setInspectAgentId] = useState(profile.equippedAgent || 'kael');
  const [inspectWeaponId, setInspectWeaponId] = useState<WeaponId>('vanguard_ar');
  const [customRoomName, setCustomRoomName] = useState('Scrimmage Sector');
  const [customPrivate, setCustomPrivate] = useState(true);
  const [customBotDifficulty, setCustomBotDifficulty] = useState<BotDifficulty>(selectedBotDifficulty);
  const [inviteCodeInput, setInviteCodeInput] = useState('');
  const [friendName, setFriendName] = useState('');
  const [socialCodeInput, setSocialCodeInput] = useState('');
  const [partyInviteInput, setPartyInviteInput] = useState('');
  const [partyChatInput, setPartyChatInput] = useState('');
  const [rebindingKey, setRebindingKey] = useState<keyof KeybindMap | null>(null);
  const [showNotifs, setShowNotifs] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(profile.username);
  const [copiedHeaderCode, setCopiedHeaderCode] = useState(false);
  const [copiedCardCode, setCopiedCardCode] = useState(false);
  const [copiedCardLink, setCopiedCardLink] = useState(false);

  // Interactive Aim Calibration Drill state (in-lobby VC mini-challenge)
  const [drillOpen, setDrillOpen] = useState(false);
  const [drillRunning, setDrillRunning] = useState(false);
  const [drillHits, setDrillHits] = useState(0);
  const [drillShots, setDrillShots] = useState(0);
  const [drillTimeLeft, setDrillTimeLeft] = useState(12);
  const [drillTarget, setDrillTarget] = useState<{ x: number; y: number; head: boolean }>({ x: 50, y: 50, head: false });
  const [drillStatus, setDrillStatus] = useState<string | null>(null);
  const drillSubmittedRef = useRef(false);

  const agentShowcaseMountRef = useRef<HTMLDivElement | null>(null);
  const agentShowcaseRef = useRef<Showcase3D | null>(null);
  const weaponShowcaseMountRef = useRef<HTMLDivElement | null>(null);
  const weaponShowcaseRef = useRef<Showcase3D | null>(null);

  const nextXp = xpForNextLevel(profile.level);
  const rankColor = RANK_TIERS.find((r) => r.tier === profile.rankTier)?.color ?? '#CBD5E1';
  const unreadCount = notifications.filter((n) => !n.read).length;
  const inspectAgent = AGENTS.find((a) => a.id === inspectAgentId) ?? AGENTS[0];
  const inspectWeapon = BUYABLE_WEAPONS.find((w) => w.id === inspectWeaponId) ?? BUYABLE_WEAPONS[0];
  const equippedInspectSkin = profile.equippedSkins[inspectWeapon.id] || 'standard_matte';
  const unlockedAgentSet = new Set<string>([...STARTER_AGENT_IDS, ...(profile.unlockedAgents ?? [])]);
  const unlockedWeaponSet = new Set<WeaponId>([...STARTER_WEAPON_IDS, ...(profile.unlockedWeapons ?? [])]);
  const todayDateKey = getTodayDateKey();
  const yesterdayDateKey = getYesterdayDateKey();
  const dailyClaimedToday = profile.lastDailyClaimDate === todayDateKey;
  const nextDailyStreak =
    profile.lastDailyClaimDate === yesterdayDateKey
      ? ((profile.loginStreak ?? 0) % DAILY_STREAK_REWARDS.length) + 1
      : dailyClaimedToday
        ? Math.max(1, profile.loginStreak ?? 1)
        : 1;
  const nextDailyCoins = getDailyCheckInReward(nextDailyStreak);
  const todayMissionProgress =
    profile.missionDate === todayDateKey
      ? profile.missionProgress ?? { kills: 0, headshots: 0, matches: 0, wins: 0, damage: 0, drills: 0 }
      : { kills: 0, headshots: 0, matches: 0, wins: 0, damage: 0, drills: 0 };
  const todayClaimedMissions = profile.missionDate === todayDateKey ? profile.claimedMissions ?? [] : [];
  const claimableMissionCount = DAILY_MISSIONS.filter(
    (m) => (todayMissionProgress[m.metric] ?? 0) >= m.target && !todayClaimedMissions.includes(m.id)
  ).length;
  const drillsCompletedToday = todayMissionProgress.drills ?? 0;
  const drillsRemainingToday = Math.max(0, REFLEX_DRILL_DAILY_LIMIT - drillsCompletedToday);

  // Isolated 3D Agent Showcase mount/cleanup
  useEffect(() => {
    if (activeTab !== 'agents' || !agentShowcaseMountRef.current) return;
    const sc = new Showcase3D(agentShowcaseMountRef.current);
    agentShowcaseRef.current = sc;
    sc.showAgent(inspectAgent.id);
    return () => {
      sc.dispose();
      agentShowcaseRef.current = null;
    };
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === 'agents') {
      agentShowcaseRef.current?.showAgent(inspectAgent.id);
    }
  }, [activeTab, inspectAgent.id]);

  // Isolated 3D Weapon Showcase mount/cleanup
  useEffect(() => {
    if (activeTab !== 'arsenal' || !weaponShowcaseMountRef.current) return;
    const sc = new Showcase3D(weaponShowcaseMountRef.current);
    weaponShowcaseRef.current = sc;
    sc.showWeapon(inspectWeapon.id, equippedInspectSkin);
    return () => {
      sc.dispose();
      weaponShowcaseRef.current = null;
    };
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === 'arsenal') {
      weaponShowcaseRef.current?.showWeapon(inspectWeapon.id, equippedInspectSkin);
    }
  }, [activeTab, inspectWeapon.id, equippedInspectSkin]);

  // Keybind capture listener
  useEffect(() => {
    if (!rebindingKey) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.code === 'Escape') {
        setRebindingKey(null);
        return;
      }
      onUpdateSettings({
        keybinds: {
          ...settings.keybinds,
          [rebindingKey]: e.code,
        },
      });
      setRebindingKey(null);
    };
    window.addEventListener('keydown', onKey, { once: true });
    return () => window.removeEventListener('keydown', onKey);
  }, [rebindingKey, settings.keybinds, onUpdateSettings]);

  // Global Escape key returns to Play tab when browsing secondary tabs
  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeTab !== 'play' && !rebindingKey) {
        onTabChange('play');
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [activeTab, onTabChange, rebindingKey]);

  // Countdown timer for the interactive Aim Calibration Drill
  useEffect(() => {
    if (!drillRunning) return;
    if (drillTimeLeft <= 0) {
      setDrillRunning(false);
      if (drillHits < REFLEX_DRILL_TARGET_GOAL) {
        setDrillStatus(
          `Time expired (${drillHits}/${REFLEX_DRILL_TARGET_GOAL} targets). Hit ${REFLEX_DRILL_TARGET_GOAL} targets to claim +${REFLEX_DRILL_BASE_COINS} VC.`
        );
      }
      return;
    }
    const timer = window.setTimeout(() => {
      setDrillTimeLeft((t) => Math.max(0, t - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [drillRunning, drillTimeLeft, drillHits]);

  const spawnNextDrillTarget = () => {
    setDrillTarget({
      x: 12 + Math.random() * 76,
      y: 16 + Math.random() * 68,
      head: Math.random() < 0.3,
    });
  };

  const startAimCalibrationDrill = () => {
    soundEngine.playUiClick();
    drillSubmittedRef.current = false;
    setDrillOpen(true);
    setDrillHits(0);
    setDrillShots(0);
    setDrillTimeLeft(12);
    setDrillStatus(null);
    spawnNextDrillTarget();
    setDrillRunning(true);
  };

  const handleDrillTargetHit = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!drillRunning) return;
    const nextHits = drillHits + 1;
    const nextShots = drillShots + 1;
    setDrillHits(nextHits);
    setDrillShots(nextShots);
    soundEngine.playHitmarker(drillTarget.head, nextHits >= REFLEX_DRILL_TARGET_GOAL);
    if (nextHits >= REFLEX_DRILL_TARGET_GOAL && !drillSubmittedRef.current) {
      drillSubmittedRef.current = true;
      setDrillRunning(false);
      const acc = Math.round((nextHits / nextShots) * 100);
      const estCoins = REFLEX_DRILL_BASE_COINS + (acc >= 90 ? REFLEX_DRILL_ACCURACY_BONUS_COINS : 0);
      setDrillStatus(`Calibration Passed (${acc}% accuracy) — +${estCoins} VC & +120 XP credited!`);
      void onCompleteReflexDrill(nextHits, nextShots);
    } else {
      spawnNextDrillTarget();
    }
  };

  const applyPreset = (preset: GraphicsPreset) => {
    soundEngine.playUiClick();
    if (preset === 'Low') {
      onUpdateSettings({ graphicsPreset: preset, renderScale: 0.7, shadowsEnabled: false, effectsQuality: 'low', antialiasing: false, viewDistance: 90, fpsLimit: 60 });
    } else if (preset === 'Balanced') {
      onUpdateSettings({ graphicsPreset: preset, renderScale: 0.85, shadowsEnabled: true, effectsQuality: 'medium', antialiasing: true, viewDistance: 130, fpsLimit: 90 });
    } else if (preset === 'High') {
      onUpdateSettings({ graphicsPreset: preset, renderScale: 1.0, shadowsEnabled: true, effectsQuality: 'high', antialiasing: true, viewDistance: 160, fpsLimit: 0 });
    } else {
      onUpdateSettings({ graphicsPreset: preset, renderScale: 1.0, shadowsEnabled: true, effectsQuality: 'high', antialiasing: true, viewDistance: 200, fpsLimit: 0 });
    }
  };

  const myPartyMember = party?.members.find((m) => m.id === myPlayerId);
  const isPartyLeader = party?.leaderId === myPlayerId;

  return (
    <div className="relative w-full h-full flex flex-col bg-[#0B0E14] text-[#F3F5F8] overflow-hidden">
      {/* Hero Key Art Backdrop */}
      <img
        src="/src/assets/images/hero_valence_title_1795424804003.jpg"
        alt="Valence orbital tactical compound"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover opacity-35 pointer-events-none"
      />
      <div className="absolute inset-0 bg-gradient-to-r from-[#0B0E14] via-[#0B0E14]/88 to-[#0B0E14]/65 pointer-events-none" />

      {/* Top 3-Zone Navigation Bar */}
      <header className="relative z-20 flex items-center justify-between gap-6 px-6 py-3.5 border-b border-white/10 bg-[#0B0E14]/90">
        {/* Zone 1: Single-line Brand SVG + Wordmark + Back to Play CTA */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onTabChange('play');
            }}
            className="flex items-center gap-2.5 cursor-pointer group text-left"
            title="Go to Play Lobby"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0 group-hover:scale-105 transition-transform">
              <polygon points="2,4 12,21 22,4 17.5,4 12,14 6.5,4" fill="#FF3B4E" />
              <polygon points="9.5,4 12,8.5 14.5,4" fill="#00D1B2" />
            </svg>
            <span className="font-display text-xl font-bold tracking-wider text-white whitespace-nowrap">
              VALENCE
            </span>
          </button>

          {activeTab !== 'play' && (
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onTabChange('play');
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF3B4E]/15 hover:bg-[#FF3B4E]/25 border border-[#FF3B4E]/40 text-xs font-bold text-white transition-all cursor-pointer shadow-sm"
              title="Return to Play Lobby (ESC)"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#FF3B4E]" />
              <span>Back to Play</span>
              <span className="text-[10px] text-slate-400 font-mono ml-0.5">(ESC)</span>
            </button>
          )}
        </div>

        {/* Zone 2: Clean Single-line Nav Links */}
        <nav className="flex items-center gap-1 overflow-x-auto">
          {(
            [
              ['play', 'Play'],
              ['agents', 'Agents'],
              ['arsenal', 'Arsenal'],
              ['store', 'Store'],
              ['profile', 'Profile'],
              ['career', 'Career'],
              ['leaderboard', 'Ranks'],
              ['friends', 'Social'],
              ['settings', 'Settings'],
            ] as Array<[LobbyTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onTabChange(id);
              }}
              className={`px-3 py-1.5 text-sm font-medium whitespace-nowrap shrink-0 rounded transition-colors ${
                activeTab === id
                  ? 'text-white bg-white/10 border-b-2 border-[#FF3B4E]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Top-Right Valence Coins / Profile Card / PWA / Audio / Notifs / Auth */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onTabChange('store');
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#161B26] border border-amber-400/35 hover:border-amber-400/70 text-xs font-mono-tabular font-bold text-amber-300 cursor-pointer shrink-0"
            title="Valence Coins — Open Store & Earn Guide"
          >
            <Coins className="w-3.5 h-3.5 text-amber-400" />
            <span>{profile.credits} VC</span>
          </button>
          <div className="flex items-center rounded bg-[#161B26] border border-white/15 hover:border-[#00D1B2]/50 transition-colors overflow-hidden">
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onTabChange('profile');
              }}
              className={`flex items-center gap-2 px-2.5 py-1 text-left cursor-pointer ${
                activeTab === 'profile' ? 'bg-[#1D2737]' : ''
              }`}
              title="Open Profile & Permanent Player Code"
            >
              <span
                className="w-6 h-6 rounded flex items-center justify-center font-display text-[11px] font-bold text-white shrink-0"
                style={{
                  background:
                    PROFILE_BANNERS.find((b) => b.id === profile.bannerId)?.gradient ||
                    PROFILE_BANNERS[1].gradient,
                }}
              >
                {profile.username.slice(0, 2).toUpperCase()}
              </span>
              <span className="leading-tight">
                <span className="block text-[11px] font-bold text-white max-w-[92px] truncate">
                  {profile.username}
                </span>
                <span className="block text-[10px] font-mono-tabular text-[#00D1B2]">
                  {profile.playerCode}
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                navigator.clipboard?.writeText(profile.playerCode).catch(() => {});
                setCopiedHeaderCode(true);
                window.setTimeout(() => setCopiedHeaderCode(false), 1600);
              }}
              className="px-2 py-2 border-l border-white/10 text-slate-300 hover:text-[#00D1B2] cursor-pointer"
              title="Copy Player Code"
              aria-label="Copy Player Code"
            >
              {copiedHeaderCode ? <Check className="w-3.5 h-3.5 text-[#00D1B2]" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => onUpdateSettings({ muted: !settings.muted })}
            className="p-2 rounded bg-[#161B26] border border-white/10 text-slate-300 hover:text-white"
            aria-label="Toggle audio mute"
          >
            {settings.muted ? <VolumeX className="w-4 h-4 text-[#FF3B4E]" /> : <Volume2 className="w-4 h-4" />}
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowNotifs((v) => !v)}
              className="p-2 rounded bg-[#161B26] border border-white/10 text-slate-300 hover:text-white relative"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 px-1 text-[10px] font-bold bg-[#FF3B4E] text-white rounded">
                  {unreadCount}
                </span>
              )}
            </button>
            {showNotifs && (
              <div className="absolute right-0 mt-2 w-72 bg-[#131822] border border-white/15 rounded-lg p-3 shadow-2xl z-40 space-y-2">
                <div className="text-xs font-bold text-white">Notifications</div>
                {notifications.length === 0 ? (
                  <div className="text-xs text-slate-400">No new notifications.</div>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => onMarkNotifRead(n.id)}
                      className={`p-2.5 rounded border text-xs space-y-1.5 cursor-pointer ${
                        n.read ? 'bg-[#0F141D] border-white/5 text-slate-400' : 'bg-[#19202D] border-[#00D1B2]/40 text-slate-200'
                      }`}
                    >
                      <div className="font-semibold text-white flex items-center justify-between">
                        <span>{n.title}</span>
                        <span className="text-[10px] text-slate-400">{n.createdAt}</span>
                      </div>
                      <div className="text-[11px]">{n.body}</div>
                      {n.invitePayload && (
                        <div className="pt-1 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              // Trigger party invite accept with this payload
                              onMarkNotifRead(n.id);
                              // We can invoke accept party invite or join directly
                              onAcceptPartyInvite();
                            }}
                            className="px-2.5 py-1 rounded bg-[#00D1B2] hover:bg-[#00BFA3] text-[#0B0E14] font-bold cursor-pointer text-[11px]"
                          >
                            Join Lobby
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {isSignedIn ? (
            <button
              type="button"
              onClick={onSignOut}
              className="px-3 py-1.5 rounded bg-[#161B26] border border-white/15 hover:border-white/30 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignInGoogle}
              className="px-3.5 py-1.5 rounded bg-[#00D1B2] hover:bg-[#00BFA3] text-xs font-bold text-[#0B0E14] flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5" /> Sign In
            </button>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      <main className="relative z-10 flex-1 overflow-y-auto px-6 py-5">
        <div className="max-w-7xl mx-auto">
          {statusMessage && (
            <div className="mb-4 px-4 py-2 rounded bg-[#161B26] border border-[#00D1B2]/40 text-xs text-slate-200">
              {statusMessage}
            </div>
          )}

          {partyInvite && (
            <div className="mb-4 px-4 py-2.5 rounded-lg bg-[#141F2D] border border-[#00D1B2] flex flex-wrap items-center justify-between gap-3 text-xs shadow-lg">
              <div>
                <span className="font-bold text-white">{partyInvite.fromName}</span>{' '}
                <span className="text-slate-200">
                  {partyInvite.roomId
                    ? `invited you to join ${partyInvite.roomName || 'their match'} (${getModeDisplayName(partyInvite.mode)}${partyInvite.roomInviteCode ? ` · ${partyInvite.roomInviteCode}` : ''}).`
                    : `invited you to play ${getModeDisplayName(partyInvite.mode)} together.`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onAcceptPartyInvite}
                  className="px-3 py-1 rounded bg-[#00D1B2] hover:bg-[#00BFA3] text-[#0B0E14] font-bold cursor-pointer"
                >
                  {partyInvite.roomId ? 'Join Match' : 'Join'}
                </button>
                <button
                  type="button"
                  onClick={onDeclinePartyInvite}
                  className="px-3 py-1 rounded bg-[#1B2332] hover:bg-[#273247] text-slate-300 font-semibold cursor-pointer"
                >
                  Decline
                </button>
              </div>
            </div>
          )}

          {/* PLAY / HOME HUB */}
          {activeTab === 'play' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Hero & Mode Selection */}
              <div className="lg:col-span-7 space-y-5">
                <div className="space-y-2">
                  <div className="text-xs text-slate-400 flex items-center gap-2">
                    <span className="text-slate-200 font-semibold">{profile.username}</span>
                    <span>·</span>
                    <span style={{ color: rankColor }} className="font-semibold">{profile.rankTier} ({profile.rankPoints} RP)</span>
                    <span>·</span>
                    <span className="font-mono-tabular">Level {profile.level}</span>
                  </div>
                  <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-white">
                    Tactical 5v5 Arena
                  </h1>
                  <p className="text-sm text-slate-300 max-w-xl">
                    Deploy with 8 original agents, server-authoritative ballistics, 3 tactical maps, and real-time WebSocket multiplayer across desktop and Android.
                  </p>
                </div>

                {/* Game Mode Grid */}
                <div>
                  <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
                    Select Mode
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          soundEngine.playUiClick();
                          onSelectMode(m.id);
                        }}
                        className={`p-3.5 rounded-lg border text-left transition-colors ${
                          selectedMode === m.id
                            ? 'bg-[#192231] border-[#FF3B4E] text-white'
                            : 'bg-[#121722]/90 border-white/10 hover:border-white/25 text-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-sm font-bold text-white">{m.uniqueName}</div>
                          <span className="px-1.5 py-0.5 rounded bg-[#0B0E14] text-[10px] font-semibold text-[#00D1B2]">
                            {m.badge}
                          </span>
                        </div>
                        <div className="text-xs text-slate-400 mt-1">{m.subtitle}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Map Selector */}
                <div>
                  <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
                    Select Theater
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {MAP_LIST.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          soundEngine.playUiClick();
                          onSelectMap(m.id);
                        }}
                        className={`rounded-lg overflow-hidden border text-left transition-colors ${
                          selectedMap === m.id
                            ? 'border-[#00D1B2] bg-[#16202C]'
                            : 'border-white/10 bg-[#121722]/90 hover:border-white/25'
                        }`}
                      >
                        <div className="h-24 w-full bg-[#19202D] overflow-hidden">
                          <img
                            src={m.thumbnail}
                            alt={m.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="p-2.5">
                          <div className="text-sm font-bold text-white">{m.name}</div>
                          <div className="text-[11px] text-slate-400 truncate">{m.location}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Bot Fill & Combat Difficulty Selector */}
                {selectedMode !== 'practice' && (
                  <div className="bg-[#121722]/95 border border-white/10 rounded-lg p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5 text-[#00D1B2]" />
                        Bots & Lobby Fill
                      </div>
                      {selectedMode !== 'ai_tdm' && (
                        <button
                          type="button"
                          onClick={() => {
                            soundEngine.playUiClick();
                            onToggleBotFill(!botFill);
                          }}
                          className={`px-2.5 py-1 rounded text-[11px] font-bold border transition-colors ${
                            botFill
                              ? 'bg-[#00D1B2]/20 border-[#00D1B2] text-[#00D1B2]'
                              : 'bg-[#0E131C] border-white/15 text-slate-300 hover:text-white'
                          }`}
                        >
                          {botFill ? 'Bot Fill: ON' : 'Humans Only (Bot Fill OFF)'}
                        </button>
                      )}
                    </div>
                    {(botFill || selectedMode === 'ai_tdm') && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {[
                          { id: 'easy' as BotDifficulty, label: 'EASY', title: 'Recruit', desc: '1.1s delay · Wide spread · 2% HS' },
                          { id: 'medium' as BotDifficulty, label: 'MEDIUM', title: 'Operator', desc: '780ms delay · Casual pacing · 6% HS' },
                          { id: 'hard' as BotDifficulty, label: 'HARD', title: 'Veteran', desc: '450ms delay · Tactical bursts · 14% HS' },
                        ].map((diff) => (
                          <button
                            key={diff.id}
                            type="button"
                            onClick={() => {
                              soundEngine.playUiClick();
                              onSelectBotDifficulty(diff.id);
                            }}
                            className={`p-2.5 rounded-lg border text-left transition-all ${
                              selectedBotDifficulty === diff.id
                                ? 'bg-[#162231] border-[#00D1B2] text-white shadow-sm ring-1 ring-[#00D1B2]/30'
                                : 'bg-[#0E131C] border-white/10 hover:border-white/20 text-slate-400 hover:text-white'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span
                                className={`text-xs font-bold tracking-wider ${
                                  selectedBotDifficulty === diff.id ? 'text-[#00D1B2]' : 'text-white'
                                }`}
                              >
                                {diff.label}
                              </span>
                              {selectedBotDifficulty === diff.id && (
                                <span className="w-1.5 h-1.5 rounded-full bg-[#00D1B2]" />
                              )}
                            </div>
                            <div className="text-[11px] font-medium text-slate-300 mt-0.5">{diff.title}</div>
                            <div className="text-[10px] text-slate-400 mt-0.5">{diff.desc}</div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Primary Launch CTA */}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playUiClick();
                      onPlayMatchmaking();
                    }}
                    className="px-7 py-3.5 rounded-lg bg-[#FF3B4E] hover:bg-[#E63244] text-sm font-bold tracking-wide text-white flex items-center gap-2 shadow-lg cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    {selectedMode === 'practice'
                      ? 'Enter Iron Sight Range'
                      : party && party.members.length > 1
                        ? isPartyLeader
                          ? `Play Together (${party.members.length})`
                          : `Grouped (${party.members.length}) · Waiting for Host`
                        : 'Play Match'}
                  </button>
                  <div className="text-xs text-slate-400">
                    {party && party.members.length > 1 && !isPartyLeader && selectedMode !== 'practice'
                      ? 'The host starts the match for everyone, or click Leave to play solo.'
                      : 'WASD Move · Mouse / Touch Aim · Click Fire · R Reload · B Armory'}
                  </div>
                </div>
              </div>

              {/* Right Column: Simple Profile + Play With Friends + Rooms */}
              <div className="lg:col-span-5 space-y-4">
                {/* Card 1: Your Name, Permanent Code & Quick Play With Friends */}
                <div className="bg-[#121722]/95 border border-white/10 rounded-lg p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] text-slate-400">Player Name</div>
                      {editingName ? (
                        <div className="flex items-center gap-1.5 mt-1">
                          <input
                            value={nameInput}
                            onChange={(e) => setNameInput(e.target.value)}
                            maxLength={20}
                            className="bg-[#0B0E14] border border-white/20 rounded px-2 py-1 text-xs text-white"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateUsername(nameInput);
                              setEditingName(false);
                            }}
                            className="px-2 py-1 rounded bg-[#00D1B2] text-[#0B0E14] text-xs font-bold cursor-pointer"
                          >
                            Save
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="font-display text-lg font-bold text-white">{profile.username}</span>
                          <button
                            type="button"
                            onClick={() => {
                              setNameInput(profile.username);
                              setEditingName(true);
                            }}
                            className="text-[11px] text-[#00D1B2] hover:underline cursor-pointer"
                          >
                            Edit
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="text-right font-mono-tabular">
                      <div className="text-xs text-amber-400 font-bold flex items-center justify-end gap-1">
                        <Coins className="w-3.5 h-3.5" />
                        <span>{profile.credits} VC</span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {wsConnected ? `Online · ${pingMs}ms` : 'Connecting...'}
                      </div>
                      {sharedServerAvailable && onToggleSharedServer && (
                        <button
                          type="button"
                          onClick={() => {
                            soundEngine.playUiClick();
                            onToggleSharedServer();
                          }}
                          className={`mt-1 px-2 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${
                            usingSharedServer
                              ? 'bg-[#00D1B2]/15 border-[#00D1B2]/45 text-[#00D1B2]'
                              : 'bg-[#182131] border-white/15 text-slate-300 hover:border-[#00D1B2]/50 hover:text-white'
                          }`}
                          title="Switch between your preview server and the shared multiplayer server"
                        >
                          {usingSharedServer ? 'Shared Server · Switch Local' : 'Preview Server · Switch Shared'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Permanent Player Code (for guests & signed-in players alike) */}
                  <div className="rounded bg-[#0B0E14] border border-[#00D1B2]/30 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">
                        Your Permanent Code
                      </div>
                      <div className="font-mono-tabular text-base font-bold text-[#00D1B2] select-all">
                        {profile.playerCode}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playUiClick();
                          navigator.clipboard?.writeText(profile.playerCode).catch(() => {});
                          setCopiedCardCode(true);
                          window.setTimeout(() => setCopiedCardCode(false), 1600);
                        }}
                        className="px-2.5 py-1 rounded bg-[#182131] hover:bg-[#233046] text-[11px] font-semibold text-white cursor-pointer"
                      >
                        {copiedCardCode ? 'Copied' : 'Copy Code'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playUiClick();
                          const url = `${shareOrigin}/?partyInvite=${encodeURIComponent(profile.playerCode)}`;
                          navigator.clipboard?.writeText(url).catch(() => {});
                          setCopiedCardLink(true);
                          window.setTimeout(() => setCopiedCardLink(false), 1600);
                        }}
                        className="px-2.5 py-1 rounded bg-[#00D1B2]/15 hover:bg-[#00D1B2]/25 text-[11px] font-semibold text-[#00D1B2] cursor-pointer"
                      >
                        {copiedCardLink ? 'Link Copied' : 'Invite Link'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playUiClick();
                          onTabChange('profile');
                        }}
                        className="px-2 py-1 text-[11px] text-slate-300 hover:text-white underline cursor-pointer"
                      >
                        Profile
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="w-full h-1.5 bg-slate-800 rounded overflow-hidden">
                      <div
                        className="h-full bg-[#00D1B2]"
                        style={{ width: `${Math.min(100, Math.round((profile.xp / nextXp) * 100))}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[11px] text-slate-400 font-mono-tabular">
                      <span>Agent: {AGENTS.find((a) => a.id === profile.equippedAgent)?.name}</span>
                      <span>XP {profile.xp} / {nextXp}</span>
                    </div>
                  </div>

                  {/* Daily Supply Drop & Valence Coin Quick Strip */}
                  <div className="rounded bg-[#0E131C] border border-amber-400/25 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Gift className="w-4 h-4 text-amber-400 shrink-0" />
                      <div className="leading-tight">
                        <div className="font-semibold text-white">
                          {dailyClaimedToday
                            ? `Daily Drop Claimed (Day ${profile.loginStreak ?? 1})`
                            : `Daily Supply Drop · Day ${nextDailyStreak}`}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {claimableMissionCount > 0
                            ? `${claimableMissionCount} Daily Mission ready in Career`
                            : 'Earn VC via matches, Iron Sight drills & missions'}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!dailyClaimedToday ? (
                        <button
                          type="button"
                          onClick={() => {
                            soundEngine.playUiClick();
                            onClaimDailyCheckIn();
                          }}
                          className="px-2.5 py-1 rounded bg-amber-400 hover:bg-amber-300 text-[#0B0E14] text-[11px] font-bold font-mono-tabular cursor-pointer"
                        >
                          Claim +{nextDailyCoins} VC
                        </button>
                      ) : claimableMissionCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            soundEngine.playUiClick();
                            onTabChange('career');
                          }}
                          className="px-2.5 py-1 rounded bg-[#00D1B2] hover:bg-[#00BFA3] text-[#0B0E14] text-[11px] font-bold cursor-pointer"
                        >
                          Claim Missions
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            soundEngine.playUiClick();
                            onTabChange('store');
                          }}
                          className="px-2.5 py-1 rounded bg-[#182131] hover:bg-[#233046] text-[11px] font-semibold text-amber-300 cursor-pointer"
                        >
                          Earn & Shop
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Single One-Box Play With Friend */}
                  <div className="pt-2.5 border-t border-white/10 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-[#00D1B2]" /> Play with a Friend
                      </span>
                      {!party && (
                        <button
                          type="button"
                          onClick={() => multiplayerClient.createParty(selectedMode, selectedMap, profile.equippedAgent)}
                          className="text-[11px] text-[#00D1B2] hover:underline font-semibold cursor-pointer"
                        >
                          + Start Group
                        </button>
                      )}
                    </div>
                    <form
                      className="flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const cleaned = inviteCodeInput.trim();
                        if (cleaned) {
                          onJoinInviteCode(cleaned);
                          setInviteCodeInput('');
                        }
                      }}
                    >
                      <input
                        value={inviteCodeInput}
                        onChange={(e) => setInviteCodeInput(e.target.value)}
                        placeholder="Friend's VAL-XXXXXX, Name, or Room Code"
                        maxLength={96}
                        className="flex-1 bg-[#0B0E14] border border-white/15 rounded px-2.5 py-1.5 text-xs font-mono-tabular text-white focus:border-[#00D1B2] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!inviteCodeInput.trim()}
                        className="px-3 py-1.5 rounded bg-[#00D1B2] hover:bg-[#00BFA3] disabled:opacity-50 text-[#0B0E14] text-xs font-bold cursor-pointer whitespace-nowrap"
                      >
                        Play Together
                      </button>
                    </form>
                    <p className="text-[11px] text-slate-400">
                      Joins their match if they are playing, or sends an invite if they are in the lobby.
                    </p>

                    {/* Online Friends Quick Actions */}
                    {friends.some((f) => f.online) && (
                      <div className="space-y-1.5 pt-1">
                        {friends
                          .filter((f) => f.online)
                          .slice(0, 4)
                          .map((fr) => (
                            <div
                              key={fr.friendUid}
                              className="flex items-center justify-between px-2.5 py-1.5 rounded bg-[#0E131C] border border-white/10 text-xs"
                            >
                              <div className="min-w-0">
                                <span className="font-semibold text-white">{fr.username}</span>
                                <span className="text-[11px] text-slate-400 ml-1.5">
                                  {fr.inRoom ? `· In ${fr.roomMode ? getModeDisplayName(fr.roomMode) : 'Match'}` : '· Online'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {fr.inRoom && fr.joinable && fr.roomId ? (
                                  <button
                                    type="button"
                                    onClick={() => onJoinRoomId(fr.roomId!, fr.serverOrigin)}
                                    className="px-2.5 py-1 rounded bg-[#00D1B2] text-[#0B0E14] text-[11px] font-bold cursor-pointer"
                                  >
                                    Join Match
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => onInviteFriend(fr)}
                                    className="px-2.5 py-1 rounded bg-[#1F293B] hover:bg-[#00D1B2] hover:text-[#0B0E14] text-white text-[11px] font-semibold cursor-pointer"
                                  >
                                    Invite
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>

                  {/* Active Group (only shown when grouped!) */}
                  {party && (
                    <div className="pt-2.5 border-t border-white/10 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-white">
                          Group ({party.members.length}/5)
                        </span>
                        <button
                          type="button"
                          onClick={() => multiplayerClient.leaveParty()}
                          className="text-[11px] text-[#FF3B4E] hover:underline font-semibold cursor-pointer"
                        >
                          Leave
                        </button>
                      </div>
                      <div className="space-y-1">
                        {party.members.map((m) => (
                          <div
                            key={m.id}
                            className="flex items-center justify-between px-2.5 py-1.5 rounded bg-[#0E131C] border border-white/5"
                          >
                            <span className="font-semibold text-white">
                              {m.name} {m.id === party.leaderId ? '(Host)' : ''}
                            </span>
                            <span className={m.ready ? 'text-[#00D1B2] font-bold flex items-center gap-1' : 'text-slate-400'}>
                              {m.ready && <Check className="w-3 h-3" />}
                              {m.ready ? 'Ready' : 'Not Ready'}
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            multiplayerClient.setPartyReady(!myPartyMember?.ready, selectedMode, selectedMap)
                          }
                          className={`flex-1 py-1.5 rounded font-bold border cursor-pointer ${
                            myPartyMember?.ready
                              ? 'bg-[#00D1B2]/20 border-[#00D1B2] text-[#00D1B2]'
                              : 'bg-[#19202D] border-white/15 text-white'
                          }`}
                        >
                          {myPartyMember?.ready ? 'Ready' : 'Ready Up'}
                        </button>
                        {isPartyLeader && (
                          <button
                            type="button"
                            onClick={() =>
                              multiplayerClient.queueParty(
                                selectedMode === 'ai_tdm' ? true : botFill,
                                selectedBotDifficulty,
                                selectedMode === 'practice' ? 'unrated' : selectedMode,
                                selectedMap
                              )
                            }
                            className="flex-1 py-1.5 rounded bg-[#FF3B4E] hover:bg-[#E63244] text-white font-bold cursor-pointer"
                          >
                            Start Match
                          </button>
                        )}
                      </div>

                      {partyChat.length > 0 && (
                        <div className="max-h-16 overflow-y-auto bg-[#0B0E14] rounded p-1.5 space-y-0.5 text-[11px]">
                          {partyChat.slice(-5).map((m) => (
                            <div key={m.id}>
                              <span className="text-[#00D1B2] font-semibold">{m.senderName}: </span>
                              <span className="text-slate-200">{m.text}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!partyChatInput.trim()) return;
                          multiplayerClient.sendPartyChat(partyChatInput.trim());
                          setPartyChatInput('');
                        }}
                        className="flex gap-1.5"
                      >
                        <input
                          value={partyChatInput}
                          onChange={(e) => setPartyChatInput(e.target.value)}
                          placeholder="Group chat..."
                          className="flex-1 bg-[#0B0E14] border border-white/15 rounded px-2 py-1 text-[11px] text-white"
                        />
                        <button type="submit" className="px-2 py-1 rounded bg-[#19202D] text-[#00D1B2]">
                          <Send className="w-3 h-3" />
                        </button>
                      </form>
                    </div>
                  )}
                </div>

                {/* Card 2: Open Public Rooms & Host Private Match */}
                <div className="bg-[#121722]/95 border border-white/10 rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-white">Public Rooms & Host Match</h2>
                    <button
                      type="button"
                      onClick={onRefreshRooms}
                      className="p-1.5 rounded bg-[#19202D] text-slate-300 hover:text-white cursor-pointer"
                      aria-label="Refresh rooms"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {rooms.length === 0 ? (
                    <div className="p-3 rounded bg-[#0E131C] border border-white/5 text-xs text-slate-400">
                      No public rooms open right now. Click Play Match or Host a room below.
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-40 overflow-y-auto">
                      {rooms.map((r) => (
                        <div
                          key={r.roomId}
                          className="flex items-center justify-between p-2.5 rounded bg-[#0E131C] border border-white/10"
                        >
                          <div>
                            <div className="text-xs font-bold text-white flex items-center gap-1.5">
                              <span>{r.roomName}</span>
                              {r.inviteCode && (
                                <span className="px-1.5 py-0.5 rounded bg-[#16202C] text-[10px] font-mono-tabular text-[#00D1B2]">
                                  {r.inviteCode}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {getModeDisplayName(r.mode)} · {MAP_LIST.find((m) => m.id === r.mapId)?.name} · {r.humanCount}H
                              {r.botCount > 0 ? ` + ${r.botCount}B` : ''} / {r.maxPlayers}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onJoinRoomId(r.roomId)}
                            className="px-3 py-1 rounded bg-[#00D1B2] text-[#0B0E14] text-xs font-bold cursor-pointer"
                          >
                            Join
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Host Private Match */}
                  <div className="pt-2 border-t border-white/10 space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-300">
                      <span>Host a Room</span>
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-slate-400 uppercase">Bots:</span>
                        {(['easy', 'medium', 'hard'] as BotDifficulty[]).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setCustomBotDifficulty(d)}
                            className={`px-1.5 py-0.5 rounded text-[10px] uppercase font-bold border transition-colors ${
                              customBotDifficulty === d
                                ? 'bg-[#00D1B2]/20 border-[#00D1B2] text-[#00D1B2]'
                                : 'bg-[#0B0E14] border-white/10 text-slate-400 hover:text-white'
                            }`}
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <input
                        value={customRoomName}
                        onChange={(e) => setCustomRoomName(e.target.value)}
                        placeholder="Room name"
                        className="flex-1 bg-[#0B0E14] border border-white/15 rounded px-2.5 py-1.5 text-xs text-white"
                      />
                      <label className="flex items-center gap-1 text-xs text-slate-300">
                        <input
                          type="checkbox"
                          checked={customPrivate}
                          onChange={(e) => setCustomPrivate(e.target.checked)}
                          className="accent-[#00D1B2]"
                        />
                        Private
                      </label>
                      <button
                        type="button"
                        onClick={() => onCreateCustomRoom(customRoomName, customPrivate, customBotDifficulty)}
                        className="px-3 py-1.5 rounded bg-[#1F293B] hover:bg-[#2A374E] text-xs font-semibold text-white cursor-pointer"
                      >
                        Host
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* AGENTS COLLECTION */}
          {activeTab === 'agents' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 grid grid-cols-2 gap-2.5">
                {AGENTS.map((ag) => {
                  const equipped = profile.equippedAgent === ag.id;
                  const inspecting = inspectAgent.id === ag.id;
                  const isStarter = STARTER_AGENT_IDS.includes(ag.id);
                  const unlocked = unlockedAgentSet.has(ag.id);
                  const unlockCost = ag.unlockCostCoins ?? 0;
                  return (
                    <button
                      key={ag.id}
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        setInspectAgentId(ag.id);
                      }}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        inspecting
                          ? 'bg-[#192231] border-[#00D1B2]'
                          : 'bg-[#121722]/90 border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-display text-base font-bold text-white">{ag.name}</span>
                        <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: ag.accentColor }} />
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {ag.role} · {ag.origin}
                      </div>
                      <div className="mt-1.5 text-[11px] font-semibold flex items-center gap-1">
                        {equipped ? (
                          <span className="text-[#00D1B2]">Equipped</span>
                        ) : unlocked ? (
                          <span className="text-slate-300">{isStarter ? 'Starter' : 'Owned'}</span>
                        ) : (
                          <span className="text-amber-400 font-mono-tabular flex items-center gap-1">
                            <Lock className="w-3 h-3" /> {unlockCost} VC
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="lg:col-span-7 bg-[#121722]/95 border border-white/10 rounded-lg p-6 space-y-5">
                <div className="relative w-full h-72 rounded-lg bg-[#0B0E14] border border-white/10 overflow-hidden">
                  <div ref={agentShowcaseMountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
                  <div className="pointer-events-none absolute bottom-2.5 right-3 text-[10px] font-mono-tabular uppercase tracking-wider text-slate-400">
                    Drag to rotate 3D model
                  </div>
                </div>
                {(() => {
                  const inspectUnlocked = unlockedAgentSet.has(inspectAgent.id);
                  const inspectCost = inspectAgent.unlockCostCoins ?? 0;
                  const canAffordAgent = profile.credits >= inspectCost;
                  return (
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-4">
                      <div>
                        <div className="text-xs font-semibold" style={{ color: inspectAgent.accentColor }}>
                          {inspectAgent.role} · {inspectAgent.origin}
                        </div>
                        <h2 className="font-display text-3xl font-bold text-white mt-0.5">
                          {inspectAgent.name} — {inspectAgent.title}
                        </h2>
                        <p className="text-sm text-slate-300 mt-2 max-w-xl">{inspectAgent.backstory}</p>
                        {!inspectUnlocked && (
                          <p className="text-[11px] text-amber-300/90 mt-1.5">
                            Locked for TDM matches · Free to trial inside Iron Sight Range. Balance: {profile.credits} VC
                          </p>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => soundEngine.speakLine(inspectAgent.voiceLines.select)}
                          className="px-3 py-2 rounded bg-[#1B2332] hover:bg-[#253044] text-xs font-semibold text-white cursor-pointer"
                        >
                          Play Voice Line
                        </button>
                        {inspectUnlocked ? (
                          <button
                            type="button"
                            onClick={() => {
                              soundEngine.playUiClick();
                              soundEngine.speakLine(inspectAgent.voiceLines.select);
                              onSelectAgent(inspectAgent.id);
                            }}
                            className="px-4 py-2 rounded bg-[#FF3B4E] hover:bg-[#E63244] text-xs font-bold text-white cursor-pointer"
                          >
                            {profile.equippedAgent === inspectAgent.id ? 'Equipped' : 'Equip Agent'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!canAffordAgent}
                            onClick={() => {
                              soundEngine.playUiClick();
                              soundEngine.speakLine(inspectAgent.voiceLines.select);
                              onUnlockAgent(inspectAgent.id);
                            }}
                            className="px-4 py-2 rounded bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-xs font-bold font-mono-tabular text-[#0B0E14] cursor-pointer"
                          >
                            Unlock · {inspectCost} VC
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}

                <div className="p-3.5 rounded bg-[#0E131C] border border-[#00D1B2]/35 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#00D1B2]">
                      Signature Passive · {inspectAgent.passive.shortTag}
                    </div>
                    <div className="text-sm font-bold text-white mt-0.5">
                      {inspectAgent.passive.name}
                    </div>
                    <p className="text-xs text-slate-300 mt-1">{inspectAgent.passive.description}</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {inspectAgent.abilities.map((ab) => (
                    <div
                      key={ab.slot}
                      className={`p-3.5 rounded bg-[#0E131C] border ${
                        ab.isUltimate ? 'border-[#FF3B4E]/35' : 'border-white/10'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-white">
                          [{ab.slot}] {ab.name}
                        </span>
                        <span
                          className={`text-[11px] font-mono-tabular font-semibold ${
                            ab.isUltimate ? 'text-[#FF3B4E]' : 'text-amber-400'
                          }`}
                        >
                          {ab.isUltimate
                            ? `${ab.cost} Ult Pts`
                            : `${ab.maxCharges}x · ${ab.cooldownSeconds}s CD`}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">{ab.description}</p>
                      <div className="mt-2 text-[10px] font-mono-tabular text-slate-400 uppercase tracking-wider">
                        {ab.radius > 0 ? `Range ${ab.radius}m` : 'Self'}
                        {ab.durationSeconds > 0 ? ` · Duration ${ab.durationSeconds}s` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ARSENAL & WEAPON SKINS */}
          {activeTab === 'arsenal' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 grid grid-cols-2 gap-2.5 max-h-[72vh] overflow-y-auto pr-1">
                {BUYABLE_WEAPONS.map((w) => {
                  const weaponUnlocked = unlockedWeaponSet.has(w.id);
                  const isStarter = STARTER_WEAPON_IDS.includes(w.id);
                  const unlockCoins = w.unlockCostCoins ?? 0;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        setInspectWeaponId(w.id);
                      }}
                      className={`p-3 rounded-lg border text-left ${
                        inspectWeapon.id === w.id
                          ? 'bg-[#192231] border-[#00D1B2]'
                          : 'bg-[#121722]/90 border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-sm font-bold text-white">{w.name}</span>
                        {!weaponUnlocked && <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {w.category.toUpperCase()} · {w.cost === 0 ? 'Sidearm' : `Match ${w.cost} VC`}
                      </div>
                      <div className="mt-1 text-[11px] font-semibold">
                        {weaponUnlocked ? (
                          <span className="text-[#00D1B2]">{isStarter ? 'Starter' : 'Owned'}</span>
                        ) : (
                          <span className="text-amber-400 font-mono-tabular">Unlock · {unlockCoins} VC</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="lg:col-span-7 bg-[#121722]/95 border border-white/10 rounded-lg p-6 space-y-5">
                <div
                  ref={weaponShowcaseMountRef}
                  className="w-full h-72 sm:h-80 rounded-lg bg-[#0B0E14] border border-white/10 overflow-hidden shadow-inner"
                />
                {(() => {
                  const inspectWeaponUnlocked = unlockedWeaponSet.has(inspectWeapon.id);
                  const weaponUnlockCost = inspectWeapon.unlockCostCoins ?? 0;
                  const canAffordWeapon = profile.credits >= weaponUnlockCost;
                  return (
                    <div className="border-b border-white/10 pb-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="text-xs text-[#00D1B2] font-semibold uppercase">{inspectWeapon.category}</div>
                          <h2 className="font-display text-2xl font-bold text-white">{inspectWeapon.name}</h2>
                          <p className="text-sm text-slate-300 mt-1">{inspectWeapon.description}</p>
                        </div>
                        <div className="shrink-0">
                          {inspectWeaponUnlocked ? (
                            <span className="inline-block px-3 py-1.5 rounded bg-[#00D1B2]/15 border border-[#00D1B2]/40 text-xs font-bold text-[#00D1B2]">
                              {STARTER_WEAPON_IDS.includes(inspectWeapon.id) ? 'Starter Arsenal' : 'Owned in Armory'}
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={!canAffordWeapon}
                              onClick={() => {
                                soundEngine.playUiClick();
                                onUnlockWeapon(inspectWeapon.id);
                              }}
                              className="px-4 py-2 rounded bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-[#0B0E14] text-xs font-bold font-mono-tabular cursor-pointer"
                            >
                              Unlock Weapon · {weaponUnlockCost} VC
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-4 gap-3 mt-4 text-xs font-mono-tabular">
                        <div className="p-2.5 rounded bg-[#0E131C] border border-white/5">
                          <div className="text-slate-400">Head / Body</div>
                          <div className="text-white font-bold mt-0.5">{inspectWeapon.damageHead} / {inspectWeapon.damageBody}</div>
                        </div>
                        <div className="p-2.5 rounded bg-[#0E131C] border border-white/5">
                          <div className="text-slate-400">Fire Rate</div>
                          <div className="text-white font-bold mt-0.5">{inspectWeapon.fireRateRps} rps</div>
                        </div>
                        <div className="p-2.5 rounded bg-[#0E131C] border border-white/5">
                          <div className="text-slate-400">Magazine</div>
                          <div className="text-white font-bold mt-0.5">{inspectWeapon.magSize} / {inspectWeapon.reserveAmmo}</div>
                        </div>
                        <div className="p-2.5 rounded bg-[#0E131C] border border-white/5">
                          <div className="text-slate-400">Reload</div>
                          <div className="text-white font-bold mt-0.5">{inspectWeapon.reloadSeconds}s</div>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <div>
                  <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2.5">
                    Weapon Finishes
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {WEAPON_SKINS.map((sk) => {
                      const unlocked = profile.unlockedSkins.includes(sk.id);
                      const equipped = (profile.equippedSkins[inspectWeapon.id] || 'standard_matte') === sk.id;
                      return (
                        <div
                          key={sk.id}
                          className={`p-3 rounded border flex items-center justify-between ${
                            equipped ? 'bg-[#00D1B2]/15 border-[#00D1B2]' : 'bg-[#0E131C] border-white/10'
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <div
                              className="w-6 h-6 rounded border border-white/20"
                              style={{ background: `linear-gradient(135deg, ${sk.primaryHex} 50%, ${sk.accentHex} 50%)` }}
                            />
                            <div>
                              <div className="text-xs font-bold text-white">{sk.name}</div>
                              <div className="text-[11px] text-slate-400">{sk.rarity}</div>
                            </div>
                          </div>
                          {unlocked ? (
                            <button
                              type="button"
                              onClick={() => onEquipSkin(inspectWeapon.id, sk.id)}
                              className={`px-2.5 py-1 rounded text-xs font-bold ${
                                equipped ? 'bg-[#00D1B2] text-[#0B0E14]' : 'bg-[#1F293B] text-white'
                              }`}
                            >
                              {equipped ? 'Equipped' : 'Equip'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={profile.credits < sk.costCredits}
                              onClick={() => {
                                soundEngine.playUiClick();
                                onUnlockSkin(sk.id);
                              }}
                              className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[#0B0E14] text-xs font-bold font-mono-tabular cursor-pointer"
                            >
                              Unlock · {sk.costCredits} VC
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* VALENCE STORE & EARN GUIDE */}
          {activeTab === 'store' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl font-bold text-white flex items-center gap-2">
                    <ShoppingBag className="w-5 h-5 text-[#00D1B2]" /> Valence Armory Store
                  </h2>
                  <p className="text-xs text-slate-400">
                    Spend Valence Coins (VC) to recruit Agents, unlock Arsenal Weapons, and acquire Weapon Finishes.
                  </p>
                </div>
                <div className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#121722] border border-amber-400/40 font-mono-tabular text-base font-bold text-amber-400">
                  <Coins className="w-4 h-4" />
                  <span>Balance: {profile.credits} VC</span>
                </div>
              </div>

              {/* Ways to Earn Valence Coins */}
              <div className="bg-[#121722]/95 border border-amber-400/25 rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                    <Coins className="w-3.5 h-3.5" /> Ways to Earn Valence Coins (VC)
                  </div>
                  <span className="text-[11px] text-slate-400">
                    All VC rewards save immediately to your account
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                  <div className="p-3 rounded bg-[#0E131C] border border-white/10 flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="font-bold text-white">1. Play Tactical Matches</div>
                      <p className="text-[11px] text-slate-400 mt-1">
                        Base pay + kills &amp; headshots. Bonus: MVP (+{MATCH_MVP_BONUS_COINS}), Squad (+{MULTIPLAYER_SQUAD_BONUS_COINS}), 800+ Dmg (+{HIGH_DAMAGE_BONUS_COINS}), First Win (+150).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onTabChange('play');
                      }}
                      className="w-full py-1.5 rounded bg-[#1B2434] hover:bg-[#253147] text-[#00D1B2] font-bold cursor-pointer"
                    >
                      Play Match
                    </button>
                  </div>

                  <div className="p-3 rounded bg-[#0E131C] border border-[#00D1B2]/35 flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="font-bold text-white flex items-center justify-between gap-1">
                        <span>2. Aim Calibration Drill</span>
                        <span className="text-[10px] font-mono-tabular text-[#00D1B2]">
                          {drillsRemainingToday}/{REFLEX_DRILL_DAILY_LIMIT}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1">
                        Hit {REFLEX_DRILL_TARGET_GOAL} targets in 12s right here for +{REFLEX_DRILL_BASE_COINS} VC (+{REFLEX_DRILL_ACCURACY_BONUS_COINS} VC for 90%+ acc).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={drillsRemainingToday <= 0}
                      onClick={startAimCalibrationDrill}
                      className="w-full py-1.5 rounded bg-[#00D1B2] hover:bg-[#00BFA3] disabled:opacity-45 text-[#0B0E14] font-bold font-mono-tabular cursor-pointer"
                    >
                      {drillsRemainingToday > 0
                        ? `Start Drill (+${REFLEX_DRILL_BASE_COINS}–100 VC)`
                        : 'Done Today (3/3)'}
                    </button>
                  </div>

                  <div className="p-3 rounded bg-[#0E131C] border border-white/10 flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="font-bold text-white">3. Iron Sight Range Drills</div>
                      <p className="text-[11px] text-slate-400 mt-1">
                        Warm up on bots &amp; aim targets in 3D Practice Arena to earn up to +150 VC per session.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onSelectMode('practice');
                        onTabChange('play');
                      }}
                      className="w-full py-1.5 rounded bg-[#1B2434] hover:bg-[#253147] text-[#00D1B2] font-bold cursor-pointer"
                    >
                      Go to Practice
                    </button>
                  </div>

                  <div className="p-3 rounded bg-[#0E131C] border border-amber-400/30 flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="font-bold text-white">4. Daily Supply Drop</div>
                      <p className="text-[11px] text-slate-400 mt-1">
                        7-day login streak drops +150 VC up to +500 VC. Next: Day {nextDailyStreak} (+{nextDailyCoins} VC).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={dailyClaimedToday}
                      onClick={() => {
                        soundEngine.playUiClick();
                        onClaimDailyCheckIn();
                      }}
                      className="w-full py-1.5 rounded bg-amber-400 hover:bg-amber-300 disabled:opacity-45 text-[#0B0E14] font-bold font-mono-tabular cursor-pointer"
                    >
                      {dailyClaimedToday ? `Claimed Today (Day ${profile.loginStreak ?? 1})` : `Claim +${nextDailyCoins} VC`}
                    </button>
                  </div>

                  <div className="p-3 rounded bg-[#0E131C] border border-white/10 flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="font-bold text-white">5. Missions &amp; Bounties</div>
                      <p className="text-[11px] text-slate-400 mt-1">
                        6 Daily Missions pay +160–300 VC each; 9 Career Bounties pay +100–350 VC automatically.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onTabChange('career');
                      }}
                      className="w-full py-1.5 rounded bg-[#1B2434] hover:bg-[#253147] text-amber-300 font-bold cursor-pointer"
                    >
                      {claimableMissionCount > 0 ? `Claim ${claimableMissionCount} Ready` : 'View Missions'}
                    </button>
                  </div>
                </div>

                {/* Interactive Aim Calibration Drill Arena */}
                {drillOpen && (
                  <div className="mt-3 p-3.5 rounded-lg bg-[#0A0E16] border border-[#00D1B2]/45 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-3 font-mono-tabular">
                        <span className="font-bold text-white flex items-center gap-1.5">
                          <Crosshair className="w-3.5 h-3.5 text-[#00D1B2]" />
                          Aim Calibration Drill
                        </span>
                        <span className="text-[#00D1B2] font-bold">
                          Hits: {drillHits}/{REFLEX_DRILL_TARGET_GOAL}
                        </span>
                        <span className="text-slate-400">
                          Acc: {drillShots > 0 ? Math.round((drillHits / drillShots) * 100) : 100}%
                        </span>
                        <span className={drillTimeLeft <= 4 && drillRunning ? 'text-[#FF3B4E] font-bold' : 'text-amber-300 font-bold'}>
                          {drillTimeLeft}s
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {!drillRunning && drillsRemainingToday > 0 && (
                          <button
                            type="button"
                            onClick={startAimCalibrationDrill}
                            className="px-2.5 py-1 rounded bg-[#00D1B2] text-[#0B0E14] font-bold text-[11px] cursor-pointer"
                          >
                            {drillHits >= REFLEX_DRILL_TARGET_GOAL ? 'Run Another Drill' : 'Retry Drill'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setDrillRunning(false);
                            setDrillOpen(false);
                          }}
                          className="px-2 py-1 rounded bg-[#1B2434] text-slate-300 hover:text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                    </div>

                    <div
                      onClick={() => {
                        if (drillRunning) setDrillShots((s) => s + 1);
                      }}
                      className="relative h-52 w-full rounded bg-[#06090F] border border-white/10 overflow-hidden select-none cursor-crosshair"
                      style={{
                        backgroundImage:
                          'linear-gradient(rgba(0,209,178,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(0,209,178,0.06) 1px, transparent 1px)',
                        backgroundSize: '28px 28px',
                      }}
                    >
                      {drillRunning ? (
                        <button
                          type="button"
                          onClick={handleDrillTargetHit}
                          aria-label="Calibration Target"
                          className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 flex items-center justify-center transition-transform active:scale-90 cursor-crosshair shadow-lg ${
                            drillTarget.head
                              ? 'w-9 h-9 bg-[#FF3B4E]/30 border-[#FF3B4E] shadow-[#FF3B4E]/40'
                              : 'w-11 h-11 bg-[#00D1B2]/25 border-[#00D1B2] shadow-[#00D1B2]/35'
                          }`}
                          style={{ left: `${drillTarget.x}%`, top: `${drillTarget.y}%` }}
                        >
                          <span
                            className={`w-2.5 h-2.5 rounded-full ${
                              drillTarget.head ? 'bg-[#FF3B4E]' : 'bg-[#00D1B2]'
                            }`}
                          />
                        </button>
                      ) : (
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-4">
                          <div className="text-sm font-bold text-white">
                            {drillStatus || `Click Start Drill above to hit ${REFLEX_DRILL_TARGET_GOAL} targets in 12s.`}
                          </div>
                          {drillsRemainingToday > 0 && (
                            <div className="text-[11px] text-slate-400 mt-1">
                              {drillsRemainingToday} paid calibration drill{drillsRemainingToday === 1 ? '' : 's'} remaining today.
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Agents Store Section */}
              <div className="space-y-3">
                <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  Recruit Agents
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {AGENTS.map((ag) => {
                    const unlocked = unlockedAgentSet.has(ag.id);
                    const equipped = profile.equippedAgent === ag.id;
                    const cost = ag.unlockCostCoins ?? 0;
                    return (
                      <div key={ag.id} className="bg-[#121722]/95 border border-white/10 rounded-lg p-4 flex flex-col justify-between gap-3">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-display text-lg font-bold text-white">{ag.name}</span>
                            <span
                              className="px-2 py-0.5 rounded text-[10px] font-bold uppercase"
                              style={{ backgroundColor: `${ag.accentColor}22`, color: ag.accentColor }}
                            >
                              {ag.role}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">{ag.title}</div>
                          <p className="text-[11px] text-slate-300 mt-2 line-clamp-2">
                            {ag.passive.name}: {ag.passive.description}
                          </p>
                        </div>
                        {unlocked ? (
                          <button
                            type="button"
                            onClick={() => {
                              soundEngine.playUiClick();
                              onSelectAgent(ag.id);
                            }}
                            className={`w-full py-2 rounded text-xs font-bold cursor-pointer ${
                              equipped
                                ? 'bg-[#00D1B2]/20 text-[#00D1B2] border border-[#00D1B2]/40'
                                : 'bg-[#1F293B] hover:bg-[#29374F] text-white'
                            }`}
                          >
                            {equipped ? 'Equipped' : 'Owned · Equip'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={profile.credits < cost}
                            onClick={() => {
                              soundEngine.playUiClick();
                              onUnlockAgent(ag.id);
                            }}
                            className="w-full py-2 rounded bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-[#0B0E14] text-xs font-bold font-mono-tabular cursor-pointer"
                          >
                            Unlock · {cost} VC
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Arsenal Weapons Store Section */}
              <div className="space-y-3">
                <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  Unlock Arsenal Weapons
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {BUYABLE_WEAPONS.map((w) => {
                    const unlocked = unlockedWeaponSet.has(w.id);
                    const isStarter = STARTER_WEAPON_IDS.includes(w.id);
                    const cost = w.unlockCostCoins ?? 0;
                    return (
                      <div key={w.id} className="bg-[#121722]/95 border border-white/10 rounded-lg p-4 flex flex-col justify-between gap-3">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-display text-base font-bold text-white">{w.name}</span>
                            <span className="text-[10px] font-bold uppercase text-[#00D1B2]">{w.category}</span>
                          </div>
                          <div className="text-[11px] font-mono-tabular text-slate-400 mt-1">
                            Head {w.damageHead} · Body {w.damageBody} · {w.fireRateRps} rps
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1.5 line-clamp-2">{w.description}</p>
                        </div>
                        {unlocked ? (
                          <div className="w-full py-2 rounded text-center text-xs font-bold bg-[#00D1B2]/20 text-[#00D1B2] border border-[#00D1B2]/40">
                            {isStarter ? 'Starter Issue' : 'Owned'}
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={profile.credits < cost}
                            onClick={() => {
                              soundEngine.playUiClick();
                              onUnlockWeapon(w.id);
                            }}
                            className="w-full py-2 rounded bg-[#FF3B4E] hover:bg-[#E63244] disabled:opacity-40 text-white text-xs font-bold font-mono-tabular cursor-pointer"
                          >
                            Unlock · {cost} VC
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Weapon Finishes Store Section */}
              <div className="space-y-3">
                <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  Weapon Finishes (Cosmetic Only)
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {WEAPON_SKINS.map((sk) => {
                    const unlocked = profile.unlockedSkins.includes(sk.id);
                    return (
                      <div key={sk.id} className="bg-[#121722]/95 border border-white/10 rounded-lg p-4 flex flex-col justify-between gap-4">
                        <div>
                          <div
                            className="h-24 rounded mb-3 border border-white/10 flex items-end p-2.5"
                            style={{ background: `linear-gradient(120deg, ${sk.primaryHex}, ${sk.accentHex})` }}
                          >
                            <span className="text-xs font-bold text-white bg-black/55 px-2 py-0.5 rounded">
                              {sk.collection} · {sk.rarity}
                            </span>
                          </div>
                          <div className="font-display text-lg font-bold text-white">{sk.name}</div>
                          <p className="text-xs text-slate-400 mt-1">{sk.description}</p>
                        </div>
                        <button
                          type="button"
                          disabled={unlocked || profile.credits < sk.costCredits}
                          onClick={() => {
                            soundEngine.playUiClick();
                            onUnlockSkin(sk.id);
                          }}
                          className={`w-full py-2 rounded text-xs font-bold font-mono-tabular ${
                            unlocked
                              ? 'bg-[#00D1B2]/20 text-[#00D1B2] border border-[#00D1B2]/40'
                              : 'bg-[#FF3B4E] hover:bg-[#E63244] disabled:opacity-40 text-white cursor-pointer'
                          }`}
                        >
                          {unlocked ? 'Owned' : `Unlock for ${sk.costCredits} VC`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* CAREER / PROFILE / MISSIONS / MATCH HISTORY */}
          {activeTab === 'career' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 space-y-4">
                <div className="bg-[#121722]/95 border border-white/10 rounded-lg p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs text-slate-400">Player Career</div>
                      <h2 className="font-display text-2xl font-bold text-white">{profile.username}</h2>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-bold" style={{ color: rankColor }}>{profile.rankTier}</div>
                      <div className="text-xs font-mono-tabular text-slate-400">{profile.rankPoints} RP</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5 pt-2 font-mono-tabular text-xs">
                    <div className="p-2.5 rounded bg-[#0E131C] border border-white/5">
                      <div className="text-slate-400">K/D Ratio</div>
                      <div className="text-base font-bold text-white">
                        {profile.deaths > 0 ? (profile.kills / profile.deaths).toFixed(2) : profile.kills.toFixed(2)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded bg-[#0E131C] border border-white/5">
                      <div className="text-slate-400">Win Rate</div>
                      <div className="text-base font-bold text-white">
                        {profile.matchesPlayed > 0 ? `${Math.round((profile.wins / profile.matchesPlayed) * 100)}%` : '0%'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded bg-[#0E131C] border border-white/5">
                      <div className="text-slate-400">Headshots</div>
                      <div className="text-base font-bold text-white">{profile.headshots}</div>
                    </div>
                  </div>
                </div>

                {/* Daily Supply Drop */}
                <div className="bg-[#121722]/95 border border-amber-400/25 rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Gift className="w-3.5 h-3.5" /> Daily Supply Drop Streak
                    </div>
                    <button
                      type="button"
                      disabled={dailyClaimedToday}
                      onClick={() => {
                        soundEngine.playUiClick();
                        onClaimDailyCheckIn();
                      }}
                      className="px-3 py-1 rounded bg-amber-400 hover:bg-amber-300 disabled:opacity-45 text-[#0B0E14] text-xs font-bold font-mono-tabular cursor-pointer"
                    >
                      {dailyClaimedToday ? `Day ${profile.loginStreak ?? 1} Claimed` : `Claim +${nextDailyCoins} VC`}
                    </button>
                  </div>
                  <div className="grid grid-cols-7 gap-1.5 text-center font-mono-tabular">
                    {DAILY_STREAK_REWARDS.map((reward, idx) => {
                      const day = idx + 1;
                      const currentStreak = profile.loginStreak ?? 0;
                      const completed = dailyClaimedToday
                        ? day <= currentStreak
                        : day < nextDailyStreak;
                      const isCurrent = !dailyClaimedToday && day === nextDailyStreak;
                      return (
                        <div
                          key={day}
                          className={`p-1.5 rounded border text-[10px] ${
                            completed
                              ? 'bg-[#00D1B2]/15 border-[#00D1B2]/50 text-[#00D1B2]'
                              : isCurrent
                                ? 'bg-amber-400/15 border-amber-400 text-amber-300'
                                : 'bg-[#0E131C] border-white/10 text-slate-400'
                          }`}
                        >
                          <div className="font-bold">D{day}</div>
                          <div>+{reward}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Daily Missions */}
                <div className="bg-[#121722]/95 border border-white/10 rounded-lg p-4 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Daily Missions</div>
                  {DAILY_MISSIONS.map((m) => {
                    const current = todayMissionProgress[m.metric] ?? 0;
                    const progress = Math.min(m.target, current);
                    const claimed = todayClaimedMissions.includes(m.id);
                    const ready = progress >= m.target && !claimed;
                    return (
                      <div key={m.id} className="p-2.5 rounded bg-[#0E131C] border border-white/5 text-xs space-y-2">
                        <div className="flex justify-between items-center gap-2 font-semibold text-white">
                          <span>{m.title}</span>
                          <span className="font-mono-tabular text-[#00D1B2] shrink-0">{progress}/{m.target}</span>
                        </div>
                        <div className="w-full h-1 bg-slate-800 rounded overflow-hidden">
                          <div
                            className="h-full bg-[#00D1B2]"
                            style={{ width: `${Math.round((progress / m.target) * 100)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-amber-400 font-mono-tabular">
                            +{m.rewardXp} XP · +{m.rewardCredits} VC
                          </span>
                          {claimed ? (
                            <span className="px-2 py-0.5 rounded bg-[#00D1B2]/20 text-[#00D1B2] text-[10px] font-bold">
                              Claimed
                            </span>
                          ) : ready ? (
                            <button
                              type="button"
                              onClick={() => {
                                soundEngine.playUiClick();
                                onClaimDailyMission(m.id);
                              }}
                              className="px-2.5 py-0.5 rounded bg-amber-400 hover:bg-amber-300 text-[#0B0E14] text-[11px] font-bold font-mono-tabular cursor-pointer"
                            >
                              Claim +{m.rewardCredits} VC
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-500 font-semibold">In Progress</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-7 space-y-4">
                {/* Achievements */}
                <div className="bg-[#121722]/95 border border-white/10 rounded-lg p-4">
                  <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                    <Award className="w-4 h-4 text-[#00D1B2]" /> Achievements
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {ACHIEVEMENTS.map((a) => {
                      const earned = profile.achievements.includes(a.id);
                      return (
                        <div
                          key={a.id}
                          className={`p-3 rounded border text-xs ${
                            earned ? 'bg-[#00D1B2]/12 border-[#00D1B2]/50 text-white' : 'bg-[#0E131C] border-white/5 text-slate-400'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold">{a.name}</span>
                            <span className="text-[10px] font-mono-tabular font-bold text-amber-400">
                              +{a.rewardCoins} VC
                            </span>
                          </div>
                          <div className="text-[11px] mt-0.5">{a.description}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Match History */}
                <div className="bg-[#121722]/95 border border-white/10 rounded-lg p-4">
                  <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Recent Matches</div>
                  {matchHistory.length === 0 ? (
                    <div className="text-xs text-slate-400">Complete a match to log persistent career history.</div>
                  ) : (
                    <div className="space-y-2">
                      {matchHistory.map((mh) => (
                        <div
                          key={mh.matchId}
                          className="flex items-center justify-between p-2.5 rounded bg-[#0E131C] border border-white/5 text-xs"
                        >
                          <div>
                            <span className={`font-bold mr-2 ${mh.result === 'WIN' ? 'text-[#00D1B2]' : 'text-[#FF3B4E]'}`}>
                              {mh.result}
                            </span>
                            <span className="text-white font-semibold">{getModeDisplayName(mh.mode)}</span>
                            <span className="text-slate-400 ml-2">{MAP_LIST.find((m) => m.id === mh.mapId)?.name}</span>
                          </div>
                          <div className="font-mono-tabular text-slate-200">
                            {mh.kills}/{mh.deaths}/{mh.assists} · +{mh.xpEarned} XP
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* LEADERBOARD */}
          {activeTab === 'leaderboard' && (
            <div className="bg-[#121722]/95 border border-white/10 rounded-lg p-5">
              <h2 className="font-display text-2xl font-bold text-white flex items-center gap-2 mb-4">
                <Trophy className="w-5 h-5 text-amber-400" /> Competitive Leaderboard
              </h2>
              {leaderboard.length === 0 ? (
                <div className="text-xs text-slate-400">
                  Sign in with Google and complete matches to appear on the Firestore competitive leaderboard.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-slate-400 border-b border-white/10">
                      <th className="py-2">#</th>
                      <th className="py-2">Player</th>
                      <th className="py-2">Rank</th>
                      <th className="py-2 text-right">RP</th>
                      <th className="py-2 text-right">Wins</th>
                      <th className="py-2 text-right">Kills</th>
                      <th className="py-2 text-right">Level</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboard.map((row, idx) => (
                      <tr key={row.uid} className="border-b border-white/5">
                        <td className="py-2.5 font-mono-tabular text-slate-400">{idx + 1}</td>
                        <td className="py-2.5 font-semibold text-white">{row.username}</td>
                        <td className="py-2.5 text-[#00D1B2] font-semibold">{row.rankTier}</td>
                        <td className="py-2.5 text-right font-mono-tabular text-white">{row.rankPoints}</td>
                        <td className="py-2.5 text-right font-mono-tabular text-slate-300">{row.wins}</td>
                        <td className="py-2.5 text-right font-mono-tabular text-slate-300">{row.kills}</td>
                        <td className="py-2.5 text-right font-mono-tabular text-slate-300">{row.level}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* PLAYER PROFILE & PARTY CODE HUB */}
          {activeTab === 'profile' && (
            <ProfileView
              profile={profile}
              isSignedIn={isSignedIn}
              friends={friends}
              lookupState={lookupState}
              initialLookupCode={initialLookupCode}
              shareOrigin={shareOrigin}
              onSaveProfile={onSaveProfile}
              onLookupPlayerCode={onLookupPlayerCode}
              onInvitePlayerByCode={onInvitePlayerByCode}
              onAddFriendFromCard={onAddFriendFromCard}
              onJoinFriendRoom={onJoinRoomId}
            />
          )}

          {/* SOCIAL / FRIENDS */}
          {activeTab === 'friends' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-[#121722]/95 border border-white/10 rounded-lg p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-xl font-bold text-white flex items-center gap-2">
                    <Users className="w-5 h-5 text-[#00D1B2]" /> Friends
                  </h2>
                  <span className="text-[11px] font-mono-tabular text-[#00D1B2]">
                    Your Code: {profile.playerCode}
                  </span>
                </div>

                {/* Add / Invite by Permanent Player Code */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!socialCodeInput.trim()) return;
                    onLookupPlayerCode(socialCodeInput.trim());
                  }}
                  className="flex gap-2"
                >
                  <input
                    value={socialCodeInput}
                    onChange={(e) => setSocialCodeInput(e.target.value)}
                    placeholder="Find friend by Player Code (VAL-XXXXXX)"
                    maxLength={96}
                    className="flex-1 bg-[#0B0E14] border border-white/15 rounded px-3 py-1.5 text-xs font-mono-tabular text-white"
                  />
                  <button
                    type="submit"
                    disabled={!socialCodeInput.trim() || lookupState.loading}
                    className="px-3 py-1.5 rounded bg-[#1F293B] hover:bg-[#2B374E] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Search className="w-3.5 h-3.5 text-[#00D1B2]" /> Lookup
                  </button>
                </form>

                {lookupState.result && (
                  <div className="p-3 rounded bg-[#0E131C] border border-[#00D1B2]/40 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-white">
                        {lookupState.result.username}
                        <span className="ml-2 font-mono-tabular text-[#00D1B2]">
                          {lookupState.result.playerCode}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {lookupState.result.rankTier} · LVL {lookupState.result.level} ·{' '}
                        <span className={lookupState.result.online ? 'text-[#00D1B2] font-semibold' : ''}>
                          {lookupState.result.online
                            ? lookupState.result.inRoom
                              ? `In ${lookupState.result.roomMode?.toUpperCase() || 'Match'}${lookupState.result.roomInviteCode ? ` · ${lookupState.result.roomInviteCode}` : ''}`
                              : 'Online in Lobby'
                            : 'Offline'}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {lookupState.result.online &&
                        lookupState.result.inRoom &&
                        lookupState.result.joinable &&
                        lookupState.result.roomId && (
                          <button
                            type="button"
                            onClick={() => onJoinRoomId(lookupState.result!.roomId!, lookupState.result!.serverOrigin)}
                            className="px-2.5 py-1 rounded bg-[#00D1B2] hover:bg-[#00BFA3] text-[#0B0E14] font-bold cursor-pointer flex items-center gap-1"
                          >
                            <Play className="w-3 h-3 fill-current" /> Join Match
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() => onAddFriendFromCard(lookupState.result!)}
                        className="px-2.5 py-1 rounded bg-[#1B2434] hover:bg-[#253147] text-white font-semibold cursor-pointer"
                      >
                        Add Friend
                      </button>
                      <button
                        type="button"
                        onClick={() => onInvitePlayerByCode(lookupState.result!)}
                        className="px-2.5 py-1 rounded bg-[#FF3B4E] hover:bg-[#E63244] text-white font-bold cursor-pointer"
                      >
                        Invite
                      </button>
                    </div>
                  </div>
                )}

                {lookupState.error && (
                  <div className="text-xs text-[#FF3B4E]">{lookupState.error}</div>
                )}

                <div className="flex gap-2 pt-1 border-t border-white/10">
                  <input
                    value={friendName}
                    onChange={(e) => setFriendName(e.target.value)}
                    placeholder="Or add friend by Name"
                    className="flex-1 bg-[#0B0E14] border border-white/15 rounded px-3 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!friendName.trim()) return;
                      onAddFriend(friendName.trim());
                      setFriendName('');
                    }}
                    className="px-3 py-1.5 rounded bg-[#00D1B2] text-[#0B0E14] text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>

                {friends.length === 0 ? (
                  <div className="text-xs text-slate-400">No friends added yet. Look up a friend by their VAL-XXXXXX code or add by Name.</div>
                ) : (
                  <div className="space-y-2">
                    {friends.map((fr) => (
                      <div
                        key={fr.friendUid}
                        className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded bg-[#0E131C] border border-white/10 text-xs"
                      >
                        <div>
                          <div className="font-bold text-white flex items-center gap-2">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                fr.online
                                  ? fr.inRoom
                                    ? 'bg-amber-400'
                                    : 'bg-[#00D1B2]'
                                  : 'bg-slate-600'
                              }`}
                            />
                            <span>{fr.username}</span>
                            {fr.playerCode && (
                              <span className="font-mono-tabular text-[11px] text-[#00D1B2]">
                                {fr.playerCode}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 pl-4">
                            {fr.online
                              ? fr.inRoom
                                ? `In ${fr.roomMode?.toUpperCase() || 'Match'}${fr.roomInviteCode ? ` · Code ${fr.roomInviteCode}` : ''}`
                                : 'Online in Lobby'
                              : 'Offline'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {fr.online && fr.inRoom && fr.joinable && fr.roomId && (
                            <button
                              type="button"
                              onClick={() => onJoinRoomId(fr.roomId!, fr.serverOrigin)}
                              className="px-2.5 py-1 rounded bg-[#00D1B2] hover:bg-[#00BFA3] text-[#0B0E14] font-bold cursor-pointer flex items-center gap-1"
                            >
                              <Play className="w-3 h-3 fill-current" /> Join Match
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onInviteFriend(fr)}
                            className="px-2.5 py-1 rounded bg-[#1F293B] hover:bg-[#00D1B2] hover:text-[#0B0E14] text-white font-semibold cursor-pointer"
                          >
                            Invite to Play
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-[#121722]/95 border border-white/10 rounded-lg p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-xl font-bold text-white flex items-center gap-2">
                    <Shield className="w-5 h-5 text-[#FF3B4E]" /> Play Together ({party ? party.members.length : 0}/5)
                  </h2>
                  {party ? (
                    <button
                      type="button"
                      onClick={() => multiplayerClient.leaveParty()}
                      className="text-xs text-[#FF3B4E] hover:underline font-semibold cursor-pointer"
                    >
                      Leave
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => multiplayerClient.createParty(selectedMode, selectedMap, profile.equippedAgent)}
                      className="px-3 py-1 rounded bg-[#00D1B2] text-[#0B0E14] text-xs font-bold cursor-pointer"
                    >
                      Start Group
                    </button>
                  )}
                </div>
                {!party ? (
                  <div className="text-xs text-slate-400">
                    Click Invite to Play next to any friend, or Start Group to queue together.
                  </div>
                ) : (
                  <div className="space-y-3 text-xs">
                    <div className="space-y-2">
                      {party.members.map((member) => (
                        <div
                          key={member.id}
                          className="flex items-center justify-between p-2.5 rounded bg-[#0E131C] border border-white/10"
                        >
                          <span className="font-semibold text-white">
                            {member.name} {member.id === party.leaderId ? '(Host)' : ''}
                          </span>
                          <span className={member.ready ? 'text-[#00D1B2] font-bold flex items-center gap-1' : 'text-slate-400'}>
                            {member.ready && <Check className="w-3 h-3" />}
                            {member.ready ? 'Ready' : 'Standby'}
                          </span>
                        </div>
                      ))}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const raw = partyInviteInput.trim();
                        if (!raw) return;
                        onInviteInputTarget(raw);
                        setPartyInviteInput('');
                      }}
                      className="flex gap-1.5"
                    >
                      <input
                        value={partyInviteInput}
                        onChange={(e) => setPartyInviteInput(e.target.value)}
                        placeholder="Invite VAL-XXXXXX code or Name..."
                        maxLength={96}
                        className="flex-1 bg-[#0B0E14] border border-white/15 rounded px-2.5 py-1.5 text-xs text-white"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded bg-[#1F293B] hover:bg-[#2B374E] text-white font-semibold cursor-pointer"
                      >
                        Invite
                      </button>
                    </form>

                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          multiplayerClient.setPartyReady(!myPartyMember?.ready, selectedMode, selectedMap)
                        }
                        className={`flex-1 py-2 rounded font-bold border cursor-pointer ${
                          myPartyMember?.ready
                            ? 'bg-[#00D1B2]/20 border-[#00D1B2] text-[#00D1B2]'
                            : 'bg-[#19202D] border-white/15 text-white'
                        }`}
                      >
                        {myPartyMember?.ready ? 'Ready' : 'Ready Up'}
                      </button>
                      {isPartyLeader && (
                        <button
                          type="button"
                          onClick={() =>
                            multiplayerClient.queueParty(
                              selectedMode === 'ai_tdm' ? true : botFill,
                              selectedBotDifficulty,
                              selectedMode === 'practice' ? 'ai_tdm' : selectedMode,
                              selectedMap
                            )
                          }
                          className="flex-1 py-2 rounded bg-[#FF3B4E] hover:bg-[#E63244] text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" /> Play Together
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SETTINGS */}
          {activeTab === 'settings' && (
            <div className="bg-[#121722]/95 border border-white/10 rounded-lg p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                <h2 className="font-display text-2xl font-bold text-white flex items-center gap-2">
                  <SettingsIcon className="w-5 h-5 text-[#00D1B2]" /> Controls, Graphics & Audio
                </h2>
                <button
                  type="button"
                  onClick={() => applyPreset(detectRecommendedPreset())}
                  className="px-3 py-1.5 rounded bg-[#1F293B] hover:bg-[#2B3950] text-xs font-semibold text-white"
                >
                  Auto-Detect Hardware Preset ({detectRecommendedPreset()})
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
                {/* Graphics */}
                <div className="space-y-3">
                  <div className="font-bold text-white uppercase tracking-wider">Graphics</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['Low', 'Balanced', 'High', 'Ultra'] as GraphicsPreset[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => applyPreset(p)}
                        className={`py-1.5 rounded font-semibold border ${
                          settings.graphicsPreset === p
                            ? 'bg-[#00D1B2] text-[#0B0E14] border-[#00D1B2]'
                            : 'bg-[#0E131C] text-slate-300 border-white/10'
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <label className="block space-y-1 text-slate-300">
                    <div className="flex justify-between">
                      <span>Render Resolution</span>
                      <span className="font-mono-tabular">{Math.round(settings.renderScale * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={1.0}
                      step={0.05}
                      value={settings.renderScale}
                      onChange={(e) => onUpdateSettings({ renderScale: Number(e.target.value) })}
                      className="w-full accent-[#00D1B2]"
                    />
                  </label>
                  <label className="block space-y-1 text-slate-300">
                    <div className="flex justify-between">
                      <span>View Distance</span>
                      <span className="font-mono-tabular">{settings.viewDistance}m</span>
                    </div>
                    <input
                      type="range"
                      min={60}
                      max={220}
                      step={10}
                      value={settings.viewDistance}
                      onChange={(e) => onUpdateSettings({ viewDistance: Number(e.target.value) })}
                      className="w-full accent-[#00D1B2]"
                    />
                  </label>
                  <label className="flex items-center justify-between text-slate-300">
                    <span>Real-time Shadows</span>
                    <input
                      type="checkbox"
                      checked={settings.shadowsEnabled}
                      onChange={(e) => onUpdateSettings({ shadowsEnabled: e.target.checked })}
                      className="accent-[#00D1B2] w-4 h-4"
                    />
                  </label>
                  <label className="flex items-center justify-between text-slate-300">
                    <span>Anti-Aliasing</span>
                    <input
                      type="checkbox"
                      checked={settings.antialiasing}
                      onChange={(e) => onUpdateSettings({ antialiasing: e.target.checked })}
                      className="accent-[#00D1B2] w-4 h-4"
                    />
                  </label>
                  <label className="flex items-center justify-between text-slate-300">
                    <span>Frame-Rate Limit</span>
                    <select
                      value={settings.fpsLimit}
                      onChange={(e) => onUpdateSettings({ fpsLimit: Number(e.target.value) as GameSettings['fpsLimit'] })}
                      className="bg-[#0B0E14] border border-white/15 rounded px-2 py-1 text-white"
                    >
                      <option value={0}>Uncapped</option>
                      <option value={60}>60 FPS</option>
                      <option value={90}>90 FPS</option>
                      <option value={120}>120 FPS</option>
                      <option value={144}>144 FPS</option>
                    </select>
                  </label>
                </div>

                {/* Controls & Crosshair */}
                <div className="space-y-3">
                  <div className="font-bold text-white uppercase tracking-wider">Aim & Crosshair</div>
                  <label className="block space-y-1 text-slate-300">
                    <div className="flex justify-between">
                      <span>Mouse Sensitivity</span>
                      <span className="font-mono-tabular">{settings.mouseSensitivity.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={3.0}
                      step={0.05}
                      value={settings.mouseSensitivity}
                      onChange={(e) => onUpdateSettings({ mouseSensitivity: Number(e.target.value) })}
                      className="w-full accent-[#00D1B2]"
                    />
                  </label>
                  <label className="block space-y-1 text-slate-300">
                    <div className="flex justify-between">
                      <span>ADS / Scope Sensitivity</span>
                      <span className="font-mono-tabular">{settings.adsSensitivityMultiplier.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={1.5}
                      step={0.05}
                      value={settings.adsSensitivityMultiplier}
                      onChange={(e) => onUpdateSettings({ adsSensitivityMultiplier: Number(e.target.value) })}
                      className="w-full accent-[#00D1B2]"
                    />
                  </label>
                  <label className="block space-y-1 text-slate-300">
                    <div className="flex justify-between">
                      <span>Touch Sensitivity</span>
                      <span className="font-mono-tabular">{settings.touchSensitivity.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={3.0}
                      step={0.05}
                      value={settings.touchSensitivity}
                      onChange={(e) => onUpdateSettings({ touchSensitivity: Number(e.target.value) })}
                      className="w-full accent-[#00D1B2]"
                    />
                  </label>
                  <label className="block space-y-1 text-slate-300">
                    <div className="flex justify-between">
                      <span>Field of View</span>
                      <span className="font-mono-tabular">{settings.fov}°</span>
                    </div>
                    <input
                      type="range"
                      min={68}
                      max={105}
                      step={1}
                      value={settings.fov}
                      onChange={(e) => onUpdateSettings({ fov: Number(e.target.value) })}
                      className="w-full accent-[#00D1B2]"
                    />
                  </label>
                  <label className="flex items-center justify-between text-slate-300">
                    <span>Gyroscope Aiming (Mobile)</span>
                    <input
                      type="checkbox"
                      checked={settings.gyroEnabled}
                      onChange={(e) => onUpdateSettings({ gyroEnabled: e.target.checked })}
                      className="accent-[#00D1B2] w-4 h-4"
                    />
                  </label>
                  <label className="flex items-center justify-between text-slate-300">
                    <span>Mobile Aim Assist</span>
                    <input
                      type="checkbox"
                      checked={settings.mobileAimAssist}
                      onChange={(e) => onUpdateSettings({ mobileAimAssist: e.target.checked })}
                      className="accent-[#00D1B2] w-4 h-4"
                    />
                  </label>
                  <div className="flex items-center justify-between gap-3 rounded-lg bg-[#0E131C] border border-white/10 px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white">Auto-Fire (PC & Android)</div>
                      <div className="text-[11px] text-slate-400">Shoots automatically when aiming at an enemy</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(settings.mobileLayout?.autoFire)}
                      onClick={() => {
                        soundEngine.playUiClick();
                        onUpdateSettings({
                          mobileLayout: {
                            ...(settings.mobileLayout ?? DEFAULT_MOBILE_LAYOUT),
                            autoFire: !settings.mobileLayout?.autoFire,
                          },
                        });
                      }}
                      className={`shrink-0 flex items-center gap-2 px-2.5 py-1.5 rounded-md border text-[11px] font-bold tracking-wider transition-colors cursor-pointer ${
                        settings.mobileLayout?.autoFire
                          ? 'bg-[#00D1B2] text-[#0B0E14] border-[#00D1B2]'
                          : 'bg-[#171F2E] text-slate-300 border-white/15 hover:border-white/30'
                      }`}
                    >
                      <span
                        className={`inline-block w-2 h-2 rounded-full ${
                          settings.mobileLayout?.autoFire ? 'bg-[#0B0E14]' : 'bg-slate-500'
                        }`}
                      />
                      {settings.mobileLayout?.autoFire ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1 text-slate-300">
                      <div className="flex justify-between">
                        <span>Reticle Size</span>
                        <span className="font-mono-tabular">{settings.crosshairSize}px</span>
                      </div>
                      <input
                        type="range"
                        min={4}
                        max={18}
                        step={1}
                        value={settings.crosshairSize}
                        onChange={(e) => onUpdateSettings({ crosshairSize: Number(e.target.value) })}
                        className="w-full accent-[#00D1B2]"
                      />
                    </label>
                    <label className="block space-y-1 text-slate-300">
                      <div className="flex justify-between">
                        <span>Center Gap</span>
                        <span className="font-mono-tabular">{settings.crosshairGap}px</span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={12}
                        step={1}
                        value={settings.crosshairGap}
                        onChange={(e) => onUpdateSettings({ crosshairGap: Number(e.target.value) })}
                        className="w-full accent-[#00D1B2]"
                      />
                    </label>
                  </div>
                  <label className="flex items-center justify-between text-slate-300">
                    <span>Center Dot</span>
                    <input
                      type="checkbox"
                      checked={settings.crosshairDot}
                      onChange={(e) => onUpdateSettings({ crosshairDot: e.target.checked })}
                      className="accent-[#00D1B2] w-4 h-4"
                    />
                  </label>
                  <div className="flex items-center justify-between text-slate-300">
                    <span className="flex items-center gap-1.5"><Crosshair className="w-3.5 h-3.5" /> Crosshair Color</span>
                    <input
                      type="color"
                      value={settings.crosshairColor}
                      onChange={(e) => onUpdateSettings({ crosshairColor: e.target.value })}
                      className="w-8 h-6 bg-transparent border-0"
                    />
                  </div>
                </div>

                {/* Audio */}
                <div className="space-y-3">
                  <div className="font-bold text-white uppercase tracking-wider">Audio</div>
                  {(
                    [
                      ['masterVolume', 'Master Volume'],
                      ['sfxVolume', 'Weapon & Effects'],
                      ['musicVolume', 'Music & Ambience'],
                      ['voiceVolume', 'Agent Voice Lines'],
                    ] as const
                  ).map(([field, label]) => (
                    <label key={field} className="block space-y-1 text-slate-300">
                      <div className="flex justify-between">
                        <span>{label}</span>
                        <span className="font-mono-tabular">{Math.round(settings[field] * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={settings[field]}
                        onChange={(e) => onUpdateSettings({ [field]: Number(e.target.value) })}
                        className="w-full accent-[#00D1B2]"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Keybind Remapper & Mobile Control Presets */}
              <div className="pt-5 border-t border-white/10 grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
                <div className="lg:col-span-8 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                      <Keyboard className="w-4 h-4 text-[#00D1B2]" /> Desktop Keybinds (Click to Rebind)
                    </div>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ keybinds: { ...DEFAULT_KEYBINDS } })}
                      className="px-2.5 py-1 rounded bg-[#1F293B] text-slate-200 hover:text-white"
                    >
                      Reset Defaults
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {(
                      [
                        ['forward', 'Move Forward'],
                        ['back', 'Move Back'],
                        ['left', 'Strafe Left'],
                        ['right', 'Strafe Right'],
                        ['jump', 'Jump'],
                        ['crouch', 'Crouch'],
                        ['sprint', 'Sprint'],
                        ['reload', 'Reload'],
                        ['buy', 'Open Armory'],
                        ['drop', 'Drop Primary'],
                        ['inspect', 'Inspect Weapon'],
                        ['ping', 'Tactical Ping'],
                        ['core', 'Plant / Defuse Core'],
                        ['ptt', 'Voice Push-to-Talk'],
                        ['abilityQ', 'Ability Q'],
                        ['abilityE', 'Ability E / Pickup'],
                        ['abilityC', 'Ability C'],
                        ['abilityX', 'Ultimate X'],
                      ] as Array<[keyof KeybindMap, string]>
                    ).map(([key, label]) => {
                      const listening = rebindingKey === key;
                      const currentCode = settings.keybinds?.[key] ?? DEFAULT_KEYBINDS[key];
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setRebindingKey(key)}
                          className={`flex items-center justify-between px-2.5 py-1.5 rounded border ${
                            listening
                              ? 'bg-[#FF3B4E]/20 border-[#FF3B4E] text-white'
                              : 'bg-[#0E131C] border-white/10 text-slate-300 hover:border-[#00D1B2]/50'
                          }`}
                        >
                          <span>{label}</span>
                          <span className="font-mono-tabular font-bold text-[#00D1B2]">
                            {listening ? 'Press Key...' : currentCode.replace('Key', '').replace('ControlLeft', 'Ctrl').replace('ShiftLeft', 'Shift')}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-4 space-y-3">
                  <div className="font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-[#00D1B2]" /> Mobile HUD Preset
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          mobileLayout: {
                            ...(settings.mobileLayout ?? DEFAULT_MOBILE_LAYOUT),
                            preset: 'two_thumb',
                            positions: { ...MOBILE_LAYOUT_PRESETS.two_thumb },
                          },
                        })
                      }
                      className={`py-2 rounded border font-semibold ${
                        (settings.mobileLayout?.preset ?? 'two_thumb') === 'two_thumb'
                          ? 'bg-[#00D1B2] text-[#0B0E14] border-[#00D1B2]'
                          : 'bg-[#0E131C] text-slate-300 border-white/10'
                      }`}
                    >
                      2-Thumb
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          mobileLayout: {
                            ...(settings.mobileLayout ?? DEFAULT_MOBILE_LAYOUT),
                            preset: 'claw_4',
                            leftFireButton: true,
                            positions: { ...MOBILE_LAYOUT_PRESETS.claw_4 },
                          },
                        })
                      }
                      className={`py-2 rounded border font-semibold ${
                        settings.mobileLayout?.preset === 'claw_4'
                          ? 'bg-[#00D1B2] text-[#0B0E14] border-[#00D1B2]'
                          : 'bg-[#0E131C] text-slate-300 border-white/10'
                      }`}
                    >
                      4-Finger Claw
                    </button>
                  </div>
                  <div className="space-y-2 pt-1 text-slate-300">
                    {(
                      [
                        ['autoFire', 'Auto-Fire (PC & Android)'],
                        ['tapAdsFire', 'Tap-to-ADS-Fire'],
                        ['leftFireButton', 'Left-Side Fire Button'],
                        ['hapticsEnabled', 'Haptic Vibration'],
                      ] as const
                    ).map(([field, label]) => (
                      <label key={field} className="flex items-center justify-between">
                        <span>{label}</span>
                        <input
                          type="checkbox"
                          checked={Boolean(settings.mobileLayout?.[field])}
                          onChange={(e) =>
                            onUpdateSettings({
                              mobileLayout: {
                                ...(settings.mobileLayout ?? DEFAULT_MOBILE_LAYOUT),
                                [field]: e.target.checked,
                              },
                            })
                          }
                          className="accent-[#00D1B2] w-4 h-4"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
