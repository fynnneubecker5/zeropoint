import * as THREE from 'three';
import { GAME, POIS, SKINS } from './config';
import { Player } from './player';
import { EMPTY_INPUT, type MoveInput } from './types';
import { Rng } from './rng';
import type { World } from './world';
import { fireWeapon, type CombatCtx } from './combat';
import type { Storm } from './storm';
import type { LootSystem } from './loot';

export interface BotEnv {
  world: World;
  players: Player[];
  storm: Storm;
  loot: LootSystem;
  combat: CombatCtx;
  time: number;
  teamSize: number;
}

const BOT_NAMES = [
  'NovaByte', 'Kilo', 'Zephyr', 'Pixel', 'Rook', 'Vex', 'Juno', 'Echo', 'Rift', 'Tango',
  'Blitz', 'Onyx', 'Static', 'Wraith', 'Fable', 'Quill', 'Vanta', 'Sable', 'Cinder', 'Halo',
  'Drift', 'Mako', 'Nyx', 'Orbit', 'Pulse', 'Quasar', 'Rune', 'Saber', 'Tide', 'Umbra',
  'Volt', 'Wisp', 'Xeno', 'Yara', 'Zeta', 'Ash', 'Bolt', 'Crown', 'Dash', 'Ember',
  'Flux', 'Ghost', 'Hush', 'Ion', 'Jolt', 'Karma', 'Lumen', 'Mirage', 'Neon', 'Opal',
];

/** A single-skill AI opponent. Reuses Player physics so bots look human. */
export class Bot {
  player: Player;
  private rng: Rng;
  private input: MoveInput = { ...EMPTY_INPUT, jumpPressed: false, slidePressed: false };
  private think = 0;
  private target: Player | null = null;
  private goal: THREE.Vector3 | null = null;
  private goalTimer = 0;
  private strafeDir = 1;
  private strafeTimer = 0;
  private lastPos = new THREE.Vector3();
  private stuck = 0;
  private aimError = 0;
  private lane: number;
  private aggression: number;
  private scanTimer = 0;
  private lastLoot: { x: number; y: number; z: number } | null = null;
  private reaction = 0;
  private burst = 0;
  private burstCooldown = 0;
  private aggroDelay = 12;

  constructor(index: number, rng: Rng) {
    this.rng = rng;
    const name = BOT_NAMES[index % BOT_NAMES.length] + (index >= BOT_NAMES.length ? String(Math.floor(index / BOT_NAMES.length)) : '');
    const skin = SKINS[Math.floor(rng.float() * SKINS.length)].id;
    this.player = new Player(`bot${index}`, name, skin, false, true);
    this.player.team = 0;
    this.lane = rng.range(-1, 1);
    this.aggression = rng.range(0.45, 1);
  }

  get p() {
    return this.player;
  }

  spawnAt(pos: THREE.Vector3) {
    this.player.spawn(pos);
    this.player.materials = 40;
    this.resetAggro();
  }

  /** Called when the bot leaves the battle bus: gives them time to land and loot. */
  resetAggro() {
    this.aggroDelay = this.rng.range(6, 17);
    this.target = null;
    this.burst = 0;
    this.burstCooldown = this.rng.range(0.5, 1.4);
    this.think = 0;
  }

  private pickGoal(env: BotEnv) {
    const p = this.player;
    if (env.storm.active && !env.storm.finished) {
      const d = Math.hypot(p.pos.x - env.storm.center.x, p.pos.z - env.storm.center.y);
      if (d > env.storm.radius * 0.82) {
        const a = this.rng.range(0, Math.PI * 2);
        const r = this.rng.range(0, env.storm.radius * 0.5);
        this.goal = new THREE.Vector3(env.storm.center.x + Math.cos(a) * r, 0, env.storm.center.y + Math.sin(a) * r);
        this.goalTimer = 8;
        return;
      }
    }
    // Head for a POI when far from anything interesting.
    const poi = POIS[Math.floor(this.rng.float() * POIS.length)];
    const distToPoi = Math.hypot(p.pos.x - poi.x, p.pos.z - poi.z);
    if (distToPoi > 90 || this.rng.chance(0.4)) {
      const a = this.rng.range(0, Math.PI * 2);
      const r = this.rng.range(0, poi.radius * 0.8);
      this.goal = new THREE.Vector3(poi.x + Math.cos(a) * r, 0, poi.z + Math.sin(a) * r);
    } else {
      const a = this.rng.range(0, Math.PI * 2);
      const r = this.rng.range(6, poi.radius);
      this.goal = new THREE.Vector3(poi.x + Math.cos(a) * r, 0, poi.z + Math.sin(a) * r);
    }
    this.goalTimer = this.rng.range(8, 18);
  }

  update(dt: number, env: BotEnv) {
    const p = this.player;
    if (!p.alive) {
      p.update(dt, EMPTY_INPUT, env.world);
      return;
    }
    this.think -= dt;
    this.goalTimer -= dt;
    this.strafeTimer -= dt;
    this.scanTimer -= dt;
    this.reaction = Math.max(0, this.reaction - dt);
    this.burstCooldown -= dt;
    this.aggroDelay = Math.max(0, this.aggroDelay - (p.health < p.maxHealth ? 6 * dt : dt));
    if (this.burst > 0) this.burst -= dt;
    else if (this.burstCooldown <= 0) {
      this.burst = this.rng.range(0.3, 0.85);
      this.burstCooldown = this.rng.range(0.8, 1.9);
    }

    if (this.goalTimer <= 0 || !this.goal) this.pickGoal(env);

    if (this.think <= 0) {
      this.think = this.rng.range(0.25, 0.55);
      // Pick a target: nearest living enemy with a clear-ish line.
      let best: Player | null = null;
      let bestD = 60 * 60;
      for (const other of env.players) {
        if (other === p || !other.alive) continue;
        if (other.team === p.team && env.teamSize > 1) continue;
        const d = other.pos.distanceToSquared(p.pos);
        if (d < bestD) {
          bestD = d;
          best = other;
        }
      }
      if (this.aggroDelay > 0) best = null;
      if (best !== this.target) {
        this.reaction = this.rng.range(0.45, 1.15);
        this.target = best;
      }
      this.aimError = this.rng.range(-0.048, 0.048) * (1.35 - this.aggression);
      if (this.strafeTimer <= 0) {
        this.strafeDir = this.rng.sign();
        this.strafeTimer = this.rng.range(0.7, 2.2);
      }
      // Grab loot / heal when hurt.
      if (this.scanTimer <= 0) {
        this.scanTimer = 0.4;
        const near = env.loot.nearest(p.pos, 3.4);
        if (near?.kind === 'item' && near.item.item.uid !== this.lastLoot?.x) {
          const it = near.item.item;
          if (it.kind === 'weapon' || (it.consumable && this.rng.chance(0.7))) {
            if (p.give(it)) {
              env.loot.take(near.item);
              this.lastLoot = { x: it.uid, y: 0, z: 0 };
            }
          }
        } else if (near?.kind === 'chest') {
          env.loot.openChest(near.chest);
        }
        if (p.health < 55) {
          const healSlot = p.slots.findIndex((s) => s?.consumable?.effect === 'heal');
          const shieldSlot = p.slots.findIndex((s) => s?.consumable?.effect === 'shield');
          if (healSlot >= 0) p.startUse(healSlot);
          else if (shieldSlot >= 0) p.startUse(shieldSlot);
        }
      }
    }

    const input = this.input;
    input.forward = 0;
    input.strafe = 0;
    input.sprint = false;
    input.jump = false;
    input.slidePressed = false;
    input.aim = false;
    input.firing = false;

    const target = this.target;
    const targetAlive = target && target.alive;
    const targetDist = targetAlive ? target!.pos.distanceTo(p.pos) : Infinity;
    const hasGun = p.weapon && p.weapon.id !== 'pickaxe';
    // Bots only fight once their boots are on the ground.
    const canSee = targetAlive && p.grounded && targetDist < 60 && this.hasLineOfSight(target!, env);
    const aimScale = 1 + targetDist / 22;

    if (canSee) {
      const t = target!;
      const eyeY = p.pos.y + GAME.eyeHeight;
      const dx = t.pos.x - p.pos.x;
      const dz = t.pos.z - p.pos.z;
      const dy = t.pos.y + 1.15 - eyeY;
      const horiz = Math.hypot(dx, dz);
      p.yaw = Math.atan2(dx, dz) + this.aimError * aimScale;
      p.pitch = Math.atan2(-dy, horiz) + this.aimError * 0.5 * aimScale;
      input.aim = true;
      if (hasGun && horiz < 55 && this.reaction <= 0 && this.burst > 0) {
        input.firing = true;
      }
      // Close distance with melee, otherwise strafe and keep range.
      if (!hasGun) {
        input.forward = 1;
      } else if (targetDist < 9) {
        input.forward = -0.6;
        input.strafe = this.strafeDir * 0.8;
      } else if (targetDist > 38) {
        input.forward = 0.8;
        input.strafe = this.strafeDir * 0.5;
      } else {
        input.forward = this.rng.chance(0.4) ? 0.25 : 0;
        input.strafe = this.strafeDir;
      }
      input.sprint = targetDist > 25;
    } else {
      // Travel toward the current goal.
      const goal = this.goal ?? new THREE.Vector3(0, 0, 0);
      const dx = goal.x - p.pos.x;
      const dz = goal.z - p.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 2.5) {
        const desired = Math.atan2(dx, dz);
        p.yaw = angleLerp(p.yaw, desired, Math.min(1, dt * 6));
        input.forward = 1;
        input.sprint = dist > 14;
      } else {
        this.goal = null;
      }
      // Look for ground loot on the way.
      const near = env.loot.nearest(p.pos, 2.6);
      if (near?.kind === 'item') {
        if (p.give(near.item.item)) env.loot.take(near.item);
      } else if (near?.kind === 'chest') {
        env.loot.openChest(near.chest);
      }
    }

    if (canSee && hasGun && this.rng.chance(0.02)) input.jumpPressed = true;
    if (!p.grounded && p.vel.y < -14) input.jump = true; // auto-glide
    if (input.sprint && p.grounded && this.rng.chance(0.006)) input.slidePressed = true;

    // Unstick
    if (this.lastPos.distanceToSquared(p.pos) < 0.02 && (input.forward !== 0 || input.strafe !== 0)) {
      this.stuck += dt;
      if (this.stuck > 0.6) {
        input.jumpPressed = true;
        p.yaw += this.rng.range(-1.4, 1.4);
        this.stuck = 0;
        this.goal = null;
      }
    } else {
      this.stuck = 0;
    }
    this.lastPos.copy(p.pos);

    // fire
    if (input.firing && hasGun) {
      const w = p.weapon!;
      if (w.ammo !== 'none' && (p.activeItem?.ammo ?? 0) <= 0) p.startReload();
      else fireWeapon(p, env.combat);
    }
    // swap to a gun if holding the tool in a fight
    if (canSee && !hasGun) {
      const gunSlot = p.slots.findIndex((s, i) => i < 4 && s?.weapon);
      if (gunSlot >= 0) p.equip(gunSlot);
    }

    p.update(dt, input, env.world);

    if (p.pos.y < -6) {
      // Fell out of the world: put them back on solid ground.
      const spot = env.world.randomSpot(POIS[Math.floor(this.rng.float() * POIS.length)], this.rng);
      p.spawn(spot, true);
    }
  }

  private hasLineOfSight(target: Player, env: BotEnv): boolean {
    const from = this.player.eye;
    const to = new THREE.Vector3(target.pos.x, target.pos.y + 1.1, target.pos.z);
    const dir = to.clone().sub(from);
    const dist = dir.length();
    if (dist < 0.001) return true;
    dir.normalize();
    const hit = env.world.raycast(from, dir, dist);
    return hit >= dist - 0.8;
  }
}

function angleLerp(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}
