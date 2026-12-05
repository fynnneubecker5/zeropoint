import * as THREE from 'three';
import { Character, buildWeaponMesh } from './character';
import { WEAPONS, SKINS, type SkinDef } from './config';
import type { Engine } from './engine';

/** The rotating character showcase behind the main menu. */
export class LobbyScene {
  readonly character: Character;
  private group = new THREE.Group();
  private rings: THREE.Mesh[] = [];
  private time = 0;
  private baseY = 0;

  constructor(engine: Engine) {
    const scene = engine.menuScene;

    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(1.5, 1.72, 0.26, 48),
      new THREE.MeshStandardMaterial({ color: new THREE.Color('#141c34'), metalness: 0.5, roughness: 0.35 }),
    );
    floor.position.y = -0.13;
    floor.receiveShadow = true;
    this.group.add(floor);

    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#22e8ff') });
    const ring2Mat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2fb8') });
    for (let i = 0; i < 3; i++) {
      const r = new THREE.Mesh(new THREE.TorusGeometry(1.62 + i * 0.19, 0.022, 6, 84), i % 2 ? ring2Mat : ringMat);
      r.rotation.x = Math.PI / 2;
      r.position.y = -0.03 + i * 0.02;
      this.rings.push(r);
      this.group.add(r);
    }

    // Floating neon shards for depth.
    const shardGeo = new THREE.BoxGeometry(0.35, 0.35, 0.35);
    const shardMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#7ef9ff'), transparent: true, opacity: 0.7 });
    for (let i = 0; i < 16; i++) {
      const shard = new THREE.Mesh(shardGeo, shardMat);
      const a = (i / 16) * Math.PI * 2;
      const r = 2.6 + (i % 4) * 0.55;
      shard.position.set(Math.cos(a) * r, 0.5 + (i % 6) * 0.62, Math.sin(a) * r);
      shard.scale.setScalar(0.5 + (i % 3) * 0.18);
      this.group.add(shard);
    }

    this.character = new Character(SKINS[0], false);
    this.character.setWeapon(buildWeaponMesh(WEAPONS.pulse, 'legendary'));
    this.group.add(this.character.group);
    scene.add(this.group);

    this.setSkin(SKINS[0]);
  }

  setSkin(skin: SkinDef) {
    this.character.setSkin(skin);
    this.character.setWeapon(buildWeaponMesh(WEAPONS.pulse, skin.rarity));
  }

  update(dt: number) {
    this.time += dt;
    this.character.group.rotation.y = Math.sin(this.time * 0.28) * 0.85 + 0.15;
    this.baseY = Math.sin(this.time * 1.1) * 0.035;
    this.character.group.position.y = this.baseY;
    this.character.update(dt, {
      speed: 0,
      grounded: true,
      gliding: false,
      sliding: false,
      aiming: false,
      firing: false,
      vy: 0,
      hitFlash: 0,
    });
    this.rings.forEach((r, i) => {
      r.rotation.z += dt * (0.12 + i * 0.06);
      const s = 1 + Math.sin(this.time * 1.4 + i) * 0.02;
      r.scale.set(s, s, s);
    });
  }
}
