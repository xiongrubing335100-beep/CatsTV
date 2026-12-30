/**
 * 调色方案持久化 - localStorage
 */

import type { ColorAdjustParams } from './colorAdjustProcessor';

export interface ColorAdjustPreset {
  id: string;
  name: string;
  params: ColorAdjustParams;
  createdAt: number;
}

const STORAGE_KEY = 'color_adjust_presets';

export function loadPresets(): ColorAdjustPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as ColorAdjustPreset[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function savePresets(presets: ColorAdjustPreset[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(presets));
  } catch (e) {
    console.warn('[colorAdjustPresets] save failed:', e);
  }
}

export function addPreset(name: string, params: ColorAdjustParams): ColorAdjustPreset {
  const presets = loadPresets();
  const id = `preset_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const preset: ColorAdjustPreset = { id, name, params: { ...params }, createdAt: Date.now() };
  presets.unshift(preset);
  savePresets(presets);
  return preset;
}

export function deletePreset(id: string): void {
  const presets = loadPresets().filter(p => p.id !== id);
  savePresets(presets);
}
