import type * as THREE from 'three';
import type { Rarity, WeaponDef, ConsumableDef } from './config';

export interface LootItem {
  uid: number;
  kind: 'weapon' | 'consumable';
  weapon?: WeaponDef;
  consumable?: ConsumableDef;
  rarity: Rarity;
  ammo: number;
  label: string;
}

export interface MoveInput {
  forward: number;
  strafe: number;
  sprint: boolean;
  jump: boolean;
  jumpPressed: boolean;
  slidePressed: boolean;
  firing: boolean;
  aim: boolean;
}

export const EMPTY_INPUT: MoveInput = {
  forward: 0,
  strafe: 0,
  sprint: false,
  jump: false,
  jumpPressed: false,
  slidePressed: false,
  firing: false,
  aim: false,
};

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export type { THREE, Rarity, WeaponDef, ConsumableDef };
