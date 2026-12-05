import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SkinDef, WeaponDef, Rarity } from './config';
import { RARITY_COLOR } from './config';

export interface CharAnimState {
  speed: number;
  grounded: boolean;
  gliding: boolean;
  sliding: boolean;
  aiming: boolean;
  firing: boolean;
  vy: number;
  hitFlash: number;
}

const tmpColor = new THREE.Color();

function tint(geo: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const count = geo.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = color.r;
    arr[i * 3 + 1] = color.g;
    arr[i * 3 + 2] = color.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/** Accumulates boxes per animated node, then merges into 2 meshes per node. */
class PartBatch {
  private matte: THREE.BufferGeometry[] = [];
  private glow: THREE.BufferGeometry[] = [];
  readonly geometries: THREE.BufferGeometry[] = [];

  add(w: number, h: number, d: number, color: string, x: number, y: number, z: number, isGlow = false) {
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.translate(x, y, z);
    tint(geo, tmpColor.set(color));
    (isGlow ? this.glow : this.matte).push(geo);
  }

  flush(parent: THREE.Object3D, matteMat: THREE.Material, glowMat: THREE.Material) {
    const build = (list: THREE.BufferGeometry[], mat: THREE.Material) => {
      if (!list.length) return;
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      parent.add(mesh);
      this.geometries.push(merged);
    };
    build(this.matte, matteMat);
    build(this.glow, glowMat);
    this.matte = [];
    this.glow = [];
  }
}

/**
 * Blocky Minecraft-style head/hands/feet on a human-ish Fortnite-proportioned
 * body. Geometry is merged per animated limb so a whole character costs ~12
 * draw calls instead of ~30.
 * Origin is at the feet, model faces +Z.
 */
export class Character {
  readonly group = new THREE.Group();
  private torso!: THREE.Object3D;
  private head!: THREE.Object3D;
  private armL!: THREE.Object3D;
  private armR!: THREE.Object3D;
  private legL!: THREE.Object3D;
  private legR!: THREE.Object3D;
  private jet: THREE.Object3D | null = null;
  private handMount!: THREE.Object3D;
  private skin!: SkinDef;
  private phase = 0;
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private weaponMesh: THREE.Object3D | null = null;
  private storage = new THREE.Group();
  private isLocal: boolean;
  /** Low-detail merged silhouette used when far from the camera. */
  private lowDetail: THREE.Group | null = null;
  private lowMatteMat: THREE.MeshLambertMaterial | null = null;
  private lowGlowMat: THREE.MeshBasicMaterial | null = null;
  private lodHigh = true;

  constructor(skin: SkinDef, isLocal = false) {
    this.isLocal = isLocal;
    this.group.add(this.storage);
    this.setSkin(skin);
    this.group.scale.setScalar(0.94);
  }

  setSkin(skin: SkinDef) {
    this.skin = skin;
    this.rebuild();
  }

  private rebuild() {
    this.storage.clear();
    if (this.lowDetail) {
      this.storage.remove(this.lowDetail);
      this.lowDetail = null;
    }
    for (const m of this.mats) m.dispose();
    for (const g of this.geos) g.dispose();
    this.mats = [];
    this.geos = [];
    this.build();
    this.weaponMesh = null;
    this.lodHigh = true;
    this.storage.visible = true;
  }

  setWeapon(mesh: THREE.Object3D | null) {
    if (this.weaponMesh) this.handMount.remove(this.weaponMesh);
    this.weaponMesh = mesh;
    if (mesh) this.handMount.add(mesh);
  }

  /** Swap between the animated rig and the merged silhouette. */
  setLOD(high: boolean) {
    if (high === this.lodHigh) return;
    this.lodHigh = high;
    if (!this.lowDetail && !high) this.buildLowDetail();
    this.storage.visible = high;
    if (this.lowDetail) this.lowDetail.visible = !high;
    if (this.weaponMesh) this.weaponMesh.visible = high;
  }

  private build() {
    const s = this.skin;
    const matteMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.mats.push(matteMat, glowMat);
    const skinTone = new THREE.Color(s.body).lerp(new THREE.Color('#e9b98b'), 0.18).getStyle();
    const hipY = 0.94;

    // ---- Legs ----
    const makeLeg = (x: number) => {
      const leg = new THREE.Group();
      leg.position.set(x, hipY, 0);
      const b = new PartBatch();
      b.add(0.26, 0.46, 0.28, s.pants, 0, -0.23, 0);
      b.add(0.28, 0.34, 0.3, s.body, 0, -0.62, 0);
      b.add(0.3, 0.16, 0.42, s.boots, 0, -0.82, 0.06);
      b.add(0.32, 0.05, 0.12, s.trim, 0, -0.86, 0.24, true);
      b.flush(leg, matteMat, glowMat);
      this.geos.push(...b.geometries);
      this.storage.add(leg);
      return leg;
    };
    this.legL = makeLeg(0.16);
    this.legR = makeLeg(-0.16);

    // ---- Torso ----
    this.torso = new THREE.Group();
    this.torso.position.set(0, hipY, 0);
    this.storage.add(this.torso);
    const tb = new PartBatch();
    tb.add(0.34, 0.2, 0.3, s.pants, 0, 0.02, 0); // hips
    tb.add(0.58, 0.56, 0.34, s.body, 0, 0.4, 0); // chest
    tb.add(0.4, 0.3, 0.36, s.trim, 0, 0.46, 0.01); // chest plate
    tb.add(0.2, 0.16, 0.32, s.trim, 0.35, 0.66, 0); // pauldron R
    tb.add(0.2, 0.16, 0.32, s.trim, -0.35, 0.66, 0); // pauldron L
    // backpack
    tb.add(0.36, 0.4, 0.16, s.pants, 0, 0.44, -0.24);
    tb.add(0.12, 0.12, 0.03, s.visor, 0, 0.5, 0.19, true); // core light
    tb.add(0.46, 0.03, 0.02, s.accent, 0, 0.3, 0.18, true);
    tb.add(0.05, 0.05, 0.05, s.visor, 0.35, 0.74, 0, true);
    tb.add(0.1, 0.12, 0.06, s.accent, 0.1, 0.18, -0.26, true); // thruster
    tb.add(0.1, 0.12, 0.06, s.trim, -0.1, 0.18, -0.26, true);
    tb.add(0.24, 0.04, 0.02, s.trim, 0, 0.56, -0.33, true);
    tb.flush(this.torso, matteMat, glowMat);
    this.geos.push(...tb.geometries);

    // ---- Head ----
    this.head = new THREE.Group();
    this.head.position.set(0, hipY + 0.72, 0);
    this.storage.add(this.head);
    const hb = new PartBatch();
    hb.add(0.18, 0.08, 0.18, skinTone, 0, 0, 0); // neck
    hb.add(0.5, 0.5, 0.48, s.body, 0, 0.3, 0); // helmet shell
    hb.add(0.36, 0.16, 0.05, skinTone, 0, 0.17, 0.245); // jaw showing under the visor
    hb.add(0.54, 0.16, 0.5, s.pants, 0, 0.52, 0); // crown
    hb.add(0.08, 0.2, 0.5, s.accent, 0, 0.55, 0); // crest
    hb.add(0.1, 0.22, 0.52, s.trim, 0.25, 0.34, 0);
    hb.add(0.42, 0.12, 0.05, s.visor, 0, 0.3, 0.25, true); // visor
    hb.add(0.06, 0.06, 0.05, s.accent, 0.16, 0.13, 0.25, true);
    hb.flush(this.head, matteMat, glowMat);
    this.geos.push(...hb.geometries);

    // ---- Arms ----
    const makeArm = (x: number) => {
      const arm = new THREE.Group();
      arm.position.set(x, hipY + 0.62, 0);
      const b = new PartBatch();
      b.add(0.21, 0.36, 0.23, s.body, 0, -0.17, 0);
      b.add(0.19, 0.3, 0.21, s.trim, 0, -0.47, 0);
      b.add(0.2, 0.2, 0.2, s.boots, 0, -0.7, 0); // blocky hand
      b.add(0.21, 0.04, 0.21, s.trim, 0, -0.6, 0, true);
      b.flush(arm, matteMat, glowMat);
      this.geos.push(...b.geometries);
      this.storage.add(arm);
      return arm;
    };
    this.armL = makeArm(0.36);
    this.armR = makeArm(-0.36);
    this.handMount = new THREE.Group();
    this.handMount.position.set(0, -0.78, 0.02);
    this.handMount.rotation.x = Math.PI / 2;
    this.armR.add(this.handMount);

    if (this.isLocal) {
      this.storage.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.castShadow = true;
      });
    }
  }

  private buildLowDetail() {
    const s = this.skin;
    if (!this.lowMatteMat) {
      this.lowMatteMat = new THREE.MeshLambertMaterial({ vertexColors: true });
      this.lowGlowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
      this.mats.push(this.lowMatteMat, this.lowGlowMat);
    }
    const b = new PartBatch();
    const hipY = 0.94;
    b.add(0.58, 0.56, 0.34, s.body, 0, hipY + 0.4, 0);
    b.add(0.5, 0.5, 0.48, s.body, 0, hipY + 1.02, 0);
    b.add(0.36, 0.14, 0.05, s.body, 0, hipY + 0.88, 0.245);
    b.add(0.34, 0.2, 0.3, s.pants, 0, hipY + 0.02, 0);
    b.add(0.24, 0.94, 0.28, s.pants, 0.16, hipY - 0.47, 0);
    b.add(0.24, 0.94, 0.28, s.pants, -0.16, hipY - 0.47, 0);
    b.add(0.2, 0.62, 0.22, s.body, 0.36, hipY + 0.31, 0);
    b.add(0.2, 0.62, 0.22, s.body, -0.36, hipY + 0.31, 0);
    b.add(0.42, 0.12, 0.04, s.visor, 0, hipY + 1.06, 0.25, true);
    b.add(0.12, 0.12, 0.03, s.visor, 0, hipY + 0.5, 0.19, true);
    const g = new THREE.Group();
    b.flush(g, this.lowMatteMat!, this.lowGlowMat!);
    this.geos.push(...b.geometries);
    this.lowDetail = g;
    g.visible = false;
    this.storage.add(g);
  }

  get position(): THREE.Vector3 {
    return this.group.position;
  }

  update(dt: number, st: CharAnimState) {
    const runCycle = st.speed * 0.9;
    this.phase += dt * (2.2 + runCycle * 1.6);
    const p = this.phase;
    const moving = st.speed > 0.4;

    let armLX = 0;
    let armRX = 0;
    let armLZ = -0.08;
    let armRZ = 0.08;
    let legLX = 0;
    let legRX = 0;
    let torsoPX = 0;
    let headPX = 0;

    if (!st.grounded) {
      if (st.gliding) {
        armLX = -2.5;
        armRX = -2.5;
        armLZ = -0.85;
        armRZ = 0.85;
        legLX = 0.35;
        legRX = 0.15;
        torsoPX = 0.35;
      } else {
        const t = Math.max(-1, Math.min(1, -st.vy / 16));
        armLX = -0.9 - t * 0.6;
        armRX = -0.9 - t * 0.6;
        armLZ = -0.55;
        armRZ = 0.55;
        legLX = 0.5;
        legRX = -0.25;
        torsoPX = 0.12;
      }
    } else if (st.sliding) {
      armLX = -1.5;
      armRX = -1.4;
      legLX = -0.9;
      legRX = 0.5;
      torsoPX = -0.25;
    } else if (moving) {
      const swing = Math.sin(p * 1.35) * Math.min(1, st.speed / 8) * 1.15;
      armLX = swing;
      armRX = -swing;
      legLX = -swing;
      legRX = swing;
      torsoPX = st.speed > 8 ? 0.22 : 0.1;
    } else {
      armLX = Math.sin(p * 0.6) * 0.06 - 0.04;
      armRX = -Math.sin(p * 0.6) * 0.06 - 0.04;
      torsoPX = 0.02;
    }

    if (st.sliding) {
      this.group.rotation.x = -0.5;
    } else if (st.grounded) {
      this.group.rotation.x *= 0.8;
    }

    if (st.aiming) {
      armRX = -1.35;
      armRZ = 0.18;
      armLX = -1.15;
      armLZ = -0.32;
    } else if (st.firing) {
      armRX = -1.2;
      armRZ = 0.15;
    }

    const flash = st.hitFlash > 0 ? 1 + st.hitFlash * 0.4 : 1;
    const k = Math.min(1, dt * 20);

    this.armL.rotation.x += (armLX - this.armL.rotation.x) * k * 0.9;
    this.armR.rotation.x += (armRX - this.armR.rotation.x) * k;
    this.armL.rotation.z += (armLZ - this.armL.rotation.z) * k * 0.7;
    this.armR.rotation.z += (armRZ - this.armR.rotation.z) * k * 0.7;
    this.legL.rotation.x += (legLX - this.legL.rotation.x) * k * 0.9;
    this.legR.rotation.x += (legRX - this.legR.rotation.x) * k * 0.9;
    this.torso.rotation.x += (torsoPX - this.torso.rotation.x) * k * 0.6;
    this.head.rotation.x += (headPX - this.head.rotation.x) * k * 0.6;
    this.head.rotation.y += ((st.aiming ? 0 : Math.sin(p * 0.25) * 0.14) - this.head.rotation.y) * k * 0.3;
    this.torso.rotation.z += ((st.sliding ? 0.12 : 0) - this.torso.rotation.z) * k * 0.4;
    this.storage.scale.setScalar(flash);
    this.storage.position.y = st.grounded && !moving ? Math.sin(p * 0.9) * 0.012 : 0;
    if (this.lowDetail) {
      this.lowDetail.rotation.x = st.sliding ? -0.5 : 0;
      this.lowDetail.position.y = this.storage.position.y;
    }
  }
}

// ---------------------------------------------------------------------------
// Weapon models — chunky colourful arcade guns.
// ---------------------------------------------------------------------------
export function buildWeaponMesh(def: WeaponDef, rarity: Rarity = 'rare'): THREE.Object3D {
  const g = new THREE.Group();
  const accent = RARITY_COLOR[rarity];
  const bodyMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#2a3350') });
  const trimMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(def.glow) });
  const glowMat2 = new THREE.MeshBasicMaterial({ color: new THREE.Color(accent) });
  const dark = new THREE.MeshLambertMaterial({ color: new THREE.Color('#14192b') });

  const add = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  };

  switch (def.id) {
    case 'lance':
      add(0.12, 0.12, 1.25, bodyMat, 0, 0, 0);
      add(0.14, 0.16, 0.34, trimMat, 0, 0.02, -0.1);
      add(0.05, 0.05, 0.9, glowMat2, 0, 0.1, -0.05);
      add(0.09, 0.22, 0.16, dark, 0, -0.14, 0.12);
      add(0.16, 0.06, 0.3, dark, 0, 0.1, 0.22);
      break;
    case 'scatter':
      add(0.16, 0.16, 0.95, bodyMat, 0, 0, 0);
      add(0.2, 0.1, 0.26, trimMat, 0, -0.02, 0.1);
      add(0.1, 0.1, 0.3, glowMat2, 0, 0.08, -0.42);
      add(0.1, 0.2, 0.18, dark, 0, -0.15, 0.26);
      break;
    case 'nova':
      add(0.24, 0.24, 0.9, bodyMat, 0, 0, 0);
      add(0.3, 0.3, 0.22, trimMat, 0, 0, -0.4);
      add(0.18, 0.18, 0.08, glowMat2, 0, 0, -0.52);
      add(0.12, 0.26, 0.2, dark, 0, -0.2, 0.2);
      add(0.09, 0.09, 0.36, glowMat2, 0.15, 0.12, 0.1);
      break;
    case 'blade': {
      add(0.08, 0.08, 0.4, dark, 0, 0, 0.1);
      const blade = add(0.09, 0.32, 0.95, trimMat, 0, 0.16, -0.5);
      blade.material = glowMat2;
      add(0.06, 0.06, 0.5, glowMat2, 0, 0.34, -0.6);
      break;
    }
    case 'gauntlet':
      add(0.26, 0.26, 0.34, bodyMat, 0, 0, 0);
      add(0.3, 0.1, 0.1, trimMat, 0, 0, -0.2);
      add(0.12, 0.12, 0.12, glowMat2, 0, 0, -0.26);
      break;
    case 'woodSword':
    case 'stoneSword': {
      add(0.07, 0.07, 0.34, dark, 0, 0, 0.1);
      const guard = add(0.26, 0.07, 0.08, dark, 0, 0, -0.08);
      guard.position.z = 0.02;
      const blade = add(0.1, 0.34, 0.92, trimMat, 0, 0.16, -0.52);
      blade.material = new THREE.MeshLambertMaterial({ color: new THREE.Color(def.id === 'woodSword' ? '#c98a3d' : '#b9c4d4') });
      add(0.06, 0.06, 0.3, glowMat2, 0, 0.34, -0.62);
      break;
    }
    case 'pickaxe': {
      add(0.07, 0.07, 0.9, dark, 0, 0, 0);
      add(0.5, 0.1, 0.12, trimMat, 0, 0.05, -0.45);
      add(0.12, 0.18, 0.12, glowMat2, 0.25, 0.05, -0.45);
      add(0.12, 0.18, 0.12, glowMat2, -0.25, 0.05, -0.45);
      break;
    }
    case 'arc':
    default:
      add(0.13, 0.15, 0.85, bodyMat, 0, 0, 0);
      add(0.16, 0.08, 0.22, trimMat, 0, 0.02, -0.2);
      add(0.05, 0.05, 0.6, glowMat2, 0, 0.09, -0.05);
      add(0.1, 0.2, 0.16, dark, 0, -0.13, 0.2);
      add(0.08, 0.08, 0.18, dark, 0, 0.11, 0.24);
      break;
  }
  return g;
}

/** Glider for the drop phase (only shown while gliding). */
export function buildGliderMesh(color: string): THREE.Object3D {
  const g = new THREE.Group();
  const m = new THREE.MeshLambertMaterial({ color: new THREE.Color(color), side: THREE.DoubleSide });
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff'), transparent: true, opacity: 0.8 });
  const wing = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.06, 1.1), m);
  wing.position.y = 2.55;
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.5, 0.12), m);
  spine.position.y = 2.3;
  const tipL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 1.2), glow);
  tipL.position.set(-1.6, 2.55, 0);
  const tipR = tipL.clone();
  tipR.position.x = 1.6;
  g.add(wing, spine, tipL, tipR);
  return g;
}
