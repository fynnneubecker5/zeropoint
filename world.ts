import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm, Rng, clamp, smoothLerp, lerp } from './rng';
import { GAME, POIS, type PoiDef } from './config';

export interface Collider {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  /** Blocks bullets / movement. */
  solid: boolean;
}

export interface Destructible {
  mesh: THREE.Object3D;
  pos: THREE.Vector3;
  hp: number;
  maxHp: number;
  radius: number;
  alive: boolean;
  materials: number;
  kind: 'crate' | 'barrel' | 'plant' | 'terminal' | 'tree' | 'rock';
  /** Survival harvest nodes: what breaking this gives. */
  resource?: 'wood' | 'stone';
  yield?: number;
  /** Colliders removed when the prop is destroyed. */
  colliders?: import('./world').Collider[];
}

export interface LootSpot {
  pos: THREE.Vector3;
  chest: boolean;
  tier: number; // 0 common, 1 medium, 2 hot drop
  poi: string;
}

const GRID = 192;
const STEP = GAME.worldSize / GRID; // 3.33
const HALF = GAME.worldSize / 2;
const OCEAN = -15;

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

class Batch {
  private map = new Map<string, THREE.BufferGeometry[]>();
  private glow = new Set<string>();
  add(color: string, geo: THREE.BufferGeometry, glow = false) {
    let arr = this.map.get(color);
    if (!arr) {
      arr = [];
      this.map.set(color, arr);
    }
    if (glow) this.glow.add(color);
    arr.push(geo);
  }
  flush(group: THREE.Group) {
    for (const [color, geos] of this.map) {
      if (!geos.length) continue;
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;
      const material = this.glow.has(color)
        ? new THREE.MeshBasicMaterial({ color: new THREE.Color(color) })
        : new THREE.MeshLambertMaterial({ color: new THREE.Color(color) });
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = !this.glow.has(color);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    this.map.clear();
    this.glow.clear();
  }
}

/** Uniform grid for fast collider lookup. */
class ColliderGrid {
  private cell = 16;
  private map = new Map<number, Collider[]>();
  all: Collider[] = [];

  private key(cx: number, cz: number) {
    return (cx + 512) * 2048 + (cz + 512);
  }

  add(c: Collider) {
    this.all.push(c);
    const x0 = Math.floor(c.minX / this.cell);
    const x1 = Math.floor(c.maxX / this.cell);
    const z0 = Math.floor(c.minZ / this.cell);
    const z1 = Math.floor(c.maxZ / this.cell);
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        const k = this.key(x, z);
        let arr = this.map.get(k);
        if (!arr) {
          arr = [];
          this.map.set(k, arr);
        }
        arr.push(c);
      }
    }
  }

  remove(c: Collider) {
    const i = this.all.indexOf(c);
    if (i >= 0) this.all.splice(i, 1);
    const x0 = Math.floor(c.minX / this.cell);
    const x1 = Math.floor(c.maxX / this.cell);
    const z0 = Math.floor(c.minZ / this.cell);
    const z1 = Math.floor(c.maxZ / this.cell);
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        const arr = this.map.get(this.key(x, z));
        if (!arr) continue;
        const j = arr.indexOf(c);
        if (j >= 0) arr.splice(j, 1);
      }
    }
  }

  near(x: number, z: number, radius: number, out: Collider[]) {
    out.length = 0;
    const x0 = Math.floor((x - radius) / this.cell);
    const x1 = Math.floor((x + radius) / this.cell);
    const z0 = Math.floor((z - radius) / this.cell);
    const z1 = Math.floor((z + radius) / this.cell);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const arr = this.map.get(this.key(cx, cz));
        if (!arr) continue;
        for (const c of arr) if (!out.includes(c)) out.push(c);
      }
    }
    return out;
  }
}

export class World {
  readonly group = new THREE.Group();
  readonly grid = new ColliderGrid();
  readonly destructibles: Destructible[] = [];
  readonly lootSpots: LootSpot[] = [];
  readonly terrain: THREE.Mesh;
  readonly water: THREE.Mesh;
  readonly seed: number;
  private heights: Float32Array;
  private sceneRng: Rng;
  private batch = new Batch();
  private signs: THREE.Mesh[] = [];
  private poiPositions: { def: PoiDef; ground: number }[] = [];

  constructor(seed = 20251205) {
    this.seed = seed;
    this.sceneRng = new Rng(seed);
    this.heights = new Float32Array((GRID + 1) * (GRID + 1));
    this.computeHeights();
    this.terrain = this.buildTerrain();
    this.group.add(this.terrain);
    this.water = this.buildWater();
    this.group.add(this.water);

    for (const poi of POIS) this.poiPositions.push({ def: poi, ground: poi.height });

    // Locations first (so their flat pads exist for props).
    for (const entry of this.poiPositions) {
      const rng = new Rng(seed + hash(entry.def.id));
      switch (entry.def.kind) {
        case 'city':
          this.buildCity(entry.def, rng);
          break;
        case 'towers':
          this.buildTowers(entry.def, rng);
          break;
        case 'valley':
          this.buildValley(entry.def, rng);
          break;
        case 'shores':
          this.buildShores(entry.def, rng);
          break;
        case 'desert':
          this.buildDesert(entry.def, rng);
          break;
        case 'peaks':
          this.buildPeaks(entry.def, rng);
          break;
        case 'mall':
          this.buildMall(entry.def, rng);
          break;
        case 'factory':
          this.buildFactory(entry.def, rng);
          break;
      }
    }

    this.scatterNature();
    this.batch.flush(this.group);
    this.group.updateMatrixWorld(true);
  }

  // ---- terrain -----------------------------------------------------------
  private computeHeights() {
    const seed = this.seed;
    for (let iz = 0; iz <= GRID; iz++) {
      for (let ix = 0; ix <= GRID; ix++) {
        const x = -HALF + ix * STEP;
        const z = -HALF + iz * STEP;
        this.heights[iz * (GRID + 1) + ix] = this.naturalHeight(x, z, seed);
      }
    }
    // Flatten pads under each POI so buildings sit level.
    for (const poi of POIS) {
      const reach = poi.radius * 1.9;
      const x0 = Math.max(0, Math.floor((poi.x - reach + HALF) / STEP));
      const x1 = Math.min(GRID, Math.ceil((poi.x + reach + HALF) / STEP));
      const z0 = Math.max(0, Math.floor((poi.z - reach + HALF) / STEP));
      const z1 = Math.min(GRID, Math.ceil((poi.z + reach + HALF) / STEP));
      for (let iz = z0; iz <= z1; iz++) {
        for (let ix = x0; ix <= x1; ix++) {
          const x = -HALF + ix * STEP;
          const z = -HALF + iz * STEP;
          const d = Math.hypot(x - poi.x, z - poi.z);
          const inner = poi.radius * 0.82;
          const t = clamp(1 - (d - inner) / (reach - inner), 0, 1);
          const w = t * t * (3 - 2 * t);
          const i = iz * (GRID + 1) + ix;
          const wobble = (fbm(x * 0.05, z * 0.05, 2, seed + 7) - 0.5) * 1.6;
          this.heights[i] = lerp(this.heights[i], poi.height + wobble * w, w * 0.97);
        }
      }
    }
    // Keep the very edge under water.
    for (let iz = 0; iz <= GRID; iz++) {
      for (let ix = 0; ix <= GRID; ix++) {
        const x = -HALF + ix * STEP;
        const z = -HALF + iz * STEP;
        const d = Math.hypot(x, z);
        const i = iz * (GRID + 1) + ix;
        if (d > GAME.islandRadius + 8) this.heights[i] = Math.min(this.heights[i], OCEAN);
        else if (d > GAME.islandRadius - 26) {
          const t = (d - (GAME.islandRadius - 26)) / 34;
          this.heights[i] = lerp(this.heights[i], OCEAN, clamp(t, 0, 1) ** 1.4);
        }
      }
    }
  }

  private naturalHeight(x: number, z: number, seed: number): number {
    const d = Math.hypot(x, z);
    const inland = smoothStep(clamp((GAME.islandRadius + 4 - d) / 96, 0, 1));
    const n1 = fbm(x * 0.0055, z * 0.0055, 4, seed);
    const n2 = fbm(x * 0.021, z * 0.021, 3, seed + 13);
    let h = -13 + inland * (10 + n1 * 15 + n2 * 4);
    // Frozen Peaks mountain range in the north-west.
    const md = Math.hypot((x + 44) * 0.85, (z + 206) * 1.15);
    const mountain = clamp(1 - md / 132, 0, 1);
    h += Math.pow(mountain, 1.8) * (30 + n2 * 30);
    // A ridge through Royal Towers.
    const rd = Math.hypot((x + 128) * 1.2, (z + 104) * 0.9);
    h += Math.max(0, 1 - rd / 96) ** 2 * 12;
    return h;
  }

  heightAt(x: number, z: number): number {
    const fx = clamp((x + HALF) / STEP, 0, GRID);
    const fz = clamp((z + HALF) / STEP, 0, GRID);
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const i00 = iz * (GRID + 1) + ix;
    const i10 = i00 + 1;
    const i01 = i00 + (GRID + 1);
    const i11 = i01 + 1;
    const a = lerp(this.heights[i00], this.heights[i10], tx);
    const b = lerp(this.heights[i01], this.heights[i11], tx);
    return lerp(a, b, tz);
  }

  private buildTerrain(): THREE.Mesh {
    const geo = new THREE.PlaneGeometry(GAME.worldSize, GAME.worldSize, GRID, GRID);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = this.heightAt(x, z);
      pos.setY(i, h);
      const slope = Math.abs(this.heightAt(x + 1.6, z) - this.heightAt(x - 1.6, z)) + Math.abs(this.heightAt(x, z + 1.6) - this.heightAt(x, z - 1.6));
      this.colorFor(x, z, h, slope, c);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    return mesh;
  }

  private colorFor(x: number, z: number, h: number, slope: number, out: THREE.Color) {
    const noise = fbm(x * 0.05, z * 0.05, 2, this.seed + 41);
    // Under water: dark seabed
    if (h < -0.6) {
      out.setRGB(0.11 + noise * 0.05, 0.22 + noise * 0.06, 0.24 + noise * 0.05);
      return;
    }
    const inPeaks = Math.hypot((x + 44) * 0.9, (z + 210) * 1.1) < 132;
    const inDesert = Math.hypot((x - 196) / 1.1, (z + 58) / 1.25) < 96;
    // City pavement wins over the height-based sand band (the city sits low).
    const cityPoi = POIS.find((p) => p.kind === 'city');
    if (cityPoi && Math.hypot(x - cityPoi.x, z - cityPoi.z) < cityPoi.radius * 0.96) {
      out.setRGB(0.19 + noise * 0.04, 0.22 + noise * 0.04, 0.3 + noise * 0.05);
      return;
    }
    if (h < 1.6) {
      // wet sand / shoreline
      out.setRGB(0.86, 0.78, 0.55);
      return;
    }
    if (h < 3.6) {
      out.setRGB(0.95, 0.87, 0.63);
      return;
    }
    if (slope > 3.4) {
      out.setRGB(0.34 + noise * 0.06, 0.36 + noise * 0.06, 0.4 + noise * 0.05);
      return;
    }
    if ((inPeaks && h > 18) || h > 34) {
      out.setRGB(0.88, 0.94, 0.99);
      return;
    }
    if (inDesert) {
      out.setRGB(0.86 + noise * 0.06, 0.68 + noise * 0.06, 0.42 + noise * 0.05);
      return;
    }
    if (inPeaks) {
      out.setRGB(0.62 + noise * 0.05, 0.78 + noise * 0.05, 0.74 + noise * 0.05);
      return;
    }
    // Grass, with lighter patches
    const g = 0.55 + noise * 0.22;
    out.setRGB(0.24 + noise * 0.1, g, 0.28 + noise * 0.12);
  }

  private buildWater(): THREE.Mesh {
    const geo = new THREE.PlaneGeometry(GAME.worldSize * 3.2, GAME.worldSize * 3.2, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshLambertMaterial({
      color: 0x2ec4e0,
      transparent: true,
      opacity: 0.82,
      emissive: new THREE.Color(0x0a4a6b),
      emissiveIntensity: 0.4,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0;
    mesh.renderOrder = 1;
    return mesh;
  }

  // ---- shared geometry helpers ------------------------------------------
  private box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
    collide = true,
    glow = false,
  ) {
    const g = UNIT_BOX.clone();
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(w, h, d)));
    this.batch.add(color, g, glow);
    if (collide) {
      this.grid.add({
        minX: x - w / 2,
        maxX: x + w / 2,
        minY: y - h / 2,
        maxY: y + h / 2,
        minZ: z - d / 2,
        maxZ: z + d / 2,
        solid: true,
      });
    }
  }

  private wallAlong(
    cx: number,
    cz: number,
    y0: number,
    length: number,
    height: number,
    axis: 'x' | 'z',
    color: string,
    gapWidth = 0,
    glowTrim?: string,
  ) {
    const t = 0.44;
    const inner = length / 2;
    const g0 = -gapWidth / 2;
    const g1 = gapWidth / 2;
    const segments: [number, number][] = gapWidth > 0 ? [[-inner, g0], [g1, inner]] : [[-inner, inner]];
    for (const [a, b] of segments) {
      const len = b - a;
      if (len <= 0.01) continue;
      const mid = (a + b) / 2;
      if (axis === 'x') this.box(cx + mid, y0 + height / 2, cz, len, height, t, color);
      else this.box(cx, y0 + height / 2, cz + mid, t, height, len, color);
    }
    if (gapWidth > 0 && height > 3.1) {
      const dh = height - 3.1;
      if (axis === 'x') this.box(cx, y0 + 3.1 + dh / 2, cz, gapWidth, dh, t, color);
      else this.box(cx, y0 + 3.1 + dh / 2, cz + 0.001, t, dh, gapWidth, color);
    }
    if (glowTrim) {
      if (axis === 'x') this.box(cx, y0 + height - 0.18, cz + (t / 2 + 0.03) * 1, length, 0.14, 0.14, glowTrim, false, true);
      else this.box(cx + t / 2 + 0.03, y0 + height - 0.18, cz, 0.14, 0.14, length, glowTrim, false, true);
    }
  }

  /** Hollow room with optional door gaps on each side. bits: 1=+x,2=-x,4=+z,8=-z */
  private room(
    x: number,
    z: number,
    y: number,
    w: number,
    d: number,
    h: number,
    color: string,
    doors = 15,
    trim?: string,
    roof = true,
  ) {
    const doorW = 3.2;
    this.wallAlong(x, z + d / 2, y, w, h, 'x', color, doors & 4 ? doorW : 0, trim);
    this.wallAlong(x, z - d / 2, y, w, h, 'x', color, doors & 8 ? doorW : 0, trim);
    this.wallAlong(x + w / 2, z, y, d, h, 'z', color, doors & 1 ? doorW : 0, trim);
    this.wallAlong(x - w / 2, z, y, d, h, 'z', color, doors & 2 ? doorW : 0, trim);
    if (roof) this.box(x, y + h + 0.2, z, w + 0.6, 0.4, d + 0.6, color);
    this.grid.add({
      minX: x - w / 2 + 0.3,
      maxX: x + w / 2 - 0.3,
      minY: y,
      maxY: y + 0.12,
      minZ: z - d / 2 + 0.3,
      maxZ: z + d / 2 - 0.3,
      solid: false,
    });
  }

  private addLootSpot(x: number, z: number, poi: string, tier: number, chest: boolean, y?: number) {
    const gy = y ?? Math.max(this.heightAt(x, z), GAME.seaLevel + 0.4);
    this.lootSpots.push({ pos: new THREE.Vector3(x, gy, z), chest, tier, poi });
  }

  private sign(x: number, y: number, z: number, text: string, color: string, width = 14) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'rgba(6,10,24,0.92)';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = color;
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, 504, 120);
    ctx.font = 'bold 62px Inter, system-ui, sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text.toUpperCase(), 256, 68);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 4), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = Math.PI / 4;
    this.signs.push(mesh);
    this.group.add(mesh);
  }

  private tree(x: number, z: number, scale: number, kind: 'pine' | 'oak' | 'palm' = 'oak') {
    const y = this.heightAt(x, z);
    if (y < 1.4) return;
    const trunkH = 2.2 * scale;
    if (kind === 'palm') {
      this.box(x, y + trunkH / 2, z, 0.32 * scale, trunkH, 0.32 * scale, '#8a6136', false);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const g = UNIT_BOX.clone();
        g.applyMatrix4(
          new THREE.Matrix4().compose(
            new THREE.Vector3(x + Math.sin(a) * 1.5 * scale, y + trunkH + 0.3, z + Math.cos(a) * 1.5 * scale),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35, a, 0)),
            new THREE.Vector3(0.8 * scale, 0.12 * scale, 2.6 * scale),
          ),
        );
        this.batch.add(i % 2 ? '#3ddc84' : '#2fbf6f', g);
      }
      return;
    }
    this.box(x, y + trunkH / 2, z, 0.4 * scale, trunkH, 0.4 * scale, '#6b4a2c', false);
    if (kind === 'pine') {
      const tiers = 3;
      for (let i = 0; i < tiers; i++) {
        const cg = new THREE.ConeGeometry((1.9 - i * 0.45) * scale, 2.6 * scale, 6);
        cg.translate(x, y + trunkH + i * 1.5 * scale, z);
        this.batch.add(i === 0 ? '#2c8a55' : '#38a866', cg);
      }
    } else {
      const colors = ['#4fd16b', '#3fbe5c', '#61e07b'];
      for (let i = 0; i < 3; i++) {
        const s = (2.1 - i * 0.35) * scale;
        this.box(x + (i - 1) * 0.5, y + trunkH + 0.8 + i * 0.9, z, s, 1.3 * scale, s, colors[i], false);
      }
    }
  }

  private rock(x: number, z: number, scale: number, color = '#7b8492') {
    const y = this.heightAt(x, z);
    const g = new THREE.IcosahedronGeometry(1.4 * scale, 0);
    g.scale(1, 0.7 + Math.random() * 0.5, 1);
    g.translate(x, y + 0.5 * scale, z);
    this.batch.add(color, g);
    this.grid.add({
      minX: x - 1.1 * scale,
      maxX: x + 1.1 * scale,
      minY: y,
      maxY: y + 1.2 * scale,
      minZ: z - 1.1 * scale,
      maxZ: z + 1.1 * scale,
      solid: true,
    });
  }

  private crate(x: number, z: number, y?: number) {
    const gy = y ?? this.heightAt(x, z);
    const size = 1.3;
    const color = this.sceneRng.pick(['#c98a3d', '#b8742e', '#d9a25c']);
    const geo = new THREE.BoxGeometry(size, size, size);
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: new THREE.Color(color) }));
    mesh.position.set(x, gy + size / 2, z);
    mesh.rotation.y = this.sceneRng.range(0, Math.PI);
    mesh.castShadow = true;
    this.group.add(mesh);
    const accent = new THREE.Mesh(
      new THREE.BoxGeometry(size * 1.02, 0.12, size * 1.02),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd166') }),
    );
    accent.position.y = 0.1;
    mesh.add(accent);
    this.destructibles.push({
      mesh,
      pos: new THREE.Vector3(x, gy + size / 2, z),
      hp: 60,
      maxHp: 60,
      radius: 0.95,
      alive: true,
      materials: 12,
      kind: 'crate',
    });
    this.grid.add({
      minX: x - size / 2,
      maxX: x + size / 2,
      minY: gy,
      maxY: gy + size,
      minZ: z - size / 2,
      maxZ: z + size / 2,
      solid: true,
    });
  }

  private barrel(x: number, z: number, y?: number) {
    const gy = y ?? this.heightAt(x, z);
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.55, 1.3, 8),
      new THREE.MeshLambertMaterial({ color: new THREE.Color('#ff6b3d') }),
    );
    mesh.position.set(x, gy + 0.65, z);
    mesh.castShadow = true;
    this.group.add(mesh);
    this.destructibles.push({
      mesh,
      pos: new THREE.Vector3(x, gy + 0.65, z),
      hp: 45,
      maxHp: 45,
      radius: 0.7,
      alive: true,
      materials: 8,
      kind: 'barrel',
    });
  }

  // ---- POIs --------------------------------------------------------------
  private buildCity(poi: PoiDef, rng: Rng) {
    const y = poi.height;
    this.sign(poi.x, y + 26, poi.z + poi.radius * 0.62, 'Neon City', '#22e8ff', 26);
    const step = 32;
    for (let gx = -2; gx <= 2; gx++) {
      for (let gz = -2; gz <= 2; gz++) {
        const x = poi.x + gx * step + rng.range(-4, 4);
        const z = poi.z + gz * step + rng.range(-4, 4);
        if (Math.hypot(x - poi.x, z - poi.z) > poi.radius * 0.98) continue;
        if (rng.chance(0.16)) {
          this.addLootSpot(x, z, poi.id, 1, rng.chance(0.4));
          continue;
        }
        const w = rng.range(13, 20);
        const d = rng.range(13, 20);
        const h = rng.range(22, 58);
        const hue = rng.pick(['#3d4c78', '#44517f', '#36446b', '#46527f']);
        // ground-floor lobby (hollow, enterable)
        this.room(x, z, y, w, d, 4.6, hue, 15, rng.pick(['#22e8ff', '#ff2fb8', '#b45cff']));
        this.addLootSpot(x, z, poi.id, 2, rng.chance(0.55), y + 0.12);
        if (rng.chance(0.5)) this.addLootSpot(x + rng.range(-4, 4), z + rng.range(-4, 4), poi.id, 1, false, y + 0.12);
        // tower above the lobby
        const bodyH = h - 4.6;
        this.box(x, y + 4.6 + bodyH / 2, z, w, bodyH, d, hue);
        const neon = rng.pick(['#22e8ff', '#ff2fb8', '#b45cff', '#ffb020']);
        const strips = 3;
        for (let s = 0; s < strips; s++) {
          const sy = y + 6 + (bodyH / strips) * (s + 0.5);
          this.box(x, sy, z + d / 2 + 0.1, w * 0.86, 0.5, 0.16, neon, false, true);
          this.box(x + w / 2 + 0.1, sy, z, 0.16, 0.5, d * 0.86, neon, false, true);
        }
        // rooftop trim + antenna
        this.box(x, y + h + 0.4, z, w + 1, 0.7, d + 1, '#1a2035');
        if (rng.chance(0.5)) {
          this.box(x, y + h + 3.5, z, 0.3, 6, 0.3, '#8b97b5', false);
          this.box(x, y + h + 6.7, z, 0.7, 0.7, 0.7, neon, false, true);
        }
        // rooftop loot for climbable low buildings
        if (h < 30) this.addLootSpot(x, z, poi.id, 1, rng.chance(0.7), y + h + 0.9);
        this.crate(x + w / 2 + 2.2, z + rng.range(-4, 4));
        if (rng.chance(0.5)) this.barrel(x - w / 2 - 2, z + rng.range(-4, 4));
      }
    }
    // street lamps
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      const r = poi.radius * rng.range(0.55, 0.95);
      const x = poi.x + Math.cos(a) * r;
      const z = poi.z + Math.sin(a) * r;
      this.box(x, y + 3.2, z, 0.24, 6.4, 0.24, '#39415c', false);
      this.box(x, y + 6.5, z, 0.9, 0.4, 0.9, '#ffd166', false, true);
    }
  }

  private buildTowers(poi: PoiDef, rng: Rng) {
    const y = poi.height;
    this.sign(poi.x, y + 20, poi.z + 40, 'Royal Towers', '#b45cff', 22);
    const spots = [
      { x: -30, z: -22, h: 74, w: 22, d: 22 },
      { x: 30, z: -14, h: 62, w: 20, d: 20 },
      { x: 0, z: 32, h: 48, w: 26, d: 20 },
    ];
    for (const s of spots) {
      const x = poi.x + s.x;
      const z = poi.z + s.z;
      this.room(x, z, y, s.w, s.d, 5.2, '#2b3150', 15, '#b45cff');
      this.addLootSpot(x, z, poi.id, 2, true, y + 0.12);
      const bodyH = s.h - 5.2;
      this.box(x, y + 5.2 + bodyH / 2, z, s.w, bodyH, s.d, '#242a45');
      for (let f = 1; f < 6; f++) {
        const sy = y + 5.2 + (bodyH / 6) * f;
        this.box(x, sy, z + s.d / 2 + 0.1, s.w * 0.9, 0.6, 0.2, '#b45cff', false, true);
        this.box(x + s.w / 2 + 0.1, sy, z, 0.2, 0.6, s.d * 0.9, '#7ef9ff', false, true);
      }
      this.box(x, y + s.h + 0.5, z, s.w + 2, 1, s.d + 2, '#151a2e');
      this.addLootSpot(x, z, poi.id, 1, true, y + s.h + 1.2);
      if (rng.chance(0.7)) this.crate(x + s.w / 2 + 2.4, z + 3);
    }
    // skybridge between tower 1 and 2
    this.box(poi.x, y + 34, poi.z - 18, 60, 2.4, 5, '#2b3150');
    this.box(poi.x, y + 37, poi.z - 18, 60, 0.3, 0.3, '#7ef9ff', false, true);
    // courtyard loot
    for (let i = 0; i < 8; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(18, 50);
      this.addLootSpot(poi.x + Math.cos(a) * r, poi.z + Math.sin(a) * r, poi.id, 1, rng.chance(0.6));
    }
  }

  private buildValley(poi: PoiDef, rng: Rng) {
    const base = poi.height;
    this.sign(poi.x, base + 14, poi.z + 52, 'Green Valley', '#3ddc84', 22);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.4;
      const r = rng.range(16, 48);
      const x = poi.x + Math.cos(a) * r;
      const z = poi.z + Math.sin(a) * r;
      const y = this.heightAt(x, z);
      const w = rng.range(9, 14);
      const d = rng.range(9, 13);
              this.room(x, z, y, w, d, 4.2, rng.pick(['#a06a3d', '#8f6136', '#b07a48']), rng.int(5, 13), '#ffd166');
      this.box(x, y + 5.4, z, w * 0.6, 2.2, d * 0.6, '#5a3a20');
      this.addLootSpot(x, z, poi.id, 1, rng.chance(0.85), y + 0.1);
      this.addLootSpot(x + rng.range(-3, 3), z + rng.range(-3, 3), poi.id, 0, false, y + 0.1);
    }
    // Watchtower
    const twx = poi.x + 6;
    const twz = poi.z - 34;
    const twy = this.heightAt(twx, twz);
    for (const [ox, oz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) this.box(twx + ox, twy + 5, twz + oz, 0.4, 10, 0.4, '#6b4a2c', false);
    this.box(twx, twy + 10.2, twz, 7, 0.5, 7, '#8a5a34');
    this.addLootSpot(twx, twz, poi.id, 2, true, twy + 10.6);
    for (let i = 0; i < 40; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(6, poi.radius);
      this.tree(poi.x + Math.cos(a) * r, poi.z + Math.sin(a) * r, rng.range(0.8, 1.5), 'oak');
    }
    for (let i = 0; i < 10; i++) this.rock(poi.x + rng.range(-poi.radius, poi.radius), poi.z + rng.range(-poi.radius, poi.radius), rng.range(0.6, 1.4));
  }

  private buildShores(poi: PoiDef, rng: Rng) {
    const base = poi.height;
    this.sign(poi.x, base + 12, poi.z - 44, 'Sandy Shores', '#ffd166', 22);
    for (let i = 0; i < 6; i++) {
      const x = poi.x + rng.range(-48, 48);
      const z = poi.z + rng.range(-40, 40);
      const y = Math.max(this.heightAt(x, z), base);
      const w = rng.range(10, 15);
      const d = rng.range(9, 13);
      this.room(x, z, y, w, d, 4.0, rng.pick(['#f2e2c4', '#e8cf9f', '#fff2d8']), rng.int(3, 15), '#ff9f5c');
      this.box(x, y + 4.8, z, w + 2, 0.3, d + 2, '#ff9f5c');
      this.addLootSpot(x, z, poi.id, 1, rng.chance(0.85), y + 0.1);
      this.crate(x + w / 2 + 2, z - 2, y);
    }
    // Piers reaching into the sea
    for (let p = 0; p < 3; p++) {
      const ang = rng.range(0, Math.PI * 2);
      const sx = poi.x + Math.cos(ang) * 44;
      const sz = poi.z + Math.sin(ang) * 44;
      for (let i = 0; i < 12; i++) {
        const px = sx + Math.cos(ang) * i * 3.2;
        const pz = sz + Math.sin(ang) * i * 3.2;
        this.box(px, 1.2, pz, 3.4, 0.35, 3.4, '#8a6136');
        this.box(px, 0.4, pz, 0.6, 2.4, 0.6, '#5a3a20', false);
      }
      this.addLootSpot(sx + Math.cos(ang) * 32, sz + Math.sin(ang) * 32, poi.id, 2, true, 1.8);
    }
    // Lighthouse
    const lx = poi.x + 40;
    const lz = poi.z + 26;
    const ly = Math.max(this.heightAt(lx, lz), 2);
    const cyl = new THREE.CylinderGeometry(3.2, 4.4, 20, 10);
    cyl.translate(lx, ly + 10, lz);
    this.batch.add('#f4f1ea', cyl);
    this.box(lx, ly + 20.4, lz, 5, 2.4, 5, '#ffb020', false, true);
    this.box(lx, ly + 22.2, lz, 6, 0.5, 6, '#2b3150');
    this.grid.add({ minX: lx - 4, maxX: lx + 4, minY: ly, maxY: ly + 20, minZ: lz - 4, maxZ: lz + 4, solid: true });
    this.addLootSpot(lx + 5.4, lz, poi.id, 2, true, ly);
    for (let i = 0; i < 26; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(10, poi.radius);
      this.tree(poi.x + Math.cos(a) * r, poi.z + Math.sin(a) * r, rng.range(0.9, 1.3), 'palm');
    }
    this.addLootSpot(poi.x + 6, poi.z - 6, poi.id, 1, false);
    this.addLootSpot(poi.x - 12, poi.z + 10, poi.id, 1, true);
  }

  private buildDesert(poi: PoiDef, rng: Rng) {
    const y = poi.height;
    this.sign(poi.x, y + 14, poi.z + 40, 'Desert Outpost', '#ff9f5c', 22);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const r = rng.range(14, 40);
      const x = poi.x + Math.cos(a) * r;
      const z = poi.z + Math.sin(a) * r;
      const w = rng.range(10, 16);
      const d = rng.range(10, 15);
      const h = rng.range(4, 7);
      this.room(x, z, y, w, d, h, rng.pick(['#d9a86c', '#c9945a', '#e6bb85']), rng.int(3, 15), '#ff9f5c');
      this.box(x, y + h + 2.6, z, w * 0.4, 2, d * 0.4, '#b5854c');
      this.addLootSpot(x, z, poi.id, 1, rng.chance(0.8), y + 0.1);
    }
    // Radio tower
    const tx = poi.x - 24;
    const tz = poi.z + 18;
    for (const [ox, oz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) this.box(tx + ox * 0.6, y + 9, tz + oz * 0.6, 0.35, 18, 0.35, '#8a8f9a', false);
    this.box(tx, y + 18.5, tz, 5, 0.4, 5, '#ff9f5c');
    this.box(tx, y + 20, tz, 0.3, 3, 0.3, '#ff6b3d', false, true);
    this.addLootSpot(tx, tz, poi.id, 2, true, y);
    // Water tower
    for (const [ox, oz] of [[-2.5, -2.5], [2.5, -2.5], [-2.5, 2.5], [2.5, 2.5]]) this.box(poi.x + 26 + ox, y + 6, poi.z - 12 + oz, 0.4, 12, 0.4, '#6b7280', false);
    const tank = new THREE.CylinderGeometry(4, 4, 5, 10);
    tank.translate(poi.x + 26, y + 14.5, poi.z - 12);
    this.batch.add('#8fa0b5', tank);
    this.grid.add({ minX: poi.x + 21, maxX: poi.x + 31, minY: y + 12, maxY: y + 17, minZ: poi.z - 17, maxZ: poi.z - 7, solid: true });
    for (let i = 0; i < 16; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(8, poi.radius);
      const cx = poi.x + Math.cos(a) * r;
      const cz = poi.z + Math.sin(a) * r;
      const cy = this.heightAt(cx, cz);
      this.box(cx, cy + 1.8, cz, 0.8, 3.6, 0.8, '#4a8a4a', false);
      this.box(cx + 1, cy + 2.4, cz, 1.4, 0.6, 0.6, '#4a8a4a', false);
    }
  }

  private buildPeaks(poi: PoiDef, rng: Rng) {
    const y = poi.height;
    this.sign(poi.x, y + 18, poi.z + 40, 'Frozen Peaks', '#c9f7ff', 22);
    // Summit vault
    const vx = poi.x + 4;
    const vz = poi.z - 10;
    this.room(vx, vz, y, 18, 16, 6, '#4a6b7a', 15, '#7ef9ff');
    this.box(vx, y + 6.4, vz, 20, 1, 18, '#c9f7ff');
    this.addLootSpot(vx, vz, poi.id, 2, true, y + 0.1);
    this.addLootSpot(vx + 5, vz - 4, poi.id, 2, false, y + 0.1);
    // Ice huts
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const r = rng.range(24, 46);
      const x = poi.x + Math.cos(a) * r;
      const z = poi.z + Math.sin(a) * r;
      const hy = this.heightAt(x, z);
      this.room(x, z, hy, 10, 9, 3.8, '#8fd6e6', rng.int(3, 15), '#c9f7ff');
      this.addLootSpot(x, z, poi.id, 1, rng.chance(0.75), hy + 0.1);
    }
    for (let i = 0; i < 34; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(12, poi.radius);
      const x = poi.x + Math.cos(a) * r;
      const z = poi.z + Math.sin(a) * r;
      const h = this.heightAt(x, z);
      if (h < 12) continue;
      this.tree(x, z, rng.range(0.9, 1.6), 'pine');
    }
    for (let i = 0; i < 12; i++) {
      const x = poi.x + rng.range(-poi.radius, poi.radius);
      const z = poi.z + rng.range(-poi.radius, poi.radius);
      this.rock(x, z, rng.range(0.8, 1.6), '#9fb8c4');
    }
  }

  private buildMall(poi: PoiDef, rng: Rng) {
    const y = poi.height;
    this.sign(poi.x, y + 18, poi.z + 46, 'Mega Mall', '#ff2fb8', 22);
    const w = 62;
    const d = 46;
    const h = 15;
    // Outer shell with big entrances on all sides
    this.wallAlong(poi.x, poi.z + d / 2, y, w, h, 'x', '#3a2c4a', 9, '#ff2fb8');
    this.wallAlong(poi.x, poi.z - d / 2, y, w, h, 'x', '#3a2c4a', 9, '#ff2fb8');
    this.wallAlong(poi.x + w / 2, poi.z, y, d, h, 'z', '#3a2c4a', 9, '#7ef9ff');
    this.wallAlong(poi.x - w / 2, poi.z, y, d, h, 'z', '#3a2c4a', 9, '#7ef9ff');
    this.box(poi.x, y + h + 0.3, poi.z, w + 2, 0.6, d + 2, '#20182e');
    // Second floor ring (walkable) with a central atrium hole
    this.box(poi.x, y + 7, poi.z + d / 4, w - 4, 0.5, d / 2 - 1, '#4a3a5e');
    this.box(poi.x, y + 7, poi.z - d / 4, w - 4, 0.5, d / 2 - 1, '#4a3a5e');
    // Stairs to floor two
    for (let i = 0; i < 14; i++) {
      this.box(poi.x - w / 2 + 4 + i * 0.9, y + 0.5 * i, poi.z + 2, 1.0, 0.5, 6, '#5a4a6e');
    }
    // escalator rim glow
    this.box(poi.x, y + 7.4, poi.z, w - 8, 0.16, 0.3, '#ff2fb8', false, true);
    // Interior shops
    for (let i = 0; i < 6; i++) {
      const sx = poi.x - 22 + (i % 3) * 22;
      const sz = poi.z - 14 + Math.floor(i / 3) * 28;
      this.room(sx, sz, y, 12, 10, 4.4, '#33283f', 3, '#ff2fb8', false);
      this.addLootSpot(sx, sz, poi.id, 2, rng.chance(0.7), y + 0.12);
    }
    this.addLootSpot(poi.x, poi.z, poi.id, 2, true, y + 0.12);
    this.addLootSpot(poi.x + 4, poi.z + 6, poi.id, 2, true, y + 0.12);
    this.addLootSpot(poi.x - 6, poi.z - 4, poi.id, 1, false, y + 0.12);
    // Roof loot via build ramps
    this.addLootSpot(poi.x + 10, poi.z + 8, poi.id, 1, true, y + h + 0.7);
    // Parking-lot props
    for (let i = 0; i < 8; i++) {
      const px = poi.x + rng.range(-46, 46);
      const pz = poi.z + rng.range(-40, 40);
      if (Math.abs(px - poi.x) < w / 2 + 4 && Math.abs(pz - poi.z) < d / 2 + 4) continue;
      this.box(px, y + 0.7, pz, 4.2, 1.4, 2.2, rng.pick(['#ff2fb8', '#22e8ff', '#ffb020', '#b45cff']), false);
    }
  }

  private buildFactory(poi: PoiDef, rng: Rng) {
    const y = poi.height;
    this.sign(poi.x, y + 16, poi.z + 42, 'Abandoned Factory', '#ff6b3d', 24);
    // Two big halls
    for (const off of [-18, 18]) {
      const hw = 30;
      const hd = 24;
      this.wallAlong(poi.x + off, poi.z + hd / 2, y, hw, 12, 'x', '#4a4238', 6, '#ff6b3d');
      this.wallAlong(poi.x + off, poi.z - hd / 2, y, hw, 12, 'x', '#4a4238', 6, '#ff6b3d');
      this.wallAlong(poi.x + off + hw / 2, poi.z, y, hd, 12, 'z', '#4a4238', 6, '#ff6b3d');
      this.wallAlong(poi.x + off - hw / 2, poi.z, y, hd, 12, 'z', '#4a4238', 6, '#ff6b3d');
      // sawtooth roof
      for (let i = 0; i < 5; i++) {
        this.box(poi.x + off - hw / 2 + 3 + i * 6, y + 12.6, poi.z, 4.4, 1.6, hd, '#3b3530');
      }
      // catwalk
      this.box(poi.x + off, y + 6, poi.z, hw - 2, 0.4, 3, '#5a5048');
      this.box(poi.x + off, y + 6.9, poi.z, hw - 2, 0.16, 0.3, '#ffb020', false, true);
      for (let i = 0; i < 10; i++) {
        this.box(poi.x + off - hw / 2 + 2 + i * 0.9, y + 0.4 * i, poi.z + 8, 1, 0.4, 3, '#5a5048');
      }
      this.addLootSpot(poi.x + off, poi.z, poi.id, 2, true, y + 0.12);
      this.addLootSpot(poi.x + off + 8, poi.z - 6, poi.id, 1, rng.chance(0.7), y + 0.12);
      this.addLootSpot(poi.x + off - 8, poi.z + 4, poi.id, 1, false, y + 0.12);
    }
    // Smokestack
    const sx = poi.x + 30;
    const sz = poi.z - 24;
    const cyl = new THREE.CylinderGeometry(2.6, 3.4, 30, 10);
    cyl.translate(sx, y + 15, sz);
    this.batch.add('#6b5446', cyl);
    this.box(sx, y + 30.4, sz, 6.4, 1, 6.4, '#3b3530');
    this.grid.add({ minX: sx - 3.2, maxX: sx + 3.2, minY: y, maxY: y + 30, minZ: sz - 3.2, maxZ: sz + 3.2, solid: true });
    // Shipping containers
    for (let i = 0; i < 14; i++) {
      const cx = poi.x + rng.range(-48, 48);
      const cz = poi.z + rng.range(-34, 34);
      const cy = this.heightAt(cx, cz);
      const rot = rng.chance(0.5);
      this.box(cx, cy + 1.3, cz, rot ? 9 : 2.6, 2.6, rot ? 2.6 : 9, rng.pick(['#ff6b3d', '#3d7dff', '#3ddc84', '#ffb020']));
    }
    for (let i = 0; i < 10; i++) this.crate(poi.x + rng.range(-44, 44), poi.z + rng.range(-30, 30));
    for (let i = 0; i < 6; i++) this.barrel(poi.x + rng.range(-44, 44), poi.z + rng.range(-30, 30));
  }

  // ---- nature scatter ----------------------------------------------------
  private scatterNature() {
    const rng = new Rng(this.seed + 999);
    for (let i = 0; i < 900; i++) {
      const x = rng.range(-GAME.islandRadius + 20, GAME.islandRadius - 20);
      const z = rng.range(-GAME.islandRadius + 20, GAME.islandRadius - 20);
      if (Math.hypot(x, z) > GAME.islandRadius - 12) continue;
      const h = this.heightAt(x, z);
      if (h < 2.4) continue;
      if (this.nearPoi(x, z)) continue;
      const r = rng.float();
      if (r < 0.62) this.tree(x, z, rng.range(0.75, 1.5), rng.chance(0.35) ? 'pine' : 'oak');
      else if (r < 0.82) this.rock(x, z, rng.range(0.5, 1.3));
      else if (r < 0.93) this.box(x, h + 0.4, z, 1.8, 0.8, 1.8, rng.pick(['#3ddc84', '#2fbf6f', '#5adf92']), false);
      else this.crate(x, z);
    }
    // Road ring connecting locations, drawn as dark slabs
    const roads: [number, number][] = POIS.map((p) => [p.x, p.z]);
    for (let i = 0; i < roads.length; i++) {
      const [ax, az] = roads[i];
      const [bx, bz] = roads[(i + 1) % roads.length];
      const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 5.2);
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const x = lerp(ax, bx, t);
        const z = lerp(az, bz, t);
        const h = this.heightAt(x, z);
        if (h < 1.2) continue;
        this.box(x, h + 0.06, z, 5.8, 0.2, 5.8, '#3b4356', false);
      }
    }
  }

  private nearPoi(x: number, z: number): boolean {
    for (const p of POIS) if (Math.hypot(x - p.x, z - p.z) < p.radius * 1.05) return true;
    return false;
  }

  update(dt: number, time: number) {
    this.water.position.y = 0.25 + Math.sin(time * 0.6) * 0.12;
  }

  /** Highest walkable surface under (x,z) that is at or below maxTop. */
  groundAt(x: number, z: number, maxTop: number): number {
    let best = Math.max(this.heightAt(x, z), GAME.seaLevel - 0.6);
    const arr: Collider[] = [];
    this.grid.near(x, z, 1.6, arr);
    for (const c of arr) {
      if (x < c.minX - 0.32 || x > c.maxX + 0.32 || z < c.minZ - 0.32 || z > c.maxZ + 0.32) continue;
      if (c.maxY > best && c.maxY <= maxTop + 0.75) best = c.maxY;
    }
    return best;
  }

  /** Push a vertical capsule out of solid boxes. Mutates pos. */
  collide(pos: THREE.Vector3, radius: number, height: number): boolean {
    const arr: Collider[] = [];
    this.grid.near(pos.x, pos.z, radius + 1, arr);
    let hit = false;
    for (const c of arr) {
      if (!c.solid) continue;
      if (pos.y + height <= c.minY || pos.y + 0.35 >= c.maxY) continue;
      const cx = clamp(pos.x, c.minX, c.maxX);
      const cz = clamp(pos.z, c.minZ, c.maxZ);
      let dx = pos.x - cx;
      let dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > radius * radius) continue;
      // Standing on top is handled by groundAt, so only push sideways.
      if (pos.y >= c.maxY - 0.25) continue;
      const d = Math.sqrt(d2);
      if (d < 1e-4) {
        // Center inside the box: push along the closest face.
        const toLeft = pos.x - c.minX;
        const toRight = c.maxX - pos.x;
        const toBack = pos.z - c.minZ;
        const toFront = c.maxZ - pos.z;
        const m = Math.min(toLeft, toRight, toBack, toFront);
        if (m === toLeft) pos.x = c.minX - radius;
        else if (m === toRight) pos.x = c.maxX + radius;
        else if (m === toBack) pos.z = c.minZ - radius;
        else pos.z = c.maxZ + radius;
      } else {
        const push = (radius - d) / d;
        pos.x += dx * push;
        pos.z += dz * push;
      }
      hit = true;
    }
    return hit;
  }

  /** Is there a ledge we can mantle onto in front of the player? */
  mantleTarget(pos: THREE.Vector3, forward: THREE.Vector3, radius: number, height: number): number | null {
    const probeX = pos.x + forward.x * (radius + 0.7);
    const probeZ = pos.z + forward.z * (radius + 0.7);
    const arr: Collider[] = [];
    this.grid.near(probeX, probeZ, 1.2, arr);
    let bestTop: number | null = null;
    for (const c of arr) {
      if (!c.solid) continue;
      if (probeX < c.minX - 0.2 || probeX > c.maxX + 0.2 || probeZ < c.minZ - 0.2 || probeZ > c.maxZ + 0.2) continue;
      const top = c.maxY;
      if (top < pos.y + 0.4 || top > pos.y + height + 0.35) continue;
      if (bestTop === null || top < bestTop) bestTop = top;
    }
    return bestTop;
  }

  /** Ray vs solid boxes — returns distance or Infinity. */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number {
    const arr: Collider[] = [];
    // Sample along the ray to gather candidates (cheap, good enough for bullets).
    const steps = Math.min(24, Math.ceil(maxDist / 8));
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * maxDist;
      this.grid.near(origin.x + dir.x * t, origin.z + dir.z * t, 10, arr);
    }
    let nearest = maxDist;
    for (const c of arr) {
      if (!c.solid) continue;
      const t = rayBox(origin, dir, c, nearest);
      if (t !== null && t < nearest) nearest = t;
    }
    // Terrain: march the height field
    const step = 2.0;
    for (let t = 0; t < Math.min(nearest, maxDist); t += step) {
      const px = origin.x + dir.x * t;
      const py = origin.y + dir.y * t;
      const pz = origin.z + dir.z * t;
      if (py < this.heightAt(px, pz)) {
        nearest = t;
        break;
      }
    }
    return nearest;
  }

  /** Random open ground position inside a POI, for spawns / bots. */
  randomSpot(poi: PoiDef, rng: Rng): THREE.Vector3 {
    for (let i = 0; i < 24; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = Math.sqrt(rng.float()) * poi.radius * 0.9;
      const x = poi.x + Math.cos(a) * r;
      const z = poi.z + Math.sin(a) * r;
      const y = this.groundAt(x, z, 200);
      if (y > GAME.seaLevel) return new THREE.Vector3(x, y + 0.6, z);
    }
    return new THREE.Vector3(poi.x, poi.height + 1, poi.z);
  }

  updateSigns(camera: THREE.Vector3) {
    for (const s of this.signs) s.lookAt(camera.x, s.position.y, camera.z);
  }
}

function rayBox(origin: THREE.Vector3, dir: THREE.Vector3, c: Collider, maxT: number): number | null {
  let tmin = 0;
  let tmax = maxT;
  for (const axis of ['x', 'y', 'z'] as const) {
    const o = axis === 'x' ? origin.x : axis === 'y' ? origin.y : origin.z;
    const d = axis === 'x' ? dir.x : axis === 'y' ? dir.y : dir.z;
    const lo = axis === 'x' ? c.minX : axis === 'y' ? c.minY : c.minZ;
    const hi = axis === 'x' ? c.maxX : axis === 'y' ? c.maxY : c.maxZ;
    if (Math.abs(d) < 1e-6) {
      if (o < lo || o > hi) return null;
      continue;
    }
    let t1 = (lo - o) / d;
    let t2 = (hi - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin;
}

function smoothStep(t: number) {
  return t * t * (3 - 2 * t);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
