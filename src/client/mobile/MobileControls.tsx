import React, { useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Move,
  PackageOpen,
  RotateCw,
} from 'lucide-react';
import { AGENT_BY_ID } from '../../../shared/constants/agents.ts';
import { DEFAULT_MOBILE_LAYOUT, MOBILE_LAYOUT_PRESETS } from '../../../shared/constants/progression.ts';
import { WEAPONS } from '../../../shared/constants/weapons.ts';
import type {
  GameSettings,
  MobileButtonId,
  MobileLayoutConfig,
  PlayerNetState,
  RoomMatchState,
} from '../../../shared/types/game.ts';
import type { FPSController } from '../gameplay/FPSController.ts';

interface MobileControlsProps {
  controller: FPSController | null;
  player: PlayerNetState | undefined;
  matchState: RoomMatchState | null;
  settings: GameSettings;
  customizingHud?: boolean;
  onCloseHudCustomizer?: () => void;
  onUpdateSettings: (patch: Partial<GameSettings>) => void;
}

export const MobileControls: React.FC<MobileControlsProps> = React.memo(({
  controller,
  player,
  matchState,
  settings,
  customizingHud = false,
  onCloseHudCustomizer,
  onUpdateSettings,
}) => {
  const [editMode, setEditMode] = useState(false);
  const [, setControlVersion] = useState(0);
  const [viewportScale, setViewportScale] = useState(() =>
    typeof window !== 'undefined' ? Math.min(1, Math.max(0.78, window.innerHeight / 520)) : 1
  );

  React.useEffect(() => {
    const onResize = () => {
      setViewportScale(Math.min(1, Math.max(0.78, window.innerHeight / 520)));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  React.useEffect(() => {
    return () => {
      if (controller) {
        controller.mobileInput.moveX = 0;
        controller.mobileInput.moveY = 0;
        controller.mobileInput.firing = false;
        controller.mobileInput.ads = false;
        controller.mobileInput.sprinting = false;
        controller.mobileInput.crouching = false;
      }
    };
  }, [controller]);

  const clockOffsetRef = useRef({ lastServerTime: 0, offsetMs: 0 });
  if (matchState?.serverTime && matchState.serverTime !== clockOffsetRef.current.lastServerTime) {
    clockOffsetRef.current.lastServerTime = matchState.serverTime;
    clockOffsetRef.current.offsetMs = matchState.serverTime - Date.now();
  }

  const lastTouchTs = useRef(0);
  const markTouch = () => {
    lastTouchTs.current = performance.now();
  };
  const isSyntheticClick = () => performance.now() - lastTouchTs.current < 450;

  const joyTouchId = useRef<number | null>(null);
  const joyCenter = useRef({ x: 0, y: 0 });
  const joyMaxR = useRef(46);
  const joyKnobRef = useRef<HTMLDivElement | null>(null);
  const joyVisualScale = useRef(1);
  const lookTouchId = useRef<number | null>(null);
  const lookLast = useRef({ x: 0, y: 0 });
  const fireLookTouchId = useRef<number | null>(null);
  const fireLookLast = useRef({ x: 0, y: 0 });
  const dragBtnRef = useRef<{ id: MobileButtonId; startX: number; startY: number; origX: number; origY: number } | null>(null);

  const setKnobTransform = (x: number, y: number, active: boolean) => {
    if (!joyKnobRef.current) return;
    joyKnobRef.current.style.transition = active ? 'none' : 'transform 110ms cubic-bezier(0.22, 1, 0.36, 1)';
    joyKnobRef.current.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  };

  const layout: MobileLayoutConfig = React.useMemo(() => {
    const preset = settings.mobileLayout?.preset ?? DEFAULT_MOBILE_LAYOUT.preset;
    const basePositions =
      preset === 'two_thumb' || preset === 'claw_4'
        ? MOBILE_LAYOUT_PRESETS[preset]
        : {
            ...DEFAULT_MOBILE_LAYOUT.positions,
            ...(settings.mobileLayout?.positions || {}),
          };
    return {
      ...DEFAULT_MOBILE_LAYOUT,
      ...(settings.mobileLayout || {}),
      positions: basePositions,
    };
  }, [settings.mobileLayout]);

  const opacity = settings.mobileHudOpacity;
  const globalScale = settings.mobileHudScale;
  const joyPos = layout.positions.joystick ?? DEFAULT_MOBILE_LAYOUT.positions.joystick;
  joyVisualScale.current = Math.max(0.5, globalScale * joyPos.scale * viewportScale);

  const updateMobileLayout = (patch: Partial<MobileLayoutConfig>) => {
    onUpdateSettings({
      mobileLayout: {
        ...layout,
        ...patch,
      },
    });
  };

  const applyPreset = (preset: 'two_thumb' | 'claw_4') => {
    updateMobileLayout({
      preset,
      leftFireButton: preset === 'claw_4' ? true : layout.leftFireButton,
      positions: { ...MOBILE_LAYOUT_PRESETS[preset] },
    });
  };

  const startDrag = (id: MobileButtonId, clientX: number, clientY: number) => {
    if (!editMode) return;
    const coord = layout.positions[id];
    dragBtnRef.current = { id, startX: clientX, startY: clientY, origX: coord.x, origY: coord.y };
  };

  const moveDrag = (clientX: number, clientY: number) => {
    if (!editMode || !dragBtnRef.current) return;
    const { id, startX, startY, origX, origY } = dragBtnRef.current;
    const dx = (clientX - startX) / (window.innerWidth || 1);
    const dy = (clientY - startY) / (window.innerHeight || 1);
    const nextX = Math.max(0.01, Math.min(0.90, origX + dx));
    const nextY = Math.max(0.08, Math.min(0.88, origY + dy));
    updateMobileLayout({
      preset: 'custom',
      positions: {
        ...layout.positions,
        [id]: { ...layout.positions[id], x: Number(nextX.toFixed(3)), y: Number(nextY.toFixed(3)) },
      },
    });
  };

  const endDrag = () => {
    dragBtnRef.current = null;
  };

  const clusterStyle = (id: MobileButtonId): React.CSSProperties => {
    const pos = layout.positions[id] ?? DEFAULT_MOBILE_LAYOUT.positions[id];
    const effScale = globalScale * pos.scale * viewportScale;
    return {
      left: `${pos.x * 100}%`,
      top: `${pos.y * 100}%`,
      opacity,
      transform: `scale(${effScale})`,
      transformOrigin: 'top left',
    };
  };

  const dragProps = (id: MobileButtonId) =>
    editMode
      ? {
          onTouchStart: (e: React.TouchEvent) => {
            e.preventDefault();
            e.stopPropagation();
            const t = e.changedTouches[0];
            startDrag(id, t.clientX, t.clientY);
          },
          onTouchMove: (e: React.TouchEvent) => {
            e.preventDefault();
            const t = e.changedTouches[0];
            moveDrag(t.clientX, t.clientY);
          },
          onTouchEnd: () => endDrag(),
          onMouseDown: (e: React.MouseEvent) => {
            e.preventDefault();
            startDrag(id, e.clientX, e.clientY);
          },
        }
      : {};

  const handleJoystickStart = (e: React.TouchEvent) => {
    if (editMode) return;
    if (joyTouchId.current !== null || !controller) return;
    e.preventDefault();
    const touch = e.changedTouches[0];
    joyTouchId.current = touch.identifier;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    joyCenter.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    joyMaxR.current = Math.max(30, rect.width * 0.34);
  };

  const handleJoystickMove = (e: React.TouchEvent) => {
    if (editMode) return;
    if (joyTouchId.current === null || !controller) return;
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === joyTouchId.current) {
        const maxR = joyMaxR.current;
        const dx = t.clientX - joyCenter.current.x;
        const dy = t.clientY - joyCenter.current.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.001) continue;
        const clamped = Math.min(maxR, dist);
        const dirX = dx / dist;
        const dirY = dy / dist;

        // Visual knob offset in local unscaled coordinates
        const localMaxR = 46;
        const visualRatio = clamped / maxR;
        setKnobTransform(dirX * visualRatio * localMaxR, dirY * visualRatio * localMaxR, true);

        // Inner deadzone (10%) with smooth continuous ramp
        const deadzone = 0.1;
        if (visualRatio <= deadzone) {
          controller.mobileInput.moveX = 0;
          controller.mobileInput.moveY = 0;
          controller.mobileInput.sprinting = false;
        } else {
          const mag = (visualRatio - deadzone) / (1 - deadzone);
          controller.mobileInput.moveX = dirX * mag;
          controller.mobileInput.moveY = -dirY * mag;
          if (visualRatio >= 0.88) controller.mobileInput.sprinting = true;
          else if (visualRatio < 0.74) controller.mobileInput.sprinting = false;
        }
      }
    }
  };

  const handleJoystickEnd = (e: React.TouchEvent) => {
    if (joyTouchId.current === null || !controller) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === joyTouchId.current) {
        joyTouchId.current = null;
        setKnobTransform(0, 0, false);
        controller.mobileInput.moveX = 0;
        controller.mobileInput.moveY = 0;
        controller.mobileInput.sprinting = false;
      }
    }
  };

  const handleLookStart = (e: React.TouchEvent) => {
    if (editMode) return;
    if (lookTouchId.current !== null) return;
    const t = e.changedTouches[0];
    lookTouchId.current = t.identifier;
    lookLast.current = { x: t.clientX, y: t.clientY };
  };

  const handleLookMove = (e: React.TouchEvent) => {
    if (editMode) return;
    if (lookTouchId.current === null || !controller) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === lookTouchId.current) {
        const dx = t.clientX - lookLast.current.x;
        const dy = t.clientY - lookLast.current.y;
        lookLast.current = { x: t.clientX, y: t.clientY };
        controller.applyTouchLook(dx, dy);
      }
    }
  };

  const handleLookEnd = (e: React.TouchEvent) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === lookTouchId.current) {
        lookTouchId.current = null;
      }
    }
  };

  const nearbyDrop =
    controller && matchState?.droppedWeapons
      ? matchState.droppedWeapons.find(
          (d) => Math.hypot(d.x - controller.pos.x, d.z - controller.pos.z) <= 2.6
        )
      : undefined;

  const showCoreBtn =
    editMode ||
    (matchState &&
      player?.alive &&
      ((player.team === 'ATTACKER' && matchState.phase === 'LIVE' && !matchState.corePlanted) ||
        (player.team === 'DEFENDER' && matchState.phase === 'PLANTED')));

  const isSpectating = Boolean(player && !player.alive && matchState?.phase !== 'BUY' && !editMode);

  return (
    <div
      className="fixed inset-0 pointer-events-none z-20 select-none"
      onMouseMove={(e) => editMode && moveDrag(e.clientX, e.clientY)}
      onMouseUp={() => editMode && endDrag()}
    >
      {/* Right-side invisible touch camera look pad */}
      {!editMode && (
        <div
          className="absolute top-12 right-0 bottom-0 left-[30%] pointer-events-auto touch-none"
          onTouchStart={handleLookStart}
          onTouchMove={handleLookMove}
          onTouchEnd={handleLookEnd}
          onTouchCancel={handleLookEnd}
        />
      )}

      {/* Mobile HUD Customizer drawer (opened from Pause/Settings menu) */}
      {customizingHud && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 w-72 max-h-[75vh] overflow-y-auto p-3.5 rounded-lg bg-[#0F141D]/95 border border-white/20 pointer-events-auto space-y-3 text-xs z-40 shadow-2xl">
          <div className="flex items-center justify-between font-semibold text-white">
            <span>Touch Layout & Claw HUD</span>
            <button
              type="button"
              onClick={() => {
                setEditMode(false);
                onCloseHudCustomizer?.();
              }}
              className="text-[#00D1B2] font-bold"
            >
              Done
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => applyPreset('two_thumb')}
              className={`py-1.5 rounded border font-semibold ${
                layout.preset === 'two_thumb'
                  ? 'bg-[#00D1B2] text-[#0B0E14] border-[#00D1B2]'
                  : 'bg-[#161B26] text-slate-300 border-white/10'
              }`}
            >
              2-Thumb
            </button>
            <button
              type="button"
              onClick={() => applyPreset('claw_4')}
              className={`py-1.5 rounded border font-semibold ${
                layout.preset === 'claw_4'
                  ? 'bg-[#00D1B2] text-[#0B0E14] border-[#00D1B2]'
                  : 'bg-[#161B26] text-slate-300 border-white/10'
              }`}
            >
              4-Finger Claw
            </button>
          </div>

          <button
            type="button"
            onClick={() => setEditMode((v) => !v)}
            className={`w-full py-2 rounded border font-bold flex items-center justify-center gap-1.5 ${
              editMode
                ? 'bg-[#FF3B4E] border-white text-white'
                : 'bg-[#1B2332] border-[#00D1B2]/40 text-[#00D1B2]'
            }`}
          >
            <Move className="w-3.5 h-3.5" />
            {editMode ? 'Dragging Active — Tap to Lock' : 'Drag & Move Buttons'}
          </button>

          <label className="block space-y-1 text-slate-300">
            <div className="flex justify-between">
              <span>Button Opacity</span>
              <span className="font-mono-tabular">{Math.round(opacity * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.35}
              max={1}
              step={0.05}
              value={opacity}
              onChange={(e) => onUpdateSettings({ mobileHudOpacity: Number(e.target.value) })}
              className="w-full accent-[#00D1B2]"
            />
          </label>

          <label className="block space-y-1 text-slate-300">
            <div className="flex justify-between">
              <span>Button Scale</span>
              <span className="font-mono-tabular">{globalScale.toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min={0.75}
              max={1.3}
              step={0.05}
              value={globalScale}
              onChange={(e) => onUpdateSettings({ mobileHudScale: Number(e.target.value) })}
              className="w-full accent-[#00D1B2]"
            />
          </label>

          <div className="space-y-1.5 pt-1 border-t border-white/10">
            <label className="flex items-center justify-between text-slate-200">
              <span>Auto-Fire (Enemy in Sight)</span>
              <input
                type="checkbox"
                checked={layout.autoFire}
                onChange={(e) => updateMobileLayout({ autoFire: e.target.checked })}
                className="accent-[#00D1B2] w-4 h-4"
              />
            </label>
            <label className="flex items-center justify-between text-slate-200">
              <span>Tap-to-ADS-Fire</span>
              <input
                type="checkbox"
                checked={layout.tapAdsFire}
                onChange={(e) => updateMobileLayout({ tapAdsFire: e.target.checked })}
                className="accent-[#00D1B2] w-4 h-4"
              />
            </label>
            <label className="flex items-center justify-between text-slate-200">
              <span>Left-Side Fire Button</span>
              <input
                type="checkbox"
                checked={layout.leftFireButton}
                onChange={(e) => updateMobileLayout({ leftFireButton: e.target.checked })}
                className="accent-[#00D1B2] w-4 h-4"
              />
            </label>
            <label className="flex items-center justify-between text-slate-200">
              <span>Haptic Vibration</span>
              <input
                type="checkbox"
                checked={layout.hapticsEnabled}
                onChange={(e) => updateMobileLayout({ hapticsEnabled: e.target.checked })}
                className="accent-[#00D1B2] w-4 h-4"
              />
            </label>
            <label className="flex items-center justify-between text-slate-200">
              <span>Gyroscope Aiming</span>
              <input
                type="checkbox"
                checked={settings.gyroEnabled}
                onChange={(e) => onUpdateSettings({ gyroEnabled: e.target.checked })}
                className="accent-[#00D1B2] w-4 h-4"
              />
            </label>
            <label className="flex items-center justify-between text-slate-200">
              <span>Mobile Aim Assist</span>
              <input
                type="checkbox"
                checked={settings.mobileAimAssist}
                onChange={(e) => onUpdateSettings({ mobileAimAssist: e.target.checked })}
                className="accent-[#00D1B2] w-4 h-4"
              />
            </label>
          </div>

          <button
            type="button"
            onClick={() => applyPreset('two_thumb')}
            className="w-full py-1.5 rounded bg-[#161B26] border border-white/10 text-slate-300 hover:text-white"
          >
            Reset Default Positions
          </button>
        </div>
      )}

      {/* Spectator Ally Switcher when dead */}
      {isSpectating && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-3 pointer-events-auto">
          <button
            type="button"
            onClick={() => controller?.cycleSpectator(-1)}
            className="px-4 py-2.5 rounded-lg bg-[#161B26]/90 border border-white/20 text-xs font-bold text-white flex items-center gap-1"
          >
            <ChevronLeft className="w-4 h-4" /> Prev Ally
          </button>
          <button
            type="button"
            onClick={() => controller?.cycleSpectator(1)}
            className="px-4 py-2.5 rounded-lg bg-[#161B26]/90 border border-white/20 text-xs font-bold text-white flex items-center gap-1"
          >
            Next Ally <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Ground Weapon Pickup Prompt */}
      {nearbyDrop && player?.alive && !editMode && (
        <button
          type="button"
          onTouchStart={(e) => {
            e.preventDefault();
            markTouch();
            controller?.tryPickupNearbyWeapon();
          }}
          onClick={() => {
            if (!isSyntheticClick()) controller?.tryPickupNearbyWeapon();
          }}
          className="absolute bottom-40 right-6 px-3.5 py-2 rounded-lg bg-[#00D1B2] text-[#0B0E14] text-xs font-bold flex items-center gap-1.5 shadow-lg pointer-events-auto"
        >
          <PackageOpen className="w-4 h-4" />
          Pick up {WEAPONS[nearbyDrop.weaponId]?.name}
        </button>
      )}

      {/* Active Combat Touch Clusters */}
      {(!isSpectating || editMode) && (
        <>
          {/* Virtual Movement Joystick */}
          <div
            className={`absolute w-32 h-32 rounded-full border bg-[#0B0F17]/55 backdrop-blur-sm pointer-events-auto touch-none flex items-center justify-center ${
              editMode ? 'border-dashed border-[#00D1B2]' : 'border-white/25'
            }`}
            style={clusterStyle('joystick')}
            onTouchStart={editMode ? dragProps('joystick').onTouchStart : handleJoystickStart}
            onTouchMove={editMode ? dragProps('joystick').onTouchMove : handleJoystickMove}
            onTouchEnd={editMode ? dragProps('joystick').onTouchEnd : handleJoystickEnd}
            onTouchCancel={handleJoystickEnd}
            onMouseDown={dragProps('joystick').onMouseDown}
          >
            {/* 4 Subtle Directional Arrows */}
            <svg className="absolute inset-0 w-full h-full pointer-events-none text-white/30" viewBox="0 0 100 100" fill="currentColor">
              <polygon points="50,7 46,13 54,13" />
              <polygon points="50,93 46,87 54,87" />
              <polygon points="7,50 13,46 13,54" />
              <polygon points="93,50 87,46 87,54" />
            </svg>
            <div
              ref={joyKnobRef}
              className="w-12 h-12 rounded-full bg-white/35 border border-white/60 shadow-md will-change-transform"
              style={{ transform: 'translate3d(0px, 0px, 0)' }}
            />
          </div>

          {/* Crouch & Sprint Toggles */}
          <div
            className={`absolute flex gap-2.5 pointer-events-auto ${editMode ? 'p-1 border border-dashed border-[#00D1B2] rounded' : ''}`}
            style={clusterStyle('crouch')}
            {...dragProps('crouch')}
          >
            <button
              type="button"
              onTouchStart={(e) => {
                if (editMode) return;
                e.preventDefault();
                markTouch();
                if (controller) {
                  controller.mobileInput.crouching = !controller.mobileInput.crouching;
                  setControlVersion((v) => v + 1);
                }
              }}
              onClick={() => {
                if (isSyntheticClick()) return;
                if (!editMode && controller) {
                  controller.mobileInput.crouching = !controller.mobileInput.crouching;
                  setControlVersion((v) => v + 1);
                }
              }}
              className={`w-[54px] h-[48px] rounded-lg bg-[#0B0F17]/68 backdrop-blur-sm border flex items-center justify-center shadow-md active:scale-95 transition-colors ${
                controller?.mobileInput.crouching ? 'border-[#00E5CC] text-[#00E5CC]' : 'border-white/15 text-white'
              }`}
              title="Crouch"
              aria-label="Crouch"
            >
              <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="10.5" cy="5.5" r="2.2" />
                <path d="M8.5 8.5c-1.2 0-2 .9-2 2.2v3.8l-2 3.5 1.8 1 2.2-3.5h2.5l.8 3.5h2.2l-1-4.8c-.2-.9-.9-1.5-1.8-1.5h-.7v-1.2l4.5.2v-1.6l-4.5-.2c-.6-.8-1.2-1.4-2-1.4zM16 11h5v1.6h-5V11z" />
              </svg>
            </button>
            <button
              type="button"
              onTouchStart={(e) => {
                if (editMode) return;
                e.preventDefault();
                markTouch();
                if (controller) {
                  controller.mobileInput.sprinting = !controller.mobileInput.sprinting;
                  setControlVersion((v) => v + 1);
                }
              }}
              onClick={() => {
                if (isSyntheticClick()) return;
                if (!editMode && controller) {
                  controller.mobileInput.sprinting = !controller.mobileInput.sprinting;
                  setControlVersion((v) => v + 1);
                }
              }}
              className={`w-[54px] h-[48px] rounded-lg bg-[#0B0F17]/68 backdrop-blur-sm border flex items-center justify-center shadow-md active:scale-95 transition-colors ${
                controller?.mobileInput.sprinting ? 'border-[#00E5CC] text-[#00E5CC]' : 'border-white/15 text-white'
              }`}
              title="Sprint"
              aria-label="Sprint"
            >
              <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="14.5" cy="4.5" r="2" />
                <path d="M12.2 7.4L9 9.5l-2.5-.8-.7 1.8 3.4 1.1 1.6-1 1.2 2.2-3.3 3.2-3.2-.5-.3 2 4.3.7 3.6-3.4 1.8 2.8-.8 3.8 2 .4 1.1-4.8-2.6-3.7 1.5-1.4 2.4 1.2.9-1.7-3.5-1.8c-.8-.4-1.7-.3-2.9.4z" />
              </svg>
            </button>
          </div>

          {/* Agent Q / E / C / X Touch Ability Buttons */}
          {(() => {
            const agentSpec = AGENT_BY_ID[player?.agentId ?? 'kael'] ?? AGENT_BY_ID.kael;
            const now = Date.now() + clockOffsetRef.current.offsetMs;
            return (
              <div
                className={`absolute flex items-center gap-1.5 pointer-events-auto ${
                  editMode ? 'p-1.5 border border-dashed border-[#00D1B2] rounded-lg' : ''
                }`}
                style={clusterStyle('abilities')}
                {...dragProps('abilities')}
              >
                {agentSpec.abilities.map((ab) => {
                  const charges = player?.abilityCharges?.[ab.slot] ?? 0;
                  const cdUntil = player?.abilityCooldowns?.[ab.slot] ?? 0;
                  const cdRem = cdUntil > now ? Math.ceil((cdUntil - now) / 100) / 10 : 0;
                  const ultReady = (player?.ultPoints ?? 0) >= (player?.ultRequired ?? 6);
                  const ready = ab.isUltimate ? ultReady : charges > 0;
                  const shortName = ab.name.split(' ')[0]?.slice(0, 6).toUpperCase() || ab.slot;
                  const progressPct = ab.isUltimate
                    ? Math.min(100, Math.round(((player?.ultPoints ?? 0) / Math.max(1, player?.ultRequired ?? 6)) * 100))
                    : cdRem > 0 && ab.cooldownSeconds > 0
                      ? Math.max(0, Math.min(100, Math.round((1 - cdRem / ab.cooldownSeconds) * 100)))
                      : charges > 0
                        ? 100
                        : 0;
                  return (
                    <button
                      key={ab.slot}
                      type="button"
                      onTouchStart={(e) => {
                        if (editMode) {
                          dragProps('abilities').onTouchStart?.(e);
                          return;
                        }
                        e.preventDefault();
                        markTouch();
                        controller?.castAbility(ab.slot);
                      }}
                      onClick={() => {
                        if (!isSyntheticClick() && !editMode) {
                          controller?.castAbility(ab.slot);
                        }
                      }}
                      className={`relative overflow-hidden w-[52px] h-[50px] rounded-lg bg-[#0B0F17]/70 backdrop-blur-sm border flex flex-col items-center justify-center shadow-lg active:scale-95 transition-colors ${
                        ready
                          ? ab.isUltimate
                            ? 'border-[#FF3B4E] text-white'
                            : 'border-[#00E5CC]/70 text-white'
                          : 'border-white/14 text-slate-400 opacity-75'
                      }`}
                      title={`${ab.name}: ${ab.description}`}
                      aria-label={`Cast ${ab.name}`}
                    >
                      <span className="text-[8px] font-bold tracking-wider text-slate-200 leading-none truncate max-w-[46px]">
                        {shortName}
                      </span>
                      <span
                        className={`text-[10px] font-mono-tabular font-bold mt-1 leading-none ${
                          ab.isUltimate && ultReady
                            ? 'text-[#FF3B4E]'
                            : cdRem > 0 && charges === 0
                              ? 'text-amber-300'
                              : 'text-[#00E5CC]'
                        }`}
                      >
                        {ab.isUltimate
                          ? ultReady
                            ? 'ULT'
                            : `${player?.ultPoints ?? 0}/${player?.ultRequired ?? 6}`
                          : cdRem > 0 && charges === 0
                            ? `${cdRem.toFixed(1)}s`
                            : `${charges}/${ab.maxCharges}`}
                      </span>
                      <div className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-white/10">
                        <div
                          className="h-full transition-all duration-150"
                          style={{
                            width: `${progressPct}%`,
                            backgroundColor: ab.isUltimate ? '#FF3B4E' : agentSpec.accentColor,
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })()}

          {/* Core Plant / Defuse Button */}
          {showCoreBtn && (
            <button
              type="button"
              style={clusterStyle('core')}
              onTouchStart={(e) => {
                if (editMode) {
                  dragProps('core').onTouchStart?.(e);
                  return;
                }
                e.preventDefault();
                controller?.triggerCoreAction('start');
              }}
              onTouchMove={(e) => editMode && dragProps('core').onTouchMove?.(e)}
              onTouchEnd={(e) => {
                if (editMode) {
                  dragProps('core').onTouchEnd?.();
                  return;
                }
                e.preventDefault();
                controller?.triggerCoreAction('stop');
              }}
              onMouseDown={dragProps('core').onMouseDown}
              className={`absolute w-[60px] h-[64px] rounded-xl bg-[#141A22]/86 border text-white flex flex-col items-center justify-center gap-1 shadow-xl pointer-events-auto active:scale-95 ${
                editMode ? 'border-dashed border-[#00D1B2]' : 'border-white/18'
              }`}
            >
              <svg className="w-6 h-6 text-white" viewBox="0 0 24 24" fill="currentColor">
                <path d="M8 2h2v3h4V3h2v2h1a2 2 0 012 2v13a2 2 0 01-2 2H7a2 2 0 01-2-2V7a2 2 0 012-2h1V2zm4 7a3.5 3.5 0 100 7 3.5 3.5 0 000-7zm0 1.8a1.7 1.7 0 110 3.4 1.7 1.7 0 010-3.4z" />
              </svg>
              <span className="tracking-widest uppercase text-[9px] font-semibold">
                {player?.team === 'ATTACKER' ? 'PLANT' : 'DEFUSE'}
              </span>
            </button>
          )}

          {/* Reload Button */}
          <button
            type="button"
            style={clusterStyle('reload')}
            onTouchStart={(e) => {
              if (editMode) {
                dragProps('reload').onTouchStart?.(e);
                return;
              }
              e.preventDefault();
              markTouch();
              controller?.triggerReload();
            }}
            onTouchMove={(e) => editMode && dragProps('reload').onTouchMove?.(e)}
            onTouchEnd={() => editMode && dragProps('reload').onTouchEnd?.()}
            onMouseDown={dragProps('reload').onMouseDown}
            onClick={() => {
              if (!isSyntheticClick() && !editMode) controller?.triggerReload();
            }}
            className={`absolute w-12 h-12 rounded-full bg-[#141A22]/85 border flex items-center justify-center text-white pointer-events-auto active:scale-95 ${
              editMode ? 'border-dashed border-[#00D1B2]' : 'border-white/18'
            }`}
            aria-label="Reload"
          >
            <RotateCw className="w-5 h-5" />
          </button>

          {/* ADS / Tap-to-ADS-Fire Button */}
          <button
            type="button"
            style={clusterStyle('ads')}
            onTouchStart={(e) => {
              if (editMode) {
                dragProps('ads').onTouchStart?.(e);
                return;
              }
              e.preventDefault();
              markTouch();
              if (!controller) return;
              const t = e.changedTouches[0];
              if (t && lookTouchId.current === null) {
                lookTouchId.current = t.identifier;
                lookLast.current = { x: t.clientX, y: t.clientY };
              }
              if (layout.tapAdsFire) {
                controller.mobileInput.ads = true;
                controller.mobileInput.firing = true;
              } else {
                controller.mobileInput.ads = !controller.mobileInput.ads;
              }
              setControlVersion((v) => v + 1);
            }}
            onTouchMove={(e) => {
              if (editMode) {
                dragProps('ads').onTouchMove?.(e);
                return;
              }
              handleLookMove(e);
            }}
            onTouchEnd={(e) => {
              if (editMode) {
                dragProps('ads').onTouchEnd?.();
                return;
              }
              e.preventDefault();
              handleLookEnd(e);
              if (controller && layout.tapAdsFire) {
                controller.mobileInput.ads = false;
                controller.mobileInput.firing = false;
                setControlVersion((v) => v + 1);
              }
            }}
            onTouchCancel={(e) => {
              handleLookEnd(e);
              if (controller && layout.tapAdsFire) {
                controller.mobileInput.ads = false;
                controller.mobileInput.firing = false;
                setControlVersion((v) => v + 1);
              }
            }}
            onMouseDown={dragProps('ads').onMouseDown}
            onClick={() => {
              if (isSyntheticClick()) return;
              if (!editMode && controller && !layout.tapAdsFire) {
                controller.mobileInput.ads = !controller.mobileInput.ads;
                setControlVersion((v) => v + 1);
              }
            }}
            className={`absolute w-14 h-14 rounded-full bg-[#141A22]/85 border flex items-center justify-center pointer-events-auto active:scale-95 ${
              editMode
                ? 'border-dashed border-[#00D1B2] text-white'
                : controller?.mobileInput.ads
                  ? 'border-[#00E5CC] text-[#00E5CC]'
                  : 'border-white/18 text-white'
            }`}
            aria-label="Aim down sights"
          >
            <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
              <circle cx="12" cy="12" r="6.5" />
              <line x1="12" y1="2.5" x2="12" y2="7" />
              <line x1="12" y1="17" x2="12" y2="21.5" />
              <line x1="2.5" y1="12" x2="7" y2="12" />
              <line x1="17" y1="12" x2="21.5" y2="12" />
              <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
            </svg>
          </button>

          {/* Jump Button (Icon-only circular button matching reference) */}
          <button
            type="button"
            style={clusterStyle('jump')}
            onTouchStart={(e) => {
              if (editMode) {
                dragProps('jump').onTouchStart?.(e);
                return;
              }
              e.preventDefault();
              markTouch();
              controller?.triggerJump();
            }}
            onTouchMove={(e) => editMode && dragProps('jump').onTouchMove?.(e)}
            onTouchEnd={() => editMode && dragProps('jump').onTouchEnd?.()}
            onMouseDown={dragProps('jump').onMouseDown}
            onClick={() => {
              if (!isSyntheticClick() && !editMode) controller?.triggerJump();
            }}
            className={`absolute w-14 h-14 rounded-full bg-[#141A22]/85 border text-white flex items-center justify-center pointer-events-auto active:scale-95 ${
              editMode ? 'border-dashed border-[#00D1B2]' : 'border-white/18'
            }`}
            aria-label="Jump"
          >
            <svg className="w-7 h-7" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="13" cy="4.2" r="2" />
              <path d="M11 7.2L7.8 9.4l1.2 1.6 2.5-1.6.9 2.3-3.4 3.2-2.6-.6-.4 1.9 3.6.9 3.2-2.9 1.6 2.6-.7 3.7 1.9.4 1-4.8-2.3-3.7 1.5-1.5 2.5 1.1.8-1.7-3.4-1.6c-.8-.4-1.8-.3-2.5.4z" />
            </svg>
          </button>

          {/* Left-Side Claw Fire Button */}
          {(layout.leftFireButton || editMode) && (
            <button
              type="button"
              style={clusterStyle('leftFire')}
              onTouchStart={(e) => {
                if (editMode) {
                  dragProps('leftFire').onTouchStart?.(e);
                  return;
                }
                e.preventDefault();
                if (controller) controller.mobileInput.firing = true;
              }}
              onTouchMove={(e) => editMode && dragProps('leftFire').onTouchMove?.(e)}
              onTouchEnd={(e) => {
                if (editMode) {
                  dragProps('leftFire').onTouchEnd?.();
                  return;
                }
                e.preventDefault();
                if (controller) controller.mobileInput.firing = false;
              }}
              onTouchCancel={() => {
                if (controller) controller.mobileInput.firing = false;
              }}
              onMouseDown={dragProps('leftFire').onMouseDown}
              className={`absolute w-20 h-20 rounded-full bg-[#141A22]/75 border border-[#FF3B4E] shadow-2xl flex items-center justify-center text-white pointer-events-auto ${
                editMode ? 'border-dashed border-[#00D1B2]' : ''
              }`}
              aria-label="Left Fire"
            >
              <svg className="w-8 h-8 text-white -rotate-45" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2c1.4 2.4 2.4 5 2.5 7.5V18H9.5V9.5C9.6 7 10.6 4.4 12 2zm-3 17h6v1.5H9V19zm-.5 2h7v1.5h-7V21z" />
              </svg>
            </button>
          )}

          {/* Primary Right Fire Button (supports independent thumb-drag aiming while holding fire) */}
          <button
            type="button"
            style={clusterStyle('fire')}
            onTouchStart={(e) => {
              if (editMode) {
                dragProps('fire').onTouchStart?.(e);
                return;
              }
              e.preventDefault();
              const t = e.changedTouches[0];
              if (t) {
                fireLookTouchId.current = t.identifier;
                fireLookLast.current = { x: t.clientX, y: t.clientY };
              }
              if (controller) controller.mobileInput.firing = true;
            }}
            onTouchMove={(e) => {
              if (editMode) {
                dragProps('fire').onTouchMove?.(e);
                return;
              }
              if (fireLookTouchId.current === null || !controller) return;
              for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i];
                if (t.identifier === fireLookTouchId.current) {
                  const dx = t.clientX - fireLookLast.current.x;
                  const dy = t.clientY - fireLookLast.current.y;
                  fireLookLast.current = { x: t.clientX, y: t.clientY };
                  controller.applyTouchLook(dx, dy);
                }
              }
            }}
            onTouchEnd={(e) => {
              if (editMode) {
                dragProps('fire').onTouchEnd?.();
                return;
              }
              e.preventDefault();
              for (let i = 0; i < e.changedTouches.length; i++) {
                if (e.changedTouches[i].identifier === fireLookTouchId.current) {
                  fireLookTouchId.current = null;
                }
              }
              if (controller) controller.mobileInput.firing = false;
            }}
            onTouchCancel={(e) => {
              for (let i = 0; i < e.changedTouches.length; i++) {
                if (e.changedTouches[i].identifier === fireLookTouchId.current) {
                  fireLookTouchId.current = null;
                }
              }
              if (controller) controller.mobileInput.firing = false;
            }}
            onMouseDown={dragProps('fire').onMouseDown}
            className={`absolute w-[88px] h-[88px] rounded-full bg-[#0B0F17]/74 backdrop-blur-sm shadow-2xl flex items-center justify-center text-white pointer-events-auto active:scale-95 ${
              editMode ? 'border border-dashed border-[#00D1B2]' : ''
            }`}
            aria-label="Fire"
          >
            <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100">
              <circle
                cx="50"
                cy="50"
                r="47"
                fill="none"
                stroke="rgba(255, 255, 255, 0.22)"
                strokeWidth="1.6"
              />
              <circle
                cx="50"
                cy="50"
                r="47"
                fill="none"
                stroke="#FF3B4E"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeDasharray="118 200"
                transform="rotate(-78 50 50)"
              />
            </svg>
            <svg className="w-10 h-10 text-white -rotate-45 drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)]" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2c1.45 2.4 2.45 5.1 2.55 7.6V18h-5.1V9.6C9.55 7.1 10.55 4.4 12 2zm-2.85 16.8h5.7v1.1h-5.7v-1.1zm-.55 1.8h6.8v1.4H8.6v-1.4z" />
            </svg>
          </button>
        </>
      )}
    </div>
  );
});
