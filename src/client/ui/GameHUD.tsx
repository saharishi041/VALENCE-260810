import React, { useState } from 'react';
import {
  ArrowDownToLine,
  Award,
  Flag,
  List,
  MapPin,
  PackageOpen,
  Settings,
  Shield,
  ShoppingBag,
  Skull,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AGENT_BY_ID } from '../../../shared/constants/agents.ts';
import { MAPS } from '../../../shared/constants/maps.ts';
import { getModeDisplayName } from '../../../shared/constants/progression.ts';
import { WEAPONS } from '../../../shared/constants/weapons.ts';
import type {
  AbilitySlot,
  BotDifficulty,
  ChatMessage,
  GameSettings,
  PlayerNetState,
  RoomMatchState,
  WeaponId,
} from '../../../shared/types/game.ts';
import { multiplayerClient, type RoundBannerPayload } from '../networking/MultiplayerClient.ts';
import { voiceChatManager } from '../voice/VoiceChatManager.ts';
import { WeaponSilhouette } from './WeaponSilhouette.tsx';

interface GameHUDProps {
  matchState: RoomMatchState | null;
  myId: string;
  settings: GameSettings;
  pingMs: number;
  spreadRad: number;
  ads: boolean;
  playerPos: { x: number; y: number; z: number; yaw: number };
  activeSlot: 1 | 2 | 3;
  spectatingPlayer: PlayerNetState | null;
  hitFlash: { headshot: boolean; until: number } | null;
  damageFlashUntil: number;
  roundBanner: RoundBannerPayload | null;
  voiceSpeaking: boolean;
  showScoreboard: boolean;
  chatMessages: ChatMessage[];
  chatOpen: boolean;
  chatInput: string;
  chatChannel: 'all' | 'team';
  onChatInputChange: (val: string) => void;
  onChatChannelChange: (ch: 'all' | 'team') => void;
  onSendChat: (e: React.FormEvent) => void;
  onCloseChat: () => void;
  onClickCanvasToLock: () => void;
  pointerLocked: boolean;
  isTouchDevice: boolean;
  pingWheelOpen: boolean;
  onSendRadialPing: (kind: 'caution' | 'attack' | 'assist' | 'enemy_spotted' | 'holding_site' | 'rotating' | 'need_healing' | 'cover_me') => void;
  onClosePingWheel: () => void;
  onSelectWeaponSlot?: (slot: 1 | 2 | 3) => void;
  onUseAbility?: (slot: AbilitySlot) => void;
  onDropWeapon?: () => void;
  onOpenBuyMenu?: () => void;
  onOpenPingWheel?: () => void;
  onToggleScoreboard?: () => void;
  onCloseScoreboard?: () => void;
  onLeaveMatch?: () => void;
  onTogglePause?: () => void;
  registerHudMotion?: (
    fn: (pose: { x: number; y: number; z: number; yaw: number; spread: number }) => void
  ) => () => void;
}

const MinimapStaticLayer = React.memo(({ map, miniW, miniH }: { map: (typeof MAPS)[keyof typeof MAPS]; miniW: number; miniH: number }) => {
  const mapToMini = (wx: number, wz: number) => ({
    mx: ((wx - map.bounds.minX) / (map.bounds.maxX - map.bounds.minX)) * miniW,
    my: ((wz - map.bounds.minZ) / (map.bounds.maxZ - map.bounds.minZ)) * miniH,
  });
  return (
    <>
      {map.colliders.map((c) => {
        if (c.isRamp || c.id.includes('_wall_')) return null;
        const p1 = mapToMini(c.minX, c.minZ);
        const p2 = mapToMini(c.maxX, c.maxZ);
        const isElevated = c.minY >= 1.5 && c.maxY >= 2.0;
        return (
          <rect
            key={c.id}
            x={p1.mx}
            y={p1.my}
            width={Math.max(2, p2.mx - p1.mx)}
            height={Math.max(2, p2.my - p1.my)}
            fill={isElevated ? '#455264' : '#2C3542'}
            stroke={isElevated ? '#60728B' : undefined}
            strokeWidth={isElevated ? 0.5 : 0}
          />
        );
      })}
      {map.bombSites.map((s) => {
        const p = mapToMini(s.x, s.z);
        const isA = s.id === 'A';
        return (
          <g key={s.id}>
            <rect
              x={p.mx - 9}
              y={p.my - 9}
              width={18}
              height={18}
              rx={2}
              fill={isA ? 'rgba(184, 52, 66, 0.88)' : 'rgba(13, 148, 136, 0.88)'}
              stroke={isA ? '#FF6B78' : '#2DD4BF'}
              strokeWidth={1}
            />
            <text
              x={p.mx}
              y={p.my + 3.5}
              textAnchor="middle"
              fontSize="10"
              fontWeight="700"
              fill="#FFFFFF"
            >
              {s.id}
            </text>
          </g>
        );
      })}
    </>
  );
});

export const GameHUD: React.FC<GameHUDProps> = React.memo(({
  matchState,
  myId,
  settings,
  pingMs: _pingMs,
  spreadRad,
  ads,
  playerPos,
  activeSlot,
  spectatingPlayer,
  hitFlash,
  damageFlashUntil,
  roundBanner,
  voiceSpeaking: _voiceSpeaking,
  showScoreboard,
  chatMessages,
  chatOpen,
  chatInput,
  chatChannel,
  onChatInputChange,
  onChatChannelChange,
  onSendChat,
  onCloseChat,
  onClickCanvasToLock,
  pointerLocked,
  isTouchDevice,
  pingWheelOpen,
  onSendRadialPing,
  onClosePingWheel,
  onSelectWeaponSlot,
  onUseAbility,
  onDropWeapon,
  onOpenBuyMenu,
  onOpenPingWheel,
  onToggleScoreboard,
  onCloseScoreboard,
  onLeaveMatch: _onLeaveMatch,
  onTogglePause,
  registerHudMotion,
}) => {
  const [, setMuteVersion] = useState(0);
  const [mobileRadarExpanded, setMobileRadarExpanded] = useState(false);
  const [mobileBotsOpen, setMobileBotsOpen] = useState(false);
  const clockOffsetRef = React.useRef({ lastServerTime: 0, offsetMs: 0 });
  if (matchState?.serverTime && matchState.serverTime !== clockOffsetRef.current.lastServerTime) {
    clockOffsetRef.current.lastServerTime = matchState.serverTime;
    clockOffsetRef.current.offsetMs = matchState.serverTime - Date.now();
  }
  const now = Date.now() + clockOffsetRef.current.offsetMs;
  const me: PlayerNetState | undefined = matchState?.players.find((p) => p.id === myId);
  const map = MAPS[matchState?.mapId ?? 'helios_foundry'] ?? MAPS.helios_foundry;

  const chTopRef = React.useRef<HTMLDivElement | null>(null);
  const chBottomRef = React.useRef<HTMLDivElement | null>(null);
  const chLeftRef = React.useRef<HTMLDivElement | null>(null);
  const chRightRef = React.useRef<HTMLDivElement | null>(null);
  const minimapSelfRef = React.useRef<SVGGElement | null>(null);
  const motionCfgRef = React.useRef({
    crosshairGap: settings.crosshairGap,
    bounds: map.bounds,
  });
  motionCfgRef.current.crosshairGap = settings.crosshairGap;
  motionCfgRef.current.bounds = map.bounds;

  React.useEffect(() => {
    if (!registerHudMotion) return;
    return registerHudMotion((pose) => {
      const { crosshairGap, bounds } = motionCfgRef.current;
      const gap = Math.round(crosshairGap + Math.min(34, pose.spread * 550));
      const gapPx = `${gap}px`;
      if (chTopRef.current) chTopRef.current.style.bottom = gapPx;
      if (chBottomRef.current) chBottomRef.current.style.top = gapPx;
      if (chLeftRef.current) chLeftRef.current.style.right = gapPx;
      if (chRightRef.current) chRightRef.current.style.left = gapPx;
      if (minimapSelfRef.current) {
        const mx = ((pose.x - bounds.minX) / (bounds.maxX - bounds.minX)) * 168;
        const my = ((pose.z - bounds.minZ) / (bounds.maxZ - bounds.minZ)) * 144;
        const deg = (-pose.yaw * 180) / Math.PI;
        minimapSelfRef.current.setAttribute(
          'transform',
          `translate(${mx.toFixed(1)}, ${my.toFixed(1)}) rotate(${deg.toFixed(1)})`
        );
      }
    });
  }, [registerHudMotion]);

  const activeWeaponId: WeaponId =
    activeSlot === 1 && me?.primaryWeapon
      ? me.primaryWeapon
      : activeSlot === 3
        ? 'tactical_knife'
        : me?.secondaryWeapon ?? 'kestrel_9';
  const weapon = WEAPONS[activeWeaponId];

  const remainingSec = matchState ? Math.max(0, Math.ceil((matchState.phaseEndsAt - now) / 1000)) : 0;
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  const timerStr = `${mins}:${secs.toString().padStart(2, '0')}`;

  const coreSec =
    matchState?.corePlanted && matchState.coreDetonateAt > now
      ? Math.ceil((matchState.coreDetonateAt - now) / 1000)
      : 0;

  const flashed = Boolean(me && me.flashedUntil > now);
  const flashAlpha = flashed && me ? Math.min(0.95, (me.flashedUntil - now) / 1500) : 0;
  const damaged = damageFlashUntil > now;

  const isScopedSniper = ads && weapon.category === 'sniper';
  const dynamicGap = Math.round(settings.crosshairGap + Math.min(34, spreadRad * 550));

  // Core plant / defuse proximity prompt (only legacy tactical Plant/Defuse)
  let corePrompt = '';
  if (
    matchState &&
    me?.alive &&
    (matchState.mode === 'competitive' || matchState.mode === 'unrated')
  ) {
    if (me.team === 'ATTACKER' && matchState.phase === 'LIVE' && !matchState.corePlanted) {
      const inSite = map.bombSites.find((s) => Math.hypot(playerPos.x - s.x, playerPos.z - s.z) <= s.radius);
      if (inSite && me.hasCore) corePrompt = `Hold ${settings.keybinds.core.replace('Key', '')} to Plant Core on Site ${inSite.id}`;
      else if (inSite && !me.hasCore) corePrompt = 'Core carrier required to plant';
    } else if (me.team === 'DEFENDER' && matchState.phase === 'PLANTED' && matchState.corePos) {
      if (Math.hypot(playerPos.x - matchState.corePos.x, playerPos.z - matchState.corePos.z) <= 3.5) {
        corePrompt = `Hold ${settings.keybinds.core.replace('Key', '')} to Defuse Core`;
      }
    }
  }

  const nearbyDrop =
    me?.alive && matchState?.droppedWeapons
      ? matchState.droppedWeapons.find(
          (d) => Math.hypot(d.x - playerPos.x, d.z - playerPos.z) <= 2.3
        )
      : undefined;

  const teamRequests = (matchState?.buyRequests ?? []).filter(
    (r) => me && me.team !== 'NONE' && r.team === me.team && r.requesterId !== me.id
  );

  // Combat report rows for this player
  const myCombatEntries = (matchState?.combatLog ?? []).filter(
    (c) => c.attackerId === myId || c.victimId === myId
  );

  const showCombatReport =
    myCombatEntries.length > 0 &&
    matchState &&
    (matchState.phase === 'POST_ROUND' || (me && !me.alive && matchState.phase !== 'BUY' && matchState.phase !== 'WAITING'));

  // Minimap coordinate mapping (168x144)
  const miniW = 168;
  const miniH = 144;
  const mapToMini = (wx: number, wz: number) => ({
    mx: ((wx - map.bounds.minX) / (map.bounds.maxX - map.bounds.minX)) * miniW,
    my: ((wz - map.bounds.minZ) / (map.bounds.maxZ - map.bounds.minZ)) * miniH,
  });

  const meMini = mapToMini(playerPos.x, playerPos.z);

  const activeSurrender =
    matchState?.surrenderVote && me && matchState.surrenderVote.team === me.team
      ? matchState.surrenderVote
      : null;

  const isCloaked = Boolean(me?.alive && me.cloakedUntil > now);
  const isOverdrive = Boolean(me?.alive && me.overdriveUntil > now);
  const isSlowed = Boolean(me?.alive && (me.slowedUntil ?? 0) > now);
  const isArmorRegen = Boolean(me?.alive && me.agentId === 'aegis' && me.armor < me.maxArmor);
  const inVeil = Boolean(
    me?.alive &&
      me.agentId === 'umbra' &&
      matchState?.abilities.some(
        (ab) => ab.effectType === 'smoke' && Math.hypot(playerPos.x - ab.x, playerPos.z - ab.z) <= ab.radius
      )
  );

  return (
    <div className="fixed inset-0 pointer-events-none z-10 select-none">
      {/* Subtle Agent Buff & Status Edge Vignettes */}
      {isCloaked && (
        <div
          className="absolute inset-0 transition-opacity duration-200"
          style={{ boxShadow: 'inset 0 0 74px rgba(139, 92, 246, 0.34)' }}
        />
      )}
      {isOverdrive && (
        <div
          className="absolute inset-0 transition-opacity duration-200"
          style={{ boxShadow: 'inset 0 0 68px rgba(245, 158, 11, 0.24)' }}
        />
      )}
      {isSlowed && (
        <div
          className="absolute inset-0 transition-opacity duration-200"
          style={{ boxShadow: 'inset 0 0 72px rgba(34, 211, 238, 0.28)' }}
        />
      )}

      {/* Subtle damage vignette */}
      {damaged && (
        <div
          className="absolute inset-0 transition-opacity duration-150"
          style={{
            boxShadow: 'inset 0 0 90px rgba(255, 59, 78, 0.72)',
          }}
        />
      )}

      {/* Flashbang whiteout */}
      {flashed && (
        <div
          className="absolute inset-0 bg-white"
          style={{ opacity: flashAlpha }}
        />
      )}

      {/* Precision Sniper Scope Overlay */}
      {isScopedSniper && me?.alive && (
        <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at center, transparent 0%, transparent 33%, rgba(6, 9, 14, 0.92) 39%, rgba(4, 6, 10, 0.99) 55%)',
            }}
          />
          <div className="relative w-[68vmin] h-[68vmin] rounded-full border border-cyan-300/35 shadow-[inset_0_0_40px_rgba(0,0,0,0.85)]">
            <div className="absolute top-1/2 left-0 right-0 h-[1px] bg-black/85" />
            <div className="absolute left-1/2 top-0 bottom-0 w-[1px] bg-black/85" />
            {/* Mil-dot subtension marks */}
            {[-24, -12, 12, 24].map((pct) => (
              <div
                key={`h_${pct}`}
                className="absolute top-1/2 w-[1px] h-2 -translate-y-1/2 bg-black/90"
                style={{ left: `${50 + pct}%` }}
              />
            ))}
            {[-24, -12, 12, 24].map((pct) => (
              <div
                key={`v_${pct}`}
                className="absolute left-1/2 h-[1px] w-2 -translate-x-1/2 bg-black/90"
                style={{ top: `${50 + pct}%` }}
              />
            ))}
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-[#FF3B4E] shadow-[0_0_6px_rgba(255,59,78,0.9)]" />
          </div>
        </div>
      )}

      {/* Dynamic Tactical Crosshair */}
      {!isScopedSniper && me?.alive && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 drop-shadow-[0_0_2px_rgba(0,0,0,0.85)]">
          {settings.crosshairDot && (
            <div
              className="w-1 h-1 rounded-full absolute -translate-x-1/2 -translate-y-1/2"
              style={{ backgroundColor: settings.crosshairColor }}
            />
          )}
          <div
            ref={chTopRef}
            className="absolute w-[2px] -translate-x-1/2"
            style={{
              height: settings.crosshairSize,
              bottom: dynamicGap,
              backgroundColor: settings.crosshairColor,
            }}
          />
          <div
            ref={chBottomRef}
            className="absolute w-[2px] -translate-x-1/2"
            style={{
              height: settings.crosshairSize,
              top: dynamicGap,
              backgroundColor: settings.crosshairColor,
            }}
          />
          <div
            ref={chLeftRef}
            className="absolute h-[2px] -translate-y-1/2"
            style={{
              width: settings.crosshairSize,
              right: dynamicGap,
              backgroundColor: settings.crosshairColor,
            }}
          />
          <div
            ref={chRightRef}
            className="absolute h-[2px] -translate-y-1/2"
            style={{
              width: settings.crosshairSize,
              left: dynamicGap,
              backgroundColor: settings.crosshairColor,
            }}
          />
        </div>
      )}

      {/* Centered Crisp 4-Tick Hitmarker (hipfire + scoped) */}
      {me?.alive && hitFlash && hitFlash.until > performance.now() && (
        <svg
          className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 pointer-events-none drop-shadow-[0_0_4px_rgba(0,0,0,0.85)] ${
            hitFlash.headshot ? 'text-[#FF3B4E]' : 'text-white'
          }`}
          viewBox="0 0 28 28"
          stroke="currentColor"
          strokeWidth={hitFlash.headshot ? 2.4 : 1.9}
          strokeLinecap="round"
        >
          <line x1="4" y1="4" x2="10" y2="10" />
          <line x1="24" y1="4" x2="18" y2="10" />
          <line x1="4" y1="24" x2="10" y2="18" />
          <line x1="24" y1="24" x2="18" y2="18" />
        </svg>
      )}

      {/* Top Left: Desktop Branding + Minimap OR Mobile Compact Collapsible Radar */}
      <div className={`absolute ${isTouchDevice ? 'top-2 left-2.5' : 'top-3 left-3'} flex flex-col gap-2 z-30`}>
        {!isTouchDevice && (
          <div className="flex items-center justify-between w-[184px] px-0.5 pointer-events-auto">
            <div className="flex items-center gap-2 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]">
              <svg className="w-5 h-5 text-white shrink-0" viewBox="0 0 24 24" fill="currentColor">
                <path d="M2 4h5.4L12 13.8 16.6 4H22L12 22 2 4zm5.1 2.4L12 16.2l4.9-9.8h-2.5L12 11.4 9.6 6.4H7.1z" />
              </svg>
              <span className="font-display font-semibold tracking-[0.15em] text-white text-[15px] leading-none">
                VALENCE
              </span>
            </div>
            {onTogglePause && (
              <button
                type="button"
                onClick={onTogglePause}
                className="p-1 text-white/90 hover:text-white transition-colors cursor-pointer drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]"
                title="Settings & Menu (ESC)"
                aria-label="Open Settings"
              >
                <Settings className="w-[18px] h-[18px]" />
              </button>
            )}
          </div>
        )}

        <div
          onClick={() => isTouchDevice && setMobileRadarExpanded((v) => !v)}
          className={`${
            isTouchDevice
              ? `${mobileRadarExpanded ? 'w-[160px] h-[136px]' : 'w-[104px] h-[88px]'} bg-[#0B0F17]/68 backdrop-blur-sm border border-white/14 rounded-md pointer-events-auto cursor-pointer`
              : 'w-[184px] bg-[#12171E]/92 border border-white/18 rounded-[3px]'
          } overflow-hidden shadow-lg transition-all duration-150`}
          title={isTouchDevice ? 'Tap to resize radar' : undefined}
        >
          <svg
            width={miniW}
            height={miniH}
            viewBox={`0 0 ${miniW} ${miniH}`}
            className={`block w-full ${isTouchDevice ? 'h-full' : 'h-[156px]'}`}
          >
            <MinimapStaticLayer map={map} miniW={miniW} miniH={miniH} />

            {/* Dropped Core Indicator */}
            {matchState?.coreDroppedPos && !matchState.corePlanted && (() => {
              const dp = mapToMini(matchState.coreDroppedPos.x, matchState.coreDroppedPos.z);
              return <circle cx={dp.mx} cy={dp.my} r={4} fill="#FACC15" stroke="#0B0E14" strokeWidth={1} />;
            })()}

            {/* Planted Core */}
            {matchState?.corePlanted && matchState.corePos && (() => {
              const cp = mapToMini(matchState.corePos.x, matchState.corePos.z);
              return <circle cx={cp.mx} cy={cp.my} r={4.5} fill="#FF3B4E" stroke="#FFFFFF" strokeWidth={1} />;
            })()}

            {/* Tactical Pings */}
            {(matchState?.pings ?? []).map((pg) => {
              if (me && me.team !== 'NONE' && pg.team !== me.team) return null;
              const pp = mapToMini(pg.x, pg.z);
              const col = pg.kind === 'caution' ? '#F59E0B' : pg.kind === 'assist' ? '#00D1B2' : '#FF3B4E';
              return (
                <g key={pg.id}>
                  <circle cx={pp.mx} cy={pp.my} r={4.5} fill="none" stroke={col} strokeWidth={1.3} />
                  <circle cx={pp.mx} cy={pp.my} r={1.8} fill={col} />
                </g>
              );
            })}

            {/* Teammate Dots & Enemy Reveals */}
            {matchState?.players.map((p) => {
              if (!p.alive || p.id === myId) return null;
              const isAlly = me && me.team !== 'NONE' && p.team === me.team;
              const revealed = p.revealedUntil > now;
              if (!isAlly && !revealed) return null;
              const mp = mapToMini(p.x, p.z);
              return (
                <g key={p.id}>
                  <circle
                    cx={mp.mx}
                    cy={mp.my}
                    r={3.2}
                    fill={isAlly ? '#2DD4BF' : '#FF3B4E'}
                    stroke={p.hasCore ? '#FACC15' : 'rgba(11,14,20,0.7)'}
                    strokeWidth={p.hasCore ? 1.2 : 0.8}
                  />
                </g>
              );
            })}

            {/* Local Player White Arrowhead */}
            {(() => {
              const deg = (-playerPos.yaw * 180) / Math.PI;
              return (
                <g ref={minimapSelfRef} transform={`translate(${meMini.mx}, ${meMini.my}) rotate(${deg})`}>
                  <polygon
                    points="0,-6 4.5,5 0,2.5 -4.5,5"
                    fill="#FFFFFF"
                    stroke="#0B0E14"
                    strokeWidth={0.7}
                  />
                </g>
              );
            })()}
          </svg>
        </div>
      </div>

      {/* Top Center: Compact Floating Capsule (Mobile) OR Angled Chevron Scoreboard Banner (Desktop) */}
      {matchState && (() => {
        const showTeamScores = matchState.mode !== 'deathmatch' && matchState.mode !== 'practice';
        const myTeamScore = me?.team === 'DEFENDER' ? matchState.scoreDefender : matchState.scoreAttacker;
        const enemyTeamScore = me?.team === 'DEFENDER' ? matchState.scoreAttacker : matchState.scoreDefender;
        const phaseLabel =
          matchState.phase === 'BUY'
            ? 'BUY PHASE'
            : matchState.phase === 'PLANTED'
              ? `PLANTED · ${matchState.coreSite}`
              : matchState.mode === 'practice'
                ? 'RANGE'
                : matchState.mode === 'tdm' || matchState.mode === 'ai_tdm'
                  ? 'BLITZ'
                  : matchState.mode === 'custom'
                    ? 'SKIRMISH'
                    : `R${matchState.roundNumber}`;

        if (isTouchDevice) {
          const botCount = matchState.players.filter((p) => p.isBot).length;
          return (
            <div className="absolute top-2 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 z-30">
              <div className="flex items-center gap-1.5 pointer-events-auto">
                <div className="flex items-center gap-2.5 h-10 px-3 rounded-md bg-[#0B0F17]/68 backdrop-blur-sm border border-white/12 shadow-lg">
                  {showTeamScores && (
                    <span className="font-mono-tabular text-[16px] font-bold text-[#00E5CC] leading-none">
                      {myTeamScore}
                    </span>
                  )}
                  {showTeamScores && <span className="w-px h-4 bg-white/15" />}
                  <div className="flex flex-col items-center justify-center leading-none">
                    <span className="font-mono-tabular text-[14px] font-bold text-white tracking-wider">
                      {matchState.corePlanted ? `${coreSec}s` : timerStr}
                    </span>
                    <span className="text-[8px] font-semibold tracking-[0.12em] text-slate-300 uppercase mt-0.5">
                      {phaseLabel}
                    </span>
                  </div>
                  {showTeamScores && <span className="w-px h-4 bg-white/15" />}
                  {showTeamScores && (
                    <span className="font-mono-tabular text-[16px] font-bold text-[#FF3B4E] leading-none">
                      {enemyTeamScore}
                    </span>
                  )}
                </div>

                {onToggleScoreboard && (
                  <button
                    type="button"
                    onClick={onToggleScoreboard}
                    className="w-10 h-10 rounded-md bg-[#0B0F17]/68 backdrop-blur-sm border border-white/12 text-slate-200 flex items-center justify-center active:scale-95"
                    aria-label="Scoreboard"
                  >
                    <List className="w-4 h-4" />
                  </button>
                )}

                {matchState.mode === 'practice' && (
                  <button
                    type="button"
                    onClick={() => setMobileBotsOpen((v) => !v)}
                    className={`h-10 px-2.5 rounded-md backdrop-blur-sm border text-[11px] font-mono-tabular font-semibold flex items-center gap-1 active:scale-95 ${
                      mobileBotsOpen
                        ? 'bg-[#00E5CC]/20 border-[#00E5CC]/60 text-[#00E5CC]'
                        : 'bg-[#0B0F17]/68 border-white/12 text-slate-200'
                    }`}
                    aria-label="Practice Bots"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>{botCount}</span>
                  </button>
                )}
              </div>

              {matchState.overtimeRound && (
                <div className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-[9px] font-bold tracking-wider text-amber-300 uppercase">
                  Overtime · Win By 2
                </div>
              )}

              {matchState.mode === 'practice' && mobileBotsOpen && (
                <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 bg-[#0B0F17]/92 backdrop-blur-md border border-white/16 rounded-md p-2 text-[11px] shadow-2xl">
                  <button
                    type="button"
                    onClick={() => multiplayerClient.sendPracticeBotCmd('spawn_bots', matchState.botDifficulty, 4)}
                    className="px-2.5 py-1.5 rounded bg-[#00D1B2] text-[#0B0E14] font-bold"
                  >
                    +4 Bots
                  </button>
                  {(['easy', 'medium', 'hard'] as BotDifficulty[]).map((diff) => (
                    <button
                      key={diff}
                      type="button"
                      onClick={() => multiplayerClient.sendPracticeBotCmd('set_difficulty', diff)}
                      className={`px-2 py-1.5 rounded uppercase font-semibold border ${
                        matchState.botDifficulty === diff
                          ? 'bg-white/15 border-[#00D1B2] text-[#00D1B2]'
                          : 'bg-[#141A26] border-white/10 text-slate-300'
                      }`}
                    >
                      {diff}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => multiplayerClient.sendPracticeBotCmd('clear_bots')}
                    className="px-2.5 py-1.5 rounded bg-[#1B2332] text-slate-200 font-semibold"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
          );
        }

        const desktopPhaseLabel =
          matchState.phase === 'BUY'
            ? 'BUY PHASE'
            : matchState.phase === 'PLANTED'
              ? `PLANTED · ${matchState.coreSite}`
              : matchState.mode === 'practice'
                ? 'IRON SIGHT RANGE'
                : matchState.mode === 'tdm' || matchState.mode === 'ai_tdm'
                  ? 'CROSSFIRE BLITZ'
                  : matchState.mode === 'custom'
                    ? 'SYNDICATE SKIRMISH'
                    : `ROUND ${matchState.roundNumber}`;

        return (
          <div className="absolute top-2.5 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 z-20">
            <div className="relative w-[340px] h-[56px] flex items-center justify-center">
              <svg className="absolute inset-0 w-full h-full drop-shadow-[0_4px_12px_rgba(0,0,0,0.55)]" viewBox="0 0 340 56" fill="none">
                <defs>
                  <linearGradient id="scoreLeftGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="rgba(14, 72, 76, 0.78)" />
                    <stop offset="100%" stopColor="rgba(11, 28, 34, 0.84)" />
                  </linearGradient>
                  <linearGradient id="scoreRightGrad" x1="1" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="rgba(88, 22, 32, 0.78)" />
                    <stop offset="100%" stopColor="rgba(28, 14, 20, 0.84)" />
                  </linearGradient>
                </defs>

                {showTeamScores && (
                  <path
                    d="M4 2 L100 2 L112 42 L22 42 Z"
                    fill="url(#scoreLeftGrad)"
                    stroke="#00E5CC"
                    strokeWidth="1.5"
                  />
                )}

                {showTeamScores && (
                  <path
                    d="M240 2 L336 2 L318 42 L228 42 Z"
                    fill="url(#scoreRightGrad)"
                    stroke="#E53E4D"
                    strokeWidth="1.5"
                  />
                )}

                <path
                  d="M100 2 L240 2 L228 42 L222 54 L118 54 L112 42 Z"
                  fill="rgba(18, 24, 34, 0.88)"
                  stroke="rgba(255, 255, 255, 0.30)"
                  strokeWidth="1.2"
                />
                <line x1="109" y1="34" x2="231" y2="34" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
              </svg>

              {showTeamScores && (
                <div className="absolute left-[22px] top-[2px] w-[78px] h-[40px] flex items-center justify-center font-mono-tabular text-[23px] font-bold text-[#00E5CC]">
                  {myTeamScore}
                </div>
              )}

              <div className="relative z-10 flex flex-col items-center justify-center w-[132px] h-full pb-0.5">
                <span className="font-mono-tabular text-[21px] font-bold text-white leading-none tracking-wider mt-0.5">
                  {matchState.corePlanted ? `${coreSec}s` : timerStr}
                </span>
                <span className="text-[10px] font-semibold tracking-[0.14em] text-slate-200 uppercase mt-1.5">
                  {desktopPhaseLabel}
                </span>
              </div>

              {showTeamScores && (
                <div className="absolute right-[22px] top-[2px] w-[78px] h-[40px] flex items-center justify-center font-mono-tabular text-[23px] font-bold text-[#FF3B4E]">
                  {enemyTeamScore}
                </div>
              )}
            </div>

            {matchState.overtimeRound && (
              <div className="px-2.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-[10px] font-bold tracking-wider text-amber-300 uppercase">
                Overtime · Win By 2
              </div>
            )}
            {matchState.mode === 'practice' && (
              <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 bg-[#0B0E14]/85 border border-white/15 rounded px-2.5 py-1 text-[11px]">
                <span className="text-slate-400 font-semibold mr-1">
                  Bots ({matchState.players.filter((p) => p.isBot).length})
                </span>
                <button
                  type="button"
                  onClick={() => multiplayerClient.sendPracticeBotCmd('spawn_bots', matchState.botDifficulty, 4)}
                  className="px-2 py-0.5 rounded bg-[#00D1B2] text-[#0B0E14] font-bold"
                >
                  Spawn 4 Bots
                </button>
                {(['easy', 'medium', 'hard'] as BotDifficulty[]).map((diff) => (
                  <button
                    key={diff}
                    type="button"
                    onClick={() => multiplayerClient.sendPracticeBotCmd('set_difficulty', diff)}
                    className={`px-1.5 py-0.5 rounded uppercase font-semibold border ${
                      matchState.botDifficulty === diff
                        ? 'bg-white/15 border-[#00D1B2] text-[#00D1B2]'
                        : 'bg-[#141A26] border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    {diff}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => multiplayerClient.sendPracticeBotCmd('clear_bots')}
                  className="px-2 py-0.5 rounded bg-[#1B2332] hover:bg-[#FF3B4E] text-slate-200 font-semibold"
                >
                  Clear
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {/* Top Right: Quick Actions (Mobile), Kill Feed & Active Surrender Vote */}
      <div className={`absolute ${isTouchDevice ? 'top-2 right-2.5' : 'top-3 right-3'} flex flex-col items-end gap-1.5 z-30`}>
        {isTouchDevice && (
          <div className="flex items-center gap-1.5 pointer-events-auto">
            {(matchState?.phase === 'BUY' ||
              matchState?.mode === 'practice' ||
              matchState?.mode === 'tdm' ||
              matchState?.mode === 'ai_tdm' ||
              matchState?.mode === 'custom') &&
              onOpenBuyMenu && (
                <button
                  type="button"
                  onClick={onOpenBuyMenu}
                  className="h-11 px-2.5 rounded-md bg-[#0B0F17]/72 backdrop-blur-sm border border-[#00E5CC]/50 text-[#00E5CC] font-mono-tabular text-[11px] font-bold flex items-center gap-1.5 active:scale-95"
                  aria-label="Open Armory"
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  <span>{me?.credits ?? 800}</span>
                </button>
              )}
            {onOpenPingWheel && (
              <button
                type="button"
                onClick={onOpenPingWheel}
                className="w-11 h-11 rounded-md bg-[#0B0F17]/72 backdrop-blur-sm border border-white/14 text-white/90 flex items-center justify-center active:scale-95"
                aria-label="Tactical Ping"
              >
                <MapPin className="w-4 h-4" />
              </button>
            )}
            {onTogglePause && (
              <button
                type="button"
                onClick={onTogglePause}
                className="w-11 h-11 rounded-md bg-[#0B0F17]/72 backdrop-blur-sm border border-white/14 text-white/90 flex items-center justify-center active:scale-95"
                aria-label="Settings"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {matchState?.killFeed.slice(0, isTouchDevice ? 2 : 5).map((kf) => {
          const isFriendlyKiller =
            me && me.team !== 'NONE' ? kf.killerTeam === me.team : kf.killerTeam === 'DEFENDER';
          const isFriendlyVictim =
            me && me.team !== 'NONE' ? kf.victimTeam === me.team : kf.victimTeam === 'DEFENDER';
          return (
            <div
              key={kf.id}
              className={`flex items-center rounded bg-[#0B0F17]/72 border border-white/10 shadow-md ${
                isTouchDevice ? 'gap-1.5 px-2 py-0.5 text-[10px]' : 'gap-2.5 px-3 py-1.5 text-xs'
              }`}
            >
              <span className={isFriendlyKiller ? 'text-[#2DD4BF] font-semibold' : 'text-[#FF3B4E] font-semibold'}>
                {kf.killerName}
              </span>
              <span className="text-white/95 flex items-center">
                <WeaponSilhouette weaponId={kf.weaponId} facing="right" className={isTouchDevice ? 'w-7 h-2.5' : 'w-11 h-3.5'} />
                {kf.headshot && <span className="text-[9px] text-[#FF3B4E] font-bold ml-0.5">HS</span>}
              </span>
              <span className={isFriendlyVictim ? 'text-[#2DD4BF] font-semibold' : 'text-[#FF3B4E] font-semibold'}>
                {kf.victimName}
              </span>
            </div>
          );
        })}

        {activeSurrender && (
          <div className="mt-1 p-2.5 rounded bg-[#0B0E14]/92 border border-amber-400/45 text-xs pointer-events-auto space-y-1.5 w-52">
            <div className="flex items-center justify-between font-bold text-amber-300">
              <span className="flex items-center gap-1"><Flag className="w-3.5 h-3.5" /> Surrender Vote</span>
              <span className="font-mono-tabular">{Math.max(0, Math.ceil((activeSurrender.endsAt - now) / 1000))}s</span>
            </div>
            <div className="text-[11px] text-slate-300 font-mono-tabular">
              Yes: {activeSurrender.yesIds.length} · No: {activeSurrender.noIds.length}
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => multiplayerClient.surrenderVote('yes')}
                className="flex-1 py-1 rounded bg-[#00D1B2] text-[#0B0E14] font-bold text-[11px]"
              >
                Vote Yes
              </button>
              <button
                type="button"
                onClick={() => multiplayerClient.surrenderVote('no')}
                className="flex-1 py-1 rounded bg-[#FF3B4E] text-white font-bold text-[11px]"
              >
                Vote No
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Planting Progress Bar */}
      {matchState?.plantingPlayerId && (
        <div className="absolute top-[58%] left-1/2 -translate-x-1/2 w-60 bg-[#0B0E14]/92 border border-[#FF3B4E]/60 rounded p-2.5 text-center">
          <div className="text-xs font-semibold text-[#FF3B4E] mb-1">Planting Core (4.0s)</div>
          <div className="w-full h-2 bg-slate-800 rounded overflow-hidden">
            <div
              className="h-full bg-[#FF3B4E]"
              style={{ width: `${Math.round(matchState.plantProgress * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Defuse Progress Bar with 50% Checkpoint Marker */}
      {matchState?.defusingPlayerId && (
        <div className="absolute top-[58%] left-1/2 -translate-x-1/2 w-64 bg-[#0B0E14]/92 border border-[#00D1B2]/60 rounded p-2.5 text-center">
          <div className="flex items-center justify-between text-xs font-semibold text-[#00D1B2] mb-1">
            <span>Defusing Core</span>
            {matchState.defuseHalfSaved && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#00D1B2]/20 text-[#00D1B2]">50% Saved</span>
            )}
          </div>
          <div className="relative w-full h-2.5 bg-slate-800 rounded overflow-hidden">
            <div
              className="h-full bg-[#00D1B2]"
              style={{ width: `${Math.round(matchState.defuseProgress * 100)}%` }}
            />
            <div className="absolute top-0 bottom-0 left-1/2 w-0.5 bg-white" />
          </div>
        </div>
      )}

      {/* Proximity Action Prompts (Plant/Defuse & Ground Weapon Pickup) */}
      {corePrompt && !matchState?.plantingPlayerId && !matchState?.defusingPlayerId && (
        <div className="absolute top-[64%] left-1/2 -translate-x-1/2 px-3 py-1.5 rounded bg-[#0B0E14]/90 border border-[#FF3B4E]/70 text-xs font-semibold text-white">
          {corePrompt}
        </div>
      )}

      {nearbyDrop && !isTouchDevice && (
        <div className="absolute top-[69%] left-1/2 -translate-x-1/2 px-3 py-1.5 rounded bg-[#0B0E14]/90 border border-[#00D1B2]/70 text-xs font-semibold text-[#00D1B2] flex items-center gap-1.5">
          <PackageOpen className="w-3.5 h-3.5" />
          Press [{settings.keybinds.abilityE.replace('Key', '')}] to pick up {WEAPONS[nearbyDrop.weaponId]?.name}
        </div>
      )}

      {/* Round Highlight Banner (ACE / CLUTCH / PLANT / WIN) */}
      {roundBanner && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 px-7 py-2.5 rounded-lg bg-[#0B0E14]/95 border border-[#00D1B2] shadow-2xl text-center">
          <div className="font-display text-2xl font-bold tracking-wider text-white uppercase">
            {roundBanner.title}
          </div>
          <div className="text-xs text-[#00D1B2] font-semibold mt-0.5">{roundBanner.subtitle}</div>
        </div>
      )}

      {/* Post-Round / Spectator Status */}
      {matchState?.phase === 'POST_ROUND' && !roundBanner && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 px-6 py-3 rounded bg-[#0B0E14]/92 border border-white/20 text-center">
          <div className="font-display text-xl font-bold text-white">Round Complete</div>
          <div className="text-xs text-slate-300 mt-0.5">{matchState.lastRoundReason}</div>
        </div>
      )}

      {me &&
        !me.alive &&
        matchState?.phase !== 'BUY' &&
        matchState?.phase !== 'POST_ROUND' &&
        matchState?.phase !== 'WAITING' &&
        matchState?.phase !== 'MATCH_END' && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 px-5 py-2 rounded bg-[#0B0E14]/90 border border-[#FF3B4E]/50 flex items-center gap-2 text-xs text-slate-200">
          <Skull className="w-4 h-4 text-[#FF3B4E]" />
          {spectatingPlayer ? (
            <span>
              Spectating <strong className="text-[#00D1B2]">{spectatingPlayer.name}</strong> (
              {AGENT_BY_ID[spectatingPlayer.agentId]?.name}) · Click to switch
            </span>
          ) : (
            <span>
              {matchState?.mode === 'deathmatch' || matchState?.mode === 'tdm' || matchState?.mode === 'custom'
                ? 'Eliminated — Respawning shortly'
                : 'Eliminated — Waiting for next round'}
            </span>
          )}
        </div>
      )}

      {/* Center-Right Combat Report Card */}
      {showCombatReport && (
        <div className="absolute top-36 right-3 w-72 bg-[#0B0E14]/92 border border-white/15 rounded-lg p-3 text-xs space-y-2">
          <div className="font-bold text-white uppercase tracking-wider text-[11px] border-b border-white/10 pb-1">
            Combat Report
          </div>
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {myCombatEntries.slice(-6).map((c, idx) => {
              const dealt = c.attackerId === myId;
              return (
                <div key={idx} className="flex items-center justify-between text-[11px]">
                  <span className={dealt ? 'text-[#00D1B2] font-semibold' : 'text-[#FF3B4E] font-semibold'}>
                    {dealt ? `-> ${c.victimName}` : `<- ${c.attackerName}`}
                  </span>
                  <span className="font-mono-tabular text-slate-300">
                    {c.damage} dmg ({c.hitsHead}H/{c.hitsBody}B/{c.hitsLeg}L)
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom Left (Desktop Only — Mobile uses clean unified bottom-center strip so Joystick stays unobstructed) */}
      {!isTouchDevice && (
        <div className="absolute bottom-3 left-3 flex flex-col gap-2 z-20">
          {teamRequests.length > 0 && matchState?.phase === 'BUY' && (
            <div className="px-3 py-1.5 rounded bg-[#121B28]/92 border border-[#00D1B2]/50 text-[11px] text-[#00D1B2] font-semibold">
              {teamRequests[0].requesterName} requested {WEAPONS[teamRequests[0].weaponId]?.name} · Press B to Fund
            </div>
          )}

          {/* Chat Stream */}
          {(chatMessages.length > 0 || chatOpen) && (
            <div className="w-80 bg-[#0B0E14]/82 border border-white/10 rounded p-2 space-y-1">
              <div className="max-h-28 overflow-y-auto space-y-0.5 text-xs">
                {chatMessages.slice(-6).map((m) => (
                  <div key={m.id} className="leading-snug">
                    <span className="text-slate-400">[{m.channel === 'team' ? 'TEAM' : 'ALL'}] </span>
                    <span className="font-semibold text-[#00D1B2]">{m.senderName}: </span>
                    <span className="text-slate-100">{m.text}</span>
                  </div>
                ))}
              </div>
              {chatOpen && (
                <form onSubmit={onSendChat} className="flex gap-1.5 pt-1 pointer-events-auto">
                  <button
                    type="button"
                    onClick={() => onChatChannelChange(chatChannel === 'all' ? 'team' : 'all')}
                    className="px-2 py-1 rounded bg-[#19202D] text-[11px] font-semibold text-slate-200 border border-white/15"
                  >
                    {chatChannel === 'team' ? 'TEAM' : 'ALL'}
                  </button>
                  <input
                    autoFocus
                    value={chatInput}
                    onChange={(e) => onChatInputChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        onCloseChat();
                      }
                    }}
                    placeholder="Type message or /ff..."
                    className="flex-1 bg-[#121722] border border-white/20 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-[#00D1B2]"
                  />
                </form>
              )}
            </div>
          )}

          {/* Armory Prompt (BUY phase, Practice Range, AI TDM, Custom TDM) */}
          {(matchState?.phase === 'BUY' ||
            matchState?.mode === 'practice' ||
            matchState?.mode === 'tdm' ||
            matchState?.mode === 'ai_tdm' ||
            matchState?.mode === 'custom') &&
            onOpenBuyMenu && (
            <button
              type="button"
              onClick={onOpenBuyMenu}
              className="self-start pointer-events-auto px-2.5 py-1 rounded bg-[#10151C]/80 border border-[#00D1B2]/50 text-[11px] font-mono-tabular font-semibold text-[#00D1B2] hover:bg-[#00D1B2]/15 cursor-pointer"
            >
              {me?.credits ?? 800} VC · ARMORY [{settings.keybinds.buy.replace('Key', '')}]
            </button>
          )}

          {/* Minimal Health & Armor Readout */}
          <div className="flex flex-col gap-1.5 w-[156px] drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]">
            <div className="flex items-center gap-2.5 px-0.5">
              <div className="flex items-center gap-1.5">
                <svg className="w-4 h-4 text-white shrink-0" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5V4z" />
                </svg>
                <span
                  className={`font-mono-tabular text-[21px] font-bold leading-none ${
                    (me?.hp ?? 100) <= 30 ? 'text-[#FF3B4E]' : 'text-white'
                  }`}
                >
                  {me?.hp ?? 100}
                </span>
              </div>
              <span className="h-4 w-px bg-white/40" />
              <div className="flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-white fill-white/10 shrink-0" />
                <span className="font-mono-tabular text-[21px] font-bold text-white leading-none">
                  {me?.armor ?? 0}
                </span>
              </div>
              {me?.hasCore && (
                <span className="ml-1 px-1.5 py-0.5 rounded bg-[#FF3B4E]/25 border border-[#FF3B4E]/60 text-[9px] font-bold text-[#FF3B4E]">
                  CORE
                </span>
              )}
            </div>
            <div className="w-full h-[4px] rounded-full bg-white/20 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-150 ${
                  (me?.hp ?? 100) <= 30 ? 'bg-[#FF3B4E]' : 'bg-[#00E5CC]'
                }`}
                style={{ width: `${Math.max(0, Math.min(100, me?.hp ?? 100))}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Bottom Center: Unified Slim Dock (Mobile) OR 3-Slot Weapon Dock (Desktop) */}
      {isTouchDevice ? (
        <div className="absolute bottom-1.5 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 z-20 pointer-events-auto">
          {/* Compact Health + Armor + Active Buff Strip */}
          <div className="flex items-center gap-2.5 h-7 px-2.5 rounded-md bg-[#0B0F17]/72 backdrop-blur-sm border border-white/12 shadow-md">
            <div className="flex items-center gap-1">
              <svg className="w-3 h-3 text-white shrink-0" viewBox="0 0 24 24" fill="currentColor">
                <path d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5V4z" />
              </svg>
              <span
                className={`font-mono-tabular text-[13px] font-bold leading-none ${
                  (me?.hp ?? 100) <= 30 ? 'text-[#FF3B4E]' : 'text-white'
                }`}
              >
                {me?.hp ?? 100}
              </span>
            </div>
            <div className="w-10 h-1 rounded-full bg-white/20 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-150 ${
                  (me?.hp ?? 100) <= 30 ? 'bg-[#FF3B4E]' : 'bg-[#00E5CC]'
                }`}
                style={{ width: `${Math.max(0, Math.min(100, me?.hp ?? 100))}%` }}
              />
            </div>
            <span className="h-3 w-px bg-white/20" />
            <div className="flex items-center gap-1">
              <Shield className="w-3 h-3 text-slate-200 fill-white/10 shrink-0" />
              <span className="font-mono-tabular text-[13px] font-bold text-white leading-none">
                {me?.armor ?? 0}
              </span>
            </div>
            {me?.hasCore && (
              <span className="text-[9px] font-bold text-[#FF3B4E] uppercase tracking-wider">CORE</span>
            )}
            {isCloaked && (
              <span className="text-[9px] font-bold text-violet-300 uppercase tracking-wider">CLOAK</span>
            )}
            {isOverdrive && (
              <span className="text-[9px] font-bold text-amber-300 uppercase tracking-wider">SURGE</span>
            )}
            {inVeil && (
              <span className="text-[9px] font-bold text-[#00E5CC] uppercase tracking-wider">VEIL</span>
            )}
            {isArmorRegen && (
              <span className="text-[9px] font-bold text-teal-300 uppercase tracking-wider">REGEN</span>
            )}
            {isSlowed && (
              <span className="text-[9px] font-bold text-cyan-300 uppercase tracking-wider">SLOW</span>
            )}
          </div>

          {/* Compact 3-Slot Touch Weapon Switcher */}
          <div className="flex items-center gap-1">
            {(() => {
              const weaponId = (me?.primaryWeapon ?? 'vanguard_ar') as WeaponId;
              const hasWeapon = Boolean(me?.primaryWeapon);
              const isActive = activeSlot === 1;
              const spec = WEAPONS[weaponId];
              return (
                <button
                  type="button"
                  onClick={() => onSelectWeaponSlot?.(1)}
                  className={`relative h-11 w-[108px] rounded-md border flex items-center justify-between px-2 transition-colors active:scale-95 ${
                    isActive
                      ? 'bg-[#0F242B]/82 border-[#00E5CC]'
                      : 'bg-[#0B0F17]/68 border-white/14'
                  } ${!hasWeapon ? 'opacity-40' : ''}`}
                >
                  <WeaponSilhouette
                    weaponId={weaponId}
                    facing="left"
                    className={`w-14 h-5 ${isActive ? 'text-white' : 'text-slate-300/75'}`}
                  />
                  {spec.magSize > 0 && hasWeapon && (
                    <span className="font-mono-tabular text-[11px] font-bold text-white leading-none">
                      {isActive && me?.reloading ? 'REL' : `${isActive ? me?.ammoInMag ?? spec.magSize : spec.magSize}`}
                    </span>
                  )}
                </button>
              );
            })()}

            {(() => {
              const weaponId = (me?.secondaryWeapon ?? 'kestrel_9') as WeaponId;
              const isActive = activeSlot === 2;
              const spec = WEAPONS[weaponId];
              return (
                <button
                  type="button"
                  onClick={() => onSelectWeaponSlot?.(2)}
                  className={`relative h-11 w-[74px] rounded-md border flex items-center justify-between px-1.5 transition-colors active:scale-95 ${
                    isActive
                      ? 'bg-[#0F242B]/82 border-[#00E5CC]'
                      : 'bg-[#0B0F17]/68 border-white/14'
                  }`}
                >
                  <WeaponSilhouette
                    weaponId={weaponId}
                    facing="left"
                    className={`w-9 h-5 ${isActive ? 'text-white' : 'text-slate-300/75'}`}
                  />
                  {isActive && spec.magSize > 0 && (
                    <span className="font-mono-tabular text-[11px] font-bold text-white leading-none">
                      {me?.reloading ? 'REL' : `${me?.ammoInMag ?? spec.magSize}`}
                    </span>
                  )}
                </button>
              );
            })()}

            <button
              type="button"
              onClick={() => onSelectWeaponSlot?.(3)}
              className={`h-11 w-[52px] rounded-md border flex items-center justify-center px-1.5 transition-colors active:scale-95 ${
                activeSlot === 3
                  ? 'bg-[#0F242B]/82 border-[#00E5CC]'
                  : 'bg-[#0B0F17]/68 border-white/14'
              }`}
              aria-label="Melee Knife"
            >
              <WeaponSilhouette
                weaponId="tactical_knife"
                className={`w-8 h-5 ${activeSlot === 3 ? 'text-white' : 'text-slate-300/75'}`}
              />
            </button>

            {onDropWeapon && activeSlot === 1 && me?.primaryWeapon && (
              <button
                type="button"
                onClick={onDropWeapon}
                className="w-11 h-11 rounded-md bg-[#0B0F17]/68 border border-white/14 text-slate-300 flex items-center justify-center active:scale-95"
                aria-label="Drop Primary Weapon"
                title="Drop Weapon"
              >
                <ArrowDownToLine className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-end gap-1.5 z-20 pointer-events-auto">
          {/* Slot 1: Primary Weapon */}
          {(() => {
            const weaponId = (me?.primaryWeapon ?? 'vanguard_ar') as WeaponId;
            const hasWeapon = Boolean(me?.primaryWeapon);
            const isActive = activeSlot === 1;
            const spec = WEAPONS[weaponId];
            return (
              <button
                type="button"
                onClick={() => onSelectWeaponSlot?.(1)}
                className={`relative h-[54px] w-[138px] sm:w-[152px] rounded-[4px] border-[1.5px] transition-all flex items-center justify-center px-2 cursor-pointer ${
                  isActive
                    ? 'bg-[#0F242B]/78 border-[#00E5CC] shadow-[0_0_12px_rgba(0,229,204,0.22)]'
                    : 'bg-[#121720]/70 border-white/16 hover:border-white/30'
                } ${!hasWeapon ? 'opacity-45' : ''}`}
              >
                <WeaponSilhouette
                  weaponId={weaponId}
                  facing="left"
                  className={`w-[96px] sm:w-[108px] h-7 ${isActive ? 'text-white' : 'text-slate-300/75'}`}
                />
                {isActive && spec.magSize > 0 && (
                  <div className="absolute bottom-1 right-2 font-mono-tabular leading-none flex items-baseline gap-0.5">
                    <span className="text-[14px] font-bold text-white">{me?.ammoInMag ?? spec.magSize}</span>
                    <span className="text-[11px] text-white/65">/ {me?.reserveAmmo ?? spec.reserveAmmo}</span>
                  </div>
                )}
                {isActive && me?.reloading && (
                  <span className="absolute top-1 left-2 text-[9px] font-bold tracking-wider text-amber-400 uppercase">
                    Reloading
                  </span>
                )}
              </button>
            );
          })()}

          {/* Slot 2: Sidearm Pistol */}
          {(() => {
            const weaponId = (me?.secondaryWeapon ?? 'kestrel_9') as WeaponId;
            const isActive = activeSlot === 2;
            const spec = WEAPONS[weaponId];
            return (
              <button
                type="button"
                onClick={() => onSelectWeaponSlot?.(2)}
                className={`relative h-[54px] w-[84px] sm:w-[92px] rounded-[4px] border-[1.5px] transition-all flex items-center justify-center px-2 cursor-pointer ${
                  isActive
                    ? 'bg-[#0F242B]/78 border-[#00E5CC] shadow-[0_0_12px_rgba(0,229,204,0.22)]'
                    : 'bg-[#121720]/70 border-white/16 hover:border-white/30'
                }`}
              >
                <WeaponSilhouette
                  weaponId={weaponId}
                  facing="left"
                  className={`w-12 sm:w-14 h-7 ${isActive ? 'text-white' : 'text-slate-300/75'}`}
                />
                {isActive && spec.magSize > 0 && (
                  <div className="absolute bottom-1 right-1.5 font-mono-tabular leading-none flex items-baseline gap-0.5">
                    <span className="text-[13px] font-bold text-white">{me?.ammoInMag ?? spec.magSize}</span>
                    <span className="text-[10px] text-white/65">/ {me?.reserveAmmo ?? spec.reserveAmmo}</span>
                  </div>
                )}
              </button>
            );
          })()}

          {/* Slot 3: Tactical Melee with Slanted Right Edge & Crisp Border */}
          {(() => {
            const isActive = activeSlot === 3;
            return (
              <button
                type="button"
                onClick={() => onSelectWeaponSlot?.(3)}
                className="relative h-[54px] w-[96px] sm:w-[106px] flex items-center justify-center pr-2 cursor-pointer group"
              >
                <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 106 54" preserveAspectRatio="none">
                  <path
                    d="M1 3 Q1 1 3 1 L90 1 L105 53 L3 53 Q1 53 1 51 Z"
                    fill={isActive ? 'rgba(15, 36, 43, 0.78)' : 'rgba(18, 23, 32, 0.70)'}
                    stroke={isActive ? '#00E5CC' : 'rgba(255, 255, 255, 0.16)'}
                    strokeWidth="1.5"
                  />
                </svg>
                <WeaponSilhouette
                  weaponId="tactical_knife"
                  className={`relative z-10 w-16 h-7 ${isActive ? 'text-white' : 'text-slate-300/75 group-hover:text-white'}`}
                />
              </button>
            );
          })()}
        </div>
      )}

      {/* Bottom Right: Agent Unique Passive & Q / E / C / X Ability Bar (Desktop) */}
      {me && !isTouchDevice && matchState?.phase !== 'WAITING' && (() => {
        const agentSpec = AGENT_BY_ID[me.agentId] ?? AGENT_BY_ID.kael;
        const keyForSlot: Record<AbilitySlot, string> = {
          Q: settings.keybinds.abilityQ.replace('Key', ''),
          E: settings.keybinds.abilityE.replace('Key', ''),
          C: settings.keybinds.abilityC.replace('Key', ''),
          X: settings.keybinds.abilityX.replace('Key', ''),
        };

        return (
          <div className="absolute bottom-3 right-3 flex flex-col items-end gap-1.5 z-20 pointer-events-auto">
            {/* Passive Trait & Active Buff Strip */}
            <div className="flex flex-wrap items-center justify-end gap-1.5 px-2.5 py-1 rounded bg-[#10151C]/86 border border-white/14 text-[10px]">
              <span className="font-bold uppercase tracking-wider" style={{ color: agentSpec.accentColor }}>
                {agentSpec.name}
              </span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-200 font-semibold">{agentSpec.passive.name}</span>
              <span className="text-slate-400 font-mono-tabular">({agentSpec.passive.shortTag})</span>
              {isCloaked && (
                <span className="px-1.5 py-0.5 rounded bg-violet-500/25 border border-violet-400/60 text-violet-200 font-bold uppercase">
                  Cloaked
                </span>
              )}
              {isOverdrive && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/25 border border-amber-400/60 text-amber-200 font-bold uppercase">
                  Surge
                </span>
              )}
              {inVeil && (
                <span className="px-1.5 py-0.5 rounded bg-[#00D1B2]/25 border border-[#00D1B2]/60 text-[#00D1B2] font-bold uppercase">
                  Veil +20%
                </span>
              )}
              {isArmorRegen && (
                <span className="px-1.5 py-0.5 rounded bg-teal-500/20 border border-teal-400/50 text-teal-200 font-bold uppercase">
                  Armor +3/s
                </span>
              )}
              {isSlowed && (
                <span className="px-1.5 py-0.5 rounded bg-cyan-500/25 border border-cyan-400/60 text-cyan-200 font-bold uppercase">
                  Slowed
                </span>
              )}
            </div>

            {/* 4 Usable Agent Abilities */}
            <div className="flex items-end gap-1.5">
              {agentSpec.abilities.map((ab) => {
                const charges = me.abilityCharges?.[ab.slot] ?? 0;
                const cdUntil = me.abilityCooldowns?.[ab.slot] ?? 0;
                const cdSec = cdUntil > now ? (cdUntil - now) / 1000 : 0;
                const ultReady = me.ultPoints >= me.ultRequired;
                const canCast = me.alive && (ab.isUltimate ? ultReady : charges > 0);
                const progressPct = ab.isUltimate
                  ? Math.min(100, Math.round(((me.ultPoints ?? 0) / Math.max(1, me.ultRequired)) * 100))
                  : cdSec > 0 && ab.cooldownSeconds > 0
                    ? Math.max(0, Math.min(100, Math.round((1 - cdSec / ab.cooldownSeconds) * 100)))
                    : charges > 0
                      ? 100
                      : 0;
                return (
                  <button
                    key={ab.slot}
                    type="button"
                    onClick={() => onUseAbility?.(ab.slot)}
                    title={`${ab.name}: ${ab.description}`}
                    className={`relative overflow-hidden w-[72px] h-[56px] rounded-[4px] border-[1.5px] px-1.5 py-1 flex flex-col justify-between text-left transition-all cursor-pointer ${
                      canCast
                        ? ab.isUltimate
                          ? 'bg-[#29131B]/88 border-[#FF3B4E] shadow-[0_0_12px_rgba(255,59,78,0.28)] hover:bg-[#361722]'
                          : 'bg-[#102029]/82 border-[#00E5CC]/65 hover:border-[#00E5CC]'
                        : 'bg-[#121720]/70 border-white/14 opacity-70'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className="px-1 rounded bg-white/10 text-[10px] font-bold font-mono-tabular text-white">
                        {keyForSlot[ab.slot]}
                      </span>
                      <span className="text-[10px] font-mono-tabular font-bold text-[#00E5CC]">
                        {ab.isUltimate ? (
                          <span className={ultReady ? 'text-[#FF3B4E]' : 'text-slate-300'}>
                            {ultReady ? 'READY' : `${me.ultPoints}/${me.ultRequired}`}
                          </span>
                        ) : cdSec > 0 && charges === 0 ? (
                          <span className="text-amber-300">{cdSec.toFixed(1)}s</span>
                        ) : (
                          `${charges}/${ab.maxCharges}`
                        )}
                      </span>
                    </div>
                    <div className="text-[10px] font-semibold text-white truncate leading-tight pb-0.5">
                      {ab.name}
                    </div>
                    <div className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-white/10">
                      <div
                        className="h-full transition-all duration-150"
                        style={{
                          width: `${progressPct}%`,
                          backgroundColor: ab.isUltimate ? '#FF3B4E' : agentSpec.accentColor,
                        }}
                      />
                    </div>
                    {!ab.isUltimate && charges > 0 && charges < ab.maxCharges && cdSec > 0 && (
                      <div className="absolute top-0.5 right-0.5 px-1 rounded bg-[#0B0E14]/90 border border-white/15 text-[8px] font-mono-tabular text-amber-300">
                        +{cdSec.toFixed(0)}s
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Tab Scoreboard Overlay with MVP, Assists, Damage, Voice Mute & Surrender */}
      {showScoreboard && matchState && (
        <div
          onClick={() => onCloseScoreboard?.()}
          className="absolute inset-0 flex items-center justify-center bg-black/55 pointer-events-auto p-4 z-40"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[88vh] overflow-y-auto bg-[#0F141D] border border-white/15 rounded-lg p-4 sm:p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <h2 className="font-display text-lg font-bold text-white">{matchState.roomName}</h2>
                <p className="text-xs text-slate-400">
                  {map.name} · {getModeDisplayName(matchState.mode)} · Invite Code:{' '}
                  <span className="font-mono-tabular text-[#00D1B2]">{matchState.inviteCode}</span>
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <div className="font-mono-tabular text-sm text-slate-300">
                  Attackers {matchState.scoreAttacker} — {matchState.scoreDefender} Defenders
                </div>
                {(matchState.mode === 'competitive' || matchState.mode === 'unrated') &&
                  !matchState.surrenderVote && (
                    <button
                      type="button"
                      onClick={() => multiplayerClient.surrenderVote('start')}
                      className="px-2.5 py-1.5 rounded bg-[#1B2332] hover:bg-[#FF3B4E] text-[11px] font-semibold text-white flex items-center gap-1"
                    >
                      <Flag className="w-3 h-3" /> FF
                    </button>
                  )}
                {onCloseScoreboard && (
                  <button
                    type="button"
                    onClick={onCloseScoreboard}
                    className="w-9 h-9 rounded-md bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                    aria-label="Close Scoreboard"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-slate-400 border-b border-white/10">
                    <th className="py-2">Operative</th>
                    <th className="py-2">Team</th>
                    <th className="py-2">Agent</th>
                    <th className="py-2 text-right">K</th>
                    <th className="py-2 text-right">D</th>
                    <th className="py-2 text-right">A</th>
                    <th className="py-2 text-right">HS</th>
                    <th className="py-2 text-right">DMG</th>
                    <th className="py-2 text-right">VC</th>
                    <th className="py-2 text-right">Voice</th>
                  </tr>
                </thead>
                <tbody>
                  {matchState.players.map((p) => {
                    const muted = voiceChatManager.isPlayerMuted(p.id);
                    const isMvp = matchState.mvpPlayerId === p.id;
                    return (
                      <tr key={p.id} className={`border-b border-white/5 ${p.id === myId ? 'bg-white/5' : ''}`}>
                        <td className="py-2 font-semibold text-white flex items-center gap-1.5">
                          <span>
                            {p.name} {p.id === myId ? '(You)' : ''}
                          </span>
                          {p.isBot && (
                            <span className="px-1 py-0.5 rounded bg-slate-700/70 text-slate-300 text-[9px] font-mono-tabular">
                              BOT
                            </span>
                          )}
                          {isMvp && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-300 text-[10px] font-bold flex items-center gap-0.5">
                              <Award className="w-2.5 h-2.5" /> MVP
                            </span>
                          )}
                        </td>
                        <td className={`py-2 font-semibold ${p.team === 'ATTACKER' ? 'text-[#FF3B4E]' : p.team === 'DEFENDER' ? 'text-[#00D1B2]' : 'text-slate-300'}`}>
                          {p.team}
                        </td>
                        <td className="py-2 text-slate-300">{AGENT_BY_ID[p.agentId]?.name ?? p.agentId}</td>
                        <td className="py-2 text-right font-mono-tabular text-white">{p.kills}</td>
                        <td className="py-2 text-right font-mono-tabular text-slate-300">{p.deaths}</td>
                        <td className="py-2 text-right font-mono-tabular text-slate-300">{p.assists}</td>
                        <td className="py-2 text-right font-mono-tabular text-slate-300">{p.headshots}</td>
                        <td className="py-2 text-right font-mono-tabular text-slate-300">{p.damageDealt}</td>
                        <td className="py-2 text-right font-mono-tabular text-amber-400">{p.credits}</td>
                        <td className="py-2 text-right">
                          {p.id !== myId && !p.isBot && (
                            <button
                              type="button"
                              onClick={() => {
                                voiceChatManager.toggleMutePlayer(p.id);
                                setMuteVersion((v: number) => v + 1);
                              }}
                              className={`p-1 rounded border ${
                                muted
                                  ? 'bg-[#FF3B4E]/20 border-[#FF3B4E]/50 text-[#FF3B4E]'
                                  : p.voiceSpeaking
                                    ? 'bg-[#00D1B2]/25 border-[#00D1B2] text-[#00D1B2]'
                                    : 'bg-[#161B26] border-white/10 text-slate-400'
                              }`}
                              title={muted ? 'Unmute Player' : 'Mute Player'}
                            >
                              {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      {/* Radial Tactical Ping Wheel Modal */}
      {pingWheelOpen && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/50 pointer-events-auto p-4 z-50">
          <div className="w-full max-w-sm bg-[#0F141D] border border-[#00D1B2]/60 rounded-xl p-5 text-center space-y-3 shadow-2xl">
            <div className="font-display text-lg font-bold text-white uppercase tracking-wider">
              Tactical Comms Wheel
            </div>
            <p className="text-xs text-slate-400">Select a team tactical ping callout:</p>
            <div className="grid grid-cols-2 gap-2 pt-1">
              {[
                ['enemy_spotted', 'Enemy Spotted', '#FF3B4E'],
                ['holding_site', 'Holding Site', '#00D1B2'],
                ['rotating', 'Rotating', '#FACC15'],
                ['need_healing', 'Need Healing', '#34D399'],
                ['cover_me', 'Cover Me', '#60A5FA'],
                ['caution', 'Caution Area', '#F97316'],
              ].map(([kind, label, color]) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => onSendRadialPing(kind as Parameters<typeof onSendRadialPing>[0])}
                  className="p-3 rounded-lg border border-white/10 hover:border-white/30 bg-[#141A26] text-white text-xs font-bold flex items-center justify-center gap-2 transition-transform active:scale-95"
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: color }} />
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClosePingWheel}
              className="w-full py-2 rounded-lg bg-[#1B2332] text-slate-300 hover:text-white text-xs font-semibold mt-2"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
