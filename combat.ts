import * as THREE from 'three';
import { RARITY_MULT, type Rarity, type WeaponDef } from './config';
import type { Destructible, World } from './world';
import type { Player } from './player';
import type { Fx } from './fx';
import type { LootItem } from './types';
import { audio } from './audio';

export interface CombatCtx {
  world: World;
  fx: Fx;
  players: Player[];
  projectiles: ProjectileSystem;
  onDamage(victim: Player, amount: number, attacker: Player, head: boolean, weapon: string): void;
  onDestroyed(d: Destructible, by: Player): void;
}

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

export class ProjectileSystem {
  private list: {
    mesh: THREE.Mesh;
    pos: THREE.Vector3;
    vel: THREE.Vector3;
    owner: Player;
    def: WeaponDef;
    rarity: Rarity;
    life: number;
  }[] = [];
  private scene: THREE.Scene;
  private geo = new THREE.IcosahedronGeometry(0.18, 0);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  spawn(owner: Player, def: WeaponDef, rarity: Rarity, origin: THREE.Vector3, dir: THREE.Vector3) {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(def.glow) });
    const mesh = new THREE.Mesh(this.geo, mat);
    mesh.position.copy(origin);
    this.scene.add(mesh);
    this.list.push({
      mesh,
      pos: origin.clone(),
      vel: dir.clone().multiplyScalar(def.projectileSpeed),
      owner,
      def,
      rarity,
      life: 6,
    });
  }

  update(dt: number, ctx: CombatCtx) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.life -= dt;
      const prev = p.pos.clone();
      p.pos.addScaledVector(p.vel, dt);
      p.mesh.position.copy(p.pos);
      // Gravity arc so lobbing over walls feels good.
      p.vel.y -= 12 * dt;
      let hit = false;
      let splashAt: THREE.Vector3 | null = null;

      const dir = tmpA.copy(p.pos).sub(prev);
      const len = dir.length();
      if (len > 0.0001) {
        const hitDist = ctx.world.raycast(prev, dir.normalize(), len);
        if (hitDist < len) {
          splashAt = prev.clone().addScaledVector(dir, hitDist);
          hit = true;
        }
      }
      if (!hit) {
        for (const target of ctx.players) {
          if (target === p.owner || !target.alive) continue;
          tmpB.set(target.pos.x, target.pos.y + 1.0, target.pos.z);
          if (tmpB.distanceToSquared(p.pos) < 1.5 * 1.5) {
            splashAt = p.pos.clone();
            hit = true;
            break;
          }
        }
      }
      if (hit || p.life <= 0) {
        if (splashAt) {
          ctx.fx.explosion(splashAt, p.def.glow, p.def.splashRadius || 3);
          audio.shoot('nova');
          for (const target of ctx.players) {
            if (target === p.owner || !target.alive) continue;
            const d = target.pos.distanceTo(splashAt);
            if (d < p.def.splashRadius) {
              const falloff = 1 - d / p.def.splashRadius;
              const dmg = (p.def.splashDamage || p.def.damage) * falloff * RARITY_MULT[p.rarity];
              ctx.onDamage(target, dmg, p.owner, false, p.def.name);
              const kb = tmpA.set(target.pos.x - splashAt.x, 0, target.pos.z - splashAt.z).normalize();
              target.vel.x += kb.x * p.def.knockback;
              target.vel.z += kb.z * p.def.knockback;
              target.vel.y = Math.max(target.vel.y, 5);
            }
          }
          for (const d of ctx.world.destructibles) {
            if (!d.alive) continue;
            if (d.pos.distanceTo(splashAt) < p.def.splashRadius) {
              d.hp -= p.def.splashDamage;
              if (d.hp <= 0) ctx.onDestroyed(d, p.owner);
            }
          }
        }
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.list.splice(i, 1);
      }
    }
  }

  clear() {
    for (const p of this.list) {
      this.scene.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.list.length = 0;
  }
}

export function fireWeapon(p: Player, ctx: CombatCtx): boolean {
  const item = p.activeItem;
  if (!item?.weapon) return false;
  if (!p.alive || p.reloadLeft > 0 || p.using || p.fireCooldown > 0) return false;
  const def = item.weapon;
  if (def.ammo !== 'none') {
    if (item.ammo <= 0) {
      p.startReload();
      return false;
    }
  }
  p.fireCooldown = def.interval;
  if (def.ammo !== 'none') item.ammo -= 1;
  p.firing = true;

  const color = def.tracer;
  const origin = p.eye;
  const aim = p.aimDir();
  const right = new THREE.Vector3(-Math.cos(p.yaw), 0, Math.sin(p.yaw));
  const muzzle = origin.clone().addScaledVector(aim, 1.15).addScaledVector(right, 0.32).add(new THREE.Vector3(0, -0.16, 0));

  if (def.kind === 'projectile') {
    ctx.projectiles.spawn(p, def, item.rarity, muzzle, aim);
    ctx.fx.muzzle(muzzle, color);
    audio.shoot(def.id);
    if (item.ammo <= 0) p.startReload();
    return true;
  }

  if (def.kind === 'melee') {
    audio.shoot('melee');
    ctx.fx.pulse(p.pos.clone(), color, 0.6);
    const forward = p.forward();
    let hitAny = false;
    for (const target of ctx.players) {
      if (target === p || !target.alive) continue;
      const to = new THREE.Vector3(target.pos.x, target.pos.y + 1, target.pos.z).sub(origin);
      const dist = to.length();
      if (dist > def.range + 0.6) continue;
      to.normalize();
      if (to.dot(forward) < 0.55) continue;
      const dmg = def.damage * RARITY_MULT[item.rarity];
      ctx.onDamage(target, dmg, p, false, def.name);
      const kb = forward.clone().multiplyScalar(def.knockback);
      target.vel.add(kb);
      hitAny = true;
    }
    // Smash props
    for (const d of ctx.world.destructibles) {
      if (!d.alive) continue;
      const to = d.pos.clone().sub(origin);
      if (to.length() > def.range + 1.2) continue;
      to.y = 0;
      to.normalize();
      if (to.dot(forward) < 0.5) continue;
      d.hp -= def.damage * 1.6;
      ctx.fx.spark(d.pos.clone(), '#ffd166', 0.5);
      hitAny = true;
      if (d.hp <= 0) ctx.onDestroyed(d, p);
    }
    if (hitAny) audio.hit();
    return true;
  }

  // Hitscan
  const pellets = Math.max(1, def.pellets);
  let anyHit = false;
  for (let i = 0; i < pellets; i++) {
    const dir = aim.clone();
    const spread = def.spread * (p.aiming ? 0.62 : 1) * (p.grounded ? 1 : 1.5);
    dir.x += (Math.random() - 0.5) * spread * 2;
    dir.y += (Math.random() - 0.5) * spread * 2;
    dir.z += (Math.random() - 0.5) * spread * 2;
    dir.normalize();
    const worldDist = ctx.world.raycast(origin, dir, def.range);
    let bestDist = worldDist;
    let bestPlayer: Player | null = null;
    let bestHead = false;
    for (const target of ctx.players) {
      if (target === p || !target.alive) continue;
      const head = raySphere(origin, dir, target.pos.x, target.pos.y + 1.62, target.pos.z, 0.34);
      const body = raySphere(origin, dir, target.pos.x, target.pos.y + 1.05, target.pos.z, 0.52);
      const legs = raySphere(origin, dir, target.pos.x, target.pos.y + 0.45, target.pos.z, 0.4);
      let t: number | null = null;
      let isHead = false;
      if (head !== null && head < bestDist) {
        t = head;
        isHead = true;
      } else if (body !== null && body < bestDist) t = body;
      else if (legs !== null && legs < bestDist) t = legs;
      if (t !== null && t < bestDist) {
        bestDist = t;
        bestPlayer = target;
        bestHead = isHead;
      }
    }
    const end = origin.clone().addScaledVector(dir, Math.min(bestDist, def.range));
    if (i < 4) ctx.fx.tracer(muzzle, end, color);
    if (bestPlayer) {
      const falloff = def.kind === 'hitscan' && def.range > 0 ? Math.max(0.35, 1 - bestDist / (def.range * 1.6)) : 1;
      const dmg = def.damage * RARITY_MULT[item.rarity] * (bestHead ? def.headMult : 1) * falloff;
      ctx.onDamage(bestPlayer, dmg, p, bestHead, def.name);
      ctx.fx.spark(end, bestHead ? '#ffd166' : def.glow, bestHead ? 0.8 : 0.5);
      anyHit = true;
    } else if (bestDist < def.range) {
      ctx.fx.spark(end, '#ffffff', 0.35);
    }
  }
  ctx.fx.muzzle(muzzle, color);
  if (anyHit) audio.hit();
  else audio.shoot(def.id);
  if (item.ammo <= 0) p.startReload();
  return true;
}

function raySphere(origin: THREE.Vector3, dir: THREE.Vector3, cx: number, cy: number, cz: number, radius: number): number | null {
  const ox = origin.x - cx;
  const oy = origin.y - cy;
  const oz = origin.z - cz;
  const b = ox * dir.x + oy * dir.y + oz * dir.z;
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t1 = -b - sq;
  const t2 = -b + sq;
  if (t1 > 0) return t1;
  if (t2 > 0) return t2;
  return null;
}

/** Bullet damage falloff helper shared with UI previews. */
export function displayDamage(def: WeaponDef, rarity: Rarity): number {
  return Math.round(def.damage * RARITY_MULT[rarity] * (def.pellets > 1 ? def.pellets * 0.55 : 1));
}

export function itemColor(item: LootItem): string {
  return item.weapon ? item.weapon.glow : item.consumable?.glow ?? '#ffffff';
}
