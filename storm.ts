import * as THREE from 'three';
import { GAME, STORM_PHASES, type StormPhase } from './config';
import { Rng, clamp, lerp } from './rng';

/**
 * Shrinking storm: a wall of neon energy that pushes the safe zone inward.
 * Visuals are a cylinder shell + top ring; gameplay is just center/radius.
 */
export class Storm {
  phase = 0;
  center = new THREE.Vector2(0, 0);
  radius = GAME.stormStartRadius;
  private targetCenter = new THREE.Vector2(0, 0);
  private startCenter = new THREE.Vector2(0, 0);
  private startRadius = GAME.stormStartRadius;
  timer = 0;
  private shrinking = false;
  private group = new THREE.Group();
  private wall: THREE.Mesh;
  private ring: THREE.Mesh;
  private rng: Rng;
  active = false;
  finished = false;
  onPhase?: (phase: number) => void;

  constructor(scene: THREE.Scene, seed: number) {
    this.rng = new Rng(seed + 77);
    const geo = new THREE.CylinderGeometry(1, 1, 260, 64, 1, true);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#b45cff'),
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.wall = new THREE.Mesh(geo, mat);
    this.wall.position.y = 110;
    this.wall.visible = false;

    const ringGeo = new THREE.TorusGeometry(1, 0.02, 6, 96);
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ff2fb8'),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.ring = new THREE.Mesh(ringGeo, ringMat);
    this.ring.rotation.x = Math.PI / 2;
    this.ring.position.y = 240;
    this.ring.visible = false;

    this.group.add(this.wall, this.ring);
    scene.add(this.group);
  }

  get currentPhase(): StormPhase | null {
    return STORM_PHASES[this.phase] ?? null;
  }

  /** Seconds until the next shrink begins (or until the current shrink ends). */
  get timeLeft(): number {
    return Math.max(0, this.timer);
  }

  get damage(): number {
    if (this.phase === 0 && !this.shrinking) return 0;
    return STORM_PHASES[Math.max(0, Math.min(this.phase, STORM_PHASES.length - 1))].damage;
  }

  begin(center: THREE.Vector2 = new THREE.Vector2(0, 0)) {
    this.phase = 0;
    this.center.copy(center);
    this.radius = GAME.stormStartRadius;
    this.startRadius = GAME.stormStartRadius;
    this.startCenter.copy(center);
    this.targetCenter.copy(center);
    this.timer = STORM_PHASES[0].wait;
    this.shrinking = false;
    this.active = true;
    this.finished = false;
    this.group.visible = true;
    this.wall.visible = true;
    this.ring.visible = true;
    this.applyTransform();
  }

  update(dt: number, onDamagePlayer?: (dps: number) => void) {
    if (!this.active) return;
    const phase = STORM_PHASES[this.phase];
    if (!phase) {
      this.finished = true;
      this.active = false;
      this.group.visible = false;
      return;
    }
    this.timer -= dt;
    if (!this.shrinking && this.timer <= 0) {
      this.shrinking = true;
      this.timer = phase.shrink;
      this.startRadius = this.radius;
      this.startCenter.copy(this.center);
      // Next circle is fully inside the current one.
      const maxOffset = Math.max(0, this.radius - phase.radius);
      const angle = this.rng.range(0, Math.PI * 2);
      const dist = this.rng.range(0, maxOffset * 0.72);
      this.targetCenter.set(this.center.x + Math.cos(angle) * dist, this.center.y + Math.sin(angle) * dist);
      this.onPhase?.(this.phase);
    } else if (this.shrinking) {
      const t = clamp(1 - this.timer / Math.max(0.001, phase.shrink), 0, 1);
      this.radius = lerp(this.startRadius, phase.radius, t);
      this.center.set(lerp(this.startCenter.x, this.targetCenter.x, t), lerp(this.startCenter.y, this.targetCenter.y, t));
      if (this.timer <= 0) {
        this.shrinking = false;
        this.radius = phase.radius;
        this.center.copy(this.targetCenter);
        this.phase += 1;
        const next = STORM_PHASES[this.phase];
        this.timer = next ? next.wait : 9999;
        if (!next) this.finished = true;
      }
    }
    this.applyTransform();
    if (onDamagePlayer) {
      // Damage is applied by the match to any player outside the circle.
      onDamagePlayer(this.damage);
    }
  }

  private applyTransform() {
    const r = Math.max(0.5, this.radius);
    this.wall.scale.set(r, 1, r);
    this.wall.position.set(this.center.x, 110, this.center.y);
    this.ring.scale.set(r, r, r);
    this.ring.position.set(this.center.x, 238, this.center.y);
  }

  isOutside(x: number, z: number): boolean {
    const dx = x - this.center.x;
    const dz = z - this.center.y;
    return dx * dx + dz * dz > this.radius * this.radius;
  }

  distanceOutside(x: number, z: number): number {
    return Math.max(0, Math.hypot(x - this.center.x, z - this.center.y) - this.radius);
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.group);
  }
}
