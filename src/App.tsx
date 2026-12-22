/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { Crosshair, Flag, LogOut, Play, RotateCw, Shield, Smartphone, Users, X } from 'lucide-react';
import { AGENTS } from '../shared/constants/agents.ts';
import { MAPS } from '../shared/constants/maps.ts';
import {
  DEFAULT_KEYBINDS,
  DEFAULT_MOBILE_LAYOUT,
  DEFAULT_SETTINGS,
  STARTER_AGENT_IDS,
  STARTER_WEAPON_IDS,
  getModeDisplayName,
  normalizePlayerCode,
} from '../shared/constants/progression.ts';
import type {
  BotDifficulty,
  ChatMessage,
  FriendPresenceItem,
  FriendRecord,
  GameModeId,
  GameSettings,
  LeaderboardRow,
  MapId,
  MatchHistoryRecord,
  NotificationItem,
  PartyState,
  PlayerNetState,
  PlayerProfile,
  PublicOperativeCard,
  RoomMatchState,
  RoomSummary,
  TeamId,
  WeaponId,
} from '../shared/types/game.ts';
import { soundEngine } from './client/audio/SoundEngine.ts';
import { Renderer3D, detectRecommendedPreset } from './client/engine/Renderer3D.ts';
import { auth, googleProvider, testConnection } from './client/firebase/firebase.ts';
import {
  addFriendRecord,
  claimDailyCheckInInFirestore,
  claimDailyMissionInFirestore,
  createDefaultGuestProfile,
  ensureUserProfile,
  fetchFriends,
  fetchFriendsPresenceFromFirestore,
  fetchLeaderboard,
  fetchMatchHistory,
  fetchNotifications,
  lookupPlayerByCodeInFirestore,
  markNotificationRead,
  recordMatchResult,
  recordPracticeSessionReward,
  recordReflexDrillReward,
  respondLobbyInviteInFirestore,
  saveSettingsInFirestore,
  sendLobbyInviteInFirestore,
  submitReportToFirestore,
  subscribeToLobbyInvites,
  syncPresenceToFirestore,
  unlockAgentInFirestore,
  unlockSkinInFirestore,
  unlockWeaponInFirestore,
  updatePlayerProfileInFirestore,
  type ProfileUpdateInput,
} from './client/firebase/firestoreService.ts';
import { FPSController } from './client/gameplay/FPSController.ts';
import { MobileControls } from './client/mobile/MobileControls.tsx';
import {
  multiplayerClient,
  type AuthPayload,
  type PartyInvitePayload,
  type RoundBannerPayload,
} from './client/networking/MultiplayerClient.ts';
import { OfflineIndicator } from './client/pwa/PWAInstall.tsx';
import { AgentDraftOverlay } from './client/ui/AgentDraftOverlay.tsx';
import { BuyMenuModal } from './client/ui/BuyMenuModal.tsx';
import { ErrorBoundary } from './client/ui/ErrorBoundary.tsx';
import { GameHUD } from './client/ui/GameHUD.tsx';
import { LobbyView, type LobbyTab } from './client/ui/LobbyView.tsx';
import { MatchEndModal, type MatchRewardSummary } from './client/ui/MatchEndModal.tsx';
import { voiceChatManager } from './client/voice/VoiceChatManager.ts';

function buildAuthPayload(p: PlayerProfile, token?: string): AuthPayload {
  const showcaseWeaponId = p.showcaseWeaponId || 'vanguard_ar';
  return {
    uid: p.uid,
    guestName: p.username,
    playerCode: p.playerCode,
    token,
    profileSummary: {
      tag: p.tag,
      level: p.level,
      rankTier: p.rankTier,
      rankPoints: p.rankPoints,
      bio: p.bio || '',
      bannerId: p.bannerId || 'cobalt_telemetry',
      titleId: p.titleId || 'vanguard_initiate',
      showcaseAgentId: p.showcaseAgentId || p.equippedAgent,
      showcaseWeaponId,
      showcaseSkinId: p.equippedSkins?.[showcaseWeaponId] || 'standard_matte',
      wins: p.wins,
      kills: p.kills,
      deaths: p.deaths,
      matchesPlayed: p.matchesPlayed,
    },
  };
}

function ValenceGameShell() {
  const [screen, setScreen] = useState<'lobby' | 'in_game'>('lobby');
  const [lobbyTab, setLobbyTab] = useState<LobbyTab>('play');
  const [selectedMode, setSelectedMode] = useState<GameModeId>('ai_tdm');
  const [selectedMap, setSelectedMap] = useState<MapId>('helios_foundry');
  const [botFill, setBotFill] = useState(true);
  const [selectedBotDifficulty, setSelectedBotDifficulty] = useState<BotDifficulty>('easy');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const pendingJoinCodeRef = useRef<string | null>(
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('join') : null
  );
  const pendingPartyCodeRef = useRef<string | null>(
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('partyInvite') : null
  );
  const [initialLookupCode, setInitialLookupCode] = useState<string | undefined>(() => {
    if (typeof window === 'undefined') return undefined;
    const raw = new URLSearchParams(window.location.search).get('partyInvite');
    return raw ? normalizePlayerCode(raw) || raw : undefined;
  });

  const [isSignedIn, setIsSignedIn] = useState(false);
  const [userEmail, setUserEmail] = useState('');
  const [profile, setProfile] = useState<PlayerProfile>(() => createDefaultGuestProfile());
  const [settings, setSettings] = useState<GameSettings>(() => ({
    ...DEFAULT_SETTINGS,
    keybinds: { ...DEFAULT_KEYBINDS },
    mobileLayout: {
      ...DEFAULT_MOBILE_LAYOUT,
      positions: { ...DEFAULT_MOBILE_LAYOUT.positions },
    },
    graphicsPreset: detectRecommendedPreset(),
  }));

  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [matchHistory, setMatchHistory] = useState<MatchHistoryRecord[]>([]);
  const [friends, setFriends] = useState<FriendRecord[]>([]);
  const [friendPresences, setFriendPresences] = useState<FriendPresenceItem[]>([]);
  const [firestorePresences, setFirestorePresences] = useState<FriendPresenceItem[]>([]);
  const [waitingInviteInput, setWaitingInviteInput] = useState('');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [lookupState, setLookupState] = useState<{
    loading: boolean;
    result: PublicOperativeCard | null;
    searchedCode: string | null;
    error: string | null;
  }>({ loading: false, result: null, searchedCode: null, error: null });

  const sharedServerUrl = useMemo(() => {
    if (typeof window === 'undefined') return null;
    if (!window.location.hostname.startsWith('ais-dev-')) return null;
    const portPart = window.location.port ? `:${window.location.port}` : '';
    return `${window.location.protocol}//${window.location.hostname.replace(/^ais-dev-/, 'ais-pre-')}${portPart}`;
  }, []);
  const [sharedServerAvailable, setSharedServerAvailable] = useState(false);
  const [usingSharedServer, setUsingSharedServer] = useState(false);
  const shareOrigin =
    sharedServerAvailable && sharedServerUrl
      ? sharedServerUrl
      : typeof window !== 'undefined'
        ? window.location.origin
        : '';

  const [wsConnected, setWsConnected] = useState(false);
  const [pingMs, setPingMs] = useState(24);
  const [matchState, setMatchState] = useState<RoomMatchState | null>(null);
  const [myId, setMyId] = useState('');

  // Squad Party & Voice State
  const [party, setParty] = useState<PartyState | null>(null);
  const [partyInvite, setPartyInvite] = useState<PartyInvitePayload | null>(null);
  const [partyChat, setPartyChat] = useState<ChatMessage[]>([]);
  const [voiceStatus, setVoiceStatus] = useState({ enabled: false, speaking: false });

  // In-game UI overlays
  const [buyOpen, setBuyOpen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [scoreboardOpen, setScoreboardOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [chatChannel, setChatChannel] = useState<'all' | 'team'>('all');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [hitFlash, setHitFlash] = useState<{ headshot: boolean; until: number } | null>(null);
  const [damageFlashUntil, setDamageFlashUntil] = useState(0);
  const [roundBanner, setRoundBanner] = useState<RoundBannerPayload | null>(null);
  const [spectatingPlayer, setSpectatingPlayer] = useState<PlayerNetState | null>(null);
  const [hudPose, setHudPose] = useState({ x: 0, y: 0, z: 28, yaw: 0, spread: 0.004, ads: false, slot: 1 as 1 | 2 | 3 });
  const [isTouchDevice, setIsTouchDevice] = useState(false);
  const [isPortraitMobile, setIsPortraitMobile] = useState(false);
  const [portraitDismissed, setPortraitDismissed] = useState(false);
  const [forceTouchHud, setForceTouchHud] = useState(false);
  const [hudCustomizerOpen, setHudCustomizerOpen] = useState(false);
  const [pingWheelOpen, setPingWheelOpen] = useState(false);

  // Report modal state
  const [reportOpen, setReportOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState('');
  const [reportReason, setReportReason] = useState<'cheating' | 'toxicity' | 'griefing' | 'exploiting'>('cheating');
  const [reportDetails, setReportDetails] = useState('');
  const [lastLoggedMatchId, setLastLoggedMatchId] = useState('');
  const [lastMatchReward, setLastMatchReward] = useState<MatchRewardSummary | null>(null);

  // Isolated WebGL mount container & mutable engine refs
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<Renderer3D | null>(null);
  const controllerRef = useRef<FPSController | null>(null);
  const hudMotionRef = useRef<((pose: { x: number; y: number; z: number; yaw: number; spread: number }) => void) | null>(null);

  const settingsRef = useRef(settings);
  const matchStateRef = useRef(matchState);
  const myIdRef = useRef(myId);
  const screenRef = useRef(screen);
  const profileRef = useRef(profile);
  const partyRef = useRef(party);
  const friendsRef = useRef(friends);
  const partyInviteRef = useRef(partyInvite);
  const handledCloudInviteIdsRef = useRef<Set<string>>(new Set());
  const activeRoomRef = useRef<{ roomId: string; mode: GameModeId; botDifficulty: BotDifficulty } | null>(null);
  const seenKillFeedIdsRef = useRef<Set<string>>(new Set());
  const uiBlockedRef = useRef(false);
  const statusTimerRef = useRef<number | null>(null);
  const vcActionPendingRef = useRef(false);

  const showStatusToast = useCallback((msg: string, durationMs = 3500) => {
    setStatusMessage(msg);
    if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage(null);
      statusTimerRef.current = null;
    }, durationMs);
  }, []);

  settingsRef.current = settings;
  matchStateRef.current = matchState;
  myIdRef.current = myId;
  screenRef.current = screen;
  profileRef.current = profile;
  partyRef.current = party;
  friendsRef.current = friends;
  partyInviteRef.current = partyInvite;
  uiBlockedRef.current =
    buyOpen ||
    paused ||
    chatOpen ||
    reportOpen ||
    pingWheelOpen ||
    hudCustomizerOpen ||
    matchState?.phase === 'WAITING' ||
    matchState?.phase === 'DRAFT' ||
    matchState?.phase === 'MATCH_END';

  // Detect primary touch devices (phones/tablets) without misclassifying touchscreen desktop laptops
  useEffect(() => {
    const coarse = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
    const touch = coarse && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
    setIsTouchDevice(touch);
    soundEngine.applySettings(settings);
    soundEngine.startMenuAmbience();

    const checkOrientation = () => {
      setIsPortraitMobile(touch && window.innerHeight > window.innerWidth);
    };
    checkOrientation();
    window.addEventListener('resize', checkOrientation);
    window.addEventListener('orientationchange', checkOrientation);
    return () => {
      window.removeEventListener('resize', checkOrientation);
      window.removeEventListener('orientationchange', checkOrientation);
    };
  }, []);

  // Discover companion Shared Server (ais-pre-*) when running inside AI Studio Preview (ais-dev-*)
  useEffect(() => {
    if (!sharedServerUrl) return;
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 4000);
    fetch(`${sharedServerUrl}/api/health`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ok?: boolean; status?: string } | null) => {
        if (!cancelled && (data?.ok === true || data?.status === 'ok')) {
          setSharedServerAvailable(true);
        }
      })
      .catch(() => {})
      .finally(() => window.clearTimeout(timer));
    return () => {
      cancelled = true;
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [sharedServerUrl]);

  useEffect(() => {
    soundEngine.applySettings(settings);
    rendererRef.current?.applySettings(settings);
    voiceChatManager.setVolume(settings.muted ? 0 : settings.voiceVolume);
  }, [settings]);

  // Voice chat listener
  useEffect(() => {
    voiceChatManager.setListener((s) => {
      setVoiceStatus({ enabled: s.enabled, speaking: s.speaking });
      if (s.error) {
        showStatusToast(s.error, 3500);
      }
    });
    return () => {
      voiceChatManager.dispose();
    };
  }, [showStatusToast]);

  // Screen Wake Lock during active gameplay on mobile/desktop
  useEffect(() => {
    if (screen !== 'in_game') return;
    let wakeLock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request('screen').then((wl) => {
      wakeLock = wl;
    }).catch(() => {});
    return () => {
      wakeLock?.release().catch(() => {});
    };
  }, [screen]);

  // Firebase Auth & Connection validation
  useEffect(() => {
    testConnection().catch(() => {});
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (user) {
        setIsSignedIn(true);
        setUserEmail(user.email || '');
        try {
          const [{ profile: loadedProfile, settings: loadedSettings }, idToken] = await Promise.all([
            ensureUserProfile(user),
            user.getIdToken().catch(() => undefined),
          ]);
          setProfile(loadedProfile);
          setSettings(loadedSettings);
          multiplayerClient.connect(buildAuthPayload(loadedProfile, idToken));
          const [lb, mh, fr, nf] = await Promise.all([
            fetchLeaderboard().catch(() => []),
            fetchMatchHistory(user.uid).catch(() => []),
            fetchFriends(user.uid).catch(() => []),
            fetchNotifications(user.uid).catch(() => []),
          ]);
          setLeaderboard(lb);
          setMatchHistory(mh);
          setFriends(fr);
          setNotifications(nf);
        } catch (err) {
          console.warn('Account hydration degraded gracefully:', err);
          const fallback = createDefaultGuestProfile();
          setProfile(fallback);
          multiplayerClient.connect(buildAuthPayload(fallback));
        }
      } else {
        setIsSignedIn(false);
        setUserEmail('');
        const guest = createDefaultGuestProfile();
        setProfile(guest);
        multiplayerClient.connect(buildAuthPayload(guest));
        fetchFriends('guest_local').then(setFriends).catch(() => {});
        fetchNotifications('guest_local').then(setNotifications).catch(() => {});
      }
    });
    return () => unsub();
  }, []);

  const handleLookupPlayerCode = useCallback(
    async (rawCode: string) => {
      const trimmed = rawCode.trim();
      const normalized = normalizePlayerCode(trimmed);
      if (!normalized) {
        const looksLikeRoomOrJoinUrl =
          /[?&](?:join|code)=/i.test(trimmed) ||
          /\brm_[a-f0-9]{4,16}\b/i.test(trimmed) ||
          /^[A-Z0-9]{4,8}$/i.test(trimmed);
        setLookupState({
          loading: false,
          result: null,
          searchedCode: trimmed,
          error: looksLikeRoomOrJoinUrl
            ? 'That looks like a Room Code. Paste it into Play -> Play with a Friend to enter the match directly, or enter a friend\'s VAL-XXXXXX Player Code here.'
            : 'Invalid player code format. Expected VAL-XXXXXX (6 characters).',
        });
        return;
      }
      setLookupState({
        loading: true,
        result: null,
        searchedCode: normalized,
        error: null,
      });
      if (multiplayerClient.connected) {
        multiplayerClient.lookupPlayerCode(normalized);
        return;
      }
      const fsCard = await lookupPlayerByCodeInFirestore(normalized);
      if (fsCard) {
        if (fsCard.online && fsCard.serverOrigin && sharedServerUrl && fsCard.serverOrigin === sharedServerUrl) {
          setSharedServerAvailable(true);
        }
        setLookupState({
          loading: false,
          result: fsCard,
          searchedCode: normalized,
          error: null,
        });
      } else {
        setLookupState({
          loading: false,
          result: null,
          searchedCode: normalized,
          error: `No player found for ${normalized}. Online friends and signed-in accounts can be looked up by code.`,
        });
      }
    },
    [sharedServerUrl]
  );

  // WebSocket Multiplayer Callbacks
  useEffect(() => {
    let bannerTimer: number | null = null;
    multiplayerClient.setCallbacks({
      onWelcome: (playerId) => {
        setMyId(playerId);
        const active = activeRoomRef.current;
        if (screenRef.current === 'in_game' && active && playerId !== myIdRef.current) {
          const p = profileRef.current;
          const skinId = p.equippedSkins.vanguard_ar || 'standard_matte';
          if (active.mode === 'practice') {
            multiplayerClient.joinRoom({
              mode: 'practice',
              mapId: matchStateRef.current?.mapId ?? 'helios_foundry',
              agentId: p.equippedAgent,
              skinId,
              botDifficulty: active.botDifficulty,
            });
          } else {
            multiplayerClient.joinRoom({
              roomId: active.roomId,
              agentId: p.equippedAgent,
              skinId,
            });
          }
          showStatusToast('Connection restored — syncing match...', 3000);
        } else if (screenRef.current === 'lobby' && pendingJoinCodeRef.current) {
          const joinCode = pendingJoinCodeRef.current.trim();
          pendingJoinCodeRef.current = null;
          if (typeof window !== 'undefined' && window.history?.replaceState) {
            const url = new URL(window.location.href);
            url.searchParams.delete('join');
            window.history.replaceState({}, '', url.toString());
          }
          if (joinCode) {
            const p = profileRef.current;
            multiplayerClient.joinRoom({
              inviteCode: joinCode,
              agentId: p.equippedAgent,
              skinId: p.equippedSkins.vanguard_ar || 'standard_matte',
            });
          }
        } else if (screenRef.current === 'lobby' && pendingPartyCodeRef.current) {
          const partyCode = pendingPartyCodeRef.current.trim();
          pendingPartyCodeRef.current = null;
          if (typeof window !== 'undefined' && window.history?.replaceState) {
            const url = new URL(window.location.href);
            url.searchParams.delete('partyInvite');
            window.history.replaceState({}, '', url.toString());
          }
          if (partyCode) {
            setLobbyTab('profile');
            setInitialLookupCode(normalizePlayerCode(partyCode) || partyCode);
            handleLookupPlayerCode(partyCode);
          }
        }
      },
      onConnectionChange: (connected, ping) => {
        setWsConnected(connected);
        setPingMs(ping);
      },
      onServerOriginChange: (_origin, isRemote) => {
        setUsingSharedServer(isRemote);
      },
      onRoomsList: (list) => setRooms(list),
      onRoomJoined: (state, yourId) => {
        activeRoomRef.current = {
          roomId: state.roomId,
          mode: state.mode,
          botDifficulty: state.botDifficulty,
        };
        setMatchState(state);
        setMyId(yourId);
        setScreen('in_game');
        setPaused(false);
        setBuyOpen(false);
        setScoreboardOpen(false);
        setChatOpen(false);
        setReportOpen(false);
        setPingWheelOpen(false);
        setHudCustomizerOpen(false);
        setHitFlash(null);
        setDamageFlashUntil(0);
        setSpectatingPlayer(null);
        setChatMessages([]);
        setLastMatchReward(null);
        seenKillFeedIdsRef.current = new Set(state.killFeed.map((kf) => kf.id));
        soundEngine.stopMenuAmbience();
        soundEngine.startCombatMusic();
        soundEngine.playRoundCue('start');
        const me = state.players.find((p) => p.id === yourId);
        voiceChatManager.syncTeamPeers(yourId, me?.team ?? 'NONE', state.players);
      },
      onStateSnapshot: (state) => {
        setMatchState(state);
        const me = state.players.find((p) => p.id === myIdRef.current);
        const seen = seenKillFeedIdsRef.current;
        let selfEliminated = false;
        let teammateEliminated = false;
        for (const kf of state.killFeed) {
          if (seen.has(kf.id)) continue;
          seen.add(kf.id);
          if (kf.victimId === myIdRef.current) {
            selfEliminated = true;
          } else if (me && me.team !== 'NONE' && kf.victimTeam === me.team) {
            teammateEliminated = true;
          }
        }
        if (seen.size > 64) {
          const keep = Array.from(seen).slice(-32);
          seen.clear();
          keep.forEach((id) => seen.add(id));
        }
        if (selfEliminated) {
          soundEngine.playDeathCue(true);
        } else if (teammateEliminated) {
          soundEngine.playDeathCue(false);
        }
        voiceChatManager.syncTeamPeers(myIdRef.current, me?.team ?? 'NONE', state.players);
      },
      onShotFired: (shot) => {
        rendererRef.current?.spawnShotVisual(shot.origin, shot.hits);
        if (shot.shooterId !== myIdRef.current) {
          const ctrl = controllerRef.current;
          const dx = shot.origin[0] - (ctrl?.pos.x ?? 0);
          const dz = shot.origin[2] - (ctrl?.pos.z ?? 0);
          const dist = Math.hypot(dx, dz);
          const atten = Math.max(0.14, Math.min(0.85, 1 - dist / 65));
          const yaw = ctrl?.yaw ?? 0;
          const pan = dist > 0.5 ? (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / dist : 0;
          soundEngine.playWeaponFire(shot.weaponId, atten, pan);
        }
      },
      onAbilityCast: (cast) => {
        if (cast.casterId !== myIdRef.current) {
          const ctrl = controllerRef.current;
          const dx = cast.x - (ctrl?.pos.x ?? 0);
          const dz = cast.z - (ctrl?.pos.z ?? 0);
          const dist = Math.hypot(dx, dz);
          const atten = Math.max(0.08, Math.min(0.85, 1 - dist / 45));
          const yaw = ctrl?.yaw ?? 0;
          const pan = dist > 0.5 ? (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / dist : 0;
          soundEngine.playSpatialAbility(cast.effectType, atten, pan);
        }
      },
      onHitConfirm: (hit) => {
        soundEngine.playHitmarker(hit.headshot, hit.killed);
        setHitFlash({ headshot: hit.headshot, until: performance.now() + 180 });
      },
      onDamageTaken: (dmg) => {
        setDamageFlashUntil(performance.now() + 260);
        rendererRef.current?.triggerDamageShake();
        void dmg;
      },
      onRoundBanner: (banner) => {
        setRoundBanner(banner);
        if (bannerTimer) window.clearTimeout(bannerTimer);
        bannerTimer = window.setTimeout(() => setRoundBanner(null), 3500);
      },
      onChatMessage: (msg) => {
        setChatMessages((prev) => [...prev.slice(-30), msg]);
      },
      onPartyUpdate: (p) => {
        setParty(p);
        if (!p) setPartyChat([]);
      },
      onPartyInvite: (inv) => {
        soundEngine.playNotificationChime();
        setPartyInvite(inv);
        setNotifications((prev) => [
          {
            id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            title: `Match Invite from ${inv.fromName}`,
            body: `${inv.fromName} invited you to join their ${getModeDisplayName(inv.mode)} lobby. Click Join!`,
            type: 'party',
            read: false,
            createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            invitePayload: inv,
          },
          ...prev,
        ]);
      },
      onPartyChat: (msg) => {
        setPartyChat((prev) => [...prev.slice(-25), msg]);
      },
      onRtcSignal: (sig) => {
        void voiceChatManager.handleSignal(sig);
      },
      onPlayerLookup: async (res) => {
        if (res.found && res.player) {
          setLookupState({
            loading: false,
            result: res.player,
            searchedCode: res.code,
            error: null,
          });
          return;
        }
        const fsCard = await lookupPlayerByCodeInFirestore(res.code);
        if (fsCard) {
          if (fsCard.online && fsCard.serverOrigin && sharedServerUrl && fsCard.serverOrigin === sharedServerUrl) {
            setSharedServerAvailable(true);
          }
          setLookupState({
            loading: false,
            result: fsCard,
            searchedCode: res.code,
            error: null,
          });
          setFirestorePresences((prev) => [
            {
              key: fsCard.uid || fsCard.playerCode,
              playerCode: fsCard.playerCode,
              uid: fsCard.uid,
              username: fsCard.username,
              online: Boolean(fsCard.online),
              inRoom: Boolean(fsCard.inRoom),
              roomId: fsCard.roomId,
              roomName: fsCard.roomName,
              roomMode: fsCard.roomMode,
              roomInviteCode: fsCard.roomInviteCode,
              joinable: Boolean(fsCard.joinable),
              serverOrigin: fsCard.serverOrigin,
            },
            ...prev.filter((p) => p.playerCode !== fsCard.playerCode),
          ]);
          return;
        }
        setLookupState({
          loading: false,
          result: null,
          searchedCode: res.code,
          error:
            res.error ||
            `No player found for ${res.code}. Online friends and signed-in accounts can be looked up by code.`,
        });
      },
      onFriendsPresence: (presences) => {
        setFriendPresences(presences);
      },
      onFriendPresenceResolved: (friend) => {
        setFriendPresences((prev) => [
          friend,
          ...prev.filter((p) => p.playerCode !== friend.playerCode && p.uid !== friend.uid),
        ]);
        addFriendRecord(
          profileRef.current.uid,
          friend.username,
          friend.playerCode,
          friend.uid
        )
          .then((saved) => {
            setFriends((prev) => {
              const filtered = prev.filter(
                (f) =>
                  f.friendUid !== saved.friendUid &&
                  (!saved.playerCode || f.playerCode !== saved.playerCode) &&
                  f.username.toLowerCase() !== saved.username.toLowerCase()
              );
              return [saved, ...filtered];
            });
          })
          .catch(() => {});
      },
      onFriendAdded: (evt) => {
        addFriendRecord(
          profileRef.current.uid,
          evt.fromName,
          evt.fromCode,
          evt.fromUid
        )
          .then((added) => {
            setFriends((prev) => [added, ...prev.filter((f) => f.friendUid !== added.friendUid)]);
            showStatusToast(`${evt.fromName} (${evt.fromCode}) added you as a friend!`, 4000);
          })
          .catch(() => {});
      },
      onStatusNotice: (msg) => {
        showStatusToast(msg, 3500);
      },
      onError: (msg) => {
        if (screenRef.current === 'in_game' && /not found|unavailable|full/i.test(msg)) {
          activeRoomRef.current = null;
          controllerRef.current?.exitPointerLock();
          soundEngine.stopCombatMusic();
          soundEngine.startMenuAmbience();
          setMatchState(null);
          setScreen('lobby');
          multiplayerClient.requestRoomList();
        }
        showStatusToast(msg, 4000);
      },
    });
    return () => {
      if (bannerTimer) window.clearTimeout(bannerTimer);
    };
  }, [handleLookupPlayerCode, sharedServerUrl, showStatusToast]);

  // Broadcast live presence heartbeat + current room to Firestore so friends see real-time online status across preview/shared tabs
  useEffect(() => {
    if (!isSignedIn || profile.uid === 'guest_local' || !profile.playerCode) return;

    const pushPresence = () => {
      const ms = matchStateRef.current;
      const curProfile = profileRef.current;
      if (curProfile.uid === 'guest_local' || !curProfile.playerCode) return;
      void syncPresenceToFirestore(curProfile, {
        onlineStatus: 'online',
        inRoom: Boolean(ms),
        roomId: ms?.roomId,
        roomName: ms?.roomName,
        roomMode: ms?.mode ?? '',
        roomInviteCode: ms?.inviteCode,
        joinable: Boolean(ms && ms.mode !== 'practice' && ms.phase !== 'MATCH_END'),
        serverOrigin: multiplayerClient.getHttpOrigin(),
      });
    };

    pushPresence();
    const intervalId = window.setInterval(pushPresence, 20_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') pushPresence();
    };
    const onBeforeUnload = () => {
      const curProfile = profileRef.current;
      if (curProfile.uid !== 'guest_local' && curProfile.playerCode) {
        void syncPresenceToFirestore(curProfile, { onlineStatus: 'offline' });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [
    isSignedIn,
    profile.uid,
    profile.playerCode,
    profile.username,
    wsConnected,
    usingSharedServer,
    matchState?.roomId,
    matchState?.roomName,
    matchState?.mode,
    matchState?.inviteCode,
    matchState?.phase,
  ]);

  // Listen for real-time cross-server lobby invites stored in Firestore
  useEffect(() => {
    if (!isSignedIn || profile.uid === 'guest_local') return;
    const unsub = subscribeToLobbyInvites(profile.uid, (invites) => {
      const newest = invites.find((inv) => !handledCloudInviteIdsRef.current.has(inv.inviteId));
      if (!newest) return;
      soundEngine.playNotificationChime();
      setNotifications((prev) => [
        {
          id: `notif_fs_${newest.inviteId}`,
          title: `Match Invite from ${newest.fromName}`,
          body: `${newest.fromName} invited you to join their ${getModeDisplayName(newest.mode)} match. Click Join!`,
          type: 'party',
          read: false,
          createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          invitePayload: {
            partyId: newest.partyId,
            fromName: newest.fromName,
            fromCode: newest.fromCode,
            fromUid: newest.fromUid,
            mode: newest.mode,
            mapId: newest.mapId,
            roomId: newest.roomId,
            roomName: newest.roomName,
            roomInviteCode: newest.roomInviteCode,
            serverOrigin: newest.serverOrigin,
            cloudInviteId: newest.inviteId,
          },
        },
        ...prev.filter((n) => n.id !== `notif_fs_${newest.inviteId}`),
      ]);
      setPartyInvite((prev) => {
        if (prev && prev.fromCode === newest.fromCode && prev.partyId === newest.partyId) {
          return {
            ...prev,
            cloudInviteId: newest.inviteId,
            serverOrigin: prev.serverOrigin || newest.serverOrigin,
            roomId: prev.roomId || newest.roomId,
            roomName: prev.roomName || newest.roomName,
            roomInviteCode: prev.roomInviteCode || newest.roomInviteCode,
          };
        }
        if (prev) return prev;
        return {
          type: 'party_invite_received',
          partyId: newest.partyId,
          fromName: newest.fromName,
          fromCode: newest.fromCode,
          fromUid: newest.fromUid,
          mode: newest.mode,
          mapId: newest.mapId,
          roomId: newest.roomId,
          roomName: newest.roomName,
          roomInviteCode: newest.roomInviteCode,
          serverOrigin: newest.serverOrigin,
          cloudInviteId: newest.inviteId,
        };
      });
    });
    return () => unsub();
  }, [isSignedIn, profile.uid]);

  // Periodically poll live friend online & room status across both WebSocket and Firestore
  useEffect(() => {
    if (friends.length === 0) return;
    const pollWs = () => {
      if (!wsConnected) return;
      multiplayerClient.queryFriendsPresence(
        friends.map((f) => f.playerCode || ''),
        friends.map((f) => f.friendUid || ''),
        friends.map((f) => f.username || '')
      );
    };
    const pollFs = () => {
      if (!isSignedIn) return;
      fetchFriendsPresenceFromFirestore(friends)
        .then((res) => {
          setFirestorePresences(res);
          if (
            sharedServerUrl &&
            res.some((r) => r.online && r.serverOrigin && r.serverOrigin === sharedServerUrl)
          ) {
            setSharedServerAvailable(true);
          }
        })
        .catch(() => {});
    };
    pollWs();
    pollFs();
    const wsId = window.setInterval(pollWs, 3000);
    const fsId = window.setInterval(pollFs, 6000);
    return () => {
      window.clearInterval(wsId);
      window.clearInterval(fsId);
    };
  }, [wsConnected, isSignedIn, friends, rooms.length, lobbyTab, screen, sharedServerUrl]);

  const enrichedFriends = useMemo(() => {
    if (friendPresences.length === 0 && firestorePresences.length === 0) return friends;
    const matchFrom = (list: FriendPresenceItem[], fr: FriendRecord) =>
      list.find(
        (p) =>
          (fr.playerCode && p.playerCode && p.playerCode === fr.playerCode) ||
          (fr.friendUid && p.uid && p.uid === fr.friendUid) ||
          (p.username && p.username.toLowerCase() === fr.username.toLowerCase())
      );

    return friends.map((fr) => {
      const wsMatch = matchFrom(friendPresences, fr);
      const fsMatch = matchFrom(firestorePresences, fr);
      const active =
        wsMatch?.online
          ? { ...wsMatch, serverOrigin: wsMatch.serverOrigin || multiplayerClient.getHttpOrigin() }
          : fsMatch?.online
            ? fsMatch
            : wsMatch || fsMatch;
      if (!active) return fr;
      return {
        ...fr,
        playerCode: active.playerCode || fr.playerCode,
        username: active.online && active.username ? active.username : fr.username,
        online: active.online,
        inRoom: active.inRoom,
        roomId: active.roomId,
        roomName: active.roomName,
        roomMode: active.roomMode,
        roomInviteCode: active.roomInviteCode,
        joinable: active.joinable,
        serverOrigin: active.serverOrigin,
      };
    });
  }, [friends, friendPresences, firestorePresences]);

  // Core plant beep & detonation explosion audio cues
  const prevPhaseRef = useRef<string | null>(null);
  const coreDetonateAt = matchState?.coreDetonateAt ?? 0;
  const isCorePlanted = Boolean(matchState?.corePlanted && matchState?.phase === 'PLANTED');
  useEffect(() => {
    const phase = matchState?.phase ?? null;
    if (prevPhaseRef.current === 'PLANTED' && phase === 'POST_ROUND' && matchState?.lastRoundReason === 'Core detonated') {
      soundEngine.playBombExplosion();
    }
    prevPhaseRef.current = phase;
  }, [matchState?.phase, matchState?.lastRoundReason]);

  useEffect(() => {
    if (!isCorePlanted || !coreDetonateAt) return;
    let timerId = 0;
    const scheduleNext = () => {
      const remaining = coreDetonateAt - Date.now();
      if (remaining <= 0) return;
      const urgent = remaining <= 10_000;
      soundEngine.playBombBeep(urgent);
      timerId = window.setTimeout(scheduleNext, urgent ? 420 : 950);
    };
    timerId = window.setTimeout(scheduleNext, 350);
    return () => window.clearTimeout(timerId);
  }, [isCorePlanted, coreDetonateAt]);

  // Record match stats when match reaches MATCH_END
  useEffect(() => {
    if (!matchState || matchState.phase !== 'MATCH_END') return;
    controllerRef.current?.exitPointerLock();
    const matchKey = `${matchState.roomId}_${matchState.roundNumber}`;
    if (lastLoggedMatchId === matchKey) return;
    setLastLoggedMatchId(matchKey);

    const me = matchState.players.find((p) => p.id === myId);
    if (!me) return;
    const won =
      matchState.winnerTeam === me.team ||
      (matchState.mode === 'deathmatch' &&
        matchState.players.every((p) => p.kills <= me.kills));
    const result: 'WIN' | 'LOSS' | 'DRAW' =
      matchState.winnerTeam === 'DRAW' ? 'DRAW' : won ? 'WIN' : 'LOSS';

    soundEngine.playRoundCue(won ? 'win' : 'loss');

    const isMvp = matchState.mvpPlayerId === myId;
    const hasOtherHumans = matchState.players.filter((p) => !p.isBot).length > 1;

    recordMatchResult(
      profileRef.current,
      {
        mode: matchState.mode,
        mapId: matchState.mapId,
        agentId: me.agentId,
        result,
        scoreTeamA: matchState.scoreAttacker,
        scoreTeamB: matchState.scoreDefender,
        kills: me.kills,
        deaths: me.deaths,
        assists: me.assists,
        headshots: me.headshots,
        damage: me.damageDealt,
      },
      { isMvp, hasOtherHumans }
    )
      .then(({ updatedProfile, savedRecord, xpEarned, creditsEarned, bonusReasons, leveledUp, newLevel }) => {
        profileRef.current = updatedProfile;
        setProfile(updatedProfile);
        setMatchHistory((prev) => [savedRecord, ...prev].slice(0, 20));
        setLastMatchReward({
          xpEarned,
          coinsEarned: creditsEarned,
          bonusReasons,
          leveledUp,
          newLevel,
        });
      })
      .catch((err) => console.warn('Match reward persistence skipped:', err));
  }, [matchState, myId, lastLoggedMatchId]);

  // Mount & clean up isolated 3D WebGL Renderer & FPSController when entering/exiting a match
  useEffect(() => {
    if (screen !== 'in_game' || !canvasMountRef.current) return;

    const r3d = new Renderer3D(canvasMountRef.current, settingsRef.current);
    rendererRef.current = r3d;

    const ctrl = new FPSController({
      renderer3D: r3d,
      getSettings: () => settingsRef.current,
      getMatchState: () => matchStateRef.current,
      getMyId: () => myIdRef.current,
      isUiBlocked: () => uiBlockedRef.current,
      onOpenBuyMenu: () => {
        setBuyOpen((prev) => {
          const next = !prev;
          if (next) ctrl.exitPointerLock();
          return next;
        });
      },
      onTogglePause: () => {
        setBuyOpen(false);
        setChatOpen(false);
        setReportOpen(false);
        setPaused((prev) => {
          const next = !prev;
          if (next) ctrl.exitPointerLock();
          return next;
        });
      },
      onToggleScoreboard: (show) => setScoreboardOpen(show),
      onOpenChat: () => setChatOpen(true),
      onTogglePingWheel: (open) => {
        setPingWheelOpen(open);
        if (open) ctrl.exitPointerLock();
      },
    });
    controllerRef.current = ctrl;

    let lastHudSyncAt = 0;
    let lastLocked = false;
    let lastSpecId: string | null = null;
    let lastPose = { x: 0, y: 0, z: 28, yaw: 0, spread: 0.004, ads: false, slot: 1 as 1 | 2 | 3 };
    r3d.startLoop((dt) => {
      ctrl.update(dt);
      const now = performance.now();
      hudMotionRef.current?.({
        x: ctrl.pos.x,
        y: ctrl.pos.y,
        z: ctrl.pos.z,
        yaw: ctrl.yaw,
        spread: ctrl.currentSpread,
      });

      if (now - lastHudSyncAt < 50) return;
      lastHudSyncAt = now;

      if (ctrl.pointerLocked !== lastLocked) {
        lastLocked = ctrl.pointerLocked;
        setPointerLocked(lastLocked);
      }

      const spec = ctrl.getSpectatedPlayer();
      const specId = spec?.id ?? null;
      if (specId !== lastSpecId) {
        lastSpecId = specId;
        setSpectatingPlayer(spec);
      }

      const adsNow = ctrl.ads || ctrl.mobileInput.ads;
      if (
        Math.abs(ctrl.pos.x - lastPose.x) > 0.08 ||
        Math.abs(ctrl.pos.y - lastPose.y) > 0.08 ||
        Math.abs(ctrl.pos.z - lastPose.z) > 0.08 ||
        Math.abs(ctrl.yaw - lastPose.yaw) > 0.025 ||
        Math.abs(ctrl.currentSpread - lastPose.spread) > 0.0008 ||
        adsNow !== lastPose.ads ||
        ctrl.activeSlot !== lastPose.slot
      ) {
        lastPose = {
          x: ctrl.pos.x,
          y: ctrl.pos.y,
          z: ctrl.pos.z,
          yaw: ctrl.yaw,
          spread: ctrl.currentSpread,
          ads: adsNow,
          slot: ctrl.activeSlot,
        };
        setHudPose(lastPose);
      }
    });

    return () => {
      ctrl.dispose();
      r3d.dispose();
      controllerRef.current = null;
      rendererRef.current = null;
    };
  }, [screen]);

  const handleUpdateSettings = useCallback(
    (patch: Partial<GameSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        if (profile.uid !== 'guest_local' && userEmail) {
          saveSettingsInFirestore(profile.uid, userEmail, next).catch(() => {});
        }
        return next;
      });
    },
    [profile.uid, userEmail]
  );

  const handleSignInGoogle = async () => {
    try {
      soundEngine.playUiClick();
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Sign-in cancelled.');
    }
  };

  const handleSignOut = async () => {
    soundEngine.playUiClick();
    if (profileRef.current.uid !== 'guest_local' && profileRef.current.playerCode) {
      await syncPresenceToFirestore(profileRef.current, { onlineStatus: 'offline' }).catch(() => {});
    }
    await signOut(auth);
  };

  const handleSaveProfile = async (updates: ProfileUpdateInput) => {
    try {
      const updated = await updatePlayerProfileInFirestore(profile, updates);
      setProfile(updated);
      const token = await auth.currentUser?.getIdToken().catch(() => undefined);
      multiplayerClient.send({ type: 'auth', ...buildAuthPayload(updated, token) });
      showStatusToast('Profile updated.', 2800);
    } catch (err) {
      showStatusToast(err instanceof Error ? err.message : 'Unable to save profile.', 3500);
    }
  };

  const handleUpdateUsername = async (name: string) => {
    const clean = name.replace(/[^a-zA-Z0-9_\- ]/g, '').trim().slice(0, 20);
    if (clean.length < 2) return;
    await handleSaveProfile({ username: clean });
  };

  const handleSelectAgent = async (agentId: string) => {
    const cur = profileRef.current;
    const unlockedList = cur.unlockedAgents ?? [...STARTER_AGENT_IDS];
    if (!STARTER_AGENT_IDS.includes(agentId) && !unlockedList.includes(agentId)) {
      showStatusToast('Unlock this Agent with Valence Coins first.', 3000);
      return;
    }
    setProfile((prev) => ({ ...prev, equippedAgent: agentId }));
    try {
      const updated = await updatePlayerProfileInFirestore(cur, { equippedAgent: agentId });
      profileRef.current = updated;
      setProfile(updated);
      const token = await auth.currentUser?.getIdToken().catch(() => undefined);
      multiplayerClient.send({ type: 'auth', ...buildAuthPayload(updated, token) });
    } catch {
      // Keep local selection active
    }
  };

  const handleUnlockAgent = async (agentId: string) => {
    if (vcActionPendingRef.current) return;
    vcActionPendingRef.current = true;
    try {
      const updated = await unlockAgentInFirestore(profileRef.current, agentId);
      profileRef.current = updated;
      setProfile(updated);
      const token = await auth.currentUser?.getIdToken().catch(() => undefined);
      multiplayerClient.send({ type: 'auth', ...buildAuthPayload(updated, token) });
      const unlockedName = AGENTS.find((a) => a.id === agentId)?.name || agentId;
      showStatusToast(`${unlockedName} unlocked and equipped!`, 3200);
    } catch (err) {
      showStatusToast(err instanceof Error ? err.message : 'Unable to unlock agent', 3500);
    } finally {
      vcActionPendingRef.current = false;
    }
  };

  const handleUnlockWeapon = async (weaponId: WeaponId) => {
    if (vcActionPendingRef.current) return;
    vcActionPendingRef.current = true;
    try {
      const updated = await unlockWeaponInFirestore(profileRef.current, weaponId);
      profileRef.current = updated;
      setProfile(updated);
      showStatusToast('Arsenal weapon unlocked permanently!', 3200);
    } catch (err) {
      showStatusToast(err instanceof Error ? err.message : 'Unable to unlock weapon', 3500);
    } finally {
      vcActionPendingRef.current = false;
    }
  };

  const handleClaimDailyCheckIn = async () => {
    if (vcActionPendingRef.current) return;
    vcActionPendingRef.current = true;
    try {
      const { updatedProfile, rewardCoins, streak } = await claimDailyCheckInInFirestore(profileRef.current);
      profileRef.current = updatedProfile;
      setProfile(updatedProfile);
      showStatusToast(`Day ${streak} Supply Drop claimed: +${rewardCoins} VC!`, 3500);
    } catch (err) {
      showStatusToast(err instanceof Error ? err.message : 'Unable to claim daily drop', 3000);
    } finally {
      vcActionPendingRef.current = false;
    }
  };

  const handleClaimDailyMission = async (missionId: string) => {
    if (vcActionPendingRef.current) return;
    vcActionPendingRef.current = true;
    try {
      const { updatedProfile, coinsEarned, xpEarned } = await claimDailyMissionInFirestore(profileRef.current, missionId);
      profileRef.current = updatedProfile;
      setProfile(updatedProfile);
      showStatusToast(`Mission claimed: +${coinsEarned} VC & +${xpEarned} XP!`, 3500);
    } catch (err) {
      showStatusToast(err instanceof Error ? err.message : 'Unable to claim mission', 3000);
    } finally {
      vcActionPendingRef.current = false;
    }
  };

  const handleCompleteReflexDrill = async (hits: number, shots: number) => {
    if (vcActionPendingRef.current) return;
    vcActionPendingRef.current = true;
    try {
      const { updatedProfile, coinsEarned, xpEarned, accuracyPct } = await recordReflexDrillReward(
        profileRef.current,
        hits,
        shots
      );
      profileRef.current = updatedProfile;
      setProfile(updatedProfile);
      showStatusToast(`Aim Drill Complete (${accuracyPct}% acc): +${coinsEarned} VC & +${xpEarned} XP!`, 4000);
    } catch (err) {
      showStatusToast(err instanceof Error ? err.message : 'Drill reward unavailable', 3200);
    } finally {
      vcActionPendingRef.current = false;
    }
  };

  const handleUnlockSkin = async (skinId: string) => {
    if (vcActionPendingRef.current) return;
    vcActionPendingRef.current = true;
    try {
      const updated = await unlockSkinInFirestore(profileRef.current, skinId);
      profileRef.current = updated;
      setProfile(updated);
      showStatusToast('Weapon finish unlocked and added to your Arsenal.', 3000);
    } catch (err) {
      showStatusToast(err instanceof Error ? err.message : 'Unable to unlock weapon finish', 3500);
    } finally {
      vcActionPendingRef.current = false;
    }
  };

  const handleEquipSkin = async (weaponId: WeaponId, skinId: string) => {
    const cur = profileRef.current;
    const nextEquipped = { ...cur.equippedSkins, [weaponId]: skinId };
    setProfile((prev) => ({ ...prev, equippedSkins: nextEquipped }));
    try {
      const updated = await updatePlayerProfileInFirestore(cur, { equippedSkins: nextEquipped });
      profileRef.current = updated;
      setProfile(updated);
      const token = await auth.currentUser?.getIdToken().catch(() => undefined);
      multiplayerClient.send({ type: 'auth', ...buildAuthPayload(updated, token) });
    } catch {
      // Keep local skin selection active
    }
  };

  const enrichedFriendsRef = useRef(enrichedFriends);
  enrichedFriendsRef.current = enrichedFriends;

  const ensurePartyReadyId = useCallback(async (): Promise<string> => {
    if (partyRef.current?.partyId) return partyRef.current.partyId;
    const cur = profileRef.current;
    multiplayerClient.createParty(selectedMode, selectedMap, cur.equippedAgent);
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => window.setTimeout(r, 45));
      if (partyRef.current?.partyId) return partyRef.current.partyId;
    }
    return `pty_${cur.playerCode || Date.now()}`;
  }, [selectedMode, selectedMap]);

  const isDirectlyConnectableOrigin = (origin?: string | null): boolean => {
    if (!origin || typeof window === 'undefined') return true;
    try {
      const targetUrl = new URL(origin);
      if (targetUrl.origin === window.location.origin) return true;
      // Shared app origins (ais-pre-*) are public; another user's private preview (ais-dev-*) is not cross-reachable
      return !targetUrl.hostname.startsWith('ais-dev-');
    } catch {
      return false;
    }
  };

  const handleToggleSharedServer = useCallback(async () => {
    if (!sharedServerUrl) return;
    const nextTarget = usingSharedServer ? null : sharedServerUrl;
    showStatusToast(
      nextTarget ? 'Switching to Shared Multiplayer Server...' : 'Switching back to Preview Server...',
      2500
    );
    const ok = await multiplayerClient.switchServerOrigin(nextTarget);
    if (!ok) {
      showStatusToast('Shared server is unreachable right now. Staying on current server.', 4000);
    } else {
      showStatusToast(
        nextTarget ? 'Connected to Shared Multiplayer Server!' : 'Connected to Preview Server.',
        3000
      );
    }
  }, [sharedServerUrl, usingSharedServer, showStatusToast]);

  const sendUnifiedInvite = useCallback(
    async (target: { targetName: string; targetCode?: string; targetUid?: string; targetServerOrigin?: string }) => {
      const curProfile = profileRef.current;
      const activeMatch = matchStateRef.current;
      const existingFriends = enrichedFriendsRef.current;

      let resolvedCode = target.targetCode || normalizePlayerCode(target.targetName) || undefined;
      const matchedFriend = existingFriends.find(
        (f) =>
          (resolvedCode && f.playerCode === resolvedCode) ||
          (target.targetUid && f.friendUid === target.targetUid) ||
          f.username.toLowerCase() === target.targetName.trim().toLowerCase()
      );
      if (!resolvedCode && matchedFriend?.playerCode) {
        resolvedCode = matchedFriend.playerCode;
      }
      let resolvedUid =
        target.targetUid && !target.targetUid.startsWith('fr_') && !target.targetUid.startsWith('plr_')
          ? target.targetUid
          : matchedFriend?.friendUid &&
              !matchedFriend.friendUid.startsWith('fr_') &&
              !matchedFriend.friendUid.startsWith('plr_')
            ? matchedFriend.friendUid
            : undefined;
      let displayName = matchedFriend?.username || target.targetName.trim();
      let targetOrigin = target.targetServerOrigin || matchedFriend?.serverOrigin;

      if (resolvedCode && isSignedIn && (!resolvedUid || !targetOrigin)) {
        const fsCard = await lookupPlayerByCodeInFirestore(resolvedCode);
        if (fsCard) {
          resolvedUid = resolvedUid || fsCard.uid;
          if (normalizePlayerCode(displayName) === resolvedCode || !matchedFriend) {
            displayName = fsCard.username || displayName;
          }
          if (fsCard.online && fsCard.serverOrigin) {
            targetOrigin = targetOrigin || fsCard.serverOrigin;
          }
        }
      }

      // If we are in Lobby and friend is online on a reachable different server (e.g. Shared Server), switch there automatically
      if (
        !activeMatch &&
        targetOrigin &&
        targetOrigin !== multiplayerClient.getHttpOrigin() &&
        isDirectlyConnectableOrigin(targetOrigin)
      ) {
        showStatusToast(`Connecting to ${displayName}'s server...`, 2500);
        await multiplayerClient.switchServerOrigin(targetOrigin);
      }

      const partyId = await ensurePartyReadyId();
      let cloudInviteId: string | null = null;
      if (isSignedIn && curProfile.uid !== 'guest_local' && resolvedUid && resolvedCode) {
        cloudInviteId = await sendLobbyInviteInFirestore({
          fromUid: curProfile.uid,
          fromName: curProfile.username,
          fromCode: curProfile.playerCode,
          targetUid: resolvedUid,
          targetCode: resolvedCode,
          partyId,
          mode: activeMatch?.mode ?? selectedMode,
          mapId: activeMatch?.mapId ?? selectedMap,
          roomId: activeMatch?.roomId,
          roomName: activeMatch?.roomName,
          roomInviteCode: activeMatch?.inviteCode,
          serverOrigin: multiplayerClient.getHttpOrigin(),
        });
      }

      multiplayerClient.inviteToParty(displayName, resolvedCode, resolvedUid, Boolean(cloudInviteId));
    },
    [ensurePartyReadyId, isSignedIn, selectedMode, selectedMap, showStatusToast]
  );

  const handleJoinTargetRoom = useCallback(
    async (roomId: string, serverOrigin?: string) => {
      const curProfile = profileRef.current;
      if (serverOrigin && serverOrigin !== multiplayerClient.getHttpOrigin()) {
        if (!isDirectlyConnectableOrigin(serverOrigin)) {
          showStatusToast(
            'Your friend is in a private preview tab. Ask them to click "Switch Shared" or send their shared invite link.',
            5500
          );
          return;
        }
        showStatusToast('Connecting to friend\'s server...', 2500);
        const switched = await multiplayerClient.switchServerOrigin(serverOrigin);
        if (!switched) {
          showStatusToast('Could not connect to friend\'s game server.', 4000);
          return;
        }
      }
      multiplayerClient.joinRoom({
        roomId,
        agentId: curProfile.equippedAgent,
        skinId: curProfile.equippedSkins.vanguard_ar || 'standard_matte',
        botDifficulty: selectedBotDifficulty,
      });
    },
    [selectedBotDifficulty, showStatusToast]
  );

  const handleJoinInviteCodeOrFriend = useCallback(
    async (rawInput: string) => {
      const trimmed = rawInput.trim();
      if (!trimmed) return;
      const curProfile = profileRef.current;
      const skinId = curProfile.equippedSkins.vanguard_ar || 'standard_matte';

      const maybeCode = normalizePlayerCode(trimmed);
      if (maybeCode) {
        const localFriend = enrichedFriendsRef.current.find((f) => f.playerCode === maybeCode);
        if (localFriend?.online && localFriend.inRoom && localFriend.joinable && localFriend.roomId) {
          await handleJoinTargetRoom(localFriend.roomId, localFriend.serverOrigin);
          return;
        }
        if (isSignedIn) {
          const fsCard = await lookupPlayerByCodeInFirestore(maybeCode);
          if (fsCard?.online && fsCard.inRoom && fsCard.joinable && fsCard.roomId) {
            await handleJoinTargetRoom(fsCard.roomId, fsCard.serverOrigin);
            return;
          }
          if (fsCard) {
            // If we don't have an active match yet, create our pre-match WAITING lobby first!
            if (!matchStateRef.current) {
              const effectiveMode = selectedMode === 'practice' ? 'custom' : selectedMode;
              multiplayerClient.createRoom({
                roomName: `${curProfile.username}'s ${getModeDisplayName(effectiveMode)} Lobby`,
                mode: effectiveMode,
                mapId: selectedMap,
                isPrivate: true,
                agentId: curProfile.equippedAgent,
                skinId,
                botFill: effectiveMode === 'ai_tdm' ? true : botFill,
                botDifficulty: selectedBotDifficulty,
              });
              // Wait briefly for room join, then send unified invite
              window.setTimeout(() => {
                void sendUnifiedInvite({
                  targetName: fsCard.username,
                  targetCode: fsCard.playerCode,
                  targetUid: fsCard.uid,
                  targetServerOrigin: fsCard.serverOrigin,
                });
              }, 400);
              return;
            }
            await sendUnifiedInvite({
              targetName: fsCard.username,
              targetCode: fsCard.playerCode,
              targetUid: fsCard.uid,
              targetServerOrigin: fsCard.serverOrigin,
            });
            return;
          }
        }
        if (!matchStateRef.current) {
          const effectiveMode = selectedMode === 'practice' ? 'custom' : selectedMode;
          multiplayerClient.createRoom({
            roomName: `${curProfile.username}'s ${getModeDisplayName(effectiveMode)} Lobby`,
            mode: effectiveMode,
            mapId: selectedMap,
            isPrivate: true,
            agentId: curProfile.equippedAgent,
            skinId,
            botFill: effectiveMode === 'ai_tdm' ? true : botFill,
            botDifficulty: selectedBotDifficulty,
          });
          window.setTimeout(() => {
            void sendUnifiedInvite({ targetName: maybeCode, targetCode: maybeCode });
          }, 400);
          return;
        }
        await sendUnifiedInvite({ targetName: maybeCode, targetCode: maybeCode });
        return;
      }

      const byName = enrichedFriendsRef.current.find(
        (f) => f.username.toLowerCase() === trimmed.toLowerCase()
      );
      if (byName) {
        if (byName.online && byName.inRoom && byName.joinable && byName.roomId) {
          await handleJoinTargetRoom(byName.roomId, byName.serverOrigin);
          return;
        }
        if (byName.playerCode || byName.online) {
          await sendUnifiedInvite({
            targetName: byName.username,
            targetCode: byName.playerCode,
            targetUid: byName.friendUid,
            targetServerOrigin: byName.serverOrigin,
          });
          return;
        }
      }

      // Check if room invite code belongs to the companion Shared Server when currently on Preview Server
      if (sharedServerAvailable && sharedServerUrl && !multiplayerClient.isRemoteServer()) {
        const cleanRoomCode = trimmed.replace(/[^A-Z0-9_-]/gi, '').toUpperCase();
        const foundLocally = rooms.some(
          (r) => r.roomId.toUpperCase() === cleanRoomCode || (r.inviteCode || '').toUpperCase() === cleanRoomCode
        );
        if (!foundLocally) {
          try {
            const resp = await fetch(`${sharedServerUrl}/api/rooms`);
            if (resp.ok) {
              const payload = (await resp.json()) as { rooms?: RoomSummary[] };
              const remoteHit = (payload.rooms || []).find(
                (r) =>
                  r.roomId.toUpperCase() === cleanRoomCode ||
                  (r.inviteCode || '').toUpperCase() === cleanRoomCode
              );
              if (remoteHit) {
                showStatusToast('Found room on Shared Multiplayer Server — connecting...', 2500);
                await multiplayerClient.switchServerOrigin(sharedServerUrl);
              }
            }
          } catch {
            // Fall through to local join
          }
        }
      }

      multiplayerClient.joinRoom({
        inviteCode: trimmed,
        agentId: curProfile.equippedAgent,
        skinId,
        botDifficulty: selectedBotDifficulty,
      });
    },
    [
      handleJoinTargetRoom,
      isSignedIn,
      rooms,
      selectedBotDifficulty,
      sendUnifiedInvite,
      sharedServerAvailable,
      sharedServerUrl,
      showStatusToast,
    ]
  );

  const handleAcceptPartyInvite = useCallback(async () => {
    const inv = partyInviteRef.current;
    if (!inv) return;
    setPartyInvite(null);
    if (inv.cloudInviteId) {
      handledCloudInviteIdsRef.current.add(inv.cloudInviteId);
      respondLobbyInviteInFirestore(inv.cloudInviteId, 'accepted').catch(() => {});
    }
    const curProfile = profileRef.current;
    if (inv.serverOrigin && inv.serverOrigin !== multiplayerClient.getHttpOrigin()) {
      if (!isDirectlyConnectableOrigin(inv.serverOrigin)) {
        showStatusToast(
          `${inv.fromName} hosted on a private preview tab. Ask them to click "Switch Shared" in the Lobby header or open the shared link.`,
          6000
        );
        return;
      }
      showStatusToast(`Connecting to ${inv.fromName}'s server...`, 2500);
      const switched = await multiplayerClient.switchServerOrigin(inv.serverOrigin);
      if (!switched) {
        showStatusToast(`Could not reach ${inv.fromName}'s game server. Please try again.`, 4500);
        return;
      }
    }
    multiplayerClient.respondPartyInvite(
      inv.partyId,
      true,
      curProfile.equippedAgent,
      curProfile.equippedSkins.vanguard_ar || 'standard_matte',
      inv.roomId,
      inv.roomInviteCode
    );
  }, [showStatusToast]);

  const handleDeclinePartyInvite = useCallback(() => {
    const inv = partyInviteRef.current;
    if (!inv) return;
    setPartyInvite(null);
    if (inv.cloudInviteId) {
      handledCloudInviteIdsRef.current.add(inv.cloudInviteId);
      respondLobbyInviteInFirestore(inv.cloudInviteId, 'declined').catch(() => {});
    }
    multiplayerClient.respondPartyInvite(inv.partyId, false, profileRef.current.equippedAgent);
  }, []);

  const handleInvitePlayerByCode = (card: PublicOperativeCard) => {
    void sendUnifiedInvite({
      targetName: card.username,
      targetCode: card.playerCode,
      targetUid: card.uid,
      targetServerOrigin: card.serverOrigin,
    });
  };

  const handleAddFriendFromCard = async (card: PublicOperativeCard) => {
    const added = await addFriendRecord(
      profile.uid,
      card.username,
      card.playerCode,
      card.uid
    );
    setFriends((prev) => [added, ...prev.filter((f) => f.friendUid !== added.friendUid)]);
    multiplayerClient.notifyFriendAdded({
      targetCode: card.playerCode,
      targetUid: card.uid,
      targetName: card.username,
    });
    showStatusToast(`${card.username} added to your Friends.`, 3000);
  };

  const handlePlayMatchmaking = () => {
    const equippedSkin = profile.equippedSkins.vanguard_ar || 'standard_matte';
    const effectiveBotFill = selectedMode === 'ai_tdm' ? true : selectedMode === 'practice' ? false : botFill;

    if (party && party.members.length > 1 && selectedMode !== 'practice') {
      if (party.leaderId !== myId) {
        showStatusToast(
          'Wait for the group host to start the match, or click Leave to play solo.',
          4000
        );
        return;
      }
      if (selectedMode === 'custom') {
        multiplayerClient.createRoom({
          roomName: `${profile.username}'s Custom Lobby`,
          mode: 'custom',
          mapId: selectedMap,
          isPrivate: true,
          agentId: profile.equippedAgent,
          skinId: equippedSkin,
          botFill: effectiveBotFill,
          botDifficulty: selectedBotDifficulty,
        });
      } else {
        multiplayerClient.queueParty(effectiveBotFill, selectedBotDifficulty, selectedMode, selectedMap);
      }
      return;
    }

    if (selectedMode === 'custom') {
      multiplayerClient.createRoom({
        roomName: `${profile.username}'s Custom Lobby`,
        mode: 'custom',
        mapId: selectedMap,
        isPrivate: true,
        agentId: profile.equippedAgent,
        skinId: equippedSkin,
        botFill: effectiveBotFill,
        botDifficulty: selectedBotDifficulty,
      });
    } else {
      multiplayerClient.joinRoom({
        mode: selectedMode,
        mapId: selectedMap,
        agentId: profile.equippedAgent,
        skinId: equippedSkin,
        botFill: effectiveBotFill,
        botDifficulty: selectedBotDifficulty,
      });
    }
  };

  const handleLeaveMatch = () => {
    soundEngine.playUiClick();
    soundEngine.stopCombatMusic();
    soundEngine.startMenuAmbience();

    const leavingState = matchStateRef.current;
    const leavingMe = leavingState?.players.find((p) => p.id === myIdRef.current);
    if (leavingState?.mode === 'practice' && leavingMe && (leavingMe.kills > 0 || leavingMe.damageDealt >= 120)) {
      recordPracticeSessionReward(profileRef.current, leavingMe.kills, leavingMe.headshots, leavingMe.damageDealt)
        .then((res) => {
          if (res) {
            profileRef.current = res.updatedProfile;
            setProfile(res.updatedProfile);
            showStatusToast(
              `Iron Sight Range complete: +${res.coinsEarned} VC & +${res.xpEarned} XP earned!`,
              4500
            );
          }
        })
        .catch(() => {});
    }

    activeRoomRef.current = null;
    seenKillFeedIdsRef.current.clear();
    controllerRef.current?.exitPointerLock();
    voiceChatManager.dispose();
    multiplayerClient.leaveRoom();
    setMatchState(null);
    setLastMatchReward(null);
    setRoundBanner(null);
    setSpectatingPlayer(null);
    setPaused(false);
    setBuyOpen(false);
    setScoreboardOpen(false);
    setChatOpen(false);
    setReportOpen(false);
    setPingWheelOpen(false);
    setHudCustomizerOpen(false);
    setHitFlash(null);
    setDamageFlashUntil(0);
    setScreen('lobby');
    multiplayerClient.requestRoomList();
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (trimmed === '/ff' || trimmed === '/surrender') {
      multiplayerClient.surrenderVote('start');
      setChatInput('');
    } else if (trimmed) {
      multiplayerClient.sendChat(chatChannel, trimmed);
      setChatInput('');
    }
    setChatOpen(false);
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget.trim()) return;
    try {
      await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetName: reportTarget, reason: reportReason, details: reportDetails }),
      });
      await submitReportToFirestore(profile.uid, reportTarget, reportReason, reportDetails);
      setStatusMessage('Report submitted for moderation review.');
    } catch {
      setStatusMessage('Failed to submit report.');
    }
    setReportOpen(false);
    setReportDetails('');
  };

  if (screen === 'lobby') {
    return (
      <>
        <OfflineIndicator />
        <LobbyView
          profile={profile}
          isSignedIn={isSignedIn}
          wsConnected={wsConnected}
          pingMs={pingMs}
          myPlayerId={myId}
          activeTab={lobbyTab}
          onTabChange={setLobbyTab}
          selectedMode={selectedMode}
          onSelectMode={setSelectedMode}
          selectedMap={selectedMap}
          onSelectMap={setSelectedMap}
          botFill={botFill}
          onToggleBotFill={setBotFill}
          selectedBotDifficulty={selectedBotDifficulty}
          onSelectBotDifficulty={setSelectedBotDifficulty}
          rooms={rooms}
          onRefreshRooms={() => multiplayerClient.requestRoomList()}
          onPlayMatchmaking={handlePlayMatchmaking}
          onJoinRoomId={handleJoinTargetRoom}
          onCreateCustomRoom={(name, isPrivate, botDiff) =>
            multiplayerClient.createRoom({
              roomName: name,
              mode: selectedMode === 'practice' ? 'custom' : selectedMode,
              mapId: selectedMap,
              isPrivate,
              agentId: profile.equippedAgent,
              skinId: profile.equippedSkins.vanguard_ar || 'standard_matte',
              botFill: selectedMode === 'ai_tdm' ? true : botFill,
              botDifficulty: botDiff || selectedBotDifficulty,
            })
          }
          onJoinInviteCode={handleJoinInviteCodeOrFriend}
          shareOrigin={shareOrigin}
          sharedServerAvailable={sharedServerAvailable}
          usingSharedServer={usingSharedServer}
          onToggleSharedServer={handleToggleSharedServer}
          onSignInGoogle={handleSignInGoogle}
          onSignOut={handleSignOut}
          onUpdateUsername={handleUpdateUsername}
          onSaveProfile={handleSaveProfile}
          onSelectAgent={handleSelectAgent}
          onUnlockAgent={handleUnlockAgent}
          onUnlockWeapon={handleUnlockWeapon}
          onUnlockSkin={handleUnlockSkin}
          onEquipSkin={handleEquipSkin}
          onClaimDailyCheckIn={handleClaimDailyCheckIn}
          onClaimDailyMission={handleClaimDailyMission}
          onCompleteReflexDrill={handleCompleteReflexDrill}
          leaderboard={leaderboard}
          matchHistory={matchHistory}
          friends={enrichedFriends}
          notifications={notifications}
          onAddFriend={async (name, playerCode) => {
            const parsedCode = normalizePlayerCode(playerCode || name) ?? undefined;
            let resolvedName = parsedCode && normalizePlayerCode(name) === parsedCode ? parsedCode : name;
            let resolvedUid: string | undefined;
            if (parsedCode && isSignedIn) {
              const fsCard = await lookupPlayerByCodeInFirestore(parsedCode);
              if (fsCard) {
                resolvedName = fsCard.username;
                resolvedUid = fsCard.uid;
              }
            }
            const added = await addFriendRecord(profile.uid, resolvedName, parsedCode, resolvedUid);
            setFriends((prev) => [added, ...prev.filter((f) => f.friendUid !== added.friendUid)]);
            multiplayerClient.notifyFriendAdded({
              targetCode: added.playerCode,
              targetUid: resolvedUid,
              targetName: added.username,
            });
            if (parsedCode) {
              void handleLookupPlayerCode(parsedCode);
            }
          }}
          onMarkNotifRead={async (id) => {
            setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
            await markNotificationRead(profile.uid, id).catch(() => {});
          }}
          lookupState={lookupState}
          initialLookupCode={initialLookupCode}
          onLookupPlayerCode={handleLookupPlayerCode}
          onInvitePlayerByCode={handleInvitePlayerByCode}
          onInviteFriend={(fr) =>
            void sendUnifiedInvite({
              targetName: fr.username,
              targetCode: fr.playerCode,
              targetUid: fr.friendUid,
              targetServerOrigin: fr.serverOrigin,
            })
          }
          onInviteInputTarget={(rawInput) =>
            void sendUnifiedInvite({
              targetName: rawInput,
              targetCode: normalizePlayerCode(rawInput) ?? undefined,
            })
          }
          onAddFriendFromCard={handleAddFriendFromCard}
          party={party}
          partyInvite={partyInvite}
          partyChat={partyChat}
          onAcceptPartyInvite={handleAcceptPartyInvite}
          onDeclinePartyInvite={handleDeclinePartyInvite}
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          statusMessage={statusMessage}
        />
      </>
    );
  }

  const me = matchState?.players.find((p) => p.id === myId);
  const canBuyNow = Boolean(
    matchState &&
      (matchState.phase === 'BUY' ||
        matchState.phase === 'WAITING' ||
        matchState.mode === 'practice' ||
        matchState.mode === 'deathmatch' ||
        matchState.mode === 'tdm' ||
        matchState.mode === 'ai_tdm' ||
        matchState.mode === 'custom')
  );
  const showMobileHud = isTouchDevice || forceTouchHud;

  return (
    <div className="relative w-full h-full bg-[#0B0E14] overflow-hidden">
      <OfflineIndicator />

      {/* Global In-Game Party/Match Invite & Toast Overlay */}
      {(partyInvite || statusMessage) && (
        <div className="fixed top-3 inset-x-4 z-50 mx-auto max-w-xl space-y-2 pointer-events-auto">
          {statusMessage && (
            <div className="px-4 py-2 rounded-lg bg-[#0F141D]/95 border border-[#00D1B2]/50 text-xs text-slate-100 shadow-2xl">
              {statusMessage}
            </div>
          )}
          {partyInvite && (
            <div className="px-4 py-2.5 rounded-lg bg-[#141F2D]/95 border border-[#00D1B2] flex flex-wrap items-center justify-between gap-3 text-xs shadow-2xl">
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
                  onClick={handleAcceptPartyInvite}
                  className="px-3 py-1 rounded bg-[#00D1B2] hover:bg-[#00BFA3] text-[#0B0E14] font-bold cursor-pointer"
                >
                  {partyInvite.roomId ? 'Join Match' : 'Join'}
                </button>
                <button
                  type="button"
                  onClick={handleDeclinePartyInvite}
                  className="px-3 py-1 rounded bg-[#1B2332] hover:bg-[#273247] text-slate-300 font-semibold cursor-pointer"
                >
                  Decline
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Isolated 3D WebGL Viewport */}
      <div
        ref={canvasMountRef}
        onClick={() => {
          if (!uiBlockedRef.current && !isTouchDevice) {
            controllerRef.current?.requestPointerLock();
          }
        }}
        className="absolute inset-0 w-full h-full"
      />

      {/* Competitive Low-Occlusion HUD */}
      {matchState?.phase !== 'DRAFT' && (
        <GameHUD
          matchState={matchState}
          myId={myId}
          settings={settings}
          pingMs={pingMs}
          spreadRad={hudPose.spread}
          ads={hudPose.ads}
          playerPos={{ x: hudPose.x, y: hudPose.y, z: hudPose.z, yaw: hudPose.yaw }}
          activeSlot={hudPose.slot}
          spectatingPlayer={spectatingPlayer}
          hitFlash={hitFlash}
          damageFlashUntil={damageFlashUntil}
          roundBanner={roundBanner}
          voiceSpeaking={voiceStatus.speaking}
          showScoreboard={scoreboardOpen}
          chatMessages={chatMessages}
          chatOpen={chatOpen}
          chatInput={chatInput}
          chatChannel={chatChannel}
          onChatInputChange={setChatInput}
          onChatChannelChange={setChatChannel}
          onSendChat={handleSendChat}
          onCloseChat={() => setChatOpen(false)}
          onClickCanvasToLock={() => controllerRef.current?.requestPointerLock()}
          pointerLocked={pointerLocked}
          isTouchDevice={showMobileHud}
          pingWheelOpen={pingWheelOpen}
          onSendRadialPing={(kind) => {
            setPingWheelOpen(false);
            multiplayerClient.sendPing(kind, hudPose.x, hudPose.y + 1, hudPose.z);
            if (!showMobileHud) controllerRef.current?.requestPointerLock();
          }}
          onClosePingWheel={() => {
            setPingWheelOpen(false);
            if (!showMobileHud) controllerRef.current?.requestPointerLock();
          }}
          onSelectWeaponSlot={(slot) => controllerRef.current?.switchWeaponSlot(slot)}
          onUseAbility={(slot) => controllerRef.current?.castAbility(slot)}
          onDropWeapon={() => controllerRef.current?.triggerDropWeapon()}
          onOpenBuyMenu={() => setBuyOpen(true)}
          onOpenPingWheel={() => setPingWheelOpen(true)}
          onToggleScoreboard={() => setScoreboardOpen((v) => !v)}
          onCloseScoreboard={() => setScoreboardOpen(false)}
          onLeaveMatch={handleLeaveMatch}
          onTogglePause={() => setPaused(true)}
          registerHudMotion={(fn) => {
            hudMotionRef.current = fn;
            return () => {
              if (hudMotionRef.current === fn) hudMotionRef.current = null;
            };
          }}
        />
      )}

      {/* Android Mobile Touch Controls */}
      {showMobileHud &&
        !paused &&
        !buyOpen &&
        matchState?.phase !== 'WAITING' &&
        matchState?.phase !== 'DRAFT' &&
        matchState?.phase !== 'MATCH_END' && (
          <MobileControls
            controller={controllerRef.current}
            player={me}
            matchState={matchState}
            settings={settings}
            customizingHud={hudCustomizerOpen}
            onCloseHudCustomizer={() => setHudCustomizerOpen(false)}
            onUpdateSettings={handleUpdateSettings}
          />
        )}

      {/* Non-blocking Portrait Orientation Prompt on Mobile */}
      {isPortraitMobile && !portraitDismissed && (
        <div className="fixed inset-x-4 top-20 z-50 mx-auto max-w-sm rounded-lg bg-[#0F141D] border border-[#00D1B2]/60 p-3 text-xs text-white flex items-center justify-between gap-3 shadow-2xl">
          <div className="flex items-center gap-2">
            <RotateCw className="w-4 h-4 text-[#00D1B2] shrink-0" />
            <span>Rotate device to landscape for wider tactical FOV and optimal touch layout.</span>
          </div>
          <button
            type="button"
            onClick={() => setPortraitDismissed(true)}
            className="px-2 py-1 rounded bg-[#1B2332] text-[#00D1B2] font-bold shrink-0"
          >
            OK
          </button>
        </div>
      )}

      {/* Buy Menu Modal */}
      <BuyMenuModal
        open={buyOpen}
        player={me}
        matchState={matchState}
        canBuyNow={canBuyNow}
        unlockedWeapons={profile.unlockedWeapons ?? [...STARTER_WEAPON_IDS]}
        onClose={() => {
          setBuyOpen(false);
          if (!showMobileHud) controllerRef.current?.requestPointerLock();
        }}
      />

      {/* Competitive Agent Draft Phase */}
      {matchState?.phase === 'DRAFT' && (
        <AgentDraftOverlay
          matchState={matchState}
          myId={myId}
          unlockedAgents={profile.unlockedAgents}
          valenceCoins={profile.credits}
          onUnlockAgent={handleUnlockAgent}
          onSelectAgent={handleSelectAgent}
          onLeaveMatch={handleLeaveMatch}
        />
      )}

      {/* Pre-Match Waiting / Agent & Team Select Room Overlay */}
      {matchState?.phase === 'WAITING' && (() => {
        const isHost = matchState.hostId === myId;
        return (
          <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/75 p-4">
            <div className="w-full max-w-3xl bg-[#0F141D] border border-white/15 rounded-lg p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                <div>
                  <h2 className="font-display text-2xl font-bold text-white">{matchState.roomName}</h2>
                  <p className="text-xs text-slate-400 flex flex-wrap items-center gap-2 mt-0.5">
                    <span>
                      {MAPS[matchState.mapId]?.name} · {getModeDisplayName(matchState.mode)} · Room Code:{' '}
                      <span className="font-mono-tabular font-bold text-[#00D1B2]">{matchState.inviteCode}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(matchState.inviteCode).catch(() => {});
                        setCopiedCode(true);
                        window.setTimeout(() => setCopiedCode(false), 1800);
                      }}
                      className="px-2 py-0.5 rounded bg-[#1B2332] hover:bg-[#273247] text-[10px] font-semibold text-white cursor-pointer"
                    >
                      {copiedCode ? 'Copied!' : 'Copy Code'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const inviteUrl = `${shareOrigin}/?join=${encodeURIComponent(matchState.inviteCode)}`;
                        navigator.clipboard?.writeText(inviteUrl).catch(() => {});
                        setCopiedLink(true);
                        window.setTimeout(() => setCopiedLink(false), 1800);
                      }}
                      className="px-2 py-0.5 rounded bg-[#1B2332] hover:bg-[#273247] text-[10px] font-semibold text-[#00D1B2] cursor-pointer"
                    >
                      {copiedLink ? 'Link Copied!' : 'Copy Link'}
                    </button>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleLeaveMatch}
                  className="px-3 py-1.5 rounded bg-[#1B2332] hover:bg-[#273247] text-xs font-semibold text-white cursor-pointer"
                >
                  Leave Lobby
                </button>
              </div>

              {isHost && (
                <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded bg-[#141A26] border border-white/10 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-300 font-semibold">Bot Fill:</span>
                    <button
                      type="button"
                      onClick={() => multiplayerClient.updateRoomBots(!matchState.botFill, matchState.botDifficulty)}
                      className={`px-2.5 py-1 rounded font-bold border ${
                        matchState.botFill
                          ? 'bg-[#00D1B2]/20 border-[#00D1B2] text-[#00D1B2]'
                          : 'bg-[#0D121B] border-white/15 text-slate-300'
                      }`}
                    >
                      {matchState.botFill ? 'ON' : 'OFF (Humans Only)'}
                    </button>
                  </div>
                  {matchState.botFill && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-300 font-semibold">Bot Difficulty:</span>
                      {(['easy', 'medium', 'hard'] as BotDifficulty[]).map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => multiplayerClient.updateRoomBots(matchState.botFill, d)}
                          className={`px-2 py-1 rounded text-[10px] font-bold uppercase border ${
                            matchState.botDifficulty === d
                              ? 'bg-[#00D1B2]/20 border-[#00D1B2] text-[#00D1B2]'
                              : 'bg-[#0D121B] border-white/10 text-slate-400 hover:text-white'
                          }`}
                        >
                          {d}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(['ATTACKER', 'DEFENDER'] as TeamId[]).map((team) => {
                  const members = matchState.players.filter((p) => p.team === team);
                  return (
                    <div key={team} className="bg-[#141A26] border border-white/10 rounded p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className={`text-xs font-bold ${team === 'ATTACKER' ? 'text-[#FF3B4E]' : 'text-[#00D1B2]'}`}>
                          {team}S ({members.length}/5)
                        </span>
                        <button
                          type="button"
                          onClick={() => multiplayerClient.switchTeam(team)}
                          className="px-2.5 py-1 rounded bg-[#1E2738] hover:bg-[#2B374E] text-[11px] font-semibold text-white cursor-pointer"
                        >
                          Join Side
                        </button>
                      </div>
                      {members.length === 0 ? (
                        <div className="text-xs text-slate-500">Waiting for players...</div>
                      ) : (
                        members.map((m) => (
                          <div key={m.id} className="flex items-center justify-between text-xs bg-[#0D121B] px-2.5 py-1.5 rounded">
                            <span className="text-white font-semibold flex items-center gap-1.5">
                              <span>{m.name}</span>
                              {m.id === myId && <span className="text-[10px] text-[#00D1B2]">(You)</span>}
                              {m.id === matchState.hostId && <span className="text-[10px] text-amber-400">(Host)</span>}
                              {m.isBot && <span className="px-1 rounded bg-slate-700/80 text-[9px] text-slate-300">BOT</span>}
                            </span>
                            <span className="text-slate-400">{AGENTS.find((a) => a.id === m.agentId)?.name}</span>
                          </div>
                        ))
                      )}
                    </div>
                  );
                })}
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Select Match Agent</span>
                  <span className="text-xs font-mono-tabular font-bold text-amber-400">{profile.credits} VC</span>
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                  {AGENTS.map((ag) => {
                    const isUnlocked =
                      matchState.mode === 'practice' ||
                      STARTER_AGENT_IDS.includes(ag.id) ||
                      (profile.unlockedAgents ?? []).includes(ag.id);
                    const unlockCost = ag.unlockCostCoins ?? 0;
                    return (
                      <button
                        key={ag.id}
                        type="button"
                        onClick={() => {
                          if (isUnlocked) {
                            multiplayerClient.selectAgent(ag.id);
                            handleSelectAgent(ag.id);
                          } else if (profile.credits >= unlockCost) {
                            handleUnlockAgent(ag.id).then(() => multiplayerClient.selectAgent(ag.id));
                          } else {
                            showStatusToast(`${ag.name} requires ${unlockCost} VC to unlock in Agents / Store.`, 3000);
                          }
                        }}
                        className={`p-2 rounded border text-center text-xs font-bold cursor-pointer ${
                          me?.agentId === ag.id
                            ? 'bg-[#00D1B2] text-[#0B0E14] border-[#00D1B2]'
                            : isUnlocked
                              ? 'bg-[#141A26] text-white border-white/10 hover:border-white/30'
                              : 'bg-[#10141E] text-slate-400 border-amber-500/30 hover:border-amber-400'
                        }`}
                      >
                        <div>{ag.name}</div>
                        {!isUnlocked && (
                          <div className="text-[9px] font-mono-tabular text-amber-400 mt-0.5">
                            {unlockCost} VC
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
                {(() => {
                  const chosen = AGENTS.find((a) => a.id === (me?.agentId || profile.equippedAgent)) ?? AGENTS[0];
                  return (
                    <div className="mt-2 px-3 py-2 rounded bg-[#0D121B] border border-white/10 text-[11px] flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-[#00D1B2]">{chosen.name} Passive — {chosen.passive.name}:</span>{' '}
                        <span className="text-slate-300">{chosen.passive.description}</span>
                      </div>
                      <span className="text-slate-400 font-mono-tabular">
                        {chosen.abilities.map((ab) => `[${ab.slot}] ${ab.name}`).join(' · ')}
                      </span>
                    </div>
                  );
                })()}
              </div>

              {/* Invite Friend directly from Waiting Lobby */}
              <div className="bg-[#141A26] border border-white/10 rounded p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-300 uppercase tracking-wider text-[11px]">
                    Invite Friends into This Lobby
                  </span>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const raw = waitingInviteInput.trim();
                      if (!raw) return;
                      void sendUnifiedInvite({
                        targetName: raw,
                        targetCode: normalizePlayerCode(raw) ?? undefined,
                      });
                      setWaitingInviteInput('');
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      value={waitingInviteInput}
                      onChange={(e) => setWaitingInviteInput(e.target.value)}
                      placeholder="Friend's VAL-XXXXXX or Name"
                      maxLength={64}
                      className="bg-[#0D121B] border border-white/15 rounded px-2.5 py-1 text-xs font-mono-tabular text-white w-52"
                    />
                    <button
                      type="submit"
                      className="px-2.5 py-1 rounded bg-[#00D1B2] text-[#0B0E14] font-bold cursor-pointer"
                    >
                      Send Invite
                    </button>
                  </form>
                </div>
                {enrichedFriends.some((f) => f.online && f.roomId !== matchState.roomId) && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/5">
                    <span className="text-[11px] text-slate-400 mr-1">Online Friends:</span>
                    {enrichedFriends
                      .filter((f) => f.online && f.roomId !== matchState.roomId)
                      .slice(0, 6)
                      .map((f) => (
                        <button
                          key={f.friendUid}
                          type="button"
                          onClick={() =>
                            void sendUnifiedInvite({
                              targetName: f.username,
                              targetCode: f.playerCode,
                              targetUid: f.friendUid,
                              targetServerOrigin: f.serverOrigin,
                            })
                          }
                          className="px-2 py-0.5 rounded bg-[#1E2738] hover:bg-[#00D1B2] hover:text-[#0B0E14] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          + Invite {f.username}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-white/10">
                <div className="text-xs text-slate-400 flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-[#00D1B2]" />
                  Share invite code <span className="font-mono-tabular text-white font-bold">{matchState.inviteCode}</span> with friends to join directly.
                </div>
                {isHost ? (
                  <button
                    type="button"
                    onClick={() => multiplayerClient.startMatch()}
                    className="px-5 py-2.5 rounded bg-[#FF3B4E] hover:bg-[#E63244] text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" /> Start Match
                  </button>
                ) : (
                  <span className="text-xs font-semibold text-amber-300">Waiting for host to launch match...</span>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Pause Modal (Esc) */}
      {paused && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm bg-[#0F141D] border border-white/15 rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h2 className="font-display text-xl font-bold text-white">Match Paused</h2>
              <button type="button" onClick={() => setPaused(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            {matchState && matchState.mode !== 'practice' && matchState.inviteCode && (
              <div className="p-2.5 rounded bg-[#141A26] border border-white/10 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">Room Invite Code</div>
                  <div className="font-mono-tabular font-bold text-[#00D1B2]">{matchState.inviteCode}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(matchState.inviteCode).catch(() => {});
                      setCopiedCode(true);
                      window.setTimeout(() => setCopiedCode(false), 1600);
                    }}
                    className="px-2 py-1 rounded bg-[#1B2332] hover:bg-[#273247] text-[11px] font-semibold text-white cursor-pointer"
                  >
                    {copiedCode ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const url = `${shareOrigin}/?join=${encodeURIComponent(matchState.inviteCode)}`;
                      navigator.clipboard?.writeText(url).catch(() => {});
                      setCopiedLink(true);
                      window.setTimeout(() => setCopiedLink(false), 1600);
                    }}
                    className="px-2 py-1 rounded bg-[#1B2332] hover:bg-[#273247] text-[11px] font-semibold text-[#00D1B2] cursor-pointer"
                  >
                    {copiedLink ? 'Link Copied' : 'Link'}
                  </button>
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setPaused(false);
                if (!showMobileHud) controllerRef.current?.requestPointerLock();
              }}
              className="w-full py-2.5 rounded bg-[#00D1B2] text-[#0B0E14] text-xs font-bold"
            >
              Resume Match
            </button>
            <button
              type="button"
              onClick={() => {
                setPaused(false);
                setBuyOpen(true);
              }}
              className="w-full py-2.5 rounded bg-[#18202E] border border-white/10 text-white text-xs font-semibold flex items-center justify-center gap-2"
            >
              <Shield className="w-4 h-4 text-[#00D1B2]" /> Open Armory (B)
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(settings.mobileLayout?.autoFire)}
              onClick={() => {
                soundEngine.playUiClick();
                handleUpdateSettings({
                  mobileLayout: {
                    ...(settings.mobileLayout ?? DEFAULT_MOBILE_LAYOUT),
                    autoFire: !settings.mobileLayout?.autoFire,
                  },
                });
              }}
              className={`w-full py-2.5 px-3 rounded border text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                settings.mobileLayout?.autoFire
                  ? 'bg-[#00D1B2]/15 border-[#00D1B2]/60 text-white'
                  : 'bg-[#18202E] border-white/10 text-white hover:border-white/25'
              }`}
            >
              <span className="flex items-center gap-2">
                <Crosshair className="w-4 h-4 text-[#00D1B2]" />
                <span>Auto-Fire (PC & Android)</span>
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold tracking-wider ${
                  settings.mobileLayout?.autoFire ? 'bg-[#00D1B2] text-[#0B0E14]' : 'bg-[#0E131C] text-slate-400 border border-white/10'
                }`}
              >
                {settings.mobileLayout?.autoFire ? 'ON' : 'OFF'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setForceTouchHud((v) => !v)}
              className="w-full py-2.5 rounded bg-[#18202E] border border-white/10 text-white text-xs font-semibold flex items-center justify-center gap-2"
            >
              <Smartphone className="w-4 h-4 text-[#00D1B2]" />
              {showMobileHud ? 'Hide Touch Controls' : 'Preview Touch Controls'}
            </button>
            {showMobileHud && (
              <button
                type="button"
                onClick={() => {
                  setPaused(false);
                  setHudCustomizerOpen(true);
                }}
                className="w-full py-2.5 rounded bg-[#18202E] border border-[#00D1B2]/40 text-[#00D1B2] text-xs font-semibold flex items-center justify-center gap-2"
              >
                Customize Touch HUD
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setPaused(false);
                setReportOpen(true);
              }}
              className="w-full py-2.5 rounded bg-[#18202E] border border-white/10 text-white text-xs font-semibold flex items-center justify-center gap-2"
            >
              <Flag className="w-4 h-4 text-amber-400" /> Report Player
            </button>
            <button
              type="button"
              onClick={handleLeaveMatch}
              className="w-full py-2.5 rounded bg-[#FF3B4E] text-white text-xs font-bold flex items-center justify-center gap-2"
            >
              <LogOut className="w-4 h-4" /> Leave Match
            </button>
          </div>
        </div>
      )}

      {/* Report Player Modal */}
      {reportOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4">
          <form onSubmit={handleSubmitReport} className="w-full max-w-md bg-[#0F141D] border border-white/15 rounded-lg p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-white">Report Player</h3>
              <button type="button" onClick={() => setReportOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              required
              value={reportTarget}
              onChange={(e) => setReportTarget(e.target.value)}
              placeholder="Player Name"
              className="w-full bg-[#0B0E14] border border-white/15 rounded px-3 py-2 text-white"
            />
            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value as typeof reportReason)}
              className="w-full bg-[#0B0E14] border border-white/15 rounded px-3 py-2 text-white"
            >
              <option value="cheating">Cheating / Aimbot / Speedhack</option>
              <option value="toxicity">Verbal Abuse / Harassment</option>
              <option value="griefing">Team Griefing / AFK</option>
              <option value="exploiting">Map or Bug Exploiting</option>
            </select>
            <textarea
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              rows={3}
              placeholder="Describe the incident..."
              className="w-full bg-[#0B0E14] border border-white/15 rounded px-3 py-2 text-white"
            />
            <button type="submit" className="w-full py-2.5 rounded bg-[#FF3B4E] text-white font-bold">
              Submit Report
            </button>
          </form>
        </div>
      )}

      {/* Match End Summary & MVP Celebration Modal */}
      {matchState?.phase === 'MATCH_END' && (
        <MatchEndModal
          matchState={matchState}
          myId={myId}
          lastMatchReward={lastMatchReward}
          onReturnToLobby={handleLeaveMatch}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ValenceGameShell />
    </ErrorBoundary>
  );
}
