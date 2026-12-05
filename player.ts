import * as THREE from 'three';
import { Character, buildGliderMesh, buildWeaponMesh } from './character';
import { GAME, SKINS, WEAPONS, type AmmoType, type SkinDef } from './config';
import type { QualityPreset } from './quality';
import type { LootItem, MoveInput } from './types';
import type { World } from './world';

const AMMO_START: Record<AmmoType, number> = { light: 0, shells: 0, heavy: 0, rockets: 0, none: 0 };

export class Player {
  readonly id: string;
  name: string;
  skin: SkinDef;
  readonly isLocal: boolean;
  readonly isBot: boolean;
  /** True for another human's avatar driven by network snapshots. */
  isRemote = false;

  character: Character;
  pos = new THREE.Vector3(0, 40, 0);
  vel = new THREE.Vector3();
  yaw = 0;
  pitch = 0;

  health = 100;
  maxHealth = 100;
  shield = 0;
  maxShield = 100;
  alive = true;
  grounded = false;
  gliding = false;
  sliding = false;
  slideTime = 0;
  aiming = false;
  firing = false;

  kills = 0;
  damageDealt = 0;
  placement = 0;
  team = 0;
  lastAttackerId: string | null = null;

  slots: (LootItem | null)[] = [null, null, null, null, null];
  active = 4; // pickaxe slot
  materials = 0;
  ammo: Record<AmmoType, number> = { ...AMMO_START };

  fireCooldown = 0;
  reloadLeft = 0;
  using: { slot: number; time: number; total: number } | null = null;
  hitFlash = 0;
  interactHint = '';
  buildMode: 'none' | 'wall' | 'ramp' = 'none';

  private glider: THREE.Object3D | null = null;
  private shieldBubble: THREE.Mesh;
  private weaponMeshes = new Map<number, THREE.Object3D>();
  private nameplate: THREE.Sprite | null = null;
  private lastSafe = new THREE.Vector3();
  private stepSound = 0;
  private jumpHeld = false;
  private groundTime = 0;
  bodyYaw = 0;
  private netSpeed = 0;

  constructor(id: string, name: string, skinId: string, isLocal: boolean, isBot = false) {
    this.id = id;
    this.name = name;
    this.isLocal = isLocal;
    this.isBot = isBot;
    this.skin = SKINS.find((s) => s.id === skinId) ?? SKINS[0];
    this.character = new Character(this.skin, isLocal);

    this.shieldBubble = new THREE.Mesh(
      new THREE.SphereGeometry(1.15, 16, 12),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#54d6ff'),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    this.shieldBubble.position.y = 0.95;
    this.character.group.add(this.shieldBubble);

    if (!isLocal) this.createNameplate();
    // Everyone starts with the harvest tool.
    this.slots[4] = {
      uid: -1,
      kind: 'weapon',
      weapon: WEAPONS.pickaxe,
      rarity: 'common',
      ammo: 1,
      label: 'Neon Harvest Tool',
    };
    this.equip(4);
  }

  private createNameplate() {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'rgba(9,14,28,0.75)';
    ctx.roundRect?.(0, 0, 256, 64, 12);
    ctx.fill();
    ctx.font = 'bold 30px Inter, system-ui, sans-serif';
    ctx.fillStyle = this.isBot ? '#ffd166' : '#7ef9ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.name.slice(0, 14), 128, 34);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    sprite.scale.set(2.6, 0.65, 1);
    sprite.position.y = 2.45;
    this.nameplate = sprite;
    this.character.group.add(sprite);
  }

  get eye(): THREE.Vector3 {
    return new THREE.Vector3(this.pos.x, this.pos.y + GAME.eyeHeight, this.pos.z);
  }

  get activeItem(): LootItem | null {
    return this.slots[this.active];
  }

  get weapon() {
    return this.slots[this.active]?.weapon ?? null;
  }

  forward(): THREE.Vector3 {
    return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  /** Full 3D aim direction including pitch. */
  aimDir(): THREE.Vector3 {
    const cp = Math.cos(this.pitch);
    return new THREE.Vector3(Math.sin(this.yaw) * cp, -Math.sin(this.pitch), Math.cos(this.yaw) * cp).normalize();
  }

  spawn(pos: THREE.Vector3, keepLoadout = false) {
    this.pos.copy(pos);
    this.vel.set(0, 0, 0);
    this.health = this.maxHealth;
    this.shield = 0;
    this.alive = true;
    this.gliding = false;
    this.sliding = false;
    this.grounded = false;
    this.character.group.rotation.set(0, 0, 0);
    this.character.group.visible = true;
    this.lastSafe.copy(pos);
    if (!keepLoadout) {
      this.slots[0] = this.slots[1] = this.slots[2] = this.slots[3] = null;
      this.ammo = { ...AMMO_START };
      this.equip(4);
    }
    this.syncTransform();
  }

  equip(index: number) {
    if (index < 0 || index >= this.slots.length) return;
    if (!this.slots[index]) return;
    this.active = index;
    this.reloadLeft = 0;
    this.using = null;
    const item = this.slots[index]!;
    if (item.weapon) {
      let mesh = this.weaponMeshes.get(item.uid);
      if (!mesh) {
        mesh = buildWeaponMesh(item.weapon, item.rarity);
        this.weaponMeshes.set(item.uid, mesh);
      }
      this.character.setWeapon(mesh);
    } else {
      this.character.setWeapon(null);
    }
  }

  give(item: LootItem): boolean {
    if (item.kind === 'weapon') {
      const empty = this.slots.findIndex((s, i) => i < 4 && !s);
      const target = empty >= 0 ? empty : this.active < 4 ? this.active : 0;
      const previous = this.slots[target];
      if (previous) this.weaponMeshes.delete(previous.uid);
      this.slots[target] = item;
      this.ammo[item.weapon?.ammo ?? 'none'] += item.weapon?.ammo === 'none' ? 0 : (item.weapon?.mag ?? 0) * 2;
      this.equip(target);
      return true;
    }
    // consumables stack into any slot
    const stackIdx = this.slots.findIndex((s, i) => i < 4 && s?.consumable?.id === item.consumable?.id);
    if (stackIdx >= 0) {
      this.slots[stackIdx]!.ammo += 1;
      return true;
    }
    const empty = this.slots.findIndex((s, i) => i < 4 && !s);
    if (empty < 0) return false;
    this.slots[empty] = item;
    if (this.active === 4) this.equip(empty);
    return true;
  }

  dropActive(): LootItem | null {
    if (this.active >= 4) return null;
    const item = this.slots[this.active];
    if (!item) return null;
    this.slots[this.active] = null;
    this.weaponMeshes.delete(item.uid);
    this.equip(4);
    return item;
  }

  reserveFor(type: AmmoType): number {
    return this.ammo[type] ?? 0;
  }

  startReload() {
    const item = this.activeItem;
    if (!item?.weapon) return;
    const w = item.weapon;
    if (w.ammo === 'none' || w.reload <= 0) return;
    if (item.ammo >= w.mag) return;
    if (this.reserveFor(w.ammo) <= 0) return;
    if (this.reloadLeft > 0) return;
    this.reloadLeft = w.reload;
  }

  finishReload() {
    const item = this.activeItem;
    if (!item?.weapon) return;
    const w = item.weapon;
    const need = w.mag - item.ammo;
    const have = this.reserveFor(w.ammo);
    const take = Math.min(need, have);
    item.ammo += take;
    this.ammo[w.ammo] = have - take;
    this.reloadLeft = 0;
  }

  startUse(slotIndex: number): boolean {
    const item = this.slots[slotIndex];
    if (!item?.consumable) return false;
    if (item.ammo <= 0) return false;
    const c = item.consumable;
    if (c.effect === 'shield' && this.shield >= this.maxShield) return false;
    if (c.effect === 'heal' && this.health >= this.maxHealth) return false;
    if (c.time <= 0) {
      this.applyConsumable(c.id);
      this.consumeSlot(slotIndex);
      return true;
    }
    this.using = { slot: slotIndex, time: c.time, total: c.time };
    return true;
  }

  private applyConsumable(id: string) {
    const c = this.slots.find((s) => s?.consumable?.id === id)?.consumable;
    if (!c) return;
    if (c.effect === 'shield') this.shield = Math.min(this.maxShield, this.shield + c.amount);
    else if (c.effect === 'heal') this.health = Math.min(this.maxHealth, this.health + c.amount);
    else if (c.effect === 'glide') {
      this.gliding = true;
      this.vel.y = Math.max(this.vel.y, 0);
    }
  }

  private consumeSlot(slotIndex: number) {
    const item = this.slots[slotIndex];
    if (!item) return;
    item.ammo -= 1;
    if (item.ammo <= 0) {
      this.slots[slotIndex] = null;
      if (this.active === slotIndex) this.equip(4);
    }
  }

  useDash() {
    const dir = this.forward();
    this.vel.x += dir.x * 16;
    this.vel.z += dir.z * 16;
    this.vel.y = Math.max(this.vel.y, 4.5);
  }

  heal(amount: number) {
    this.health = Math.min(this.maxHealth, this.health + amount);
  }

  addShield(amount: number) {
    this.shield = Math.min(this.maxShield, this.shield + amount);
  }

  applyDamage(amount: number): number {
    if (!this.alive) return 0;
    let left = amount;
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, left);
      this.shield -= absorbed;
      left -= absorbed;
    }
    if (left > 0) this.health -= left;
    this.hitFlash = 1;
    if (this.health <= 0) {
      this.health = 0;
      this.alive = false;
      this.using = null;
      this.gliding = false;
      this.sliding = false;
      this.character.group.rotation.z = Math.PI / 2;
      if (this.glider) this.glider.visible = false;
    }
    return amount;
  }

  /** Movement + animation tick. `input` is ignored for dead players. */
  update(dt: number, input: MoveInput, world: World) {
    this.hitFlash = Math.max(0, this.hitFlash - dt * 3);
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    if (this.reloadLeft > 0) {
      this.reloadLeft -= dt;
      if (this.reloadLeft <= 0) this.finishReload();
    }
    if (this.using) {
      this.using.time -= dt;
      if (this.using.time <= 0) {
        const slot = this.using.slot;
        const item = this.slots[slot];
        this.using = null;
        if (item?.consumable) {
          this.applyConsumable(item.consumable.id);
          this.consumeSlot(slot);
        }
      }
    }
    if (!this.alive) {
      this.updateVisual(dt);
      return;
    }

    this.aiming = input.aim;

    const fwd = this.forward();
    // Screen-right for a forward of (sin yaw, 0, cos yaw): cross(forward, up).
    const right = new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    const wish = new THREE.Vector3();
    wish.addScaledVector(fwd, input.forward);
    wish.addScaledVector(right, input.strafe);
    if (wish.lengthSq() > 1) wish.normalize();

    const usingItem = this.using !== null;
    const inWater = this.pos.y < 0.6 && world.heightAt(this.pos.x, this.pos.z) < 0.4;

    if (input.jumpPressed && this.grounded && !usingItem) {
      this.vel.y = GAME.jumpSpeed;
      this.grounded = false;
    }
    this.jumpHeld = input.jump;

    // Glide: hold jump while falling and not already sliding.
    if (!this.grounded && input.jump && this.vel.y < -2.5 && !this.gliding) {
      this.gliding = true;
    }
    // Auto-deploy the glider when close to the ground during a drop.
    if (!this.grounded && this.vel.y < -9 && !this.gliding) {
      const gy = world.groundAt(this.pos.x, this.pos.z, this.pos.y);
      if (this.pos.y - gy < 44) this.gliding = true;
    }
    if (this.grounded) this.gliding = false;

    // Slide
    if (input.slidePressed && this.grounded && !this.sliding && !usingItem && wish.lengthSq() > 0.1) {
      this.sliding = true;
      this.slideTime = 0.85;
      const dir = wish.lengthSq() > 0.01 ? wish.clone().normalize() : fwd;
      const speed = Math.max(selfSpeed(this.vel), GAME.slideSpeed);
      this.vel.x = dir.x * speed;
      this.vel.z = dir.z * speed;
    }
    if (this.sliding) {
      this.slideTime -= dt;
      if (this.slideTime <= 0 || !this.grounded) this.sliding = false;
    }

    // Mantle
    if (input.jumpPressed && !this.grounded && this.vel.y < 3 && !this.gliding) {
      const top = world.mantleTarget(this.pos, fwd, GAME.playerRadius, GAME.playerHeight);
      if (top !== null) {
        this.pos.y = top + 0.06;
        this.vel.set(fwd.x * 3.5, 1.6, fwd.z * 3.5);
        this.grounded = true;
      }
    }

    let targetSpeed: number;
    if (this.sliding) {
      targetSpeed = GAME.slideSpeed * (0.45 + 0.55 * Math.max(0, this.slideTime / 0.85));
    } else if (this.gliding) {
      targetSpeed = GAME.glideSpeed;
    } else if (usingItem) {
      targetSpeed = GAME.walkSpeed * 0.5;
    } else if (input.sprint && input.forward > 0.1) {
      targetSpeed = GAME.sprintSpeed;
    } else {
      targetSpeed = GAME.walkSpeed;
    }
    if (inWater) targetSpeed *= 0.55;
    if (this.aiming) targetSpeed *= 0.82;

    const target = wish.clone().multiplyScalar(targetSpeed);
    const accel = this.grounded ? (this.sliding ? 4 : 48) : this.gliding ? 12 : 16;
    const blend = Math.min(1, accel * dt);
    this.vel.x += (target.x - this.vel.x) * blend;
    this.vel.z += (target.z - this.vel.z) * blend;

    // Gravity
    if (this.gliding) {
      this.vel.y += -GAME.gravity * 0.35 * dt;
      if (this.vel.y < GAME.glideFall) this.vel.y = GAME.glideFall;
    } else if (this.sliding && this.grounded) {
      this.vel.y = -1;
    } else {
      this.vel.y -= GAME.gravity * dt;
      if (this.vel.y < -60) this.vel.y = -60;
    }

    // Integrate with substeps so fast falls do not tunnel through roofs.
    const steps = Math.max(1, Math.ceil(dt / 0.016));
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) {
      const prevY = this.pos.y;
      this.pos.x += this.vel.x * sdt;
      this.pos.z += this.vel.z * sdt;
      this.pos.y += this.vel.y * sdt;
      world.collide(this.pos, GAME.playerRadius, GAME.playerHeight);
      const stepUp = this.grounded ? 0.72 : 0.28;
      // Use the highest point crossed this step so fast falls cannot tunnel
      // through thin roofs.
      const groundY = world.groundAt(this.pos.x, this.pos.z, Math.max(prevY, this.pos.y) + stepUp);
      if (this.pos.y <= groundY + 0.02) {
        if (this.vel.y < -18) this.hitFlash = Math.min(1, this.hitFlash + 0.35);
        this.pos.y = groundY;
        this.vel.y = 0;
        this.grounded = true;
        this.gliding = false;
      } else if (this.pos.y > groundY + 0.06) {
        this.grounded = false;
      }
    }

    if (this.grounded) {
      this.groundTime += dt;
      if (this.groundTime > 0.3) this.lastSafe.copy(this.pos);
      // Footstep feel: small camera-relevant bob handled by character anim.
      this.stepSound += dt;
    } else {
      this.groundTime = 0;
    }

    if (world.heightAt(this.pos.x, this.pos.z) < -0.2 && this.pos.y < 0.1) {
      // Wading in the shallows slows you down; deep water is a soft wall.
      this.vel.x *= 0.96;
      this.vel.z *= 0.96;
    }

    this.syncTransform();
    this.updateVisual(dt);
  }

  private syncTransform() {
    const speed = Math.hypot(this.vel.x, this.vel.z);
    if (speed > 1.1 && !this.aiming) {
      this.bodyYaw = Math.atan2(this.vel.x, this.vel.z);
    } else {
      this.bodyYaw = this.yaw;
    }
    // Smooth the turn so the model does not snap when reversing.
    const cur = this.character.group.rotation.y;
    let diff = ((this.bodyYaw - cur + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    this.character.group.rotation.y = cur + diff * 0.35;
    this.character.group.position.copy(this.pos);
  }

  /** Apply a snapshot from the network without running local physics. */
  applyRemoteState(s: { x: number; y: number; z: number; yaw: number; pitch: number; hp: number; sh: number; gl: 1 | 0 }, dt: number) {
    const dx = s.x - this.pos.x;
    const dy = s.y - this.pos.y;
    const dz = s.z - this.pos.z;
    this.netSpeed = Math.hypot(dx, dz) / Math.max(dt, 0.001);
    this.pos.set(s.x, s.y, s.z);
    this.vel.set(dx / Math.max(dt, 0.001), 0, dz / Math.max(dt, 0.001));
    this.yaw = s.yaw;
    this.pitch = s.pitch;
    this.health = s.hp;
    this.shield = s.sh;
    this.gliding = s.gl === 1;
    this.grounded = Math.abs(dy) < 0.05;
    const wasAlive = this.alive;
    if (this.health > 0) this.alive = true;
    if (wasAlive && !this.alive) this.character.group.rotation.z = Math.PI / 2;
    this.character.group.position.copy(this.pos);
    this.character.group.rotation.y = s.yaw;
    this.updateRemoteVisual(dt);
  }

  private updateRemoteVisual(dt: number) {
    if (this.gliding) {
      if (!this.glider) {
        this.glider = buildGliderMesh(this.skin.trim);
        this.character.group.add(this.glider);
      }
      this.glider.visible = true;
    } else if (this.glider) {
      this.glider.visible = false;
    }
    this.character.update(dt, {
      speed: this.netSpeed,
      grounded: this.grounded,
      gliding: this.gliding,
      sliding: false,
      aiming: false,
      firing: false,
      vy: dy0(this.vel.y, this.netSpeed),
      hitFlash: this.hitFlash,
    });
  }

  /** Marks the player as gone (leaving the match or disconnecting). */
  kill() {
    this.alive = false;
    this.health = 0;
  }

  private updateVisual(dt: number) {
    const speed = Math.hypot(this.vel.x, this.vel.z);
    if (this.gliding) {
      if (!this.glider) {
        this.glider = buildGliderMesh(this.skin.trim);
        this.character.group.add(this.glider);
      }
      this.glider.visible = true;
    } else if (this.glider) {
      this.glider.visible = false;
    }
    this.character.update(dt, {
      speed,
      grounded: this.grounded,
      gliding: this.gliding,
      sliding: this.sliding,
      aiming: this.aiming,
      firing: this.firing,
      vy: this.vel.y,
      hitFlash: this.hitFlash,
    });
    const mat = this.shieldBubble.material as THREE.MeshBasicMaterial;
    const target = this.alive ? Math.min(0.36, (this.shield / this.maxShield) * 0.36) : 0;
    mat.opacity += (target - mat.opacity) * Math.min(1, dt * 8);
    this.shieldBubble.visible = mat.opacity > 0.01;
    if (this.nameplate) this.nameplate.visible = this.alive && this.pos.distanceToSquared(new THREE.Vector3()) > 0;
    this.firing = false;
  }

  /** Distance-cull bots so 49 characters stay cheap to render. */
  updateVisibility(cameraPos: THREE.Vector3, q?: QualityPreset, culled = false) {
    if (this.isLocal) return;
    const d2 = this.pos.distanceToSquared(cameraPos);
    const drawDist = q ? q.characterDraw : 145;
    const detailDist = q ? q.characterDetail : 30;
    const visible = this.alive && !culled && d2 < drawDist * drawDist;
    this.character.group.visible = visible;
    if (visible) this.character.setLOD(detailDist > 0 && d2 < detailDist * detailDist);
    if (this.nameplate) this.nameplate.visible = visible && d2 < 55 * 55;
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.character.group);
    for (const m of this.weaponMeshes.values()) m.removeFromParent();
  }
}

function selfSpeed(v: THREE.Vector3): number {
  return Math.hypot(v.x, v.z);
}

function dy0(_vy: number, _speed: number): number {
  return 0;
}
