import * as THREE from 'three';
import {
  CONSUMABLES,
  RARITY_COLOR,
  RARITY_WEIGHT,
  RARITIES,
  WEAPONS,
  type ConsumableDef,
  type Rarity,
  type WeaponDef,
} from './config';
import { Rng } from './rng';
import type { LootItem } from './types';
import { buildWeaponMesh } from './character';
import type { World } from './world';

let uidCounter = 1;

const TIER_CEILING: Rarity[] = ['rare', 'epic', 'legendary'];

export function rarityIndex(r: Rarity): number {
  return RARITIES.indexOf(r);
}

export function rollRarity(rng: Rng, tier: number): Rarity {
  const ceiling = rarityIndex(TIER_CEILING[Math.min(tier, 2)]);
  let total = 0;
  const weights = RARITIES.map((r, i) => (i <= ceiling ? RARITY_WEIGHT[r] : 0));
  for (const w of weights) total += w;
  let acc = 0;
  const roll = rng.float() * total;
  for (let i = 0; i < RARITIES.length; i++) {
    acc += weights[i];
    if (roll <= acc) return RARITIES[i];
  }
  return 'common';
}

export function makeWeapon(def: WeaponDef, rarity: Rarity): LootItem {
  return {
    uid: uidCounter++,
    kind: 'weapon',
    weapon: def,
    rarity,
    ammo: def.mag,
    label: def.name,
  };
}

export function makeConsumable(def: ConsumableDef, rarity: Rarity = 'uncommon'): LootItem {
  return {
    uid: uidCounter++,
    kind: 'consumable',
    consumable: def,
    rarity,
    ammo: 1,
    label: def.name,
  };
}

const WEAPON_POOLS: Record<number, string[]> = {
  0: ['pulse', 'arc', 'scatter', 'blade', 'gauntlet'],
  1: ['pulse', 'arc', 'scatter', 'lance', 'blade', 'nova'],
  2: ['pulse', 'scatter', 'lance', 'nova', 'arc', 'blade'],
};

export function rollItem(rng: Rng, tier: number): LootItem {
  const weaponChance = 0.62;
  if (rng.float() < weaponChance) {
    const pool = WEAPON_POOLS[Math.min(tier, 2)];
    const def = WEAPONS[rng.pick(pool)];
    return makeWeapon(def, rollRarity(rng, tier));
  }
  const keys = ['cell', 'cell', 'mist', 'core', 'repair', 'dash', 'chute'];
  return makeConsumable(CONSUMABLES[rng.pick(keys)]);
}

export interface GroundItem {
  item: LootItem;
  mesh: THREE.Object3D;
  baseY: number;
  phase: number;
  taken: boolean;
}

export interface Chest {
  pos: THREE.Vector3;
  tier: number;
  group: THREE.Group;
  lid: THREE.Object3D;
  opened: boolean;
  phase: number;
}

function itemMesh(item: LootItem): THREE.Object3D {
  const g = new THREE.Group();
  const color = RARITY_COLOR[item.rarity];
  if (item.kind === 'weapon' && item.weapon) {
    const gun = buildWeaponMesh(item.weapon, item.rarity);
    gun.scale.setScalar(0.75);
    gun.rotation.z = Math.PI / 2;
    gun.rotation.y = Math.PI / 2;
    g.add(gun);
  } else if (item.consumable) {
    const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(item.consumable.glow) });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.42), mat);
    g.add(body);
    const ring = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.08, 0.5),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color) }),
    );
    ring.position.y = 0.2;
    g.add(ring);
  }
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.9, 6, 8, 1, true),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(color),
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  beam.position.y = 3;
  g.add(beam);
  return g;
}

/** Ground loot, chests and pickups. */
export class LootSystem {
  items: GroundItem[] = [];
  chests: Chest[] = [];
  private scene: THREE.Scene;
  private world: World;
  private rng: Rng;
  private group = new THREE.Group();

  constructor(scene: THREE.Scene, world: World, seed: number) {
    this.scene = scene;
    this.world = world;
    this.rng = new Rng(seed + 4242);
    scene.add(this.group);
    this.populate();
  }

  private populate() {
    const rng = this.rng;
    for (const spot of this.world.lootSpots) {
      const tier = spot.tier;
      if (spot.chest) {
        if (rng.chance(0.72)) this.addChest(spot.pos, tier);
        else this.addItem(spot.pos, rollItem(rng, tier));
      } else {
        this.addItem(spot.pos, rollItem(rng, tier));
        if (rng.chance(0.35)) this.addItem(spot.pos.clone().add(new THREE.Vector3(rng.range(-1.6, 1.6), 0, rng.range(-1.6, 1.6))), rollItem(rng, tier));
      }
    }
    // A few field items away from POIs so the open island is not empty.
    for (let i = 0; i < 70; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(40, 290);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = this.world.groundAt(x, z, 200);
      if (y < 1.2) continue;
      this.addItem(new THREE.Vector3(x, y + 0.2, z), rollItem(rng, 0));
    }
  }

  addItem(pos: THREE.Vector3, item: LootItem) {
    const mesh = itemMesh(item);
    mesh.position.copy(pos);
    mesh.position.y += 0.75;
    this.group.add(mesh);
    this.items.push({ item, mesh, baseY: mesh.position.y, phase: this.rng.range(0, Math.PI * 2), taken: false });
  }

  dropAt(pos: THREE.Vector3, item: LootItem) {
    const ground = this.world.groundAt(pos.x, pos.z, pos.y + 3);
    this.addItem(new THREE.Vector3(pos.x, Math.max(ground, pos.y - 1), pos.z), item);
  }

  addChest(pos: THREE.Vector3, tier: number) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 0.9, 1.1),
      new THREE.MeshLambertMaterial({ color: new THREE.Color('#2b3350') }),
    );
    base.position.y = 0.45;
    const trimColor = tier >= 2 ? '#ffb020' : '#22e8ff';
    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 0.12, 1.2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(trimColor) }),
    );
    trim.position.y = 0.9;
    const lid = new THREE.Group();
    lid.position.set(0, 0.9, -0.55);
    const lidMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 0.4, 1.1),
      new THREE.MeshLambertMaterial({ color: new THREE.Color('#36406b') }),
    );
    lidMesh.position.set(0, 0.2, 0.55);
    lid.add(lidMesh);
    const lidTrim = new THREE.Mesh(
      new THREE.BoxGeometry(1.55, 0.08, 0.14),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(trimColor) }),
    );
    lidTrim.position.set(0, 0.24, 1.1);
    lid.add(lidTrim);
    g.add(base, trim, lid);
    g.position.copy(pos);
    g.position.y = Math.max(pos.y, this.world.groundAt(pos.x, pos.z, pos.y + 2)) + 0.05;
    this.group.add(g);
    this.chests.push({ pos: g.position.clone(), tier, group: g, lid, opened: false, phase: this.rng.range(0, 6.28) });
  }

  openChest(chest: Chest): LootItem[] {
    if (chest.opened) return [];
    chest.opened = true;
    const items: LootItem[] = [];
    const count = chest.tier >= 2 ? 4 : 3;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const item = rollItem(this.rng, chest.tier);
      const pos = chest.pos.clone().add(new THREE.Vector3(Math.cos(a) * 1.7, 0.2, Math.sin(a) * 1.7));
      this.addItem(pos, item);
      items.push(item);
    }
    return items;
  }

  /** Nearest pickup within range. */
  nearest(pos: THREE.Vector3, range = 3.2): { kind: 'item'; item: GroundItem } | { kind: 'chest'; chest: Chest } | null {
    let best: { kind: 'item'; item: GroundItem } | { kind: 'chest'; chest: Chest } | null = null;
    let bestD = range * range;
    for (const gi of this.items) {
      if (gi.taken) continue;
      const d = gi.mesh.position.distanceToSquared(pos);
      if (d < bestD) {
        bestD = d;
        best = { kind: 'item', item: gi };
      }
    }
    for (const c of this.chests) {
      if (c.opened) continue;
      const d = c.pos.distanceToSquared(pos);
      if (d < bestD + 1.5) {
        bestD = d;
        best = { kind: 'chest', chest: c };
      }
    }
    return best;
  }

  take(gi: GroundItem) {
    gi.taken = true;
    this.group.remove(gi.mesh);
  }

  update(dt: number, time: number, camPos?: THREE.Vector3) {
    for (const gi of this.items) {
      if (gi.taken) continue;
      if (camPos) {
        const visible = gi.mesh.position.distanceToSquared(camPos) < 130 * 130;
        gi.mesh.visible = visible;
        if (!visible) continue;
      }
      const bob = Math.sin(time * 2.2 + gi.phase) * 0.12;
      gi.mesh.position.y = gi.baseY + bob;
      gi.mesh.rotation.y += dt * 1.1;
    }
    for (const c of this.chests) {
      if (camPos) {
        const visible = c.pos.distanceToSquared(camPos) < 130 * 130;
        c.group.visible = visible;
        if (!visible) continue;
      }
      if (c.opened) {
        c.lid.rotation.x = Math.max(-1.9, c.lid.rotation.x - dt * 6);
      } else {
        c.group.position.y += Math.sin(time * 1.6 + c.phase) * 0.0006;
      }
    }
  }

  reset() {
    for (const gi of this.items) if (!gi.taken) this.group.remove(gi.mesh);
    for (const c of this.chests) this.group.remove(c.group);
    this.items = [];
    this.chests = [];
    this.rng = new Rng(Date.now() & 0xffff);
    this.populate();
  }

  dispose() {
    this.scene.remove(this.group);
  }
}
