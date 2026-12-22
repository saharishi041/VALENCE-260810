import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AGENT_BY_ID } from '../../../shared/constants/agents.ts';
import type { WeaponId } from '../../../shared/types/game.ts';
import { type AgentRig, buildAgentRig } from './AgentModelBuilder.ts';
import { createContactShadowTexture } from './TextureGenerator.ts';
import { buildWeaponViewModel } from './WeaponModelBuilder.ts';

let cachedSoftwareGl: boolean | null = null;

function detectSoftwareGl(): boolean {
  if (cachedSoftwareGl !== null) return cachedSoftwareGl;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) {
      cachedSoftwareGl = true;
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    cachedSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    return cachedSoftwareGl;
  } catch {
    cachedSoftwareGl = true;
    return true;
  }
}

export class Showcase3D {
  public readonly webglReady: boolean = false;
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private mvpFlareLight: THREE.PointLight;
  private contactShadowTex: THREE.Texture | null = null;
  private subject: THREE.Object3D | null = null;
  private activeRig: AgentRig | null = null;
  private pedestal: THREE.Mesh;
  private ring: THREE.Mesh;
  private isSoftwareGl: boolean;
  private contextLost = false;
  private frameId = 0;
  private disposed = false;
  private mode: 'agent' | 'weapon' = 'agent';
  private dragging = false;
  private lastPointerX = 0;
  private rotVelocity = 0;
  private idleTime = 0;

  // Cinematic MVP zoom state
  private mvpZoomActive = false;
  private mvpZoomStartMs = 0;
  private readonly mvpZoomDurationMs = 1150;
  private readonly mvpStartPos = new THREE.Vector3(0.55, 1.56, 4.45);
  private readonly mvpEndPos = new THREE.Vector3(-0.14, 1.24, 2.34);
  private readonly mvpStartTarget = new THREE.Vector3(0, 0.88, 0);
  private readonly mvpEndTarget = new THREE.Vector3(0, 1.03, 0);
  private readonly tempTarget = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.container = container;
    this.isSoftwareGl = detectSoftwareGl();

    this.scene = new THREE.Scene();
    const w = container.clientWidth || 320;
    const h = container.clientHeight || 360;
    this.camera = new THREE.PerspectiveCamera(35, Math.max(0.1, w / Math.max(1, h)), 0.1, 40);
    this.camera.position.set(0, 1.32, 3.2);
    this.camera.lookAt(0, 0.94, 0);

    const hemi = new THREE.HemisphereLight('#93C5FD', '#0F172A', 1.15);
    this.keyLight = new THREE.DirectionalLight('#FFF7ED', 2.25);
    this.keyLight.position.set(3, 5, 4);
    this.rimLight = new THREE.DirectionalLight('#00D1B2', 1.45);
    this.rimLight.position.set(-4, 3, -3);
    this.mvpFlareLight = new THREE.PointLight('#FBBF24', 0, 8, 1.6);
    this.mvpFlareLight.position.set(1.4, 1.85, 1.8);
    this.scene.add(hemi, this.keyLight, this.rimLight, this.mvpFlareLight);

    this.pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.08, 0.1, 36),
      new THREE.MeshStandardMaterial({ color: '#1E293B', metalness: 0.85, roughness: 0.25 })
    );
    this.pedestal.position.y = -0.05;
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.96, 1.05, 40),
      new THREE.MeshBasicMaterial({ color: '#00D1B2', side: THREE.DoubleSide, transparent: true, opacity: 0.82 })
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.01;
    this.scene.add(this.pedestal, this.ring);

    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: !this.isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.18;
      renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.setSize(w, h);
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.cursor = 'grab';
      container.appendChild(renderer.domElement);

      const pmrem = new THREE.PMREMGenerator(renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      pmrem.dispose();

      this.contactShadowTex = createContactShadowTexture();
      const canvas = renderer.domElement;
      canvas.addEventListener('pointerdown', this.onPointerDown);
      canvas.addEventListener('webglcontextlost', this.onContextLost);
      canvas.addEventListener('webglcontextrestored', this.onContextRestored);
      window.addEventListener('pointermove', this.onPointerMove);
      window.addEventListener('pointerup', this.onPointerUp);
      window.addEventListener('resize', this.onResize);

      this.renderer = renderer;
      this.webglReady = true;
      this.startLoop();
    } catch {
      this.webglReady = false;
    }
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
  };

  private onContextRestored = (): void => {
    this.contextLost = false;
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.renderer) return;
    this.dragging = true;
    this.lastPointerX = e.clientX;
    this.rotVelocity = 0;
    this.renderer.domElement.style.cursor = 'grabbing';
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.dragging || !this.subject) return;
    const dx = e.clientX - this.lastPointerX;
    this.lastPointerX = e.clientX;
    const delta = dx * 0.011;
    this.subject.rotation.y += delta;
    this.rotVelocity = delta * 24;
  };

  private onPointerUp = (): void => {
    if (!this.dragging) return;
    this.dragging = false;
    if (this.renderer) {
      this.renderer.domElement.style.cursor = 'grab';
    }
  };

  private onResize = (): void => {
    if (this.disposed || !this.renderer) return;
    const w = this.container.clientWidth || 320;
    const h = this.container.clientHeight || 360;
    this.camera.aspect = Math.max(0.1, w / Math.max(1, h));
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private disposeObject(obj: THREE.Object3D): void {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        if (!geos.has(child.geometry)) {
          geos.add(child.geometry);
          child.geometry.dispose();
        }
        if (Array.isArray(child.material)) {
          for (const m of child.material) {
            if (!mats.has(m)) {
              mats.add(m);
              m.dispose();
            }
          }
        } else if (child.material && !mats.has(child.material)) {
          mats.add(child.material);
          child.material.dispose();
        }
      } else if (child instanceof THREE.Sprite) {
        child.material.map?.dispose();
        child.material.dispose();
      }
    });
  }

  showAgent(agentId: string): void {
    if (!this.webglReady || !this.contactShadowTex) return;
    if (this.subject) {
      this.scene.remove(this.subject);
      this.disposeObject(this.subject);
      this.activeRig = null;
    }
    this.mode = 'agent';
    this.mvpZoomActive = false;
    this.mvpFlareLight.intensity = 0;
    const agent = AGENT_BY_ID[agentId] ?? AGENT_BY_ID.kael;
    const rig = buildAgentRig(agent.id, agent.accentColor, this.contactShadowTex);
    rig.root.position.set(0, 0, 0);
    rig.root.rotation.y = Math.PI - 0.35;
    this.subject = rig.root;
    this.activeRig = rig;
    this.pedestal.visible = true;
    (this.ring.material as THREE.MeshBasicMaterial).color.set(agent.accentColor);
    this.rimLight.color.set(agent.accentColor);
    this.rimLight.intensity = 1.45;
    this.camera.fov = 35;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(0, 1.28, 3.15);
    this.camera.lookAt(0, 0.95, 0);
    this.scene.add(rig.root);
  }

  showMvpAgent(agentId: string): void {
    if (!this.webglReady || !this.contactShadowTex) return;
    this.showAgent(agentId);
    if (!this.subject) return;
    this.mvpZoomActive = true;
    this.mvpZoomStartMs = performance.now();
    this.subject.rotation.y = Math.PI - 0.85;
    this.rotVelocity = 2.6;
    (this.ring.material as THREE.MeshBasicMaterial).color.set('#FBBF24');
    this.rimLight.color.set('#FBBF24');
    this.rimLight.intensity = 2.4;
    this.mvpFlareLight.intensity = 4.2;
    this.camera.fov = 42;
    this.camera.position.copy(this.mvpStartPos);
    this.camera.lookAt(this.mvpStartTarget);
    this.camera.updateProjectionMatrix();
  }

  showWeapon(weaponId: WeaponId, skinId = 'standard_matte'): void {
    if (!this.webglReady) return;
    if (this.subject) {
      this.scene.remove(this.subject);
      this.disposeObject(this.subject);
      this.activeRig = null;
    }
    this.mode = 'weapon';
    this.mvpZoomActive = false;
    this.mvpFlareLight.intensity = 0;
    const vm = buildWeaponViewModel(weaponId, skinId, 'kael', false);
    vm.position.set(0, 0.85, 0);
    vm.scale.setScalar(2.4);
    vm.rotation.y = Math.PI / 2.2;
    this.subject = vm;
    this.pedestal.visible = true;
    (this.ring.material as THREE.MeshBasicMaterial).color.set('#00D1B2');
    this.rimLight.color.set('#00D1B2');
    this.rimLight.intensity = 1.45;
    this.camera.fov = 35;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(0, 1.15, 2.5);
    this.camera.lookAt(0, 0.85, 0);
    this.scene.add(vm);
  }

  private startLoop(): void {
    let last = performance.now();
    const tick = () => {
      if (this.disposed || !this.renderer) return;
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      this.idleTime += dt;

      if (this.mvpZoomActive) {
        const rawT = Math.min(1, (now - this.mvpZoomStartMs) / this.mvpZoomDurationMs);
        const eased = 1 - Math.pow(1 - rawT, 3);
        this.camera.position.lerpVectors(this.mvpStartPos, this.mvpEndPos, eased);
        this.tempTarget.lerpVectors(this.mvpStartTarget, this.mvpEndTarget, eased);
        // Subtle post-lock camera drift for living cinematic feel
        if (rawT >= 1) {
          this.camera.position.x = this.mvpEndPos.x + Math.sin(this.idleTime * 0.75) * 0.06;
          this.camera.position.y = this.mvpEndPos.y + Math.cos(this.idleTime * 0.55) * 0.025;
        }
        const targetFov = THREE.MathUtils.lerp(42, 32, eased);
        if (Math.abs(this.camera.fov - targetFov) > 0.02) {
          this.camera.fov = targetFov;
          this.camera.updateProjectionMatrix();
        }
        this.camera.lookAt(this.tempTarget);

        // Hero rim & flare light shimmer
        const pulse = 0.85 + 0.25 * Math.sin(this.idleTime * 3.4);
        this.mvpFlareLight.intensity = (rawT < 1 ? 5.2 - rawT * 1.4 : 3.2) * pulse;
        this.rimLight.intensity = 2.1 * pulse;
      }

      if (this.subject) {
        if (!this.dragging) {
          this.rotVelocity = THREE.MathUtils.damp(this.rotVelocity, 0, 5.2, dt);
          const autoRate = this.mode === 'weapon' ? 0.55 : this.mvpZoomActive ? 0.45 : 0.36;
          this.subject.rotation.y += dt * autoRate + this.rotVelocity * dt;
        }
        if (this.activeRig) {
          const breathe = Math.sin(this.idleTime * (this.mvpZoomActive ? 2.6 : 2.1));
          this.activeRig.bodyGroup.position.y = breathe * 0.015;
          this.activeRig.headGroup.rotation.y = Math.sin(this.idleTime * 0.9) * 0.08;
        }
      }

      if (!this.contextLost) {
        this.renderer.render(this.scene, this.camera);
      }

      if (this.isSoftwareGl) {
        this.frameId = window.setTimeout(tick, 90);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };
    if (this.isSoftwareGl) {
      this.frameId = window.setTimeout(tick, 32);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('resize', this.onResize);
    if (this.subject) {
      this.scene.remove(this.subject);
      this.disposeObject(this.subject);
      this.subject = null;
      this.activeRig = null;
    }
    this.disposeObject(this.pedestal);
    this.disposeObject(this.ring);
    this.contactShadowTex?.dispose();
    this.scene.environment?.dispose();
    if (this.renderer) {
      const canvas = this.renderer.domElement;
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('webglcontextlost', this.onContextLost);
      canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
      this.renderer.dispose();
      if (canvas.parentNode === this.container) {
        this.container.removeChild(canvas);
      }
      this.renderer = null;
    }
  }
}
