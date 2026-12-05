import { SKINS, XP, XP_LEVEL_CAP, xpForLevel, type SkinDef } from './config';

export interface MatchResult {
  placement: number;
  kills: number;
  damage: number;
  survival: number;
  chests: number;
  won: boolean;
  /** Survival: nights survived. */
  waves?: number;
  mode?: string;
}

export interface Profile {
  name: string;
  xp: number;
  level: number;
  skin: string;
  owned: string[];
  vBucks: number;
  matches: number;
  wins: number;
  kills: number;
  battlePassTier: number;
  claimedTiers: number[];
  volumeMusic: number;
  volumeSfx: number;
  sensitivity: number;
  fov: number;
  /** 'auto' resolves to a preset from the hardware at boot. */
  quality: 'auto' | 'low' | 'medium' | 'high';
  firstRun: boolean;
}

const KEY = 'neoncity.profile.v1';

export function defaultProfile(): Profile {
  return {
    name: 'Ranger',
    xp: 0,
    level: 1,
    skin: 'neon-ranger',
    owned: ['neon-ranger', 'sky-cadet'],
    vBucks: 300,
    matches: 0,
    wins: 0,
    kills: 0,
    battlePassTier: 0,
    claimedTiers: [],
    volumeMusic: 0.5,
    volumeSfx: 0.7,
    sensitivity: 1,
    fov: 76,
    quality: 'auto',
    firstRun: true,
  };
}

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultProfile();
    const parsed = JSON.parse(raw) as Partial<Profile>;
    const base = defaultProfile();
    const merged: Profile = { ...base, ...parsed };
    merged.level = levelFromXp(merged.xp);
    if (!Array.isArray(merged.owned)) merged.owned = base.owned;
    if (!Array.isArray(merged.claimedTiers)) merged.claimedTiers = [];
    return merged;
  } catch {
    return defaultProfile();
  }
}

export function saveProfile(p: Profile) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage may be unavailable */
  }
}

export function levelFromXp(xp: number): number {
  let level = 1;
  while (level < XP_LEVEL_CAP && xp >= xpForLevel(level + 1)) level++;
  return level;
}

export function levelProgress(p: Profile): { into: number; need: number; pct: number } {
  const floor = xpForLevel(p.level);
  const ceil = xpForLevel(Math.min(XP_LEVEL_CAP, p.level + 1));
  const into = Math.max(0, p.xp - floor);
  const need = Math.max(1, ceil - floor);
  return { into, need, pct: Math.min(1, into / need) };
}

export function computeMatchXp(r: MatchResult): { total: number; lines: { label: string; value: number }[] } {
  const survival = r.mode === 'survival';
  const placementBonus = Math.max(0, (GAME_MAX - r.placement)) * XP.perPlacement;
  const lines = [
    { label: survival ? `Husks ×${r.kills}` : `Eliminations ×${r.kills}`, value: Math.round(r.kills * XP.perKill) },
    { label: 'Damage dealt', value: Math.round(r.damage * XP.perDamage) },
    { label: 'Survival time', value: Math.round(r.survival * XP.perSurvivalSecond) },
  ];
  if (survival) {
    lines.push({ label: `Nights survived ×${r.waves ?? 0}`, value: Math.round((r.waves ?? 0) * 140) });
  } else {
    lines.push({ label: `Placement #${r.placement}`, value: Math.round(placementBonus) });
  }
  lines.push({ label: 'Chests opened', value: Math.round(r.chests * XP.chest) });
  if (r.won) lines.push({ label: survival ? 'Five nights survived' : 'Victory Royale', value: XP.win });
  const total = lines.reduce((a, b) => a + b.value, 0);
  return { total, lines };
}

const GAME_MAX = 50;

export function skinUnlocked(p: Profile, skin: SkinDef): boolean {
  return p.owned.includes(skin.id) || p.level >= skin.level;
}

export interface PassTier {
  tier: number;
  xpNeeded: number;
  label: string;
  type: 'vbucks' | 'skin' | 'banner';
  skin?: string;
  amount?: number;
  accent: string;
}

export const PASS_TIERS: PassTier[] = (() => {
  const tiers: PassTier[] = [];
  const rewards: { label: string; type: 'vbucks' | 'skin' | 'banner'; skin?: string; amount?: number; accent: string }[] = [
    { label: '100 V-Bucks', type: 'vbucks', amount: 100, accent: '#3ddc84' },
    { label: 'Valley Grit outfit', type: 'skin', skin: 'green-grit', accent: '#3ddc84' },
    { label: 'Neon Banner', type: 'banner', accent: '#22e8ff' },
    { label: '150 V-Bucks', type: 'vbucks', amount: 150, accent: '#3ddc84' },
    { label: 'Sand Runner outfit', type: 'skin', skin: 'sand-runner', accent: '#ffb020' },
    { label: '200 V-Bucks', type: 'vbucks', amount: 200, accent: '#3ddc84' },
    { label: 'Frost Warden outfit', type: 'skin', skin: 'frost-warden', accent: '#7ef9ff' },
    { label: '300 V-Bucks', type: 'vbucks', amount: 300, accent: '#3ddc84' },
    { label: 'Chrome Executive outfit', type: 'skin', skin: 'chrome-exec', accent: '#d9dde8' },
    { label: '500 V-Bucks', type: 'vbucks', amount: 500, accent: '#3ddc84' },
    { label: 'Void Punk outfit', type: 'skin', skin: 'void-punk', accent: '#b45cff' },
    { label: '750 V-Bucks', type: 'vbucks', amount: 750, accent: '#3ddc84' },
    { label: 'Solar Saint outfit', type: 'skin', skin: 'solar-saint', accent: '#ffcf5c' },
    { label: '1000 V-Bucks', type: 'vbucks', amount: 1000, accent: '#3ddc84' },
    { label: 'Solar Banner', type: 'banner', accent: '#ffcf5c' },
  ];
  rewards.forEach((r, i) => {
    tiers.push({ tier: i + 1, xpNeeded: 900 * (i + 1), accent: r.accent, label: r.label, type: r.type, skin: r.skin, amount: r.amount });
  });
  return tiers;
})();

/** Battle-pass tier from lifetime XP progress within the current pass. */
export function passTier(p: Profile): number {
  let tier = 0;
  for (const t of PASS_TIERS) if (p.xp >= t.xpNeeded) tier = t.tier;
  return tier;
}

export function claimableTiers(p: Profile): PassTier[] {
  return PASS_TIERS.filter((t) => t.tier <= passTier(p) && !p.claimedTiers.includes(t.tier));
}

export function claimTier(p: Profile, tier: number): boolean {
  const def = PASS_TIERS.find((t) => t.tier === tier);
  if (!def) return false;
  if (tier > passTier(p)) return false;
  if (p.claimedTiers.includes(tier)) return false;
  p.claimedTiers.push(tier);
  if (def.type === 'vbucks' && def.amount) p.vBucks += def.amount;
  if (def.type === 'skin' && def.skin && !p.owned.includes(def.skin)) p.owned.push(def.skin);
  saveProfile(p);
  return true;
}

export interface ShopEntry {
  skin: SkinDef;
  price: number;
  featured: boolean;
}

export function shopRotation(day = new Date().getUTCDate()): ShopEntry[] {
  const pool = SKINS.filter((s) => s.id !== 'neon-ranger');
  const entries: ShopEntry[] = [];
  for (let i = 0; i < 4; i++) {
    const skin = pool[(day * 3 + i * 2) % pool.length];
    if (entries.some((e) => e.skin.id === skin.id)) continue;
    const price = skin.rarity === 'mythic' ? 2400 : skin.rarity === 'epic' ? 1500 : skin.rarity === 'rare' ? 1200 : 800;
    entries.push({ skin, price, featured: i === 0 });
  }
  return entries;
}
