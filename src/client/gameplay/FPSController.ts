import * as THREE from 'three';
import { AGENT_BY_ID } from '../../../shared/constants/agents.ts';
import { MAPS } from '../../../shared/constants/maps.ts';
import { WEAPONS } from '../../../shared/constants/weapons.ts';
import {
  PLAYER_EYE_CROUCH,
  PLAYER_EYE_STAND,
  raycastPlayerHitbox,
  raycastSphereTarget,
  raycastWorld,
  resolvePlayerPhysics,
} from '../../../shared/physics/collision.ts';
import type {
  AbilitySlot,
  ActiveAbilityObject,
  GameSettings,
  MapId,
  PlayerNetState,
  PracticeTargetState,
  RoomMatchState,
  WeaponId,
} from '../../../shared/types/game.ts';
import { mapEffectTypeToAbilityKind, soundEngine } from '../audio/SoundEngine.ts';
import type { Renderer3D } from '../engine/Renderer3D.ts';
import { multiplayerClient } from '../networking/MultiplayerClient.ts';
import { voiceChatManager } from '../voice/VoiceChatManager.ts';

export interface MobileInputState {
  moveX: number;
  moveY: number;
  firing: boolean;
  ads: boolean;
  sprinting: boolean;
  crouching: boolean;
}

export class FPSController {
  public pos = { x: 0, y: 0, z: 28 };
  public vel = { x: 0, y: 0, z: 0 };
  public yaw = 0;
  public pitch = 0;
  public eyeHeight = PLAYER_EYE_STAND;
  public grounded = true;
  public ads = false;
  public currentSpread = 0;
  public recoilPitchOffset = 0;
  public recoilYawOffset = 0;
  public pointerLocked = false;
  public activeSlot: 1 | 2 | 3 = 1;
  public spectateIndex = 0;

  private keys = new Set<string>();
  private mouseDown = false;
  private unlockedDragLook = false;
  private justFiredSemi = false;
  private lastShotMs = 0;
  private sprayCount = 0;
  private lastInputSendMs = 0;
  private lastFootstepMs = 0;
  private coyoteUntil = 0;
  private jumpBufferUntil = 0;
  private inputSeq = 1;
  private lastRoundSeen = -1;
  private lastPhaseSeen = '';
  private wasAlive = false;
  private gyroLastAlpha: number | null = null;
  private gyroLastBeta: number | null = null;
  private gyroSmoothAlpha = 0;
  private gyroSmoothBeta = 0;
  private lastWeaponIdKey = '';
  private remoteFootstepAt = new Map<string, number>();
  private slideTimer = 0;
  private slideCooldownUntil = 0;
  private slideDirX = 0;
  private slideDirZ = 0;
  private reloadRequestedUntil = 0;
  private pointerLockAcquiredAt = 0;
  private mouseDeltaX = 0;
  private mouseDeltaY = 0;
  private pendingMouseX = 0;
  private pendingMouseY = 0;
  private pendingTouchX = 0;
  private pendingTouchY = 0;
  private targetRecoilPitch = 0;
  private targetRecoilYaw = 0;
  private adsHoldDown = false;
  private adsPressAt = 0;
  private adsPreState = false;
  private cameraRoll = 0;
  private fovBoost = 0;
  private strafeTilt = 0;
  private visualPosY = 0;
  private hasVisualPosY = false;
  private landingDip = 0;
  private lastAbilityCastPerf = 0;
  private serverSnapGraceUntil = 0;
  private serverClockOffsetMs = 0;
  private lastServerTimeSeen = 0;
  private dashGlideTimer = 0;
  private dashDirX = 0;
  private dashDirZ = 0;
  private lastEffectiveAds = false;
  private lastSentCrouching = false;
  private lastSentSprinting = false;
  private lastSentSlot: 1 | 2 | 3 = 1;
  private lastSentX = 0;
  private lastSentZ = 0;
  private lastSentYaw = 0;
  private lastSentPitch = 0;

  private readonly _scratchOrigin = new THREE.Vector3();
  private readonly _scratchDir = new THREE.Vector3();
  private readonly _scratchDelta = new THREE.Vector3();
  private readonly _scratchBestDir = new THREE.Vector3();
  private readonly _scratchRight = new THREE.Vector3();
  private readonly _scratchUp = new THREE.Vector3();
  private readonly _scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  public mobileInput: MobileInputState = {
    moveX: 0,
    moveY: 0,
    firing: false,
    ads: false,
    sprinting: false,
    crouching: false,
  };

  private renderer3D: Renderer3D;
  private getSettings: () => GameSettings;
  private getMatchState: () => RoomMatchState | null;
  private getMyId: () => string;
  private onOpenBuyMenu: () => void;
  private onTogglePause: () => void;
  private onToggleScoreboard: (show: boolean) => void;
  private onOpenChat: () => void;
  private onTogglePingWheel: (open: boolean) => void;
  private uiBlocked = () => false;

  constructor(opts: {
    renderer3D: Renderer3D;
    getSettings: () => GameSettings;
    getMatchState: () => RoomMatchState | null;
    getMyId: () => string;
    isUiBlocked: () => boolean;
    onOpenBuyMenu: () => void;
    onTogglePause: () => void;
    onToggleScoreboard: (show: boolean) => void;
    onOpenChat: () => void;
    onTogglePingWheel: (open: boolean) => void;
  }) {
    this.renderer3D = opts.renderer3D;
    this.getSettings = opts.getSettings;
    this.getMatchState = opts.getMatchState;
    this.getMyId = opts.getMyId;
    this.uiBlocked = opts.isUiBlocked;
    this.onOpenBuyMenu = opts.onOpenBuyMenu;
    this.onTogglePause = opts.onTogglePause;
    this.onToggleScoreboard = opts.onToggleScoreboard;
    this.onOpenChat = opts.onOpenChat;
    this.onTogglePingWheel = opts.onTogglePingWheel;

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('deviceorientation', this.onDeviceOrientation);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  requestPointerLock(): void {
    const canvas = this.renderer3D.renderer.domElement;
    if (document.pointerLockElement !== canvas && canvas.requestPointerLock) {
      try {
        const req = canvas.requestPointerLock as (options?: { unadjustedMovement?: boolean }) => Promise<void> | void;
        const res = req.call(canvas, { unadjustedMovement: true });
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {
            try {
              const fallback = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
              if (fallback && typeof fallback.catch === 'function') fallback.catch(() => {});
            } catch {
              // Ignore
            }
          });
        }
      } catch {
        try {
          const fallback = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
          if (fallback && typeof fallback.catch === 'function') fallback.catch(() => {});
        } catch {
          // Mobile browsers use touch look
        }
      }
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
  }

  private onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer3D.renderer.domElement;
    if (this.pointerLocked) {
      this.pointerLockAcquiredAt = performance.now();
      this.pendingMouseX = 0;
      this.pendingMouseY = 0;
    } else {
      this.mouseDown = false;
      this.ads = false;
      this.adsHoldDown = false;
      this.pendingMouseX = 0;
      this.pendingMouseY = 0;
    }
  };

  private onWindowBlur = (): void => {
    this.keys.clear();
    this.mouseDown = false;
    this.unlockedDragLook = false;
    this.ads = false;
    this.adsHoldDown = false;
    this.pendingMouseX = 0;
    this.pendingMouseY = 0;
    this.pendingTouchX = 0;
    this.pendingTouchY = 0;
    this.mobileInput.firing = false;
    this.mobileInput.ads = false;
    this.mobileInput.moveX = 0;
    this.mobileInput.moveY = 0;
    this.mobileInput.sprinting = false;
    voiceChatManager.setPttActive(false);
  };

  private onContextMenu = (e: MouseEvent): void => {
    if (this.pointerLocked) e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) return;
    const kb = this.getSettings().keybinds;

    if (e.code === kb.buy) {
      e.preventDefault();
      this.onOpenBuyMenu();
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      this.onToggleScoreboard(true);
      return;
    }
    if (e.code === 'Enter' && !this.uiBlocked()) {
      e.preventDefault();
      this.exitPointerLock();
      this.onOpenChat();
      return;
    }
    if (e.code === 'Escape') {
      this.onTogglePause();
      return;
    }

    if (this.uiBlocked()) return;

    this.keys.add(e.code);
    if (e.repeat) return;
    if (e.code === kb.jump) {
      this.jumpBufferUntil = performance.now() + 140;
    }
    if (e.code === 'Digit1') this.switchWeaponSlot(1);
    if (e.code === 'Digit2') this.switchWeaponSlot(2);
    if (e.code === 'Digit3') this.switchWeaponSlot(3);
    if (e.code === kb.reload) this.triggerReload();
    if (e.code === kb.abilityQ) this.castAbility('Q');
    if (e.code === kb.abilityE) {
      // If standing directly on a dropped weapon while E is also interact/ability, prioritize pickup if within 2.3m
      const picked = this.tryPickupNearbyWeapon();
      if (!picked) this.castAbility('E');
    }
    if (e.code === kb.abilityC) this.castAbility('C');
    if (e.code === kb.abilityX) this.castAbility('X');
    if (e.code === kb.core) this.triggerCoreAction('start');
    if (e.code === kb.drop) this.triggerDropWeapon();
    if (e.code === kb.inspect) this.renderer3D.triggerInspect();
    if (e.code === kb.ping) {
      this.exitPointerLock();
      this.onTogglePingWheel(true);
    }
    if (e.code === kb.ptt) voiceChatManager.setPttActive(true);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    const kb = this.getSettings().keybinds;
    this.keys.delete(e.code);
    if (e.code === 'Tab') {
      this.onToggleScoreboard(false);
    }
    if (e.code === kb.core) {
      this.triggerCoreAction('stop');
    }
    if (e.code === kb.ptt) {
      voiceChatManager.setPttActive(false);
    }
  };

  private getAdsSensitivityScale(settings: GameSettings, isAds: boolean): number {
    const currentFov = this.renderer3D.camera?.fov ?? settings.fov;
    const baseFov = Math.max(40, settings.fov);
    if (!isAds && Math.abs(currentFov - baseFov) < 0.5) return 1;
    const baseTan = Math.tan(THREE.MathUtils.degToRad(baseFov * 0.5));
    const curTan = Math.tan(THREE.MathUtils.degToRad(Math.max(12, currentFov) * 0.5));
    const fovRatio = baseTan > 1e-4 ? curTan / baseTan : 1;
    if (!isAds) return Math.min(1.1, Math.max(0.2, fovRatio));
    const zoomAmount = Math.max(0, Math.min(1, (1 - fovRatio) / 0.35));
    const zoomBlend = 1 - (1 - settings.adsSensitivityMultiplier) * Math.max(0.45, zoomAmount);
    return fovRatio * zoomBlend;
  }

  private normalizeYaw(yaw: number): number {
    return Math.atan2(Math.sin(yaw), Math.cos(yaw));
  }

  private getTargetStickySlowdown(settings: GameSettings): number {
    if (!settings.mobileAimAssist) return 1;
    const state = this.getMatchState();
    if (!state) return 1;
    const myId = this.getMyId();
    const me = state.players.find((p) => p.id === myId);
    const myTeam = me?.team ?? 'NONE';

    this._scratchOrigin.set(this.pos.x, this.pos.y + this.eyeHeight, this.pos.z);
    this._scratchEuler.set(this.pitch, this.yaw, 0, 'YXZ');
    this._scratchDir.set(0, 0, -1).applyEuler(this._scratchEuler);

    let bestDot = 0.992;
    for (const p of state.players) {
      if (p.id === myId || !p.alive) continue;
      if (myTeam !== 'NONE' && p.team === myTeam) continue;
      this._scratchDelta.set(p.x - this._scratchOrigin.x, p.y + 1.32 - this._scratchOrigin.y, p.z - this._scratchOrigin.z).normalize();
      const dot = this._scratchDir.dot(this._scratchDelta);
      if (dot > bestDot) bestDot = dot;
    }
    for (const t of state.targets) {
      if (!t.alive) continue;
      this._scratchDelta.set(t.x - this._scratchOrigin.x, t.y + 1.25 - this._scratchOrigin.y, t.z - this._scratchOrigin.z).normalize();
      const dot = this._scratchDir.dot(this._scratchDelta);
      if (dot > bestDot) bestDot = dot;
    }
    if (bestDot > 0.992) {
      const strength = Math.min(1, (bestDot - 0.992) / 0.007);
      return 1 - strength * 0.42;
    }
    return 1;
  }

  private onMouseMove = (e: MouseEvent): void => {
    if (this.uiBlocked()) return;
    if (!this.pointerLocked && !this.unlockedDragLook) return;
    // Filter out Chromium PointerLock initial warp spike jumps right after lock
    if (this.pointerLocked && performance.now() - this.pointerLockAcquiredAt < 25) return;
    if (Math.abs(e.movementX) > 420 || Math.abs(e.movementY) > 420) return;

    const rawX = Math.max(-260, Math.min(260, e.movementX));
    const rawY = Math.max(-260, Math.min(260, e.movementY));
    this.pendingMouseX += rawX;
    this.pendingMouseY += rawY;
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.uiBlocked()) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl && targetEl !== this.renderer3D.renderer.domElement && targetEl.closest('button, input, select, textarea, a')) {
      return;
    }
    const state = this.getMatchState();
    const me = state?.players.find((p) => p.id === this.getMyId());
    if (me && !me.alive) {
      if (e.button === 0) this.cycleSpectator(1);
      else if (e.button === 2) this.cycleSpectator(-1);
      return;
    }
    if (!this.pointerLocked) {
      // Allow smooth unlocked drag-to-look while requesting pointer lock without firing an unintended bullet on lock click
      if (e.button === 0) this.unlockedDragLook = true;
      return;
    }
    if (e.button === 0) {
      this.mouseDown = true;
      this.justFiredSemi = false;
    } else if (e.button === 2) {
      // Hybrid ADS: instant engage on press; quick tap toggles, long hold exits on release
      this.adsHoldDown = true;
      this.adsPressAt = performance.now();
      this.adsPreState = this.ads;
      this.ads = true;
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.mouseDown = false;
      this.unlockedDragLook = false;
      this.justFiredSemi = false;
    } else if (e.button === 2) {
      if (this.adsHoldDown) {
        const heldMs = performance.now() - this.adsPressAt;
        if (heldMs >= 190) {
          this.ads = false;
        } else {
          this.ads = !this.adsPreState;
        }
        this.adsHoldDown = false;
      }
    }
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.pointerLocked || this.uiBlocked()) return;
    const order: Array<1 | 2 | 3> = [1, 2, 3];
    const idx = order.indexOf(this.activeSlot);
    const next = e.deltaY > 0 ? order[(idx + 1) % 3] : order[(idx + 2) % 3];
    this.switchWeaponSlot(next);
  };

  private onDeviceOrientation = (e: DeviceOrientationEvent): void => {
    const settings = this.getSettings();
    if (!settings.gyroEnabled || this.uiBlocked()) return;
    if (e.alpha === null || e.beta === null) return;
    if (this.gyroLastAlpha !== null && this.gyroLastBeta !== null) {
      let dAlpha = e.alpha - this.gyroLastAlpha;
      if (dAlpha > 180) dAlpha -= 360;
      if (dAlpha < -180) dAlpha += 360;
      let dBeta = e.beta - this.gyroLastBeta;

      // Deadzone micro-jitter clamp + exponential low-pass filter
      if (Math.abs(dAlpha) < 0.03) dAlpha = 0;
      if (Math.abs(dBeta) < 0.03) dBeta = 0;
      dAlpha = Math.max(-8, Math.min(8, dAlpha));
      dBeta = Math.max(-8, Math.min(8, dBeta));

      this.gyroSmoothAlpha = this.gyroSmoothAlpha * 0.42 + dAlpha * 0.58;
      this.gyroSmoothBeta = this.gyroSmoothBeta * 0.42 + dBeta * 0.58;

      const adsMult = this.getAdsSensitivityScale(settings, this.ads || this.mobileInput.ads);
      const scale = 0.65 * Math.min(1.6, Math.max(0.4, settings.touchSensitivity)) * adsMult;
      this.yaw = this.normalizeYaw(this.yaw + THREE.MathUtils.degToRad(this.gyroSmoothAlpha) * scale);
      this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + THREE.MathUtils.degToRad(this.gyroSmoothBeta) * scale * 0.78));
    }
    this.gyroLastAlpha = e.alpha;
    this.gyroLastBeta = e.beta;
  };

  applyTouchLook(dx: number, dy: number): void {
    if (this.uiBlocked()) return;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (Math.abs(dx) > 220 || Math.abs(dy) > 220) return;

    this.pendingTouchX += dx;
    this.pendingTouchY += dy;
  }

  cycleSpectator(delta: number): void {
    const state = this.getMatchState();
    const me = state?.players.find((p) => p.id === this.getMyId());
    if (!state || !me) return;
    const allies = state.players.filter((p) => p.id !== me.id && p.alive && (me.team === 'NONE' || p.team === me.team));
    if (allies.length === 0) return;
    this.spectateIndex = (this.spectateIndex + delta + allies.length) % allies.length;
  }

  getSpectatedPlayer(): PlayerNetState | null {
    const state = this.getMatchState();
    const me = state?.players.find((p) => p.id === this.getMyId());
    if (!state || !me || me.alive) return null;
    const allies = state.players.filter((p) => p.id !== me.id && p.alive && (me.team === 'NONE' || p.team === me.team));
    if (allies.length === 0) return null;
    return allies[this.spectateIndex % allies.length];
  }

  triggerJump(): void {
    this.jumpBufferUntil = performance.now() + 140;
  }

  switchWeaponSlot(slot: 1 | 2 | 3): void {
    const state = this.getMatchState();
    const me = state?.players.find((p) => p.id === this.getMyId());
    if (slot === 1 && me && !me.primaryWeapon) return;
    if (this.activeSlot !== slot) {
      this.activeSlot = slot;
      this.ads = false;
      this.mobileInput.ads = false;
    }
  }

  triggerDropWeapon(): void {
    const state = this.getMatchState();
    const me = state?.players.find((p) => p.id === this.getMyId());
    if (!me || !me.alive || !me.primaryWeapon || this.activeSlot !== 1) return;
    multiplayerClient.dropWeapon();
    this.activeSlot = 2;
    this.ads = false;
  }

  tryPickupNearbyWeapon(): boolean {
    const state = this.getMatchState();
    if (!state) return false;
    const near = state.droppedWeapons.find((d) => Math.hypot(d.x - this.pos.x, d.z - this.pos.z) <= 2.3);
    if (!near) return false;
    multiplayerClient.pickupWeapon(near.id);
    this.activeSlot = 1;
    return true;
  }

  triggerTacticalPing(kind: 'caution' | 'attack' | 'assist' = 'attack'): void {
    const state = this.getMatchState();
    if (!state) return;
    const map = MAPS[state.mapId] ?? MAPS.helios_foundry;
    const origin = { x: this.pos.x, y: this.pos.y + this.eyeHeight, z: this.pos.z };
    this._scratchEuler.set(this.pitch, this.yaw, 0, 'YXZ');
    this._scratchDir.set(0, 0, -1).applyEuler(this._scratchEuler);
    const hit = raycastWorld(
      origin,
      { x: this._scratchDir.x, y: this._scratchDir.y, z: this._scratchDir.z },
      80,
      map,
      state.abilities,
      state.phase === 'BUY'
    );
    if (hit) {
      multiplayerClient.sendPing(kind, hit.point.x, hit.point.y, hit.point.z);
    }
  }

  triggerReload(): void {
    const nowPerf = performance.now();
    if (nowPerf < this.reloadRequestedUntil) return;
    const state = this.getMatchState();
    const me = state?.players.find((p) => p.id === this.getMyId());
    if (!me || !me.alive || me.reloading) return;
    const wid = this.getLocalWeaponId(me);
    const spec = WEAPONS[wid];
    if (spec.magSize > 0 && me.ammoInMag < spec.magSize && me.reserveAmmo > 0) {
      this.reloadRequestedUntil = nowPerf + 450;
      this.ads = false;
      this.mobileInput.ads = false;
      const reloadMult = me.agentId === 'valkyrie' ? 0.75 : 1.0;
      this.renderer3D.triggerReloadAnim(spec.reloadSeconds * reloadMult);
      soundEngine.playReload();
      multiplayerClient.reload();
    }
  }

  castAbility(slot: AbilitySlot): void {
    const state = this.getMatchState();
    const me = state?.players.find((p) => p.id === this.getMyId());
    if (
      !me ||
      !me.alive ||
      state?.phase === 'BUY' ||
      state?.phase === 'DRAFT' ||
      state?.phase === 'POST_ROUND' ||
      state?.phase === 'MATCH_END' ||
      (state?.mode === 'custom' && state?.phase === 'WAITING')
    ) {
      return;
    }

    const nowPerf = performance.now();
    if (nowPerf - this.lastAbilityCastPerf < 350) return;

    const abSpec = AGENT_BY_ID[me.agentId]?.abilities.find((a) => a.slot === slot);
    if (!abSpec) return;

    if (abSpec.isUltimate) {
      if (me.ultPoints < me.ultRequired) {
        soundEngine.playUiClick();
        return;
      }
    } else if ((me.abilityCharges?.[slot] ?? 0) <= 0) {
      soundEngine.playUiClick();
      return;
    }

    this.lastAbilityCastPerf = nowPerf;
    this._scratchEuler.set(this.pitch, this.yaw, 0, 'YXZ');
    this._scratchDir.set(0, 0, -1).applyEuler(this._scratchEuler);
    const kind = mapEffectTypeToAbilityKind(abSpec.effectType);
    soundEngine.playAbility(kind);

    let sendDirX = this._scratchDir.x;
    let sendDirY = this._scratchDir.y;
    let sendDirZ = this._scratchDir.z;

    if (abSpec.effectType === 'dash' || abSpec.effectType === 'blink') {
      const kb = this.getSettings().keybinds;
      let moveForward = 0;
      let moveStrafe = 0;
      if (this.keys.has(kb.forward) || this.keys.has('ArrowUp')) moveForward += 1;
      if (this.keys.has(kb.back) || this.keys.has('ArrowDown')) moveForward -= 1;
      if (this.keys.has(kb.right) || this.keys.has('ArrowRight')) moveStrafe += 1;
      if (this.keys.has(kb.left) || this.keys.has('ArrowLeft')) moveStrafe -= 1;
      moveForward += this.mobileInput.moveY;
      moveStrafe += this.mobileInput.moveX;

      const sinY = Math.sin(this.yaw);
      const cosY = Math.cos(this.yaw);
      const wishX = -sinY * moveForward + cosY * moveStrafe;
      const wishZ = -cosY * moveForward - sinY * moveStrafe;
      const wishLen = Math.hypot(wishX, wishZ);

      const aimHLen = Math.hypot(this._scratchDir.x, this._scratchDir.z);
      const aimHx = aimHLen > 1e-4 ? this._scratchDir.x / aimHLen : -sinY;
      const aimHz = aimHLen > 1e-4 ? this._scratchDir.z / aimHLen : -cosY;

      const useDirectionalDash = abSpec.effectType === 'dash' && wishLen > 0.15;
      const hx = useDirectionalDash ? wishX / wishLen : aimHx;
      const hz = useDirectionalDash ? wishZ / wishLen : aimHz;
      sendDirX = hx;
      sendDirY = 0;
      sendDirZ = hz;

      if (abSpec.effectType === 'dash') {
        this.dashGlideTimer = 135;
        this.dashDirX = hx;
        this.dashDirZ = hz;
        this.vel.x = hx * 34;
        this.vel.z = hz * 34;
        this.fovBoost = Math.max(this.fovBoost, 8.5);
        this.serverSnapGraceUntil = nowPerf + 500;
      } else {
        const dist = 7.5;
        const map = MAPS[state?.mapId ?? 'helios_foundry'] ?? MAPS.helios_foundry;
        const crouching =
          this.keys.has(kb.crouch) ||
          this.keys.has('ControlRight') ||
          this.mobileInput.crouching;
        const dashVel = { x: (hx * dist) / 0.1, y: 0, z: (hz * dist) / 0.1 };
        for (let i = 0; i < 4; i++) {
          resolvePlayerPhysics(this.pos, dashVel, 0.025, map, crouching, state?.abilities ?? [], false);
        }
        this.vel.x = hx * 6.5;
        this.vel.z = hz * 6.5;
        this.fovBoost = Math.max(this.fovBoost, 7.5);
        this.serverSnapGraceUntil = nowPerf + 500;
      }
    }

    multiplayerClient.useAbility({
      slot,
      targetX: this.pos.x + sendDirX * 10,
      targetY: this.pos.y,
      targetZ: this.pos.z + sendDirZ * 10,
      dirX: sendDirX,
      dirY: sendDirY,
      dirZ: sendDirZ,
    });
  }

  triggerCoreAction(kind: 'start' | 'stop'): void {
    const state = this.getMatchState();
    const me = state?.players.find((p) => p.id === this.getMyId());
    if (!me || !me.alive || !state) return;
    if (kind === 'stop') {
      multiplayerClient.coreAction('plant_stop');
      multiplayerClient.coreAction('defuse_stop');
      return;
    }
    if (me.team === 'ATTACKER' && state.phase === 'LIVE' && !state.corePlanted) {
      multiplayerClient.coreAction('plant_start');
      const map = MAPS[state.mapId] ?? MAPS.helios_foundry;
      const inSite = map.bombSites.some((s) => Math.hypot(this.pos.x - s.x, this.pos.z - s.z) <= s.radius);
      if (me.hasCore && inSite) {
        soundEngine.playRoundCue('plant');
      }
    } else if (me.team === 'DEFENDER' && state.phase === 'PLANTED') {
      multiplayerClient.coreAction('defuse_start');
    }
  }

  private getLocalWeaponId(me?: PlayerNetState): WeaponId {
    if (!me) return 'kestrel_9';
    if (this.activeSlot === 1 && me.primaryWeapon) return me.primaryWeapon;
    if (this.activeSlot === 3) return 'tactical_knife';
    return me.secondaryWeapon;
  }

  private applyMobileAimAssist(
    dir: THREE.Vector3,
    origin: THREE.Vector3,
    players: PlayerNetState[],
    targets: PracticeTargetState[],
    myId: string,
    myTeam: string
  ): void {
    const settings = this.getSettings();
    if (!settings.mobileAimAssist) return;
    let bestDot = 0.988;
    let found = false;

    for (const p of players) {
      if (p.id === myId || !p.alive) continue;
      if (myTeam !== 'NONE' && p.team === myTeam) continue;
      this._scratchDelta.set(p.x - origin.x, p.y + 1.32 - origin.y, p.z - origin.z).normalize();
      const dot = dir.dot(this._scratchDelta);
      if (dot > bestDot) {
        bestDot = dot;
        this._scratchBestDir.copy(this._scratchDelta);
        found = true;
      }
    }

    for (const t of targets) {
      if (!t.alive) continue;
      this._scratchDelta.set(t.x - origin.x, t.y + 1.25 - origin.y, t.z - origin.z).normalize();
      const dot = dir.dot(this._scratchDelta);
      if (dot > bestDot) {
        bestDot = dot;
        this._scratchBestDir.copy(this._scratchDelta);
        found = true;
      }
    }

    if (found) {
      const pull = Math.min(0.58, Math.max(0.28, (bestDot - 0.988) / 0.012));
      dir.lerp(this._scratchBestDir, pull).normalize();
    }
  }

  private shouldMobileAutoFire(
    weaponRange: number,
    players: PlayerNetState[],
    targets: PracticeTargetState[],
    myId: string,
    myTeam: string,
    mapId: MapId,
    abilities: ActiveAbilityObject[] = [],
    buyBarriersActive = false
  ): boolean {
    const map = MAPS[mapId] ?? MAPS.helios_foundry;
    const eyeY = (this.hasVisualPosY ? this.visualPosY : this.pos.y) + this.eyeHeight + this.landingDip;
    const origin = { x: this.pos.x, y: eyeY, z: this.pos.z };
    this._scratchEuler.set(this.pitch, this.yaw, 0, 'YXZ');
    this._scratchDir.set(0, 0, -1).applyEuler(this._scratchEuler);
    const dir = { x: this._scratchDir.x, y: this._scratchDir.y, z: this._scratchDir.z };

    const wallHit = raycastWorld(origin, dir, weaponRange, map, abilities, buyBarriersActive);
    const maxVisibleDist = wallHit ? wallHit.distance : weaponRange;

    for (const p of players) {
      if (p.id === myId || !p.alive) continue;
      if (myTeam !== 'NONE' && p.team === myTeam) continue;
      if (raycastPlayerHitbox(origin, dir, maxVisibleDist, p)) return true;
    }
    for (const t of targets) {
      if (!t.alive) continue;
      if (raycastSphereTarget(origin, dir, maxVisibleDist, t.x, t.y, t.z)) return true;
    }
    return false;
  }

  update(dt: number): void {
    const state = this.getMatchState();
    if (state?.serverTime && state.serverTime !== this.lastServerTimeSeen) {
      this.lastServerTimeSeen = state.serverTime;
      this.serverClockOffsetMs = state.serverTime - Date.now();
    }
    const myId = this.getMyId();
    const me = state?.players.find((p) => p.id === myId);
    const mapId: MapId = state?.mapId ?? 'helios_foundry';
    const map = MAPS[mapId] ?? MAPS.helios_foundry;
    const settings = this.getSettings();
    const kb = settings.keybinds;

    this.renderer3D.loadMap(map.id, settings.shadowsEnabled);
    const weaponId = this.getLocalWeaponId(me);
    const weapon = WEAPONS[weaponId];
    if (this.lastWeaponIdKey && this.lastWeaponIdKey !== weaponId) {
      this.renderer3D.triggerWeaponEquip(weapon.equipSeconds);
      soundEngine.playWeaponEquip(weapon.category);
    }
    this.lastWeaponIdKey = weaponId;
    this.renderer3D.setViewModelWeapon(weaponId, me?.equippedSkin || 'standard_matte', me?.agentId || 'kael');

    const effectiveAds = this.ads || this.mobileInput.ads;
    const adsMult = this.getAdsSensitivityScale(settings, effectiveAds);
    const ySign = settings.invertY ? 1 : -1;
    const safeDt = Math.max(0.001, Math.min(dt, 0.05));

    const applyAimCompensation = (dxYaw: number, dyPitch: number) => {
      // AAA recoil compensation: pulling down/against recoil absorbs pending recovery so aim never snaps below target
      if (dyPitch < 0 && this.targetRecoilPitch > 0) {
        const absorb = Math.min(this.targetRecoilPitch, -dyPitch);
        this.targetRecoilPitch -= absorb;
        this.recoilPitchOffset = Math.max(0, this.recoilPitchOffset - absorb * 0.65);
      }
      if (dxYaw !== 0 && this.targetRecoilYaw !== 0 && Math.sign(-dxYaw) !== Math.sign(this.targetRecoilYaw)) {
        const absorbY = Math.min(Math.abs(this.targetRecoilYaw), Math.abs(dxYaw));
        this.targetRecoilYaw -= Math.sign(this.targetRecoilYaw) * absorbY;
        this.recoilYawOffset -= Math.sign(this.recoilYawOffset) * Math.min(Math.abs(this.recoilYawOffset), absorbY * 0.65);
      }
    };

    // Crisp 1:1 mouse look when pointer-locked (zero input lag); smooth residual filter only for unlocked drag
    let lookDeltaX = 0;
    let lookDeltaY = 0;
    if (!this.uiBlocked() && (this.pointerLocked || this.unlockedDragLook)) {
      if (this.pointerLocked) {
        if (this.pendingMouseX !== 0 || this.pendingMouseY !== 0) {
          const sens = 0.0021 * settings.mouseSensitivity * adsMult;
          const dx = this.pendingMouseX * sens;
          const dy = this.pendingMouseY * sens * ySign;
          this.pendingMouseX = 0;
          this.pendingMouseY = 0;
          this.yaw = this.normalizeYaw(this.yaw - dx);
          this.pitch = Math.max(-1.53, Math.min(1.53, this.pitch + dy));
          applyAimCompensation(dx, dy);
          lookDeltaX += dx;
          lookDeltaY += dy;
        }
      } else if (Math.abs(this.pendingMouseX) > 0.002 || Math.abs(this.pendingMouseY) > 0.002) {
        const mouseAlpha = 1 - Math.exp(-72 * safeDt);
        const stepX = Math.abs(this.pendingMouseX) < 0.02 ? this.pendingMouseX : this.pendingMouseX * mouseAlpha;
        const stepY = Math.abs(this.pendingMouseY) < 0.02 ? this.pendingMouseY : this.pendingMouseY * mouseAlpha;
        this.pendingMouseX -= stepX;
        this.pendingMouseY -= stepY;

        const sens = 0.0021 * settings.mouseSensitivity * adsMult;
        const dx = stepX * sens;
        const dy = stepY * sens * ySign;
        this.yaw = this.normalizeYaw(this.yaw - dx);
        this.pitch = Math.max(-1.53, Math.min(1.53, this.pitch + dy));
        applyAimCompensation(dx, dy);
        lookDeltaX += dx;
        lookDeltaY += dy;
      } else {
        this.pendingMouseX = 0;
        this.pendingMouseY = 0;
      }
    } else {
      this.pendingMouseX = 0;
      this.pendingMouseY = 0;
    }

    // Exact residual carry-over smoothing on touch look: 1:1 swipe distance without touch-digitizer stair-stepping
    if (!this.uiBlocked() && (Math.abs(this.pendingTouchX) > 0.002 || Math.abs(this.pendingTouchY) > 0.002)) {
      const stickyMult = this.getTargetStickySlowdown(settings);
      const refHeight = typeof window !== 'undefined' ? Math.max(360, window.innerHeight) : 720;
      const scaleNorm = 720 / refHeight;
      const touchAlpha = 1 - Math.exp(-56 * safeDt);
      const stepRawX = Math.abs(this.pendingTouchX) < 0.02 ? this.pendingTouchX : this.pendingTouchX * touchAlpha;
      const stepRawY = Math.abs(this.pendingTouchY) < 0.02 ? this.pendingTouchY : this.pendingTouchY * touchAlpha;
      this.pendingTouchX -= stepRawX;
      this.pendingTouchY -= stepRawY;

      const normDx = stepRawX * scaleNorm;
      const normDy = stepRawY * scaleNorm;
      const mag = Math.hypot(normDx, normDy);
      if (mag > 0.001) {
        const accelCurve = 0.72 + Math.min(0.85, mag * 0.036);
        const sens = 0.0040 * settings.touchSensitivity * adsMult * stickyMult * accelCurve;
        const dx = normDx * sens;
        const dy = normDy * sens * ySign;
        this.yaw = this.normalizeYaw(this.yaw - dx);
        this.pitch = Math.max(-1.53, Math.min(1.53, this.pitch + dy));
        applyAimCompensation(dx, dy);
        lookDeltaX += dx;
        lookDeltaY += dy;
      }
    } else {
      this.pendingTouchX = 0;
      this.pendingTouchY = 0;
    }

    if (lookDeltaX !== 0 || lookDeltaY !== 0) {
      this.mouseDeltaX = THREE.MathUtils.damp(this.mouseDeltaX, Math.max(-0.08, Math.min(0.08, lookDeltaX)), 28, dt);
      this.mouseDeltaY = THREE.MathUtils.damp(this.mouseDeltaY, Math.max(-0.08, Math.min(0.08, lookDeltaY)), 28, dt);
    } else {
      this.mouseDeltaX = THREE.MathUtils.damp(this.mouseDeltaX, 0, 18, dt);
      this.mouseDeltaY = THREE.MathUtils.damp(this.mouseDeltaY, 0, 18, dt);
    }

    if (state && me) {
      const roundChanged = state.roundNumber !== this.lastRoundSeen || state.phase !== this.lastPhaseSeen;
      const justRespawned = !this.wasAlive && me.alive;
      if (roundChanged || justRespawned) {
        if (state.phase === 'BUY' || this.lastRoundSeen === -1 || justRespawned) {
          this.pos.x = me.x;
          this.pos.y = me.y;
          this.pos.z = me.z;
          this.visualPosY = me.y;
          this.hasVisualPosY = true;
          this.landingDip = 0;
          this.vel.x = 0;
          this.vel.y = 0;
          this.vel.z = 0;
          this.yaw = this.normalizeYaw(me.yaw);
          this.pitch = 0;
          this.activeSlot = me.activeSlot;
          this.recoilPitchOffset = 0;
          this.recoilYawOffset = 0;
          this.targetRecoilPitch = 0;
          this.targetRecoilYaw = 0;
          this.sprayCount = 0;
          this.ads = false;
          this.adsHoldDown = false;
          this.mobileInput.ads = false;
          this.reloadRequestedUntil = 0;
          this.slideTimer = 0;
          this.cameraRoll = 0;
          this.fovBoost = 0;
        }
        this.lastRoundSeen = state.roundNumber;
        this.lastPhaseSeen = state.phase;
      }
      this.wasAlive = me.alive;

      const serverDist = Math.hypot(me.x - this.pos.x, me.z - this.pos.z);
      if (serverDist > 5.5 && me.alive && performance.now() > this.serverSnapGraceUntil) {
        this.pos.x = THREE.MathUtils.damp(this.pos.x, me.x, 14, dt);
        this.pos.z = THREE.MathUtils.damp(this.pos.z, me.z, 14, dt);
        this.pos.y = THREE.MathUtils.damp(this.pos.y, me.y, 14, dt);
      }
    }

    const canMove = Boolean(me?.alive) && !this.uiBlocked() && state?.phase !== 'DRAFT';
    if (!canMove) {
      this.mouseDown = false;
    }
    const crouching =
      canMove &&
      (this.keys.has(kb.crouch) || this.keys.has('ControlRight') || this.mobileInput.crouching);
    const sprinting =
      canMove && !crouching && !effectiveAds && (this.keys.has(kb.sprint) || this.mobileInput.sprinting);

    let forward = 0;
    let strafe = 0;
    if (canMove) {
      if (this.keys.has(kb.forward) || this.keys.has('ArrowUp')) forward += 1;
      if (this.keys.has(kb.back) || this.keys.has('ArrowDown')) forward -= 1;
      if (this.keys.has(kb.right) || this.keys.has('ArrowRight')) strafe += 1;
      if (this.keys.has(kb.left) || this.keys.has('ArrowLeft')) strafe -= 1;

      forward += this.mobileInput.moveY;
      strafe += this.mobileInput.moveX;
    }

    const inputLen = Math.hypot(forward, strafe);
    if (inputLen > 1) {
      forward /= inputLen;
      strafe /= inputLen;
    }

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const nowPerf = performance.now();
    const horizSpeedCurrent = Math.hypot(this.vel.x, this.vel.z);
    if (
      canMove &&
      crouching &&
      horizSpeedCurrent > 4.9 &&
      this.slideTimer <= 0 &&
      this.grounded &&
      nowPerf >= this.slideCooldownUntil
    ) {
      this.slideTimer = 460; // ms slide duration
      this.slideCooldownUntil = nowPerf + 1000;
      const dirLen = Math.max(0.001, horizSpeedCurrent);
      this.slideDirX = this.vel.x / dirLen;
      this.slideDirZ = this.vel.z / dirLen;
      // Snappy tactical slide burst capped safely inside server step limit
      const boostSpeed = Math.min(9.6, horizSpeedCurrent + 1.5);
      this.vel.x = this.slideDirX * boostSpeed;
      this.vel.z = this.slideDirZ * boostSpeed;
    }
    if (this.slideTimer > 0) {
      this.slideTimer = Math.max(0, this.slideTimer - safeDt * 1000);
    }

    if (this.dashGlideTimer > 0) {
      this.dashGlideTimer = Math.max(0, this.dashGlideTimer - safeDt * 1000);
      if (this.dashGlideTimer === 0) {
        this.vel.x = this.dashDirX * 7.2;
        this.vel.z = this.dashDirZ * 7.2;
      }
    }

    const nowEpoch = Date.now() + this.serverClockOffsetMs;
    const overdriveMult = me && me.overdriveUntil > nowEpoch ? 1.22 : 1.0;
    const inUmbraSmoke =
      me?.agentId === 'umbra' &&
      Boolean(
        state?.abilities.some(
          (ab) => ab.effectType === 'smoke' && Math.hypot(this.pos.x - ab.x, this.pos.z - ab.z) <= ab.radius
        )
      );
    const passiveSpeedMult = me?.agentId === 'kael' ? 1.1 : inUmbraSmoke ? 1.2 : 1.0;
    const slowMult = (me?.slowedUntil ?? 0) > nowEpoch ? 0.68 : 1.0;

    const prevX = this.pos.x;
    const prevZ = this.pos.z;
    const wasGrounded = this.grounded;
    const abilities: ActiveAbilityObject[] = state?.abilities ?? [];
    const buyBarriersActive = state?.phase === 'BUY';

    // 120Hz sub-stepped kinematics for identical jump height, counter-strafing, air-strafing, & wall-sliding across 60/120/144Hz monitors
    const subSteps = Math.max(1, Math.min(4, Math.ceil(safeDt / 0.0085)));
    const subDt = safeDt / subSteps;
    let minPreVy = this.vel.y;
    let landedThisFrame = false;

    for (let step = 0; step < subSteps; step++) {
      const isDashing = this.dashGlideTimer > 0;
      const isSliding = !isDashing && this.slideTimer > 0;
      const slideProgress = isSliding ? this.slideTimer / 460 : 0;
      const slideSpeed = 3.4 + 6.2 * Math.pow(slideProgress, 0.72);
      const baseSpeed = isSliding ? slideSpeed : crouching ? 3.3 : sprinting ? 8.0 : 5.5;
      const maxSpeed =
        baseSpeed *
        weapon.moveSpeedMultiplier *
        (effectiveAds ? 0.72 : 1.0) *
        overdriveMult *
        passiveSpeedMult *
        slowMult;

      const rawWishX = -sinY * forward + cosY * strafe;
      const rawWishZ = -cosY * forward - sinY * strafe;
      const wishLen = Math.hypot(rawWishX, rawWishZ);
      const wishDirX = wishLen > 1e-4 ? rawWishX / wishLen : 0;
      const wishDirZ = wishLen > 1e-4 ? rawWishZ / wishLen : 0;
      const wishX = rawWishX * maxSpeed;
      const wishZ = rawWishZ * maxSpeed;

      if (isDashing) {
        this.vel.x = this.dashDirX * 34;
        this.vel.z = this.dashDirZ * 34;
      } else if (this.grounded) {
        if (isSliding) {
          // Slide steers gently while decaying smoothly
          const steerX = this.slideDirX * 0.8 + wishDirX * 0.2;
          const steerZ = this.slideDirZ * 0.8 + wishDirZ * 0.2;
          const steerLen = Math.hypot(steerX, steerZ) || 1;
          const targetVx = (steerX / steerLen) * maxSpeed;
          const targetVz = (steerZ / steerLen) * maxSpeed;
          this.vel.x = THREE.MathUtils.damp(this.vel.x, targetVx, 10, subDt);
          this.vel.z = THREE.MathUtils.damp(this.vel.z, targetVz, 10, subDt);
        } else if (wishLen > 0.05) {
          // Detect counter-strafe (input opposing current velocity) for razor-sharp A-D peek stops
          const curHoriz = Math.hypot(this.vel.x, this.vel.z);
          const curDot = curHoriz > 0.35 ? (this.vel.x * wishDirX + this.vel.z * wishDirZ) / curHoriz : 1;
          const accelRate = curDot < -0.15 ? 38.0 : 21.0;
          this.vel.x = THREE.MathUtils.damp(this.vel.x, wishX, accelRate, subDt);
          this.vel.z = THREE.MathUtils.damp(this.vel.z, wishZ, accelRate, subDt);
        } else {
          this.vel.x = THREE.MathUtils.damp(this.vel.x, 0, 19.0, subDt);
          this.vel.z = THREE.MathUtils.damp(this.vel.z, 0, 19.0, subDt);
          if (Math.hypot(this.vel.x, this.vel.z) < 0.06) {
            this.vel.x = 0;
            this.vel.z = 0;
          }
        }
      } else if (wishLen > 0.05) {
        // Source/Quake-style directional air-strafing: lets you curve around corners while preserving jump momentum
        const airWishCap = Math.min(maxSpeed, 3.1);
        const currentSpeedAlongWish = this.vel.x * wishDirX + this.vel.z * wishDirZ;
        const addSpeed = airWishCap * wishLen - currentSpeedAlongWish;
        if (addSpeed > 0) {
          const accelSpeed = Math.min(addSpeed, 24.0 * airWishCap * subDt);
          this.vel.x += accelSpeed * wishDirX;
          this.vel.z += accelSpeed * wishDirZ;
        }
        // Subtle air braking when counter-steering strongly
        const horizAir = Math.hypot(this.vel.x, this.vel.z);
        if (horizAir > 9.8) {
          const clampScale = 9.8 / horizAir;
          this.vel.x *= clampScale;
          this.vel.z *= clampScale;
        }
      }

      if (this.grounded) {
        this.coyoteUntil = nowPerf + 125;
      }
      if (canMove && nowPerf < this.jumpBufferUntil && nowPerf < this.coyoteUntil) {
        this.vel.y = 8.85;
        if (this.slideTimer > 0) {
          // Slide-jump cancels slide cleanly into a momentum-preserving leap
          this.slideTimer = 0;
          const curH = Math.hypot(this.vel.x, this.vel.z);
          if (curH > 1.0 && curH < 9.8) {
            const boost = Math.min(9.8, curH * 1.12) / curH;
            this.vel.x *= boost;
            this.vel.z *= boost;
          }
        }
        this.grounded = false;
        this.coyoteUntil = 0;
        this.jumpBufferUntil = 0;
      }

      const preStepGround = this.grounded;
      const preStepVy = this.vel.y;
      const phys = resolvePlayerPhysics(
        this.pos,
        this.vel,
        subDt,
        map,
        crouching || this.slideTimer > 0,
        abilities,
        buyBarriersActive,
        preStepGround
      );
      this.grounded = phys.grounded;
      if (!preStepGround && phys.grounded && preStepVy < minPreVy) {
        minPreVy = preStepVy;
        landedThisFrame = true;
      }
    }

    const isSliding = this.slideTimer > 0;
    if (landedThisFrame && minPreVy < -3.0) {
      this.landingDip = Math.max(-0.14, minPreVy * 0.012);
    }
    this.landingDip = THREE.MathUtils.damp(this.landingDip, 0, 18, dt);

    // Smooth camera Y transitions across steps/ramps/ledges while keeping drops/jumps snappy
    if (!this.hasVisualPosY || Math.abs(this.pos.y - this.visualPosY) > 1.2) {
      this.visualPosY = this.pos.y;
      this.hasVisualPosY = true;
    } else {
      const stepRate = this.pos.y > this.visualPosY ? 28 : 42;
      this.visualPosY = THREE.MathUtils.damp(this.visualPosY, this.pos.y, stepRate, dt);
    }

    const targetEye = crouching || isSliding ? PLAYER_EYE_CROUCH : PLAYER_EYE_STAND;
    this.eyeHeight = THREE.MathUtils.damp(this.eyeHeight, targetEye, 20, dt);

    // Measure actual resolved horizontal speed so pushing against a wall doesn't cause phantom footsteps/bobbing/bloom
    const stepDtSafe = Math.max(0.001, Math.min(dt, 0.05));
    const horizSpeed = Math.hypot(this.pos.x - prevX, this.pos.z - prevZ) / stepDtSafe;
    const localCloaked = Boolean(me && me.cloakedUntil > nowEpoch);
    if (this.grounded && horizSpeed > 2.2 && !crouching && !isSliding && !localCloaked) {
      const stepInterval = sprinting ? 290 : 430;
      if (nowPerf - this.lastFootstepMs > stepInterval) {
        this.lastFootstepMs = nowPerf;
        soundEngine.playFootstep(sprinting);
      }
    }

    // Spatial footsteps from nearby moving remote operatives & bots
    if (state) {
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      for (const p of state.players) {
        if (p.id === myId || !p.alive || p.crouching || p.cloakedUntil > nowEpoch) continue;
        const speed = Math.hypot(p.vx, p.vz);
        if (speed < 3.4) continue;
        const dx = p.x - this.pos.x;
        const dz = p.z - this.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 22 || dist < 0.3) continue;
        const interval = p.sprinting ? 310 : 430;
        const prevStep = this.remoteFootstepAt.get(p.id) ?? 0;
        if (nowPerf - prevStep >= interval) {
          this.remoteFootstepAt.set(p.id, nowPerf);
          const atten = Math.max(0.05, 1 - dist / 22) * 0.72;
          const pan = (dx * rightX + dz * rightZ) / Math.max(1, dist);
          soundEngine.playSpatialFootstep(p.sprinting, atten, pan);
        }
      }
    }

    // Asymmetric recoil recovery: fast punch upward when firing, smooth settle downward
    const timeSinceShot = nowPerf - this.lastShotMs;
    const pitchFollowRate = this.targetRecoilPitch > this.recoilPitchOffset ? 48 : 28;
    const recoveryRate = timeSinceShot < 110 ? 4.5 : 14.5;
    this.targetRecoilPitch = THREE.MathUtils.damp(this.targetRecoilPitch, 0, recoveryRate, dt);
    this.targetRecoilYaw = THREE.MathUtils.damp(this.targetRecoilYaw, 0, recoveryRate, dt);
    this.recoilPitchOffset = THREE.MathUtils.damp(this.recoilPitchOffset, this.targetRecoilPitch, pitchFollowRate, dt);
    this.recoilYawOffset = THREE.MathUtils.damp(this.recoilYawOffset, this.targetRecoilYaw, 34, dt);
    if (timeSinceShot > 280) {
      this.sprayCount = 0;
    }

    this.renderer3D.updateStability(horizSpeed, this.grounded, this.sprayCount);

    // Crisp counter-strafing: full stationary precision below 0.95 m/s + instant ADS spread compression
    const effectiveMoveSpeed = horizSpeed < 0.95 ? 0 : horizSpeed;
    const isStationary = this.grounded && effectiveMoveSpeed === 0;
    const firstShotPrecision = isStationary && this.sprayCount === 0 ? 0.35 : 1.0;
    const velocityPenalty = (effectiveMoveSpeed / 7.2) * weapon.moveSpreadPenalty;
    const airPenalty = this.grounded ? 0 : 0.048;
    const sprayPenalty = this.sprayCount * 0.0076;
    const crouchBonus = crouching ? 0.65 : 1.0;
    const adsMultSpread = effectiveAds ? weapon.adsSpreadMultiplier : 1.0;
    const targetSpread =
      (weapon.baseSpread * firstShotPrecision + velocityPenalty + airPenalty + sprayPenalty) *
      adsMultSpread *
      crouchBonus;
    if (effectiveAds && !this.lastEffectiveAds) {
      this.currentSpread *= weapon.adsSpreadMultiplier;
    }
    this.lastEffectiveAds = effectiveAds;
    const spreadDampRate = this.sprayCount === 0 ? (isStationary ? 46 : 32) : 18;
    this.currentSpread = THREE.MathUtils.damp(this.currentSpread, targetSpread, spreadDampRate, dt);

    // Dynamic camera roll & speed FOV sensation (kept subtle in ADS for precision)
    const targetRoll = (effectiveAds ? 0 : -strafe * 0.022) + (isSliding ? -0.036 : 0);
    this.cameraRoll = THREE.MathUtils.damp(this.cameraRoll, targetRoll, 13, dt);
    const targetFovBoost = isSliding
      ? 6.2
      : sprinting && horizSpeed > 5.8
        ? 4.2
        : me && me.overdriveUntil > nowEpoch
          ? 6.5
          : 0;
    this.fovBoost = THREE.MathUtils.damp(this.fovBoost, targetFovBoost, 10, dt);
    this.strafeTilt = THREE.MathUtils.damp(this.strafeTilt, effectiveAds ? -strafe * 0.015 : -strafe * 0.065, 14, dt);

    const canShootPhase = state?.phase !== 'BUY' && state?.phase !== 'DRAFT';
    const autoFireTrigger = Boolean(
      settings.mobileLayout.autoFire &&
      canMove &&
      canShootPhase &&
      me &&
      !me.reloading &&
      weapon.category !== 'melee' &&
      this.shouldMobileAutoFire(
        weapon.rangeMeters,
        state?.players ?? [],
        state?.targets ?? [],
        myId,
        me.team,
        map.id,
        state?.abilities ?? [],
        state?.phase === 'BUY'
      ),
    );

    const wantFire = canMove && canShootPhase && (this.mouseDown || this.mobileInput.firing || autoFireTrigger);
    if (wantFire && me && !me.reloading) {
      if (weapon.automatic || !this.justFiredSemi || autoFireTrigger) {
        const rofMult = me.overdriveUntil > nowEpoch ? 1.25 : 1.0;
        const intervalMs = 1000 / (weapon.fireRateRps * rofMult);
        if (nowPerf - this.lastShotMs >= intervalMs) {
          if (weapon.magSize === 0 || me.ammoInMag > 0) {
            this.lastShotMs = nowPerf;
            this.justFiredSemi = true;
            this.executeFire(weaponId, effectiveAds, state?.players ?? [], state?.targets ?? [], myId, me.team, autoFireTrigger);
          } else if (me.reserveAmmo > 0) {
            this.triggerReload();
          }
        }
      }
    } else if (!wantFire) {
      this.justFiredSemi = false;
    }

    // Spectator camera fallback when dead
    const specTarget = this.getSpectatedPlayer();
    const camX = specTarget ? specTarget.x : this.pos.x;
    const camY = specTarget
      ? specTarget.y + (specTarget.crouching ? PLAYER_EYE_CROUCH : PLAYER_EYE_STAND)
      : this.visualPosY + this.eyeHeight + this.landingDip;
    const camZ = specTarget ? specTarget.z : this.pos.z;
    const camYaw = specTarget ? specTarget.yaw : this.yaw + this.recoilYawOffset;
    const camPitch = specTarget
      ? specTarget.pitch
      : Math.max(-1.54, Math.min(1.54, this.pitch + this.recoilPitchOffset));

    const swayDamp = effectiveAds ? 0.14 : 1.0;
    const procSwayX = (-this.mouseDeltaX * 1.15 + Math.sin(nowPerf * 0.007) * (horizSpeed * 0.002)) * swayDamp;
    const procSwayY = (-this.mouseDeltaY * 1.15 + Math.cos(nowPerf * 0.01) * (horizSpeed * 0.002)) * swayDamp;
    const isScopedSniper = effectiveAds && weapon.category === 'sniper';
    const adsYOffset = weapon.category === 'pistol' ? 0.164 : 0.148;

    this.renderer3D.updateCameraAndViewModel({
      x: camX,
      y: camY,
      z: camZ,
      yaw: camYaw,
      pitch: camPitch,
      roll: specTarget ? 0 : this.cameraRoll,
      ads: specTarget ? false : effectiveAds,
      adsFov: weapon.adsFov,
      baseFov: settings.fov,
      fovBoost: specTarget ? 0 : this.fovBoost,
      moveSpeed: specTarget ? 0 : horizSpeed,
      reloading: specTarget ? false : Boolean(me?.reloading),
      showViewModel: !specTarget && Boolean(me?.alive) && !isScopedSniper,
      adsYOffset,
      swayX: specTarget ? 0 : procSwayX,
      swayY: specTarget ? 0 : procSwayY,
      strafeTilt: specTarget ? 0 : this.strafeTilt,
      dt,
    });

    if (state) {
      this.renderer3D.syncEntities({
        localPlayerId: myId,
        hiddenPlayerId: specTarget?.id ?? null,
        localTeam: me?.team ?? 'NONE',
        phase: state.phase,
        players: state.players,
        abilities: state.abilities,
        targets: state.targets,
        droppedWeapons: state.droppedWeapons ?? [],
        pings: state.pings ?? [],
        corePlanted: state.corePlanted,
        corePos: state.corePos,
        coreDroppedPos: state.coreDroppedPos ?? null,
        serverTime: nowEpoch,
        dt,
      });
    }

    if (state && me && this.lastRoundSeen !== -1) {
      const discreteChanged =
        crouching !== this.lastSentCrouching ||
        sprinting !== this.lastSentSprinting ||
        this.activeSlot !== this.lastSentSlot;
      const movedOrTurned =
        !this.grounded ||
        Math.abs(this.pos.x - this.lastSentX) > 0.005 ||
        Math.abs(this.pos.z - this.lastSentZ) > 0.005 ||
        Math.abs(this.yaw - this.lastSentYaw) > 0.002 ||
        Math.abs(this.pitch - this.lastSentPitch) > 0.002 ||
        Math.abs(this.vel.x) > 0.05 ||
        Math.abs(this.vel.z) > 0.05;
      const sendInterval = movedOrTurned ? 40 : 150;
      if (discreteChanged || nowPerf - this.lastInputSendMs >= sendInterval) {
        this.lastInputSendMs = nowPerf;
        this.lastSentCrouching = crouching;
        this.lastSentSprinting = sprinting;
        this.lastSentSlot = this.activeSlot;
        this.lastSentX = this.pos.x;
        this.lastSentZ = this.pos.z;
        this.lastSentYaw = this.yaw;
        this.lastSentPitch = this.pitch;
        multiplayerClient.send({
          type: 'player_input',
          seq: this.inputSeq++,
          x: this.pos.x,
          y: this.pos.y,
          z: this.pos.z,
          vx: this.vel.x,
          vy: this.vel.y,
          vz: this.vel.z,
          yaw: this.yaw,
          pitch: this.pitch,
          crouching,
          sprinting,
          activeSlot: this.activeSlot,
          clientTime: nowEpoch,
        });
      }
    }
  }

  private executeFire(
    weaponId: WeaponId,
    ads: boolean,
    players: PlayerNetState[],
    targets: PracticeTargetState[],
    myId: string,
    myTeam: string,
    autoFireActive = false
  ): void {
    const weapon = WEAPONS[weaponId];
    soundEngine.playWeaponFire(weaponId, 1);

    if (weapon.category === 'melee') {
      this.renderer3D.triggerMeleeSwing();
    } else {
      this.renderer3D.triggerRecoilKick(weapon.recoilPitch);
    }

    if (this.getSettings().mobileLayout.hapticsEnabled && navigator.vibrate) {
      navigator.vibrate(14);
    }

    const eyeY = (this.hasVisualPosY ? this.visualPosY : this.pos.y) + this.eyeHeight + this.landingDip;
    this._scratchOrigin.set(this.pos.x, eyeY, this.pos.z);
    this._scratchEuler.set(this.pitch + this.recoilPitchOffset, this.yaw + this.recoilYawOffset, 0, 'YXZ');
    this._scratchDir.set(0, 0, -1).applyEuler(this._scratchEuler);
    const origin = this._scratchOrigin;
    const dir = this._scratchDir;

    const usingTouchFire = this.mobileInput.firing || this.mobileInput.ads || autoFireActive;
    if (usingTouchFire) {
      this.applyMobileAimAssist(dir, origin, players, targets, myId, myTeam);
    }

    // Orthonormal tangent-space circular spread cone (no directional axis skew)
    if (weapon.pellets === 1 && this.currentSpread > 0.00035) {
      const worldUp = Math.abs(dir.y) > 0.98 ? this._scratchDelta.set(0, 0, 1) : this._scratchDelta.set(0, 1, 0);
      this._scratchRight.crossVectors(dir, worldUp).normalize();
      this._scratchUp.crossVectors(this._scratchRight, dir).normalize();
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.pow(Math.random(), 0.72) * this.currentSpread * 0.5;
      dir.addScaledVector(this._scratchRight, Math.cos(angle) * radius);
      dir.addScaledVector(this._scratchUp, Math.sin(angle) * radius);
      dir.normalize();
    }

    multiplayerClient.send({
      type: 'fire',
      seq: this.inputSeq++,
      originX: origin.x,
      originY: origin.y,
      originZ: origin.z,
      dirX: dir.x,
      dirY: dir.y,
      dirZ: dir.z,
      ads,
      clientTime: Date.now(),
    });

    // Deterministic spray recoil curve (smooth vertical climb then S-wave horizontal pull)
    this.sprayCount += 1;
    const adsRecoilMult = ads ? 0.76 : 1.0;
    const climbMult = (this.sprayCount <= 5 ? 1.0 : this.sprayCount <= 12 ? 0.7 : 0.3) * adsRecoilMult * (usingTouchFire ? 0.82 : 1.0);
    this.targetRecoilPitch = Math.min(0.22, this.targetRecoilPitch + weapon.recoilPitch * climbMult);
    const swaySign = this.sprayCount < 5 ? 0 : Math.sin(this.sprayCount * 0.55);
    this.targetRecoilYaw += swaySign * weapon.recoilYaw * adsRecoilMult * (usingTouchFire ? 0.68 : 0.85);
    this.currentSpread = Math.min(0.11, this.currentSpread + weapon.recoilPitch * 0.52 * adsRecoilMult);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('deviceorientation', this.onDeviceOrientation);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.exitPointerLock();
  }
}
