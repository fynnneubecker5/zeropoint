// ---------------------------------------------------------------------------
// ZEROPOINT — game data. Everything that designers would tune lives here.
// ---------------------------------------------------------------------------

export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';

export const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];

export const RARITY_COLOR: Record<Rarity, string> = {
  common: '#9aa4b2',
  uncommon: '#3ddc84',
  rare: '#3aa0ff',
  epic: '#b45cff',
  legendary: '#ffb020',
  mythic: '#ff3b6b',
};

export const RARITY_MULT: Record<Rarity, number> = {
  common: 1,
  uncommon: 1.06,
  rare: 1.13,
  epic: 1.2,
  legendary: 1.3,
  mythic: 1.42,
};

export const RARITY_WEIGHT: Record<Rarity, number> = {
  common: 42,
  uncommon: 28,
  rare: 17,
  epic: 9,
  legendary: 3.6,
  mythic: 0.4,
};

export type AmmoType = 'light' | 'shells' | 'heavy' | 'rockets' | 'none';

export const AMMO_COLOR: Record<AmmoType, string> = {
  light: '#7ef0ff',
  shells: '#ffd166',
  heavy: '#c9a3ff',
  rockets: '#ff8a5c',
  none: '#ffffff',
};

export type WeaponKind = 'hitscan' | 'projectile' | 'melee';

export interface WeaponDef {
  id: string;
  name: string;
  short: string;
  kind: WeaponKind;
  auto: boolean;
  damage: number;
  headMult: number;
  interval: number;
  mag: number;
  reload: number;
  spread: number;
  pellets: number;
  range: number;
  ammo: AmmoType;
  projectileSpeed: number;
  splashRadius: number;
  splashDamage: number;
  knockback: number;
  tracer: string;
  glow: string;
  icon: string;
}

function weapon(p: Partial<WeaponDef> & { id: string; name: string; short: string }): WeaponDef {
  return {
    kind: 'hitscan',
    auto: true,
    damage: 20,
    headMult: 2,
    interval: 0.15,
    mag: 30,
    reload: 1.9,
    spread: 0.012,
    pellets: 1,
    range: 140,
    ammo: 'light',
    projectileSpeed: 0,
    splashRadius: 0,
    splashDamage: 0,
    knockback: 0,
    tracer: '#7ef0ff',
    glow: '#7ef0ff',
    icon: '⌁',
    ...p,
  };
}

export const WEAPONS: Record<string, WeaponDef> = {
  pulse: weapon({
    id: 'pulse',
    name: 'Pulse Blaster',
    short: 'PULSE',
    damage: 23,
    interval: 0.145,
    mag: 30,
    reload: 2.0,
    range: 150,
    spread: 0.013,
    tracer: '#7ef0ff',
    glow: '#7ef0ff',
    icon: '⌁',
  }),
  arc: weapon({
    id: 'arc',
    name: 'Arc SMG',
    short: 'ARC',
    damage: 14,
    interval: 0.075,
    mag: 36,
    reload: 1.7,
    spread: 0.026,
    range: 90,
    tracer: '#c9a3ff',
    glow: '#c9a3ff',
    icon: '≋',
  }),
  scatter: weapon({
    id: 'scatter',
    name: 'Ion Scattergun',
    short: 'ION',
    auto: false,
    damage: 10,
    headMult: 1.6,
    interval: 0.82,
    mag: 6,
    reload: 2.6,
    spread: 0.075,
    pellets: 9,
    range: 30,
    ammo: 'shells',
    tracer: '#ffd166',
    glow: '#ffd166',
    icon: '⁂',
  }),
  lance: weapon({
    id: 'lance',
    name: 'Photon Lance',
    short: 'LANCE',
    auto: false,
    damage: 92,
    headMult: 2.5,
    interval: 1.45,
    mag: 4,
    reload: 3.0,
    spread: 0.0018,
    range: 320,
    ammo: 'heavy',
    tracer: '#ffffff',
    glow: '#bfe9ff',
    icon: '⌖',
  }),
  nova: weapon({
    id: 'nova',
    name: 'Nova Launcher',
    short: 'NOVA',
    kind: 'projectile',
    auto: false,
    damage: 80,
    headMult: 1,
    interval: 1.1,
    mag: 1,
    reload: 2.4,
    spread: 0.004,
    range: 200,
    ammo: 'rockets',
    projectileSpeed: 52,
    splashRadius: 7,
    splashDamage: 78,
    knockback: 9,
    tracer: '#ff8a5c',
    glow: '#ff8a5c',
    icon: '◎',
  }),
  blade: weapon({
    id: 'blade',
    name: 'Volt Blade',
    short: 'BLADE',
    kind: 'melee',
    auto: true,
    damage: 32,
    headMult: 1.4,
    interval: 0.46,
    mag: 1,
    reload: 0,
    range: 3.6,
    ammo: 'none',
    tracer: '#3ddc84',
    glow: '#8bffb4',
    icon: '⚔',
  }),
  gauntlet: weapon({
    id: 'gauntlet',
    name: 'Shock Gauntlet',
    short: 'GAUNT',
    kind: 'melee',
    auto: true,
    damage: 24,
    headMult: 1.3,
    interval: 0.62,
    mag: 1,
    reload: 0,
    range: 4.4,
    ammo: 'none',
    knockback: 6,
    tracer: '#ff3b6b',
    glow: '#ff8aa6',
    icon: '✊',
  }),
  woodSword: weapon({
    id: 'woodSword',
    name: 'Wooden Sword',
    short: 'WOOD',
    kind: 'melee',
    auto: true,
    damage: 42,
    headMult: 1.2,
    interval: 0.42,
    mag: 1,
    reload: 0,
    range: 4.0,
    ammo: 'none',
    knockback: 4,
    tracer: '#c98a3d',
    glow: '#e0b072',
    icon: '⚔',
  }),
  stoneSword: weapon({
    id: 'stoneSword',
    name: 'Stone Sword',
    short: 'STONE',
    kind: 'melee',
    auto: true,
    damage: 72,
    headMult: 1.2,
    interval: 0.5,
    mag: 1,
    reload: 0,
    range: 4.2,
    ammo: 'none',
    knockback: 6,
    tracer: '#b9c4d4',
    glow: '#dfe8f5',
    icon: '⚔',
  }),
  pickaxe: weapon({
    id: 'pickaxe',
    name: 'Neon Harvest Tool',
    short: 'TOOL',
    kind: 'melee',
    auto: true,
    damage: 18,
    headMult: 1.2,
    interval: 0.52,
    mag: 1,
    reload: 0,
    range: 4.0,
    ammo: 'none',
    tracer: '#8bffb4',
    glow: '#3ddc84',
    icon: '⛏',
  }),
};

export type ConsumableEffect = 'shield' | 'heal' | 'dash' | 'glide';

export interface ConsumableDef {
  id: string;
  name: string;
  short: string;
  effect: ConsumableEffect;
  amount: number;
  time: number;
  icon: string;
  glow: string;
  stack: number;
}

export const CONSUMABLES: Record<string, ConsumableDef> = {
  cell: { id: 'cell', name: 'Shield Cell', short: 'CELL', effect: 'shield', amount: 25, time: 1.7, icon: '▣', glow: '#54d6ff', stack: 6 },
  core: { id: 'core', name: 'Shield Core', short: 'CORE', effect: 'shield', amount: 50, time: 3.2, icon: '◈', glow: '#3aa0ff', stack: 3 },
  mist: { id: 'mist', name: 'Med Mist', short: 'MIST', effect: 'heal', amount: 45, time: 2.6, icon: '✚', glow: '#3ddc84', stack: 4 },
  repair: { id: 'repair', name: 'Repair Kit', short: 'REPAIR', effect: 'heal', amount: 100, time: 5.0, icon: '✚✚', glow: '#8bffb4', stack: 2 },
  dash: { id: 'dash', name: 'Dash Cell', short: 'DASH', effect: 'dash', amount: 1, time: 0, icon: '↯', glow: '#ffd166', stack: 3 },
  chute: { id: 'chute', name: 'Grav Chute', short: 'CHUTE', effect: 'glide', amount: 1, time: 0, icon: '⌇', glow: '#b45cff', stack: 3 },
};

// ---------------------------------------------------------------------------
// Skins — blocky head/hands/feet, human-ish Fortnite proportions.
// Neon Ranger is the flagship legendary outfit.
// ---------------------------------------------------------------------------

export interface SkinDef {
  id: string;
  name: string;
  rarity: Rarity;
  body: string;
  trim: string;
  accent: string;
  visor: string;
  pants: string;
  boots: string;
  level: number; // required player level to unlock (1 = free)
  tagline: string;
}

export const SKINS: SkinDef[] = [
  {
    id: 'neon-ranger',
    name: 'Neon Ranger',
    rarity: 'legendary',
    body: '#1b2145',
    trim: '#22e8ff',
    accent: '#ff2fb8',
    visor: '#7ef9ff',
    pants: '#141a33',
    boots: '#22e8ff',
    level: 1,
    tagline: 'First of the neon wardens. Legendary.',
  },
  {
    id: 'sky-cadet',
    name: 'Sky Cadet',
    rarity: 'common',
    body: '#3d6fd6',
    trim: '#cfe4ff',
    accent: '#ffd166',
    visor: '#bfe9ff',
    pants: '#2b3f66',
    boots: '#1d2b44',
    level: 1,
    tagline: 'Standard issue. Still looks sharp.',
  },
  {
    id: 'green-grit',
    name: 'Valley Grit',
    rarity: 'uncommon',
    body: '#2f6b45',
    trim: '#9dff9a',
    accent: '#c9ff6b',
    visor: '#d8ffcf',
    pants: '#223f2c',
    boots: '#5b4630',
    level: 3,
    tagline: 'Built for the treeline.',
  },
  {
    id: 'sand-runner',
    name: 'Sand Runner',
    rarity: 'uncommon',
    body: '#c98a3d',
    trim: '#ffe0a8',
    accent: '#ff6b3d',
    visor: '#fff0cf',
    pants: '#8a5a25',
    boots: '#4a3016',
    level: 5,
    tagline: 'Fastest boots on the shore.',
  },
  {
    id: 'frost-warden',
    name: 'Frost Warden',
    rarity: 'rare',
    body: '#3b7ea1',
    trim: '#c9f7ff',
    accent: '#7ef9ff',
    visor: '#e6ffff',
    pants: '#274e63',
    boots: '#d7f4ff',
    level: 8,
    tagline: 'Keeps the peaks quiet.',
  },
  {
    id: 'chrome-exec',
    name: 'Chrome Executive',
    rarity: 'rare',
    body: '#2b2f3a',
    trim: '#d9dde8',
    accent: '#ff2fb8',
    visor: '#ffd1f2',
    pants: '#1b1e26',
    boots: '#0f1116',
    level: 12,
    tagline: 'Board meeting at 9. Storm at 10.',
  },
  {
    id: 'void-punk',
    name: 'Void Punk',
    rarity: 'epic',
    body: '#3a1d52',
    trim: '#b45cff',
    accent: '#ff3b6b',
    visor: '#e0b8ff',
    pants: '#25113a',
    boots: '#ff3b6b',
    level: 16,
    tagline: 'Loud, purple, unbothered.',
  },
  {
    id: 'solar-saint',
    name: 'Solar Saint',
    rarity: 'epic',
    body: '#6b3f10',
    trim: '#ffcf5c',
    accent: '#ff9f1c',
    visor: '#fff3cf',
    pants: '#4a2a08',
    boots: '#ffcf5c',
    level: 22,
    tagline: 'Radiates confidence. And heat.',
  },
  {
    id: 'mythic-overlord',
    name: 'Mythic Overlord',
    rarity: 'mythic',
    body: '#12060f',
    trim: '#ff2fb8',
    accent: '#7ef9ff',
    visor: '#ff004d',
    pants: '#0a0308',
    boots: '#7ef9ff',
    level: 30,
    tagline: 'You were not supposed to see this.',
  },
];

// ---------------------------------------------------------------------------
// Map: eight named locations on a ~620 unit island.
// ---------------------------------------------------------------------------

export type PoiKind =
  | 'city'
  | 'towers'
  | 'valley'
  | 'shores'
  | 'desert'
  | 'peaks'
  | 'mall'
  | 'factory';

export interface PoiDef {
  id: string;
  name: string;
  kind: PoiKind;
  x: number;
  z: number;
  radius: number;
  height: number;
  color: string;
  lootDensity: number;
  blurb: string;
}

export const POIS: PoiDef[] = [
  {
    id: 'neon-city',
    name: 'Neon City',
    kind: 'city',
    x: 0,
    z: 0,
    radius: 88,
    height: 3.2,
    color: '#22e8ff',
    lootDensity: 1.35,
    blurb: 'Skyscraper grid, rooftop loot, glowing billboards.',
  },
  {
    id: 'royal-towers',
    name: 'Royal Towers',
    kind: 'towers',
    x: -128,
    z: -104,
    radius: 62,
    height: 6.5,
    color: '#b45cff',
    lootDensity: 1.2,
    blurb: 'Three glass towers with skybridges.',
  },
  {
    id: 'green-valley',
    name: 'Green Valley',
    kind: 'valley',
    x: -172,
    z: 96,
    radius: 74,
    height: 8.5,
    color: '#3ddc84',
    lootDensity: 0.95,
    blurb: 'Forest, cabins and a winding river.',
  },
  {
    id: 'sandy-shores',
    name: 'Sandy Shores',
    kind: 'shores',
    x: 158,
    z: 146,
    radius: 66,
    height: 2.2,
    color: '#ffd166',
    lootDensity: 1.05,
    blurb: 'Beach houses, piers and a lighthouse.',
  },
  {
    id: 'desert-outpost',
    name: 'Desert Outpost',
    kind: 'desert',
    x: 196,
    z: -58,
    radius: 60,
    height: 5.0,
    color: '#ff9f5c',
    lootDensity: 1.1,
    blurb: 'Sand-blasted town with a radio tower.',
  },
  {
    id: 'frozen-peaks',
    name: 'Frozen Peaks',
    kind: 'peaks',
    x: -44,
    z: -214,
    radius: 70,
    height: 26,
    color: '#c9f7ff',
    lootDensity: 1.0,
    blurb: 'Snow ridges, ice caves and a summit vault.',
  },
  {
    id: 'mega-mall',
    name: 'Mega Mall',
    kind: 'mall',
    x: 124,
    z: -172,
    radius: 64,
    height: 4.5,
    color: '#ff2fb8',
    lootDensity: 1.4,
    blurb: 'Three floors of retail, one giant atrium.',
  },
  {
    id: 'abandoned-factory',
    name: 'Abandoned Factory',
    kind: 'factory',
    x: -196,
    z: -8,
    radius: 60,
    height: 4.0,
    color: '#ff6b3d',
    lootDensity: 1.15,
    blurb: 'Smokestacks, catwalks and conveyor loot.',
  },
];

// ---------------------------------------------------------------------------
// Storm, match and movement tuning.
// ---------------------------------------------------------------------------

export interface StormPhase {
  wait: number; // seconds before the circle starts closing
  shrink: number; // seconds the circle takes to close
  radius: number; // radius at the end of the phase
  damage: number; // damage per second outside the safe zone
}

export const STORM_PHASES: StormPhase[] = [
  { wait: 35, shrink: 38, radius: 200, damage: 1 },
  { wait: 26, shrink: 32, radius: 138, damage: 2 },
  { wait: 22, shrink: 26, radius: 92, damage: 4 },
  { wait: 18, shrink: 22, radius: 58, damage: 6 },
  { wait: 15, shrink: 18, radius: 34, damage: 9 },
  { wait: 12, shrink: 16, radius: 18, damage: 12 },
  { wait: 10, shrink: 14, radius: 8, damage: 16 },
];

export const GAME = {
  islandRadius: 306,
  seaLevel: 0,
  worldSize: 640,
  maxPlayers: 50,
  gravity: 25,
  jumpSpeed: 8.4,
  walkSpeed: 5.9,
  sprintSpeed: 9.4,
  slideSpeed: 12.2,
  glideFall: -9.5,
  glideSpeed: 12.5,
  busAltitude: 168,
  busSpeed: 26,
  lobbyTime: 9,
  buildCost: 10,
  buildScore: 2,
  maxMaterials: 500,
  interactRange: 3.4,
  stormStartRadius: 360,
  eyeHeight: 1.62,
  playerRadius: 0.46,
  playerHeight: 1.86,
  respawnAtLobbyY: 12,
};

export const XP = {
  perKill: 55,
  perDamage: 0.12,
  perSurvivalSecond: 0.6,
  perPlacement: 12, // multiplied by (50 - placement)
  win: 320,
  chest: 6,
  levelCurve: (level: number) => Math.round(900 + (level - 1) * 420 + Math.pow(level, 1.6) * 40),
};

export const XP_LEVEL_CAP = 80;

export function xpForLevel(level: number): number {
  let total = 0;
  for (let i = 1; i < level; i++) total += XP.levelCurve(i);
  return total;
}

// ---------------------------------------------------------------------------
// Future modes: metadata only. Battle Royale is the shipped mode; each entry
// declares what it needs so adding one is a new module, not a refactor.
// ---------------------------------------------------------------------------

export interface GameModeDef {
  id: 'battle-royale' | 'survival' | 'team-deathmatch' | 'free-roam' | 'racing';
  name: string;
  tagline: string;
  players: string;
  status: 'playable' | 'planned';
  accent: string;
  outline: string[];
}

export const GAME_MODES: GameModeDef[] = [
  {
    id: 'battle-royale',
    name: 'Battle Royale',
    tagline: 'Drop in. Loot up. Outlast everyone.',
    players: 'Solo · Duos · Squads · up to 50',
    status: 'playable',
    accent: '#22e8ff',
    outline: ['Battle Bus drop', 'Storm shrink', 'Loot chests', 'Last one standing'],
  },
  {
    id: 'survival',
    name: 'Survival',
    tagline: 'Gather, craft, and survive the nights.',
    players: '1 player · 5 nights',
    status: 'playable',
    accent: '#3ddc84',
    outline: ['Day/night cycle — husks come out after dark', 'Chop trees and break rocks for wood + stone', 'Craft swords, torches, campfires and wall kits', 'Build a shelter, then survive five nights'],
  },
  {
    id: 'team-deathmatch',
    name: 'Team Deathmatch',
    tagline: 'Two teams, one score line.',
    players: '8v8',
    status: 'planned',
    accent: '#ff2fb8',
    outline: ['Loadouts instead of floor loot', 'Spawn rooms + 8s respawns', 'First to 50 eliminations', 'Score HUD and match flow'],
  },
  {
    id: 'free-roam',
    name: 'Free Roam',
    tagline: 'The whole island, no storm.',
    players: '1–16 players',
    status: 'planned',
    accent: '#ffb020',
    outline: ['Storm disabled, infinite time', 'Driveable vehicles', 'Secret locations and collectibles', 'Social emotes + party join'],
  },
  {
    id: 'racing',
    name: 'Racing',
    tagline: 'Neon streets, three laps.',
    players: '1–12 players',
    status: 'planned',
    accent: '#b45cff',
    outline: ['Spline-based track builder', 'Vehicle handling model', 'Checkpoints + lap timing', 'Cosmetic unlocks tied to progress'],
  },
];

export function rarityRoll(rand: number): Rarity {
  const total = RARITIES.reduce((sum, r) => sum + RARITY_WEIGHT[r], 0);
  let acc = 0;
  for (const r of RARITIES) {
    acc += RARITY_WEIGHT[r];
    if (rand * total <= acc) return r;
  }
  return 'common';
}
