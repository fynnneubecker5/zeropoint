/**
 * Graphics quality presets.
 *
 * The renderer's anti-aliasing choice is fixed when the WebGL context is
 * created, so the preset is resolved once at boot (auto-detecting the machine)
 * and only the runtime-safe knobs are re-applied when the player changes it.
 */
export type QualityLevel = 'low' | 'medium' | 'high';
export type QualitySetting = 'auto' | QualityLevel;

export interface QualityPreset {
  level: QualityLevel;
  label: string;
  /** Upper bound for devicePixelRatio — the single biggest fill-rate cost. */
  pixelRatio: number;
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  /** Distance for the fully animated rig; beyond it the 2-mesh silhouette. */
  characterDetail: number;
  /** Distance beyond which characters are not drawn at all. */
  characterDraw: number;
  /** Hard cap on how many other players are drawn, nearest first. */
  maxCharacters: number;
  fogNear: number;
  fogFar: number;
  cameraFar: number;
  /** 0–1 scale for particles / dynamic lights. */
  effects: number;
}

export const QUALITY_PRESETS: Record<QualityLevel, QualityPreset> = {
  low: {
    level: 'low',
    label: 'Low',
    pixelRatio: 0.8,
    antialias: false,
    shadows: false,
    shadowMapSize: 512,
    characterDetail: 0,
    characterDraw: 70,
    maxCharacters: 10,
    fogNear: 220,
    fogFar: 520,
    cameraFar: 900,
    effects: 0.35,
  },
  medium: {
    level: 'medium',
    label: 'Medium',
    pixelRatio: 1,
    antialias: false,
    shadows: true,
    shadowMapSize: 1024,
    characterDetail: 32,
    characterDraw: 120,
    maxCharacters: 24,
    fogNear: 300,
    fogFar: 800,
    cameraFar: 1600,
    effects: 0.7,
  },
  high: {
    level: 'high',
    label: 'High',
    pixelRatio: 1.75,
    antialias: true,
    shadows: true,
    shadowMapSize: 1024,
    characterDetail: 45,
    characterDraw: 145,
    maxCharacters: 49,
    fogNear: 340,
    fogFar: 900,
    cameraFar: 2200,
    effects: 1,
  },
};

/** Best guess at what this machine can hold 30+ fps with. */
export function detectQuality(): QualityLevel {
  const cores = navigator.hardwareConcurrency ?? 4;
  const memory = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 4;
  let gpu = '';
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl') as WebGLRenderingContext | null;
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    if (gl && info) gpu = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) ?? '');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    /* debug info is optional */
  }
  // Software / ancient integrated / mobile GPUs → the classroom-tier preset.
  const weakGpu = /intel|uhd|hd graphics|iris|mali|adreno|powervr|swiftshader|llvmpipe|software|basic render/i.test(gpu);
  // Modern integrated graphics (Iris Xe, Vega, Radeon Graphics) handle medium.
  const decentIgpu = /iris xe|iris plus|vega \d|radeon graphics/i.test(gpu);
  if (weakGpu && !decentIgpu) return 'low';
  if (cores <= 4 || memory <= 4) return decentIgpu ? 'medium' : 'low';
  if (cores <= 8 || decentIgpu) return 'medium';
  return 'high';
}

export function resolveQuality(setting: QualitySetting | undefined): QualityPreset {
  const level: QualityLevel = !setting || setting === 'auto' ? detectQuality() : setting;
  return QUALITY_PRESETS[level];
}
