import * as THREE from 'three';

interface Effect {
  obj: THREE.Object3D;
  life: number;
  maxLife: number;
  kind: 'tracer' | 'spark' | 'explosion' | 'ring';
  vel?: THREE.Vector3;
  update?: (obj: THREE.Object3D, t: number) => void;
}

/** Short-lived visual effects: tracers, impacts, explosions, pickup rings. */
export class Fx {
  private scene: THREE.Scene;
  private effects: Effect[] = [];
  /** 0–1 from the quality preset: scales particles and dynamic lights. */
  private effectScale = 1;
  private tracerGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 5, 1, true);
  private sparkGeo = new THREE.IcosahedronGeometry(0.3, 0);
  private ringGeo = new THREE.RingGeometry(0.4, 0.55, 24);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  setQuality(effectScale: number) {
    this.effectScale = effectScale;
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3, color: string) {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.tracerGeo, mat);
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = dir.length();
    if (len < 0.05) return;
    mesh.position.copy(from).addScaledVector(dir, 0.5);
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    this.scene.add(mesh);
    this.effects.push({
      obj: mesh,
      life: 0.09,
      maxLife: 0.09,
      kind: 'tracer',
      update: (o, t) => {
        (o as THREE.Mesh).material && (((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.95 * (1 - t));
      },
    });
  }

  spark(pos: THREE.Vector3, color: string, scale = 1) {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.sparkGeo, mat);
    mesh.position.copy(pos);
    mesh.scale.setScalar(scale);
    this.scene.add(mesh);
    this.effects.push({
      obj: mesh,
      life: 0.28,
      maxLife: 0.28,
      kind: 'spark',
      update: (o, t) => {
        o.scale.setScalar(scale * (1 + t * 2.6));
        ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 1 - t;
      },
    });
  }

  explosion(pos: THREE.Vector3, color: string, radius: number) {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), mat);
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.effects.push({
      obj: mesh,
      life: 0.45,
      maxLife: 0.45,
      kind: 'explosion',
      update: (o, t) => {
        o.scale.setScalar(radius * (0.25 + t * 0.95));
        ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - t);
      },
    });
    if (this.effectScale >= 0.5) {
      const light = new THREE.PointLight(new THREE.Color(color), 60, radius * 5);
      light.position.copy(pos);
      this.scene.add(light);
      this.effects.push({
        obj: light,
        life: 0.3,
        maxLife: 0.3,
        kind: 'spark',
        update: (o, t) => {
          (o as THREE.PointLight).intensity = 60 * (1 - t);
        },
      });
    }
    const sparks = Math.max(1, Math.round(6 * this.effectScale));
    for (let i = 0; i < sparks; i++) {
      this.spark(
        pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * radius, (Math.random() - 0.5) * radius, (Math.random() - 0.5) * radius)),
        color,
        radius * 0.16,
      );
    }
  }

  /** Expanding ring used for pickups and loot beams. */
  pulse(pos: THREE.Vector3, color: string, size = 1) {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.effects.push({
      obj: mesh,
      life: 0.5,
      maxLife: 0.5,
      kind: 'ring',
      update: (o, t) => {
        o.scale.setScalar(size * (1 + t * 3));
        ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - t);
      },
    });
  }

  muzzle(pos: THREE.Vector3, color: string) {
    // Dynamic lights force extra shader work; skip them on the low preset.
    if (this.effectScale < 0.5) return;
    const light = new THREE.PointLight(new THREE.Color(color), 18, 12);
    light.position.copy(pos);
    this.scene.add(light);
    this.effects.push({
      obj: light,
      life: 0.07,
      maxLife: 0.07,
      kind: 'spark',
      update: (o, t) => {
        (o as THREE.PointLight).intensity = 18 * (1 - t);
      },
    });
  }

  update(dt: number) {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.life -= dt;
      const t = 1 - e.life / e.maxLife;
      e.update?.(e.obj, t);
      if (e.life <= 0) {
        this.scene.remove(e.obj);
        const mesh = e.obj as THREE.Mesh;
        if (mesh.geometry && mesh.userData.disposeGeo) {
          mesh.geometry.dispose();
        }
        this.effects.splice(i, 1);
      }
    }
  }

  clear() {
    for (const e of this.effects) this.scene.remove(e.obj);
    this.effects.length = 0;
  }
}
