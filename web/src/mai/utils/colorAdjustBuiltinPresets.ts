/**
 * 内置调色预设（LUT 宏）— 点击后批量覆盖 ColorAdjustParams
 */

import type { ColorAdjustParams } from './colorAdjustProcessor';
import {
  isCalibrationDefault,
  isColorAdjustLutDefault,
  isColorGradeDefault,
  isHslMixerDefault,
  isLensBlurDefault,
  isOpticsDefault,
} from './colorAdjustProcessor';
import { isDefaultCurve } from './colorAdjustCurves';

export interface BuiltinColorPreset {
  id: string;
  name: string;
  /** 预设标签左侧色点 */
  dot: string;
  params: ColorAdjustParams;
}

const Z: ColorAdjustParams = {
  light: 0,
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  vibrance: 0,
  saturation: 0,
  hue: 0,
  sharpness: 0,
  clarity: 0,
  vignette: 0,
  softLight: 0,
  glow: 0,
};

export const BUILTIN_COLOR_PRESETS: BuiltinColorPreset[] = [
  { id: 'original', name: '原图', dot: '#9ca3af', params: { ...Z } },
  { id: 'vivid', name: '鲜艳', dot: '#ef4444', params: { ...Z, saturation: 38, vibrance: 28, contrast: 12, clarity: 8 } },
  { id: 'soft', name: '柔和', dot: '#f9a8d4', params: { ...Z, contrast: -18, saturation: -8, shadows: 12, highlights: -10, softLight: 18 } },
  { id: 'film', name: '胶片', dot: '#d97706', params: { ...Z, contrast: 8, saturation: -12, temperature: 12, blacks: 8, vignette: 22 } },
  { id: 'bw', name: '黑白', dot: '#e5e7eb', params: { ...Z, saturation: -100, contrast: 18, clarity: 15 } },
  { id: 'warm', name: '暖色', dot: '#fb923c', params: { ...Z, temperature: 35, tint: 5, saturation: 8, vibrance: 10 } },
  { id: 'cool', name: '冷色', dot: '#38bdf8', params: { ...Z, temperature: -35, tint: -8, saturation: 5, shadows: 5 } },
  { id: 'cinematic', name: '电影', dot: '#6366f1', params: { ...Z, contrast: 22, shadows: -15, highlights: -8, saturation: -10, temperature: 8, vignette: 30, blacks: 12 } },
  { id: 'retro', name: '复古', dot: '#a16207', params: { ...Z, temperature: 20, saturation: -18, contrast: 10, blacks: 15, vignette: 25 } },
  { id: 'sepia', name: '褐色', dot: '#92400e', params: { ...Z, temperature: 45, saturation: -35, tint: 15, contrast: 5 } },
  { id: 'moody', name: '沉郁', dot: '#1e3a5f', params: { ...Z, exposure: -12, contrast: 25, shadows: -20, saturation: -25, temperature: -15, vignette: 35 } },
  { id: 'dreamy', name: '梦幻', dot: '#c4b5fd', params: { ...Z, exposure: 8, contrast: -15, saturation: 12, softLight: 35, glow: 20, highlights: 10 } },
  { id: 'highkey', name: '高调', dot: '#fef3c7', params: { ...Z, exposure: 18, contrast: -10, highlights: 15, shadows: 25, whites: -10 } },
  { id: 'lowkey', name: '低调', dot: '#374151', params: { ...Z, exposure: -15, contrast: 20, shadows: -18, blacks: 20, vignette: 28 } },
  { id: 'forest', name: '森林', dot: '#15803d', params: { ...Z, temperature: -10, tint: -12, saturation: 15, vibrance: 20, shadows: 8 } },
  { id: 'portrait', name: '人像', dot: '#fda4af', params: { ...Z, temperature: 10, vibrance: 15, shadows: 12, clarity: -8, softLight: 15 } },
  { id: 'hdr', name: 'HDR', dot: '#facc15', params: { ...Z, contrast: 35, clarity: 25, shadows: 30, highlights: -25, saturation: 10 } },
  { id: 'sunset', name: '日落', dot: '#f97316', params: { ...Z, temperature: 50, tint: 8, saturation: 20, vibrance: 25, glow: 15 } },
  { id: 'tealorange', name: '青橙', dot: '#14b8a6', params: { ...Z, temperature: 25, tint: -5, saturation: 12, contrast: 18, shadows: -10 } },
  { id: 'bleach', name: '漂白', dot: '#d1d5db', params: { ...Z, contrast: 30, saturation: -45, exposure: 5, clarity: 12 } },
  { id: 'lomo', name: 'LOMO', dot: '#7c3aed', params: { ...Z, contrast: 28, saturation: 25, vignette: 45, blacks: 15, temperature: 8 } },
  { id: 'retro-warm', name: '复古暖调', dot: '#ea580c', params: { ...Z, temperature: 30, saturation: -5, contrast: 12, vignette: 20, blacks: 10 } },
  { id: 'cross', name: '交叉冲洗', dot: '#22d3ee', params: { ...Z, temperature: -20, tint: 25, contrast: 22, saturation: 18, hue: 15 } },
  { id: 'noir', name: '黑色电影', dot: '#111827', params: { ...Z, saturation: -100, contrast: 40, blacks: 25, vignette: 40, clarity: 10 } },
  { id: 'golden', name: '金色时光', dot: '#fbbf24', params: { ...Z, temperature: 40, exposure: 10, saturation: 15, glow: 25, softLight: 12 } },
  { id: 'duotone-blue', name: '双色蓝', dot: '#3b82f6', params: { ...Z, saturation: -60, temperature: -25, tint: 10, contrast: 15 } },
  { id: 'infrared', name: '红外', dot: '#f472b6', params: { ...Z, hue: 35, saturation: -20, contrast: 20, temperature: 15 } },
  { id: 'chrome', name: '铬色', dot: '#94a3b8', params: { ...Z, contrast: 35, clarity: 30, saturation: -15, sharpness: 15 } },
  { id: 'pastel', name: '粉彩', dot: '#fbcfe8', params: { ...Z, exposure: 12, contrast: -20, saturation: -25, softLight: 25, highlights: 15 } },
];

export function getBuiltinPresetById(id: string): BuiltinColorPreset | undefined {
  return BUILTIN_COLOR_PRESETS.find((p) => p.id === id);
}

export function paramsMatchBuiltinPreset(params: ColorAdjustParams): string | null {
  const extrasDefault =
    isColorGradeDefault(params.colorGrade) &&
    isHslMixerDefault(params.hslMixer) &&
    isOpticsDefault(params.optics) &&
    isLensBlurDefault(params.lensBlur) &&
    isCalibrationDefault(params.calibration) &&
    isColorAdjustLutDefault(params.lut) &&
    (!params.curves || (['c', 'r', 'g', 'b'] as const).every((ch) => isDefaultCurve(params.curves?.[ch])));
  if (!extrasDefault) return null;
  for (const preset of BUILTIN_COLOR_PRESETS) {
    const keys = Object.keys(Z) as (keyof typeof Z)[];
    const match = keys.every((k) => Math.abs(Number(params[k] ?? 0) - Number(preset.params[k] ?? 0)) <= 1);
    if (match) return preset.id;
  }
  return null;
}
