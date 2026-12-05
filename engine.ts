import * as THREE from 'three';
import { QUALITY_PRESETS, type QualityPreset } from './quality';

/** Renderer, cameras, lighting and the shared frame clock. */
export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly gameScene = new THREE.Scene();
  readonly menuScene = new THREE.Scene();
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly clock = new THREE.Clock();
  view: 'menu' | 'game' = 'menu';
  quality: QualityPreset;

  private shakeAmount = 0;
  private shakeTime = 0;
  private baseFov = 76;
  private time = 0;
  /** 0 = midday, 1 = deep night (Survival sets this; everything else is 0). */
  private dayNight = 0;
  private readonly sunDay = new THREE.Color('#fff2d6');
  private readonly sunNight = new THREE.Color('#6d7fc4');
  private readonly hemiDay = new THREE.Color('#cfeaff');
  private readonly hemiNight = new THREE.Color('#2a3550');
  private readonly groundDay = new THREE.Color('#3a4a44');
  private readonly groundNight = new THREE.Color('#0d1220');
  private readonly fogDay = new THREE.Color('#9fd4ff');
  private readonly fogNight = new THREE.Color('#0a1222');

  constructor(canvas: HTMLCanvasElement, quality: QualityPreset = QUALITY_PRESETS.high) {
    this.quality = quality;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: quality.antialias,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.pixelRatio));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.camera = new THREE.PerspectiveCamera(this.baseFov, window.innerWidth / window.innerHeight, 0.1, quality.cameraFar);
    this.camera.position.set(0, 8, 16);

    this.hemi = new THREE.HemisphereLight(0xcfeaff, 0x3a4a44, 1.55);
    this.sun = new THREE.DirectionalLight(0xfff2d6, 1.75);
    this.sun.position.set(120, 180, 90);
    this.sun.castShadow = quality.shadows;
    this.sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    const cam = this.sun.shadow.camera;
    cam.near = 1;
    cam.far = 380;
    cam.left = -58;
    cam.right = 58;
    cam.top = 58;
    cam.bottom = -58;
    cam.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0012;
    this.sun.shadow.normalBias = 0.5;

    this.gameScene.background = skyTexture('#4aa8ff', '#a8e4ff', '#ffe9c4');
    this.gameScene.fog = new THREE.Fog(0x9fd4ff, quality.fogNear, quality.fogFar);
    this.gameScene.add(this.sun, this.sun.target, this.hemi);

    this.menuScene.background = skyTexture('#08061a', '#1b0b3a', '#3a0f5c');
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(4, 8, 6);
    const rim = new THREE.DirectionalLight(0x22e8ff, 2.2);
    rim.position.set(-6, 3, -5);
    const fill = new THREE.DirectionalLight(0xff2fb8, 1.4);
    fill.position.set(6, 1.5, -4);
    this.menuScene.add(key, rim, fill, new THREE.HemisphereLight(0x8ecbff, 0x1a0b2e, 1.1));

    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  setView(view: 'menu' | 'game') {
    this.view = view;
    this.renderer.shadowMap.enabled = view === 'game' && this.quality.shadows;
  }

  /** Re-applies everything that can change without recreating the context. */
  applyQuality(q: QualityPreset) {
    this.quality = q;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.renderer.shadowMap.enabled = this.view === 'game' && q.shadows;
    this.sun.castShadow = q.shadows;
    if (this.sun.shadow.mapSize.x !== q.shadowMapSize) {
      this.sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.gameScene.fog = new THREE.Fog(0x9fd4ff, q.fogNear, q.fogFar);
    this.camera.far = q.cameraFar;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  setFov(fov: number) {
    this.baseFov = fov;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  shake(amount: number) {
    this.shakeAmount = Math.min(this.shakeAmount + amount, 1.6);
    this.shakeTime = 0.25;
  }

  /** Day/night lighting for Survival. Cheap enough to call every frame. */
  setTimeOfDay(night: number) {
    const n = Math.max(0, Math.min(1, night));
    this.dayNight = n;
    this.sun.intensity = 1.75 - 1.45 * n;
    this.sun.color.copy(this.sunDay).lerp(this.sunNight, n);
    this.hemi.intensity = 1.55 - 1.05 * n;
    this.hemi.color.copy(this.hemiDay).lerp(this.hemiNight, n);
    this.hemi.groundColor.copy(this.groundDay).lerp(this.groundNight, n);
    if (this.gameScene.fog instanceof THREE.Fog) this.gameScene.fog.color.copy(this.fogDay).lerp(this.fogNight, n);
    this.gameScene.backgroundIntensity = 1 - 0.86 * n;
    this.renderer.toneMappingExposure = 1.18 - 0.32 * n;
  }

  /** Shadow frustum follows the action so 620-unit island shadows stay sharp. */
  followSun(x: number, z: number) {
    this.sun.target.position.set(x, 0, z);
    this.sun.position.set(x + 70, 150 - 108 * this.dayNight, z + 52);
    this.sun.target.updateMatrixWorld();
  }

  tick(): { dt: number; time: number } {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.time += dt;
    return { dt, time: this.time };
  }

  render() {
    if (this.shakeAmount > 0.001) {
      this.shakeTime -= 0.016;
      const s = this.shakeAmount;
      this.camera.position.x += (Math.random() - 0.5) * s * 0.35;
      this.camera.position.y += (Math.random() - 0.5) * s * 0.35;
      this.shakeAmount *= 0.86;
      if (this.shakeTime <= 0) this.shakeAmount = 0;
    }
    this.renderer.render(this.view === 'menu' ? this.menuScene : this.gameScene, this.camera);
  }
}

/** Vertical gradient sky as a full-screen background texture. */
export function skyTexture(top: string, mid: string, bottom: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, top);
  g.addColorStop(0.55, mid);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function disposeGroup(group: THREE.Object3D) {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else if (mat) mat.dispose();
  });
}
