import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MAPS } from '../../../shared/constants/maps.ts';
import type {
  ActiveAbilityObject,
  DroppedWeaponState,
  GameSettings,
  GraphicsPreset,
  MapId,
  PlayerNetState,
  PracticeTargetState,
  RoundPhase,
  TacticalPing,
  WeaponId,
} from '../../../shared/types/game.ts';
import { buildAgentRig, type AgentRig } from './AgentModelBuilder.ts';
import { buildMapSceneGroup, type MapAnimatedProp } from './MapBuilder.ts';
import { createBulletDecalTexture, createContactShadowTexture } from './TextureGenerator.ts';
import { buildWeaponViewModel } from './WeaponModelBuilder.ts';

interface TracerSlot {
  line: THREE.Line;
  positions: Float32Array;
  posAttr: THREE.BufferAttribute;
  expiresAt: number;
  active: boolean;
}

interface SparkSlot {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  expiresAt: number;
  active: boolean;
}

export function detectRecommendedPreset(): GraphicsPreset {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return 'Low';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    if (/SwiftShader|llvmpipe|softpipe|Software/i.test(gpu)) return 'Low';
    const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
    if (isMobile) return 'Balanced';
    return 'High';
  } catch {
    return 'Balanced';
  }
}

const MAX_DECALS = 48;
const TRACER_POOL_SIZE = 48;
const SPARK_POOL_SIZE = 72;

export class Renderer3D {
  public readonly isSoftwareGl: boolean;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly viewModelRoot = new THREE.Group();

  private container: HTMLElement;
  private contactShadowTex: THREE.Texture;
  private bulletDecalTex: THREE.Texture;
  private mapGroup: THREE.Group | null = null;
  private coreMesh: THREE.Group | null = null;
  private droppedCoreMesh: THREE.Group | null = null;
  private buyBarrierGroup: THREE.Group | null = null;
  private animatedProps: MapAnimatedProp[] = [];
  private currentMapId: MapId | null = null;
  private currentWeaponKey = '';
  private weaponViewModel: THREE.Group | null = null;
  private muzzleLight: THREE.PointLight;
  private muzzleFlashUntil = 0;

  private keyLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;

  private remoteRigs = new Map<string, AgentRig>();
  private targetMeshes = new Map<string, THREE.Group>();
  private abilityMeshes = new Map<string, THREE.Group>();
  private droppedWeaponMeshes = new Map<string, THREE.Group>();
  private pingMeshes = new Map<string, THREE.Group>();
  private tracerPool: TracerSlot[] = [];
  private tracerCursor = 0;
  private tracerMatNormal: THREE.LineBasicMaterial;
  private tracerMatHeadshot: THREE.LineBasicMaterial;
  private sparkPool: SparkSlot[] = [];
  private sparkCursor = 0;
  private decalPool: THREE.Mesh[] = [];
  private decalCursor = 0;
  private sharedDecalGeo: THREE.SphereGeometry;
  private sharedDecalMat: THREE.MeshBasicMaterial;
  private sharedSparkGeo: THREE.BoxGeometry;
  private sparkMaterialCache = new Map<string, THREE.MeshBasicMaterial>();

  private readonly _activePlayerIds = new Set<string>();
  private readonly _activeTargetIds = new Set<string>();
  private readonly _activeAbilityIds = new Set<string>();
  private readonly _activeDropIds = new Set<string>();
  private readonly _activePingIds = new Set<string>();

  private recoilKickZ = 0;
  private recoilKickPitch = 0;
  private swayTime = 0;
  private reloadTilt = 0;
  private reloadStartedAt = 0;
  private reloadDurationMs = 1800;
  private equipStartedAt = 0;
  private equipDurationMs = 360;
  private inspectUntil = 0;
  private meleeSwingUntil = 0;
  private shakeIntensity = 0;

  public currentVelocity = 0;
  public currentGrounded = true;
  public currentSprayCount = 0;

  updateStability(velocity: number, grounded: boolean, sprayCount: number): void {
    this.currentVelocity = velocity;
    this.currentGrounded = grounded;
    this.currentSprayCount = sprayCount;
  }

  private readonly _vec3A = new THREE.Vector3();

  private frameId = 0;
  private disposed = false;
  private lastRenderMs = 0;
  private fpsLimit = 0;
  private contextLost = false;
  private onFrameCallback: ((dt: number) => void) | null = null;

  constructor(container: HTMLElement, settings: GameSettings) {
    this.container = container;

    this.isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && settings.antialiasing,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && settings.shadowsEnabled;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5) * settings.renderScale
    );
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Atmospheric floating dust & ember particles
    const dustCount = 220;
    const dustGeo = new THREE.BufferGeometry();
    const dustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount * 3; i += 3) {
      dustPos[i] = (Math.random() - 0.5) * 140;
      dustPos[i + 1] = Math.random() * 20;
      dustPos[i + 2] = (Math.random() - 0.5) * 140;
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dustMat = new THREE.PointsMaterial({
      color: '#00D1B2',
      size: 0.16,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const dustParticles = new THREE.Points(dustGeo, dustMat);
    this.scene.add(dustParticles);

    const aspect = (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(settings.fov, aspect, 0.08, settings.viewDistance + 160);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    this.camera.add(this.viewModelRoot);
    this.muzzleLight = new THREE.PointLight('#FFB347', 0, 6);
    this.muzzleLight.position.set(0.24, -0.15, -0.95);
    this.camera.add(this.muzzleLight);

    this.hemiLight = new THREE.HemisphereLight('#93C5FD', '#1E293B', 0.95);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight('#FFF7ED', 2.1);
    this.keyLight.position.set(28, 46, 22);
    this.keyLight.castShadow = !this.isSoftwareGl && settings.shadowsEnabled;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 5;
    this.keyLight.shadow.camera.far = 120;
    const d = 46;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight('#60A5FA', 0.55);
    this.rimLight.position.set(-30, 22, -28);
    this.scene.add(this.rimLight);

    this.contactShadowTex = createContactShadowTexture();
    this.bulletDecalTex = createBulletDecalTexture();
    this.sharedDecalGeo = new THREE.SphereGeometry(0.055, 6, 6);
    this.sharedDecalMat = new THREE.MeshBasicMaterial({
      map: this.bulletDecalTex,
      color: '#111827',
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.sharedSparkGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
    this.tracerMatNormal = new THREE.LineBasicMaterial({
      color: '#FDE68A',
      transparent: true,
      opacity: 0.78,
    });
    this.tracerMatHeadshot = new THREE.LineBasicMaterial({
      color: '#FF3B4E',
      transparent: true,
      opacity: 0.85,
    });

    // Pre-allocate zero-GC tracer, spark, and decal pools upfront
    for (let i = 0; i < TRACER_POOL_SIZE; i++) {
      const positions = new Float32Array(6);
      const posAttr = new THREE.BufferAttribute(positions, 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', posAttr);
      const line = new THREE.Line(geo, this.tracerMatNormal);
      line.visible = false;
      line.frustumCulled = false;
      this.scene.add(line);
      this.tracerPool.push({ line, positions, posAttr, expiresAt: 0, active: false });
    }

    const defaultSparkMat = this.getSparkMaterial('#FDE68A');
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(this.sharedSparkGeo, defaultSparkMat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.sparkPool.push({ mesh, vx: 0, vy: 0, vz: 0, expiresAt: 0, active: false });
    }

    for (let i = 0; i < MAX_DECALS; i++) {
      const decal = new THREE.Mesh(this.sharedDecalGeo, this.sharedDecalMat);
      decal.visible = false;
      this.scene.add(decal);
      this.decalPool.push(decal);
    }

    this.fpsLimit = settings.fpsLimit;

    window.addEventListener('resize', this.onResize);
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
    });

    this.loadMap('helios_foundry', settings.shadowsEnabled);
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  onResize = (): void => {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  applySettings(settings: GameSettings): void {
    this.fpsLimit = settings.fpsLimit;
    this.camera.fov = settings.fov;
    this.camera.far = settings.viewDistance + 160;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5) * settings.renderScale
    );
    const shadows = !this.isSoftwareGl && settings.shadowsEnabled;
    this.renderer.shadowMap.enabled = shadows;
    this.keyLight.castShadow = shadows;
    const targetShadowRes = settings.graphicsPreset === 'High' && settings.renderScale >= 0.9 ? 1024 : 512;
    if (this.keyLight.shadow.mapSize.x !== targetShadowRes) {
      this.keyLight.shadow.mapSize.set(targetShadowRes, targetShadowRes);
      this.keyLight.shadow.map?.dispose();
      this.keyLight.shadow.map = null;
    }
  }

  loadMap(mapId: MapId, shadowsEnabled = true): void {
    if (this.currentMapId === mapId && this.mapGroup) return;
    if (this.mapGroup) {
      this.scene.remove(this.mapGroup);
      this.disposeGroupResources(this.mapGroup, true);
      this.mapGroup = null;
    }
    for (const d of this.decalPool) d.visible = false;
    this.decalCursor = 0;

    const spec = MAPS[mapId] ?? MAPS.helios_foundry;
    this.currentMapId = spec.id;

    this.scene.background = new THREE.Color(spec.theme.skyColor);
    this.scene.fog = new THREE.FogExp2(spec.theme.fogColor, spec.theme.fogDensity);
    this.hemiLight.color.set(spec.theme.hemiSky);
    this.hemiLight.groundColor.set(spec.theme.hemiGround);
    this.keyLight.color.set(spec.theme.sunColor);
    this.keyLight.intensity = spec.theme.sunIntensity;
    this.keyLight.position.set(...spec.theme.sunPosition);

    const built = buildMapSceneGroup(
      spec,
      this.renderer.capabilities.getMaxAnisotropy(),
      !this.isSoftwareGl && shadowsEnabled
    );
    this.mapGroup = built.mapGroup;
    this.coreMesh = built.coreMesh;
    this.droppedCoreMesh = built.droppedCoreMesh;
    this.buyBarrierGroup = built.buyBarrierGroup;
    this.animatedProps = built.animatedProps;
    this.scene.add(this.mapGroup);
  }

  setViewModelWeapon(weaponId: WeaponId, skinId = 'standard_matte', agentId = 'kael'): void {
    const key = `${weaponId}:${skinId}:${agentId}`;
    if (this.currentWeaponKey === key && this.weaponViewModel) return;
    this.currentWeaponKey = key;
    if (this.weaponViewModel) {
      this.viewModelRoot.remove(this.weaponViewModel);
      this.disposeGroupResources(this.weaponViewModel);
    }
    this.weaponViewModel = buildWeaponViewModel(weaponId, skinId, agentId, true);
    this.viewModelRoot.add(this.weaponViewModel);
  }

  triggerRecoilKick(pitchAmount: number): void {
    this.recoilKickZ = Math.min(0.11, this.recoilKickZ + 0.055);
    this.recoilKickPitch = Math.min(0.14, this.recoilKickPitch + pitchAmount * 1.4);
    this.muzzleFlashUntil = performance.now() + 55;
    this.muzzleLight.intensity = 4.2;
    this.inspectUntil = 0;
  }

  triggerWeaponEquip(equipSeconds = 0.38): void {
    this.equipStartedAt = performance.now();
    this.equipDurationMs = Math.max(180, Math.min(850, equipSeconds * 1000));
    this.inspectUntil = 0;
  }

  triggerReloadAnim(reloadSeconds = 1.8): void {
    this.reloadStartedAt = performance.now();
    this.reloadDurationMs = Math.max(700, Math.min(3600, reloadSeconds * 1000));
    this.inspectUntil = 0;
  }

  private disposeGroupResources(grp: THREE.Object3D, disposeMaps = false): void {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposeMat = (m: THREE.Material) => {
      if (disposedMats.has(m)) return;
      disposedMats.add(m);
      if (disposeMaps && m instanceof THREE.MeshStandardMaterial) {
        if (m.map && m.map !== this.contactShadowTex && m.map !== this.bulletDecalTex) {
          m.map.dispose();
        }
        m.roughnessMap?.dispose();
        m.bumpMap?.dispose();
      }
      m.dispose();
    };
    grp.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        if (!child.geometry.userData?.sharedRigGeo && !disposedGeos.has(child.geometry)) {
          disposedGeos.add(child.geometry);
          child.geometry.dispose();
        }
        if (Array.isArray(child.material)) {
          for (const m of child.material) disposeMat(m);
        } else if (child.material) {
          disposeMat(child.material);
        }
      } else if (child instanceof THREE.Sprite) {
        child.material.map?.dispose();
        child.material.dispose();
      }
    });
  }

  triggerInspect(): void {
    this.inspectUntil = performance.now() + 1450;
  }

  triggerMeleeSwing(): void {
    this.meleeSwingUntil = performance.now() + 340;
  }

  triggerDamageShake(): void {
    this.shakeIntensity = 0.045;
  }

  private getSparkMaterial(colorHex: string): THREE.MeshBasicMaterial {
    let mat = this.sparkMaterialCache.get(colorHex);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color: colorHex });
      this.sparkMaterialCache.set(colorHex, mat);
    }
    return mat;
  }

  private spawnBulletDecal(x: number, y: number, z: number): void {
    if (this.isSoftwareGl) return;
    const decal = this.decalPool[this.decalCursor];
    this.decalCursor = (this.decalCursor + 1) % MAX_DECALS;
    decal.position.set(x, y, z);
    decal.visible = true;
  }

  spawnShotVisual(
    origin: [number, number, number],
    hits: Array<{ point: [number, number, number]; hitPlayerId?: string; headshot?: boolean; targetId?: string; surfaceHit?: boolean }>
  ): void {
    const now = performance.now();
    const ox = origin[0];
    const oy = origin[1] - 0.08;
    const oz = origin[2];

    for (let hi = 0; hi < hits.length; hi++) {
      const h = hits[hi];
      const slot = this.tracerPool[this.tracerCursor];
      this.tracerCursor = (this.tracerCursor + 1) % TRACER_POOL_SIZE;
      const pos = slot.positions;
      pos[0] = ox;
      pos[1] = oy;
      pos[2] = oz;
      pos[3] = h.point[0];
      pos[4] = h.point[1];
      pos[5] = h.point[2];
      slot.posAttr.needsUpdate = true;
      const desiredMat = h.headshot ? this.tracerMatHeadshot : this.tracerMatNormal;
      if (slot.line.material !== desiredMat) {
        slot.line.material = desiredMat;
      }
      slot.line.visible = true;
      slot.active = true;
      slot.expiresAt = now + 95;

      if (h.surfaceHit) {
        this.spawnBulletDecal(h.point[0], h.point[1], h.point[2]);
      }

      const sparkCount = h.hitPlayerId || h.targetId ? 4 : 3;
      const sparkColor = h.hitPlayerId || h.targetId ? (h.headshot ? '#FF3B4E' : '#F97316') : '#E2E8F0';
      const sparkMat = this.getSparkMaterial(sparkColor);
      for (let i = 0; i < sparkCount; i++) {
        const sp = this.sparkPool[this.sparkCursor];
        this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL_SIZE;
        if (sp.mesh.material !== sparkMat) {
          sp.mesh.material = sparkMat;
        }
        sp.mesh.position.set(h.point[0], h.point[1], h.point[2]);
        sp.mesh.visible = true;
        sp.vx = (Math.random() - 0.5) * 5;
        sp.vy = Math.random() * 4 + 1;
        sp.vz = (Math.random() - 0.5) * 5;
        sp.expiresAt = now + 260;
        sp.active = true;
      }
    }
  }

  syncEntities(opts: {
    localPlayerId: string;
    hiddenPlayerId?: string | null;
    localTeam: string;
    phase: RoundPhase;
    players: PlayerNetState[];
    abilities: ActiveAbilityObject[];
    targets: PracticeTargetState[];
    droppedWeapons: DroppedWeaponState[];
    pings: TacticalPing[];
    corePlanted: boolean;
    corePos: { x: number; y: number; z: number } | null;
    coreDroppedPos: { x: number; y: number; z: number } | null;
    serverTime?: number;
    dt: number;
  }): void {
    const nowMs = opts.serverTime ?? Date.now();
    const activePlayerIds = this._activePlayerIds;
    activePlayerIds.clear();

    if (this.buyBarrierGroup) {
      this.buyBarrierGroup.visible = opts.phase === 'BUY';
    }

    for (const ap of this.animatedProps) {
      ap.mesh.rotation[ap.axis] += opts.dt * ap.speed;
    }

    // Sync remote players (skip hidden spectated player or local self)
    for (const p of opts.players) {
      if (p.id === opts.localPlayerId || p.id === opts.hiddenPlayerId || !p.alive) continue;
      const isAlly = opts.localTeam !== 'NONE' && p.team === opts.localTeam;
      if (p.cloakedUntil > nowMs && !isAlly && p.revealedUntil <= nowMs) {
        continue;
      }
      activePlayerIds.add(p.id);

      let rig = this.remoteRigs.get(p.id);
      const desiredTeamMode = isAlly ? 'ally' : 'enemy';
      const ringColor = isAlly ? '#2DD4BF' : '#FF3B4E';

      if (rig && (rig.teamMode !== desiredTeamMode || rig.agentId !== p.agentId)) {
        this.scene.remove(rig.root);
        this.disposeGroupResources(rig.root);
        this.remoteRigs.delete(p.id);
        rig = undefined;
      }

      if (!rig) {
        rig = buildAgentRig(p.agentId, ringColor, this.contactShadowTex, {
          teamMode: desiredTeamMode,
          playerName: p.name,
        });
        rig.root.position.set(p.x, p.y, p.z);
        rig.root.rotation.y = p.yaw;
        this.scene.add(rig.root);
        this.remoteRigs.set(p.id, rig);
      }

      const dtClamped = Math.min(Math.max(opts.dt, 0.001), 0.1);
      const perfNowRig = performance.now();
      const ud = rig.root.userData;
      if (ud.currX === undefined) {
        ud.prevX = p.x;
        ud.prevY = p.y;
        ud.prevZ = p.z;
        ud.prevYaw = p.yaw;
        ud.prevAt = perfNowRig - 50;
        ud.currX = p.x;
        ud.currY = p.y;
        ud.currZ = p.z;
        ud.currYaw = p.yaw;
        ud.currAt = perfNowRig;
      } else if (
        ud.currX !== p.x ||
        ud.currY !== p.y ||
        ud.currZ !== p.z ||
        ud.currYaw !== p.yaw
      ) {
        ud.prevX = ud.currX;
        ud.prevY = ud.currY;
        ud.prevZ = ud.currZ;
        ud.prevYaw = ud.currYaw;
        ud.prevAt = ud.currAt;
        ud.currX = p.x;
        ud.currY = p.y;
        ud.currZ = p.z;
        ud.currYaw = p.yaw;
        ud.currAt = perfNowRig;
      }

      const dx = p.x - rig.root.position.x;
      const dy = p.y - rig.root.position.y;
      const dz = p.z - rig.root.position.z;
      const distSq = dx * dx + dy * dy + dz * dz;

      if (distSq > 36) {
        // Snap immediately on teleports / respawns (>6m delta)
        rig.root.position.set(p.x, p.y, p.z);
        rig.root.rotation.y = p.yaw;
        rig.strideAmp = 0;
        ud.prevX = p.x;
        ud.prevY = p.y;
        ud.prevZ = p.z;
        ud.prevYaw = p.yaw;
      } else {
        // 2-snapshot interpolation buffer with tightly capped micro-lead when packets arrive late
        const snapIntervalMs = Math.min(95, Math.max(32, (ud.currAt as number) - (ud.prevAt as number)));
        const sinceSnapMs = Math.max(0, perfNowRig - (ud.currAt as number));
        const speedMag = Math.hypot(p.vx, p.vz);

        let targetX: number;
        let targetY: number;
        let targetZ: number;
        let targetYaw: number;

        if (sinceSnapMs <= snapIntervalMs) {
          const t = sinceSnapMs / snapIntervalMs;
          // Smoothstep slightly eases micro-acceleration jitter without adding perceptible latency
          const s = t * t * (3 - 2 * t);
          targetX = (ud.prevX as number) + ((ud.currX as number) - (ud.prevX as number)) * s;
          targetY = (ud.prevY as number) + ((ud.currY as number) - (ud.prevY as number)) * s;
          targetZ = (ud.prevZ as number) + ((ud.currZ as number) - (ud.prevZ as number)) * s;
          let snapYawDiff = ((ud.currYaw as number) - (ud.prevYaw as number) + Math.PI) % (Math.PI * 2);
          if (snapYawDiff < 0) snapYawDiff += Math.PI * 2;
          snapYawDiff -= Math.PI;
          targetYaw = (ud.prevYaw as number) + snapYawDiff * s;
        } else {
          const extraLeadSec = speedMag > 0.25 ? Math.min(0.035, (sinceSnapMs - snapIntervalMs) * 0.001) : 0;
          targetX = (ud.currX as number) + p.vx * extraLeadSec;
          targetY = ud.currY as number;
          targetZ = (ud.currZ as number) + p.vz * extraLeadSec;
          targetYaw = ud.currYaw as number;
        }

        const posAlpha = 1 - Math.exp(-26 * dtClamped);
        this._vec3A.set(targetX, targetY, targetZ);
        rig.root.position.lerp(this._vec3A, posAlpha);

        let yawDiff = (targetYaw - rig.root.rotation.y + Math.PI) % (Math.PI * 2);
        if (yawDiff < 0) yawDiff += Math.PI * 2;
        yawDiff -= Math.PI;
        const yawAlpha = 1 - Math.exp(-22 * dtClamped);
        rig.root.rotation.y += yawDiff * yawAlpha;
      }

      const targetPitch = THREE.MathUtils.clamp(p.pitch * 0.65, -0.55, 0.55);
      rig.headGroup.rotation.x = THREE.MathUtils.damp(rig.headGroup.rotation.x, targetPitch, 16, dtClamped);

      const targetScaleY = p.crouching ? 0.72 : 1.0;
      rig.bodyGroup.scale.y = THREE.MathUtils.damp(rig.bodyGroup.scale.y, targetScaleY, 14, dtClamped);

      if (rig.nameSprite) {
        rig.nameSprite.position.y = THREE.MathUtils.damp(
          rig.nameSprite.position.y,
          p.crouching ? 1.82 : 2.26,
          14,
          dtClamped
        );
      }
      const isRevealed = p.revealedUntil > nowMs && !isAlly;
      rig.updateTag(p.name, p.hp, p.maxHp, isRevealed);
      rig.setBuffState(p.cloakedUntil > nowMs, p.overdriveUntil > nowMs, isRevealed);

      const speed = Math.hypot(p.vx, p.vz);
      const targetStride = speed > 0.35 ? Math.min(0.68, speed * 0.1) : 0;
      rig.strideAmp = THREE.MathUtils.damp(rig.strideAmp, targetStride, 12, dtClamped);
      if (speed > 0.35) {
        rig.walkPhase = (rig.walkPhase + speed * dtClamped * 2.35) % (Math.PI * 2);
      }
      const swing = Math.sin(rig.walkPhase) * rig.strideAmp;
      rig.leftLeg.rotation.x = swing;
      rig.rightLeg.rotation.x = -swing;
      rig.leftArm.rotation.x = 0.65 - swing * 0.45;
      rig.bodyGroup.position.y = Math.abs(Math.sin(rig.walkPhase)) * rig.strideAmp * 0.06;

      const desiredRingColor = isRevealed ? '#FACC15' : ringColor;
      if (ud.outlineColor !== desiredRingColor) {
        ud.outlineColor = desiredRingColor;
        const mat = rig.outlineRing.material as THREE.MeshBasicMaterial;
        mat.color.set(desiredRingColor);
      }
    }

    for (const [id, rig] of this.remoteRigs.entries()) {
      if (!activePlayerIds.has(id)) {
        this.scene.remove(rig.root);
        this.disposeGroupResources(rig.root);
        this.remoteRigs.delete(id);
      }
    }

    // Sync practice targets
    const activeTargetIds = this._activeTargetIds;
    activeTargetIds.clear();
    for (const t of opts.targets) {
      activeTargetIds.add(t.id);
      let tg = this.targetMeshes.get(t.id);
      if (!tg) {
        tg = new THREE.Group();
        const stand = new THREE.Mesh(
          new THREE.CylinderGeometry(0.14, 0.35, 0.25, 10),
          new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.7, roughness: 0.3 })
        );
        stand.position.y = 0.125;
        const torso = new THREE.Mesh(
          new THREE.BoxGeometry(0.68, 1.15, 0.28),
          new THREE.MeshStandardMaterial({ color: '#1E293B', metalness: 0.5, roughness: 0.4 })
        );
        torso.position.y = 0.85;
        const chestRing = new THREE.Mesh(
          new THREE.RingGeometry(0.14, 0.22, 16),
          new THREE.MeshBasicMaterial({ color: '#00D1B2', side: THREE.DoubleSide })
        );
        chestRing.position.set(0, 0.96, 0.15);
        const head = new THREE.Mesh(
          new THREE.SphereGeometry(0.22, 12, 12),
          new THREE.MeshStandardMaterial({ color: '#FF3B4E', emissive: '#991B1B', emissiveIntensity: 0.45, roughness: 0.3 })
        );
        head.position.y = 1.58;
        tg.add(stand, torso, chestRing, head);
        this.scene.add(tg);
        this.targetMeshes.set(t.id, tg);
      }
      tg.visible = t.alive;
      tg.position.set(t.x, t.y, t.z);
    }
    for (const [id, tg] of this.targetMeshes.entries()) {
      if (!activeTargetIds.has(id)) {
        this.scene.remove(tg);
        this.disposeGroupResources(tg);
        this.targetMeshes.delete(id);
      }
    }

    // Sync active 3D ability objects
    const activeAbilityIds = this._activeAbilityIds;
    activeAbilityIds.clear();
    const perfNow = performance.now();
    for (const ab of opts.abilities) {
      activeAbilityIds.add(ab.id);
      let grp = this.abilityMeshes.get(ab.id);
      if (!grp) {
        grp = new THREE.Group();
        grp.userData.createdAt = perfNow;
        grp.userData.effectType = ab.effectType;
        grp.userData.agentId = ab.agentId ?? '';

        if (ab.effectType === 'smoke') {
          const smokeTheme =
            ab.agentId === 'umbra'
              ? { core: '#0B2922', emissive: '#064E3B', puff: '#134E4A', ring: '#10B981' }
              : ab.agentId === 'nyx'
                ? { core: '#1E1035', emissive: '#4C1D95', puff: '#3B0764', ring: '#C084FC' }
                : ab.agentId === 'solaris'
                  ? { core: '#3B1808', emissive: '#9A3412', puff: '#7C2D12', ring: '#FB923C' }
                  : { core: '#1E293B', emissive: '#0F172A', puff: '#334155', ring: '#94A3B8' };

          const core = new THREE.Mesh(
            new THREE.SphereGeometry(ab.radius * 0.88, 18, 14),
            new THREE.MeshStandardMaterial({
              color: smokeTheme.core,
              emissive: smokeTheme.emissive,
              emissiveIntensity: 0.28,
              transparent: true,
              opacity: 0.86,
              roughness: 0.95,
              depthWrite: false,
            })
          );
          core.position.y = ab.radius * 0.45;
          grp.add(core);
          const puffOffsets = [
            [ab.radius * 0.34, ab.radius * 0.35, 0.25],
            [-ab.radius * 0.3, ab.radius * 0.48, -0.22],
            [0.08, ab.radius * 0.65, ab.radius * 0.28],
          ];
          for (const [ox, oy, oz] of puffOffsets) {
            const puff = new THREE.Mesh(
              new THREE.SphereGeometry(ab.radius * 0.62, 12, 10),
              new THREE.MeshStandardMaterial({
                color: smokeTheme.puff,
                transparent: true,
                opacity: 0.64,
                roughness: 0.98,
                depthWrite: false,
              })
            );
            puff.position.set(ox, oy, oz);
            grp.add(puff);
          }
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(ab.radius * 0.92, ab.radius, 28),
            new THREE.MeshBasicMaterial({ color: smokeTheme.ring, side: THREE.DoubleSide, transparent: true, opacity: 0.38 })
          );
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 0.05;
          grp.add(ring);
        } else if (ab.effectType === 'wall') {
          const isSolar = ab.agentId === 'solaris';
          const wallColor = isSolar ? '#FB923C' : '#00D1B2';
          const wallEmissive = isSolar ? '#C2410C' : '#0F766E';
          const railColor = isSolar ? '#FDE047' : '#5EEAD4';

          const wallGroup = new THREE.Group();
          wallGroup.rotation.y = Math.abs(Math.sin(ab.yaw)) < 0.707 ? 0 : Math.PI / 2;
          wallGroup.userData.wallGroup = true;

          const wallWidth = ab.radius * 1.3;
          const pillarCount = 3;
          for (let i = 0; i < pillarCount; i++) {
            const offset = ((i - 1) * wallWidth) / pillarCount;
            const pillar = new THREE.Mesh(
              new THREE.BoxGeometry(wallWidth / pillarCount - 0.08, 3.1, 0.85),
              new THREE.MeshStandardMaterial({
                color: wallColor,
                emissive: wallEmissive,
                emissiveIntensity: 0.45,
                transparent: true,
                opacity: 0.74,
                roughness: 0.2,
              })
            );
            pillar.position.set(offset, 1.55, 0);
            pillar.userData.wallMesh = true;
            wallGroup.add(pillar);
          }
          const rail = new THREE.Mesh(
            new THREE.BoxGeometry(wallWidth, 0.14, 0.9),
            new THREE.MeshBasicMaterial({ color: railColor, transparent: true, opacity: 0.85 })
          );
          rail.position.y = 3.12;
          rail.userData.wallMesh = true;
          wallGroup.add(rail);
          grp.add(wallGroup);
        } else if (ab.effectType === 'molotov') {
          const isCryo = ab.agentId === 'aegis';
          const isShock = ab.agentId === 'ward';
          const isAcid = ab.agentId === 'umbra';
          const mTheme = isCryo
            ? { disc: '#06B6D4', ring: '#67E8F9', core: '#22D3EE' }
            : isShock
              ? { disc: '#D97706', ring: '#FACC15', core: '#FDE047' }
              : isAcid
                ? { disc: '#059669', ring: '#34D399', core: '#10B981' }
                : { disc: '#EA580C', ring: '#FACC15', core: '#FB923C' };

          const disc = new THREE.Mesh(
            new THREE.CylinderGeometry(ab.radius, ab.radius, 0.12, 24),
            new THREE.MeshBasicMaterial({ color: mTheme.disc, transparent: true, opacity: 0.56 })
          );
          disc.position.y = 0.06;
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(ab.radius * 0.88, ab.radius * 1.02, 28),
            new THREE.MeshBasicMaterial({ color: mTheme.ring, side: THREE.DoubleSide, transparent: true, opacity: 0.68 })
          );
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 0.09;
          const core = new THREE.Mesh(
            new THREE.SphereGeometry(0.42, 10, 8),
            new THREE.MeshBasicMaterial({ color: mTheme.core, transparent: true, opacity: 0.85 })
          );
          core.position.y = 0.35;
          core.userData.pulseTarget = true;
          grp.add(disc, ring, core);

          if (isCryo) {
            for (let i = 0; i < 4; i++) {
              const ang = (i * Math.PI) / 2;
              const shard = new THREE.Mesh(
                new THREE.OctahedronGeometry(0.28, 0),
                new THREE.MeshStandardMaterial({
                  color: '#A5F3FC',
                  emissive: '#0891B2',
                  emissiveIntensity: 0.65,
                  transparent: true,
                  opacity: 0.85,
                })
              );
              shard.scale.set(0.7, 1.8, 0.7);
              shard.position.set(Math.cos(ang) * ab.radius * 0.52, 0.48, Math.sin(ang) * ab.radius * 0.52);
              shard.userData.spinShard = true;
              grp.add(shard);
            }
          } else if (isShock) {
            for (let i = 0; i < 3; i++) {
              const ang = (i * Math.PI * 2) / 3;
              const pylon = new THREE.Mesh(
                new THREE.CylinderGeometry(0.06, 0.1, 0.55, 6),
                new THREE.MeshStandardMaterial({ color: '#1E293B', metalness: 0.8, roughness: 0.25 })
              );
              pylon.position.set(Math.cos(ang) * ab.radius * 0.6, 0.28, Math.sin(ang) * ab.radius * 0.6);
              const tip = new THREE.Mesh(
                new THREE.SphereGeometry(0.09, 8, 8),
                new THREE.MeshBasicMaterial({ color: '#FDE047' })
              );
              tip.position.set(pylon.position.x, 0.6, pylon.position.z);
              tip.userData.pulseTarget = true;
              grp.add(pylon, tip);
            }
          }
        } else if (ab.effectType === 'recon') {
          const reconCol = ab.agentId === 'ward' ? '#F59E0B' : '#22D3EE';
          const beacon = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.26, 0),
            new THREE.MeshBasicMaterial({ color: reconCol })
          );
          beacon.position.y = 0.55;
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(0.4, 0.68, 32),
            new THREE.MeshBasicMaterial({ color: reconCol, side: THREE.DoubleSide, transparent: true, opacity: 0.6 })
          );
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 0.18;
          ring.userData.sonarRing = true;
          ring.userData.maxRadius = ab.radius;
          grp.add(beacon, ring);
        } else if (ab.effectType === 'flash') {
          const flashCol = ab.agentId === 'nyx' ? '#E879F9' : ab.agentId === 'umbra' ? '#34D399' : '#FEF08A';
          const burst = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.55, 1),
            new THREE.MeshBasicMaterial({ color: flashCol, transparent: true, opacity: 0.92 })
          );
          burst.position.y = 1.4;
          burst.userData.flashBurst = true;
          const halo = new THREE.Mesh(
            new THREE.RingGeometry(0.6, 1.15, 24),
            new THREE.MeshBasicMaterial({ color: '#FFFFFF', side: THREE.DoubleSide, transparent: true, opacity: 0.8 })
          );
          halo.position.y = 1.4;
          halo.userData.flashBurst = true;
          grp.add(burst, halo);
        } else if (ab.effectType === 'turret') {
          const base = new THREE.Mesh(
            new THREE.CylinderGeometry(0.24, 0.38, 0.65, 8),
            new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.75, roughness: 0.28 })
          );
          base.position.y = 0.32;
          const headGroup = new THREE.Group();
          headGroup.position.y = 0.74;
          headGroup.rotation.y = ab.yaw;
          headGroup.userData.turretHead = true;
          const head = new THREE.Mesh(
            new THREE.BoxGeometry(0.34, 0.22, 0.5),
            new THREE.MeshStandardMaterial({ color: '#F59E0B', emissive: '#D97706', emissiveIntensity: 0.55 })
          );
          const barrel = new THREE.Mesh(
            new THREE.CylinderGeometry(0.045, 0.045, 0.44, 8),
            new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.85, roughness: 0.2 })
          );
          barrel.rotation.x = Math.PI / 2;
          barrel.position.set(0, 0, -0.35);
          const lens = new THREE.Mesh(
            new THREE.SphereGeometry(0.065, 8, 8),
            new THREE.MeshBasicMaterial({ color: '#EF4444' })
          );
          lens.position.set(0, 0.06, -0.25);
          headGroup.add(head, barrel, lens);
          grp.add(base, headGroup);
        } else if (ab.effectType === 'heal') {
          const isUltOrbital = Boolean(ab.isUltimate || ab.radius >= 10);
          const auraRadius = isUltOrbital ? Math.min(4.8, ab.radius * 0.38) : ab.radius * 0.45;
          const auraHeight = isUltOrbital ? 3.4 : 2.2;
          const auraColor = isUltOrbital ? '#2DD4BF' : '#10B981';
          const ringColor = isUltOrbital ? '#FACC15' : '#34D399';
          const aura = new THREE.Mesh(
            new THREE.CylinderGeometry(auraRadius * 0.92, auraRadius, auraHeight, 24, 1, true),
            new THREE.MeshBasicMaterial({ color: auraColor, transparent: true, opacity: isUltOrbital ? 0.24 : 0.28, side: THREE.DoubleSide })
          );
          aura.position.y = auraHeight * 0.5;
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(auraRadius * 0.84, auraRadius, 28),
            new THREE.MeshBasicMaterial({ color: ringColor, side: THREE.DoubleSide, transparent: true, opacity: 0.68 })
          );
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 0.1;
          ring.userData.pulseTarget = true;
          grp.add(aura, ring);
        } else if (ab.effectType === 'stim') {
          const stimRing = new THREE.Mesh(
            new THREE.RingGeometry(ab.radius * 0.22, ab.radius * 0.28, 28),
            new THREE.MeshBasicMaterial({ color: '#FB7185', side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
          );
          stimRing.rotation.x = -Math.PI / 2;
          stimRing.position.y = 0.12;
          stimRing.userData.sonarRing = true;
          stimRing.userData.maxRadius = 3.8;
          grp.add(stimRing);
        } else if (ab.effectType === 'grenade') {
          const gTheme =
            ab.agentId === 'sonar'
              ? { sphere: '#22D3EE', ring: '#A5F3FC' }
              : ab.agentId === 'valkyrie'
                ? { sphere: '#FF3B4E', ring: '#FB923C' }
                : { sphere: '#F97316', ring: '#FACC15' };
          const blast = new THREE.Mesh(
            new THREE.SphereGeometry(ab.radius * 0.45, 14, 12),
            new THREE.MeshBasicMaterial({ color: gTheme.sphere, transparent: true, opacity: 0.75 })
          );
          blast.position.y = 0.6;
          blast.userData.flashBurst = true;
          const shockRing = new THREE.Mesh(
            new THREE.RingGeometry(ab.radius * 0.55, ab.radius * 0.82, 24),
            new THREE.MeshBasicMaterial({ color: gTheme.ring, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
          );
          shockRing.rotation.x = -Math.PI / 2;
          shockRing.position.y = 0.12;
          grp.add(blast, shockRing);
        }
        grp.position.set(ab.x, ab.y, ab.z);
        this.scene.add(grp);
        this.abilityMeshes.set(ab.id, grp);
      }

      // Per-frame ability animations
      const age = (perfNow - Number(grp.userData.createdAt || perfNow)) * 0.001;
      if (ab.effectType === 'smoke') {
        grp.rotation.y += opts.dt * 0.18;
      } else if (ab.effectType === 'wall') {
        const hpRatio = Math.max(0.22, Math.min(1, ab.hp / 400));
        for (const ch of grp.children) {
          if (ch.userData.wallGroup) {
            for (const m of ch.children) {
              if (m instanceof THREE.Mesh && (m.material instanceof THREE.MeshStandardMaterial || m.material instanceof THREE.MeshBasicMaterial)) {
                m.material.opacity = 0.25 + hpRatio * 0.55;
              }
            }
          }
        }
      } else if (ab.effectType === 'recon' || ab.effectType === 'stim') {
        for (const ch of grp.children) {
          if (ch.userData.sonarRing) {
            const cycle = (age * 1.4) % 1;
            const s = 1 + cycle * Math.max(2, Number(ch.userData.maxRadius || 6));
            ch.scale.set(s, s, 1);
            const mat = (ch as THREE.Mesh).material as THREE.MeshBasicMaterial;
            mat.opacity = 0.65 * (1 - cycle);
          } else {
            ch.rotation.y += opts.dt * 2.4;
          }
        }
      } else if (ab.effectType === 'turret') {
        const hpRatio = Math.max(0.25, Math.min(1, ab.hp / 100));
        for (const ch of grp.children) {
          if (ch.userData.turretHead) {
            let yawDiff = (ab.yaw - ch.rotation.y + Math.PI) % (Math.PI * 2);
            if (yawDiff < 0) yawDiff += Math.PI * 2;
            yawDiff -= Math.PI;
            ch.rotation.y += yawDiff * Math.min(1, opts.dt * 12);
            const headMesh = ch.children[0];
            if (headMesh instanceof THREE.Mesh && headMesh.material instanceof THREE.MeshStandardMaterial) {
              headMesh.material.emissiveIntensity = 0.2 + hpRatio * 0.4;
            }
          }
        }
      } else if (ab.effectType === 'flash' || ab.effectType === 'grenade') {
        const expand = Math.min(2.6, 1 + age * 4.5);
        grp.scale.setScalar(expand);
        for (const ch of grp.children) {
          if (ch instanceof THREE.Mesh && ch.material instanceof THREE.MeshBasicMaterial) {
            ch.material.opacity = Math.max(0.08, 0.85 - age * 1.6);
          }
        }
      } else if (ab.effectType === 'molotov' || ab.effectType === 'heal') {
        for (const ch of grp.children) {
          if (ch.userData.pulseTarget) {
            const p = 1 + Math.sin(age * 7) * 0.12;
            ch.scale.setScalar(p);
          } else if (ch.userData.spinShard) {
            ch.rotation.y += opts.dt * 1.8;
          }
        }
      }
    }
    for (const [id, grp] of this.abilityMeshes.entries()) {
      if (!activeAbilityIds.has(id)) {
        this.scene.remove(grp);
        this.disposeGroupResources(grp);
        this.abilityMeshes.delete(id);
      }
    }

    // Sync dropped ground weapons
    const activeDropIds = this._activeDropIds;
    activeDropIds.clear();
    for (const d of opts.droppedWeapons) {
      activeDropIds.add(d.id);
      let dm = this.droppedWeaponMeshes.get(d.id);
      if (!dm) {
        dm = new THREE.Group();
        const gun = buildWeaponViewModel(d.weaponId, d.skinId, 'kael', false);
        gun.position.set(0, 0.22, 0);
        gun.rotation.z = Math.PI / 2;
        const halo = new THREE.Mesh(
          new THREE.RingGeometry(0.38, 0.46, 16),
          new THREE.MeshBasicMaterial({ color: '#38BDF8', side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
        );
        halo.rotation.x = -Math.PI / 2;
        halo.position.y = 0.04;
        dm.add(gun, halo);
        dm.position.set(d.x, d.y, d.z);
        this.scene.add(dm);
        this.droppedWeaponMeshes.set(d.id, dm);
      }
      dm.children[0].rotation.y += opts.dt * 1.4;
    }
    for (const [id, dm] of this.droppedWeaponMeshes.entries()) {
      if (!activeDropIds.has(id)) {
        this.scene.remove(dm);
        this.disposeGroupResources(dm);
        this.droppedWeaponMeshes.delete(id);
      }
    }

    // Sync 3D tactical pings (team-scoped)
    const activePingIds = this._activePingIds;
    activePingIds.clear();
    for (const pg of opts.pings) {
      if (opts.localTeam !== 'NONE' && pg.team !== opts.localTeam) continue;
      activePingIds.add(pg.id);
      let pm = this.pingMeshes.get(pg.id);
      if (!pm) {
        pm = new THREE.Group();
        const col = pg.kind === 'caution' ? '#FF3B4E' : pg.kind === 'attack' ? '#F59E0B' : '#00D1B2';
        const beam = new THREE.Mesh(
          new THREE.CylinderGeometry(0.04, 0.04, 5, 8),
          new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.45 })
        );
        beam.position.y = 2.5;
        const dia = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.28, 0),
          new THREE.MeshBasicMaterial({ color: col })
        );
        dia.position.y = 1.2;
        pm.add(beam, dia);
        pm.position.set(pg.x, pg.y, pg.z);
        this.scene.add(pm);
        this.pingMeshes.set(pg.id, pm);
      }
      pm.children[1].rotation.y += opts.dt * 3;
    }
    for (const [id, pm] of this.pingMeshes.entries()) {
      if (!activePingIds.has(id)) {
        this.scene.remove(pm);
        this.disposeGroupResources(pm);
        this.pingMeshes.delete(id);
      }
    }

    // Planted Core & Dropped Core beacons
    if (this.coreMesh) {
      this.coreMesh.visible = opts.corePlanted && Boolean(opts.corePos);
      if (opts.corePos) {
        this.coreMesh.position.set(opts.corePos.x, opts.corePos.y, opts.corePos.z);
        this.coreMesh.children[1].rotation.y += opts.dt * 3.5;
      }
    }
    if (this.droppedCoreMesh) {
      this.droppedCoreMesh.visible = !opts.corePlanted && Boolean(opts.coreDroppedPos);
      if (opts.coreDroppedPos) {
        this.droppedCoreMesh.position.set(opts.coreDroppedPos.x, opts.coreDroppedPos.y, opts.coreDroppedPos.z);
        this.droppedCoreMesh.children[0].rotation.y += opts.dt * 2.5;
      }
    }
  }

  updateCameraAndViewModel(opts: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    roll?: number;
    ads: boolean;
    adsFov: number;
    baseFov: number;
    fovBoost?: number;
    moveSpeed: number;
    reloading: boolean;
    showViewModel?: boolean;
    adsYOffset?: number;
    swayX?: number;
    swayY?: number;
    strafeTilt?: number;
    dt: number;
  }): void {
    const dt = opts.dt;
    this.viewModelRoot.visible = opts.showViewModel !== false;

    const targetFov = opts.ads ? opts.adsFov : Math.min(115, opts.baseFov + (opts.fovBoost ?? 0));
    const fovDiff = Math.abs(this.camera.fov - targetFov);
    if (fovDiff > 0.02) {
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, opts.ads ? 28 : 16, dt);
      this.camera.updateProjectionMatrix();
    } else if (fovDiff > 0) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    const now = performance.now();
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeIntensity > 0.0004) {
      shakeX = Math.sin(now * 0.048) * this.shakeIntensity * 0.45;
      shakeY = Math.cos(now * 0.062) * this.shakeIntensity * 0.45;
      this.shakeIntensity = THREE.MathUtils.damp(this.shakeIntensity, 0, 14, dt);
    }

    this.camera.position.set(opts.x + shakeX, opts.y + shakeY, opts.z);
    this.camera.rotation.y = opts.yaw;
    this.camera.rotation.x = opts.pitch;
    this.camera.rotation.z = THREE.MathUtils.damp(this.camera.rotation.z, opts.roll ?? 0, 14, dt);

    const speedRatio = Math.min(1.25, opts.moveSpeed / 5.4);
    this.swayTime += dt * (1.7 + speedRatio * 7.4);
    const idleBob = opts.ads ? 0.00035 : 0.002;
    const moveBob = opts.ads ? 0.0011 : 0.0115;
    const bobAmp = idleBob + (moveBob - idleBob) * Math.min(1, speedRatio);

    this.recoilKickZ = THREE.MathUtils.damp(this.recoilKickZ, 0, 22, dt);
    this.recoilKickPitch = THREE.MathUtils.damp(this.recoilKickPitch, 0, 20, dt);

    // Equip draw-raise interpolation
    const equipElapsed = now - this.equipStartedAt;
    const equipRaw = this.equipStartedAt > 0 && equipElapsed < this.equipDurationMs ? 1 - equipElapsed / this.equipDurationMs : 0;
    const equipEase = equipRaw * equipRaw;

    // Multi-stage reload progress: 0..0.3 cant/drop mag, 0.3..0.75 hold angled, 0.75..1.0 insert + rack kick
    let reloadCycle = 0;
    if (opts.reloading) {
      if (this.reloadStartedAt === 0) this.reloadStartedAt = now;
      reloadCycle = Math.min(1, Math.max(0, (now - this.reloadStartedAt) / this.reloadDurationMs));
    } else {
      this.reloadStartedAt = 0;
    }
    const rackPulse = opts.reloading && reloadCycle > 0.78 ? Math.sin(((reloadCycle - 0.78) / 0.22) * Math.PI) * 0.045 : 0;

    this.reloadTilt = THREE.MathUtils.damp(this.reloadTilt, opts.reloading ? -0.58 : 0, 12, dt);

    const inspecting = now < this.inspectUntil && !opts.reloading && !opts.ads && equipEase < 0.05;
    const meleeing = now < this.meleeSwingUntil;
    const adsDampPos = opts.ads ? 30 : 20;

    const adsY = opts.adsYOffset ?? 0.148;
    const targetVmX = (opts.ads ? -0.24 : meleeing ? -0.14 : inspecting ? -0.06 : opts.reloading ? -0.04 : 0) + (opts.swayX ?? 0);
    const targetVmY = (opts.ads ? adsY : inspecting ? 0.04 : 0) + (opts.swayY ?? 0);
    const targetVmZ = (opts.ads ? 0.055 : 0) + this.recoilKickZ * (opts.ads ? 0.75 : 1.0) - (meleeing ? 0.18 : 0) + equipEase * 0.09 - rackPulse;
    this.viewModelRoot.position.x = THREE.MathUtils.damp(
      this.viewModelRoot.position.x,
      targetVmX + Math.cos(this.swayTime * 0.5) * bobAmp,
      adsDampPos,
      dt
    );
    this.viewModelRoot.position.y = THREE.MathUtils.damp(
      this.viewModelRoot.position.y,
      targetVmY + Math.abs(Math.sin(this.swayTime)) * bobAmp - (opts.reloading ? 0.11 : 0) - equipEase * 0.2,
      adsDampPos,
      dt
    );
    this.viewModelRoot.position.z = THREE.MathUtils.damp(this.viewModelRoot.position.z, targetVmZ, 24, dt);
    const targetRotX =
      this.recoilKickPitch * (opts.ads ? 0.65 : 1.0) + this.reloadTilt - (meleeing ? 0.45 : 0) - equipEase * 0.55 + rackPulse * 1.4;
    this.viewModelRoot.rotation.x = THREE.MathUtils.damp(this.viewModelRoot.rotation.x, targetRotX, 30, dt);
    this.viewModelRoot.rotation.y = THREE.MathUtils.damp(
      this.viewModelRoot.rotation.y,
      inspecting ? 0.72 : meleeing ? 0.55 : opts.reloading ? 0.28 : 0,
      12,
      dt
    );
    this.viewModelRoot.rotation.z = THREE.MathUtils.damp(
      this.viewModelRoot.rotation.z,
      (inspecting ? -0.22 : opts.reloading ? 0.34 : equipEase * 0.24) + (opts.strafeTilt ?? 0),
      14,
      dt
    );

    // Animate magazine drop + re-insert inside viewmodel during reload
    const mag = this.weaponViewModel?.getObjectByName('mag_mesh');
    if (mag) {
      const restY = mag.userData.restY ?? (mag.userData.restY = mag.position.y);
      const magLowered = opts.reloading && reloadCycle < 0.72;
      const targetMagY = magLowered ? restY - 0.24 : restY;
      mag.position.y = THREE.MathUtils.damp(mag.position.y, targetMagY, 16, dt);
    }

    if (now > this.muzzleFlashUntil) {
      this.muzzleLight.intensity = 0;
    }

    for (let i = 0; i < this.tracerPool.length; i++) {
      const tr = this.tracerPool[i];
      if (tr.active && now > tr.expiresAt) {
        tr.active = false;
        tr.line.visible = false;
      }
    }

    for (let i = 0; i < this.sparkPool.length; i++) {
      const s = this.sparkPool[i];
      if (!s.active) continue;
      if (now > s.expiresAt) {
        s.active = false;
        s.mesh.visible = false;
      } else {
        s.vy -= 15 * dt;
        s.mesh.position.x += s.vx * dt;
        s.mesh.position.y += s.vy * dt;
        s.mesh.position.z += s.vz * dt;
      }
    }
  }

  startLoop(onFrame: (dt: number) => void): void {
    this.onFrameCallback = onFrame;
    this.lastRenderMs = performance.now();

    const afterDraw = (cb: () => void) => {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (this.disposed) return;
      const now = performance.now();
      const rawDt = (now - this.lastRenderMs) / 1000;

      if (!this.isSoftwareGl && this.fpsLimit > 0 && rawDt < 1 / this.fpsLimit) {
        this.frameId = requestAnimationFrame(tick);
        return;
      }

      this.lastRenderMs = now;
      const dt = Math.min(rawDt, 0.05);
      this.onFrameCallback?.(dt);
      if (!this.contextLost) {
        this.renderer.render(this.scene, this.camera);
      }

      if (this.isSoftwareGl) {
        afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.frameId = window.setTimeout(tick, 16);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('resize', this.onResize);

    if (this.mapGroup) {
      this.scene.remove(this.mapGroup);
      this.disposeGroupResources(this.mapGroup, true);
      this.mapGroup = null;
    }
    if (this.weaponViewModel) {
      this.viewModelRoot.remove(this.weaponViewModel);
      this.disposeGroupResources(this.weaponViewModel);
      this.weaponViewModel = null;
    }
    for (const rig of this.remoteRigs.values()) {
      this.scene.remove(rig.root);
      this.disposeGroupResources(rig.root);
    }
    this.remoteRigs.clear();
    for (const grp of this.targetMeshes.values()) {
      this.scene.remove(grp);
      this.disposeGroupResources(grp);
    }
    this.targetMeshes.clear();
    for (const grp of this.abilityMeshes.values()) {
      this.scene.remove(grp);
      this.disposeGroupResources(grp);
    }
    this.abilityMeshes.clear();
    for (const grp of this.droppedWeaponMeshes.values()) {
      this.scene.remove(grp);
      this.disposeGroupResources(grp);
    }
    this.droppedWeaponMeshes.clear();
    for (const grp of this.pingMeshes.values()) {
      this.scene.remove(grp);
      this.disposeGroupResources(grp);
    }
    this.pingMeshes.clear();
    for (let i = 0; i < this.tracerPool.length; i++) {
      const tr = this.tracerPool[i];
      this.scene.remove(tr.line);
      tr.line.geometry.dispose();
    }
    this.tracerPool = [];
    this.tracerMatNormal.dispose();
    this.tracerMatHeadshot.dispose();

    for (let i = 0; i < this.sparkPool.length; i++) {
      this.scene.remove(this.sparkPool[i].mesh);
    }
    this.sparkPool = [];
    for (let i = 0; i < this.decalPool.length; i++) {
      this.scene.remove(this.decalPool[i]);
    }
    this.decalPool = [];

    this.sharedDecalGeo.dispose();
    this.sharedDecalMat.dispose();
    this.sharedSparkGeo.dispose();
    for (const m of this.sparkMaterialCache.values()) m.dispose();
    this.sparkMaterialCache.clear();
    this.contactShadowTex.dispose();
    this.bulletDecalTex.dispose();
    this.scene.environment?.dispose();

    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
