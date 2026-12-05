import * as THREE from 'three';
import { GAME, SKINS, WEAPONS } from './config';
import { Player } from './player';
import { EMPTY_INPUT, type MoveInput } from './types';
import type { Rng } from './rng';
import type { World } from './world';
import type { Fx } from './fx';
import type { LootSystem } from './loot';

/**
 * Survival: survive five nights on the island.
 *
 * Daytime is for gathering and crafting — chop trees for wood, break rocks for
 * stone, build a shelter. At dusk the husks come out of the dark; at dawn the
 * ones still standing burn. Torches and campfires keep a patch of ground safe.
 */
export const SURVIVAL_NIGHTS = 5;
export const SURVIVAL_DAY = 62;
export const SURVIVAL_NIGHT = 46;

export type SurvivalPhase = 'day' | 'night' | 'over';

export interface CraftRecipe {
  id: 'woodSword' | 'stoneSword' | 'torch' | 'campfire' | 'wallKit';
  name: string;
  wood: number;
  stone: number;
  note: string;
}

/** Crafting is keyboard-only so it works while the mouse is captured. */
export const SURVIVAL_RECIPES: CraftRecipe[] = [
  { id: 'woodSword', name: 'Wooden Sword', wood: 3, stone: 0, note: '42 dmg melee' },
  { id: 'stoneSword', name: 'Stone Sword', wood: 1, stone: 3, note: '72 dmg melee' },
  { id: 'torch', name: 'Torch', wood: 1, stone: 1, note: 'husks keep away' },
  { id: 'campfire', name: 'Campfire', wood: 3, stone: 2, note: 'heals you · burns husks' },
  { id: 'wallKit', name: 'Wall Kit', wood: 2, stone: 0, note: '+40 build materials' },
];

export interface SurvivalContext {
  scene: THREE.Scene;
  world: World;
  local: Player;
  players: Player[];
  loot: LootSystem;
  fx: Fx;
  rng: Rng;
  feed: (text: string, accent: string) => void;
  hurt: (amount: number, attacker: string) => void;
  /** Damage the nearest player-built piece. True when something was hit. */
  damageBuilt: (pos: THREE.Vector3, amount: number) => boolean;
  /** 0 = midday, 1 = deep night. Drives the sky, sun and fog. */
  setLighting: (night: number) => void;
  onWin: (nights: number) => void;
  onLose: (nights: number) => void;
}

interface Husk {
  player: Player;
  input: MoveInput;
  cooldown: number;
  stuck: number;
  chew: number;
  wobble: number;
  strafe: number;
  deadFor: number;
}

interface Fire {
  pos: THREE.Vector3;
  mesh: THREE.Object3D;
  light: THREE.PointLight;
  campfire: boolean;
  age: number;
}

/**
 * The Survival director: clock, horde, resource nodes, crafting and fires.
 * Only the local player's match runs one.
 */
export class Survival {
  day = 1;
  phase: SurvivalPhase = 'day';
  timer = SURVIVAL_DAY;
  wood = 0;
  stone = 0;
  nightsSurvived = 0;
  private ctx: SurvivalContext;
  private husks: Husk[] = [];
  private queue = 0;
  private spawnTimer = 0;
  private finished = false;
  private nextId = 1;
  private skinId: string;
  private fires: Fire[] = [];
  private nodes = 0;

  constructor(ctx: SurvivalContext) {
    this.ctx = ctx;
    this.skinId = SKINS.find((s) => s.id === 'void-punk')?.id ?? SKINS[0].id;
  }

  get hudLeft(): number {
    let n = this.queue;
    for (const h of this.husks) if (h.player.alive) n++;
    return n;
  }

  get totalNights() {
    return SURVIVAL_NIGHTS;
  }

  /** Local clock in 24h minutes, for the HUD. */
  get clock(): string {
    let hours: number;
    if (this.phase === 'day') hours = 6 + 12 * (1 - this.timer / SURVIVAL_DAY);
    else hours = (18 + 12 * (1 - this.timer / SURVIVAL_NIGHT)) % 24;
    const h = Math.floor(hours);
    const m = Math.floor((hours - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  /** Smooth dusk/dawn curve for the renderer. */
  private get night01(): number {
    if (this.phase === 'day') {
      if (this.timer > 10) return 0;
      return (1 - this.timer / 10) * 0.7;
    }
    if (this.phase === 'night') {
      if (this.timer > SURVIVAL_NIGHT - 6) return 0.7 + ((SURVIVAL_NIGHT - this.timer) / 6) * 0.3;
      return 1;
    }
    return 0;
  }

  /** Called once when the mode starts. */
  begin() {
    this.day = 1;
    this.phase = 'day';
    this.timer = SURVIVAL_DAY;
    this.finished = false;
    this.nightsSurvived = 0;
    this.spawnNodes();
    this.ctx.setLighting(0);
    this.ctx.feed('DAY 1 · chop trees, craft a sword before dark', '#3ddc84');
  }

  update(dt: number) {
    if (this.finished) return;
    const local = this.ctx.local;
    if (!local.alive) {
      this.finish(false);
      return;
    }
    this.timer = Math.max(0, this.timer - dt);
    this.ctx.setLighting(this.night01);
    this.updateFires(dt);

    for (let i = this.husks.length - 1; i >= 0; i--) {
      const h = this.husks[i];
      if (!h.player.alive) {
        h.deadFor += dt;
        h.player.update(dt, EMPTY_INPUT, this.ctx.world);
        // Give the death pose a moment, then free the character.
        if (h.deadFor > 3) this.removeHusk(i);
        continue;
      }
      this.updateHusk(h, dt);
    }

    if (this.phase === 'day') {
      if (this.timer <= 0) this.startNight();
      return;
    }
    if (this.phase !== 'night') return;

    if (this.queue > 0 && this.aliveHusks() < this.maxAlive()) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = Math.max(0.28, 0.62 - this.day * 0.06);
        this.spawnHusk();
        this.queue--;
      }
    }
    if (this.queue === 0 && this.aliveHusks() === 0) this.dawn();
    else if (this.timer <= 0) this.dawn();
  }

  // ---- clock --------------------------------------------------------------
  private maxAlive() {
    return Math.min(8, 2 + this.day);
  }

  /** Husks per night: 5, 8, 10, 13, 15. */
  private hordeSize() {
    return Math.round(3 + this.day * 2.4);
  }

  private startNight() {
    this.phase = 'night';
    this.timer = SURVIVAL_NIGHT;
    this.queue = this.hordeSize();
    this.spawnTimer = 0;
    this.ctx.feed(`NIGHT ${this.day} · ${this.queue} husks are coming`, '#ff6b3d');
    const p = this.ctx.local.pos;
    this.ctx.fx.pulse(new THREE.Vector3(p.x, p.y + 1, p.z), '#ff6b3d', 1.4);
  }

  private dawn() {
    const burned = this.aliveHusks();
    for (let i = this.husks.length - 1; i >= 0; i--) {
      const h = this.husks[i];
      if (!h.player.alive) this.removeHusk(i);
      else {
        this.ctx.fx.explosion(h.player.pos.clone().setY(h.player.pos.y + 1), '#ffb020', 0.9);
        this.removeHusk(i);
      }
    }
    this.queue = 0;
    this.nightsSurvived += 1;
    this.ctx.feed(
      `DAWN · night ${this.day} survived${burned ? ` · ${burned} husk${burned === 1 ? '' : 's'} burned` : ''}`,
      '#ffd166',
    );
    if (this.nightsSurvived >= SURVIVAL_NIGHTS) {
      this.finish(true);
      return;
    }
    this.day += 1;
    this.phase = 'day';
    this.timer = SURVIVAL_DAY;
    const p = this.ctx.local;
    // Dawn is the only breather: you wake up patched up, but the nights keep
    // getting worse and nothing else heals you for free.
    p.health = p.maxHealth;
    p.materials = Math.min(GAME.maxMaterials, p.materials + 30);
    if (p.ammo.light > 0 || p.slots.some((s) => s?.weapon?.ammo === 'light')) p.ammo.light += 90;
    // A supply crate lands a couple of metres in front of the player.
    const fwd = p.forward();
    const x = p.pos.x + fwd.x * 3.2;
    const z = p.pos.z + fwd.z * 3.2;
    const y = this.ctx.world.groundAt(x, z, p.pos.y + 3);
    this.ctx.loot.addChest(new THREE.Vector3(x, y, z), 2);
    this.ctx.fx.explosion(new THREE.Vector3(x, y + 1.2, z), '#22e8ff', 1.6);
    this.ctx.feed(`DAY ${this.day} · gather wood and stone, then craft`, '#3ddc84');
  }

  private finish(won: boolean) {
    if (this.finished) return;
    this.finished = true;
    this.phase = 'over';
    this.ctx.setLighting(0);
    if (won) this.ctx.onWin(this.nightsSurvived);
    else this.ctx.onLose(this.nightsSurvived);
  }

  private aliveHusks() {
    let n = 0;
    for (const h of this.husks) if (h.player.alive) n++;
    return n;
  }

  // ---- crafting -----------------------------------------------------------
  canCraft(index: number): boolean {
    const r = SURVIVAL_RECIPES[index - 1];
    return !!r && this.wood >= r.wood && this.stone >= r.stone;
  }

  craft(index: number): boolean {
    if (this.finished) return false;
    const r = SURVIVAL_RECIPES[index - 1];
    if (!r) return false;
    if (this.wood < r.wood || this.stone < r.stone) {
      this.ctx.feed(`NEED ${r.wood} WOOD · ${r.stone} STONE`, '#ff6b3d');
      return false;
    }
    this.wood -= r.wood;
    this.stone -= r.stone;
    const p = this.ctx.local;
    if (r.id === 'woodSword' || r.id === 'stoneSword') {
      const def = WEAPONS[r.id === 'woodSword' ? 'woodSword' : 'stoneSword'];
      p.give({ uid: Math.floor(Math.random() * 1e9), kind: 'weapon', weapon: def, rarity: 'common', ammo: 1, label: def.name });
      this.ctx.feed(`CRAFTED · ${r.name}`, '#ffd166');
    } else if (r.id === 'wallKit') {
      p.materials = Math.min(GAME.maxMaterials, p.materials + 40);
      this.ctx.feed('CRAFTED · Wall Kit (+40 materials)', '#ffd166');
    } else if (r.id === 'torch') {
      this.placeFire(false);
      this.ctx.feed('PLACED · Torch', '#ffd166');
    } else if (r.id === 'campfire') {
      this.placeFire(true);
      this.ctx.feed('PLACED · Campfire', '#ffd166');
    }
    return true;
  }

  /** A harvest hit landed on a node (called from the match). */
  harvest(resource: 'wood' | 'stone', amount: number) {
    if (resource === 'wood') {
      this.wood += amount;
      this.ctx.feed(`+${amount} WOOD`, '#c98a3d');
    } else {
      this.stone += amount;
      this.ctx.feed(`+${amount} STONE`, '#b9c4d4');
    }
  }

  // ---- fires --------------------------------------------------------------
  private placeFire(campfire: boolean) {
    const p = this.ctx.local;
    const fwd = p.forward();
    const x = p.pos.x + fwd.x * 2;
    const z = p.pos.z + fwd.z * 2;
    const y = this.ctx.world.groundAt(x, z, p.pos.y + 2);
    const group = new THREE.Group();
    group.position.set(x, y, z);
    if (campfire) {
      const logMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#6b4a2c') });
      for (let i = 0; i < 4; i++) {
        const log = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.22, 0.22), logMat);
        log.rotation.y = (i / 4) * Math.PI;
        log.position.y = 0.16;
        group.add(log);
      }
      const ember = new THREE.Mesh(
        new THREE.ConeGeometry(0.42, 0.7, 5),
        new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff8a3d') }),
      );
      ember.position.y = 0.5;
      group.add(ember);
      const light = new THREE.PointLight(0xff8a3d, 26, 16, 2);
      light.position.y = 1;
      group.add(light);
      this.fires.push({ pos: new THREE.Vector3(x, y, z), mesh: group, light, campfire: true, age: 0 });
    } else {
      const pole = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 1.5, 0.12),
        new THREE.MeshLambertMaterial({ color: new THREE.Color('#6b4a2c') }),
      );
      pole.position.y = 0.75;
      const flame = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.36, 0.24),
        new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb020') }),
      );
      flame.position.y = 1.62;
      group.add(pole, flame);
      const light = new THREE.PointLight(0xffb020, 18, 14, 2);
      light.position.y = 1.7;
      group.add(light);
      this.fires.push({ pos: new THREE.Vector3(x, y, z), mesh: group, light, campfire: false, age: 0 });
    }
    this.ctx.scene.add(group);
    // Torch light is the expensive part: keep the oldest ones from stacking up.
    while (this.fires.length > 6) {
      const old = this.fires.shift()!;
      this.ctx.scene.remove(old.mesh);
      old.light.dispose();
    }
  }

  private updateFires(dt: number) {
    const local = this.ctx.local;
    for (const f of this.fires) {
      f.age += dt;
      const pulse = 0.86 + Math.sin(f.age * 9 + f.pos.x) * 0.14;
      f.light.intensity = (f.campfire ? 26 : 18) * pulse;
      if (!f.campfire) continue;
      if (local.alive && local.pos.distanceTo(f.pos) < 4.5) local.heal(2.5 * dt);
      // A campfire is a deterrent, not a turret: it singes what stands in it.
      for (const h of this.husks) {
        if (!h.player.alive) continue;
        if (h.player.pos.distanceTo(f.pos) < 3.4) h.player.applyDamage(11 * dt);
        if (!h.player.alive) this.ctx.fx.explosion(h.player.pos.clone().setY(h.player.pos.y + 1), '#ff8a3d', 1);
      }
    }
  }

  private nearFire(x: number, z: number, radius: number): boolean {
    for (const f of this.fires) {
      const dx = f.pos.x - x;
      const dz = f.pos.z - z;
      if (dx * dx + dz * dz < radius * radius) return true;
    }
    return false;
  }

  // ---- resource nodes -----------------------------------------------------
  /** Trees and rocks you can actually chop, scattered around the spawn. */
  private spawnNodes() {
    const { world, scene, local, rng } = this.ctx;
    const treeMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#6b4a2c') });
    const leafMats = ['#2fbf6f', '#3ddc84', '#4fd16b'].map((c) => new THREE.MeshLambertMaterial({ color: new THREE.Color(c) }));
    const rockMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#7b8492') });

    const place = (radiusMin: number, radiusMax: number) => {
      for (let attempt = 0; attempt < 30; attempt++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(radiusMin, radiusMax);
        const x = local.pos.x + Math.cos(a) * r;
        const z = local.pos.z + Math.sin(a) * r;
        const y = world.groundAt(x, z, 200);
        if (y < GAME.seaLevel + 0.6) continue;
        const probe = new THREE.Vector3(x, y + 0.9, z);
        world.collide(probe, GAME.playerRadius + 0.8, GAME.playerHeight);
        if (probe.distanceToSquared(new THREE.Vector3(x, y + 0.9, z)) > 0.4) continue;
        return new THREE.Vector3(x, y, z);
      }
      return null;
    };

    // A grove close to the spawn so the first sword is always reachable.
    for (let i = 0; i < 18; i++) {
      const pos = place(9, 55);
      if (!pos) continue;
      const group = new THREE.Group();
      group.position.copy(pos);
      const trunk = new THREE.Mesh(new THREE.BoxGeometry(0.55, 3.2, 0.55), treeMat);
      trunk.position.y = 1.6;
      const leaves = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.6, 2.6), leafMats[i % leafMats.length]);
      leaves.position.y = 3.5;
      const top = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.3, 1.7), leafMats[(i + 1) % leafMats.length]);
      top.position.y = 4.6;
      group.add(trunk, leaves, top);
      scene.add(group);
      world.destructibles.push({
        mesh: group,
        pos: new THREE.Vector3(pos.x, pos.y + 1.6, pos.z),
        hp: 54,
        maxHp: 54,
        radius: 1.1,
        alive: true,
        materials: 0,
        kind: 'tree',
        resource: 'wood',
        yield: 7,
      });
      this.nodes++;
    }
    for (let i = 0; i < 12; i++) {
      const pos = place(10, 60);
      if (!pos) continue;
      const size = rng.range(1, 1.5);
      const rock = new THREE.Mesh(new THREE.IcosahedronGeometry(size, 0), rockMat);
      rock.position.set(pos.x, pos.y + size * 0.55, pos.z);
      rock.scale.y = 0.8;
      rock.castShadow = true;
      scene.add(rock);
      world.destructibles.push({
        mesh: rock,
        pos: new THREE.Vector3(pos.x, pos.y + size * 0.6, pos.z),
        hp: 90,
        maxHp: 90,
        radius: 1.2,
        alive: true,
        materials: 0,
        kind: 'rock',
        resource: 'stone',
        yield: 9,
      });
      this.nodes++;
    }
  }

  // ---- husks --------------------------------------------------------------
  private spawnHusk() {
    const { world, local, rng, scene, players } = this.ctx;
    const minR = Math.max(18, 28 - this.day * 1.4);
    // Never fall back to the player's own feet: a failed probe still spawns in
    // the ring, just without the fire exclusion.
    const fallback = (() => {
      const a = rng.range(0, Math.PI * 2);
      const x = local.pos.x + Math.cos(a) * minR;
      const z = local.pos.z + Math.sin(a) * minR;
      return new THREE.Vector3(x, world.groundAt(x, z, 200) + 0.6, z);
    })();
    let pos = fallback;
    for (let attempt = 0; attempt < 24; attempt++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(minR, minR + 13);
      const x = local.pos.x + Math.cos(a) * r;
      const z = local.pos.z + Math.sin(a) * r;
      const y = world.groundAt(x, z, 200);
      if (y < GAME.seaLevel + 0.4) continue;
      // Torchlight pushes the horde's spawn ring out past your camp.
      if (this.nearFire(x, z, 20)) continue;
      const probe = new THREE.Vector3(x, y + 0.5, z);
      world.collide(probe, GAME.playerRadius, GAME.playerHeight);
      if (probe.distanceToSquared(new THREE.Vector3(x, y + 0.5, z)) > 0.4) continue;
      pos = new THREE.Vector3(x, y + 0.6, z);
      break;
    }

    const id = this.nextId++;
    const p = new Player(`husk${id}`, `Husk ${id}`, this.skinId, false, true);
    p.team = 99;
    const hp = 50 + this.day * 12;
    p.maxHealth = hp;
    p.health = hp;
    p.spawn(pos);
    p.character.group.scale.set(1, 1.08, 1);
    // A horde of nameplates is unreadable — the silhouettes do the talking.
    p.character.group.traverse((o) => {
      if ((o as THREE.Sprite).isSprite) o.visible = false;
    });
    players.push(p);
    scene.add(p.character.group);
    this.ctx.fx.explosion(pos.clone().setY(pos.y + 1), '#3ddc84', 1.1);
    this.husks.push({ player: p, input: { ...EMPTY_INPUT }, cooldown: 0.6, stuck: 0, chew: 0, wobble: 0, strafe: rng.sign(), deadFor: 0 });
  }

  private removeHusk(index: number) {
    const h = this.husks[index];
    this.husks.splice(index, 1);
    const i = this.ctx.players.indexOf(h.player);
    if (i >= 0) this.ctx.players.splice(i, 1);
    this.ctx.scene.remove(h.player.character.group);
  }

  private updateHusk(h: Husk, dt: number) {
    const p = h.player;
    const local = this.ctx.local;
    const world = this.ctx.world;
    const dx = local.pos.x - p.pos.x;
    const dz = local.pos.z - p.pos.z;
    const dist = Math.hypot(dx, dz);
    const dy = local.pos.y - p.pos.y;

    p.yaw = Math.atan2(dx, dz);
    h.cooldown -= dt;
    h.chew = Math.max(0, h.chew - dt);

    const input = h.input;
    input.forward = 0;
    input.strafe = 0;
    input.sprint = false;
    input.jump = false;
    input.jumpPressed = false;
    input.slidePressed = false;
    input.firing = false;
    input.aim = false;

    if (dist > 2.3 || Math.abs(dy) > 1.8) {
      if (h.chew > 0) {
        // Planted on a barrier it is breaking: stand and swing instead of
        // sliding around the edge (this is what makes walls buy real time).
        input.forward = 0;
        input.strafe = 0;
      } else {
        input.forward = 1;
        input.sprint = dist > 22;
        // Spread out a little so the horde doesn't stack into one body.
        h.wobble -= dt;
        if (h.wobble <= 0) {
          h.wobble = this.ctx.rng.range(0.8, 2.2);
          h.strafe = this.ctx.rng.sign();
        }
        input.strafe = h.strafe * 0.22;
      }
    } else if (h.cooldown <= 0) {
      h.cooldown = 1.25;
      const damage = 4 + this.day * 0.6;
      this.ctx.hurt(damage, p.name);
      this.ctx.fx.pulse(new THREE.Vector3(p.pos.x, p.pos.y + 1.2, p.pos.z), '#ff3b6b', 0.7);
      // Small lunge so the swing has weight.
      const fwd = p.forward();
      p.vel.x += fwd.x * 2.4;
      p.vel.z += fwd.z * 2.4;
    }

    const before = p.pos.clone();
    p.update(dt, input, world);

    // Anything standing between a husk and its target gets chewed: a shelter
    // is bought time, not safety. Buildings and terrain are ignored here —
    // only a player-built piece near the reach point actually takes damage.
    if (dist > 2.3) {
      const eye = new THREE.Vector3(p.pos.x, p.pos.y + 1.1, p.pos.z);
      const to = new THREE.Vector3(local.pos.x, local.pos.y + 1.1, local.pos.z);
      const dir = to.clone().sub(eye);
      const len = dir.length();
      if (len > 0.001) {
        dir.normalize();
        if (world.raycast(eye, dir, len) < len - 0.5) {
          if (this.ctx.damageBuilt(eye.clone().addScaledVector(dir, 1.3), 58 * dt)) h.chew = 0.9;
        }
      }
    }

    // Blocked and not moving: hop, so low steps do not hold the horde back.
    if (dist > 2.4 && before.distanceToSquared(p.pos) < 0.0025 && input.forward > 0) {
      h.stuck += dt;
      if (h.stuck > 0.35) {
        input.jumpPressed = true;
        h.stuck = 0;
      }
    } else {
      h.stuck = Math.max(0, h.stuck - dt);
    }

    if (p.pos.y < -4) {
      p.spawn(new THREE.Vector3(local.pos.x + this.ctx.rng.range(-8, 8), local.pos.y + 2, local.pos.z + this.ctx.rng.range(-8, 8)));
    }
  }
}

/** Starting loadout for a survival run: a tool, some scrap, nothing else. */
export function survivalLoadout(p: Player) {
  p.materials = 40;
  p.ammo.light = 0;
  p.equip(4);
}
