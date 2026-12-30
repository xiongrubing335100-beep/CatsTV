/**
 * LUT 调色处理管线 — 3D LUT 强度混合 + 手动参数层（复用 colorAdjustProcessor）
 */

import type { ColorAdjustParams } from './colorAdjustProcessor';
import { applyColorAdjust, colorAdjustToCssFilter, DEFAULT_COLOR_ADJUST_PARAMS } from './colorAdjustProcessor';
import type { Lut3DData } from './lut3dCore';
import { blendLutResult, sampleLut3D } from './lut3dCore';
import { ensureLutDataForPreset } from './lutFilmCatalog';

export interface LutManualParams {
  exposure?: number;
  brightness?: number;
  contrast?: number;
  highlights?: number;
  shadows?: number;
  temperature?: number;
  tint?: number;
  saturation?: number;
  vibrance?: number;
  vignette?: number;
}

export interface LutColorState {
  /** 内置预设 id；null/'none' 表示无 LUT；'custom' 表示用户上传 */
  presetId: string | null;
  /** 0–100 */
  strength: number;
  manual: LutManualParams;
  /** 用户上传的 .cube 文件名（仅展示） */
  customLutName?: string;
}

export const DEFAULT_LUT_COLOR_STATE: LutColorState = {
  presetId: null,
  strength: 100,
  manual: {},
};

export const DEFAULT_LUT_MANUAL_PARAMS: Required<LutManualParams> = {
  exposure: 0,
  brightness: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  vibrance: 0,
  vignette: 0,
};

export function mergeLutColorState(saved?: Partial<LutColorState>): LutColorState {
  return {
    ...DEFAULT_LUT_COLOR_STATE,
    ...saved,
    manual: { ...DEFAULT_LUT_MANUAL_PARAMS, ...saved?.manual },
    strength: saved?.strength ?? DEFAULT_LUT_COLOR_STATE.strength,
  };
}

export function isLutManualDefault(manual: LutManualParams): boolean {
  return Object.entries(DEFAULT_LUT_MANUAL_PARAMS).every(
    ([k, v]) => (manual[k as keyof LutManualParams] ?? 0) === v,
  );
}

export function isLutColorDefault(state: LutColorState): boolean {
  const noLut = !state.presetId || state.presetId === 'none';
  return noLut && state.strength === 100 && isLutManualDefault(state.manual);
}

export function manualToColorAdjust(manual: LutManualParams): ColorAdjustParams {
  return {
    exposure: manual.exposure ?? 0,
    light: manual.brightness ?? 0,
    contrast: manual.contrast ?? 0,
    highlights: manual.highlights ?? 0,
    shadows: manual.shadows ?? 0,
    temperature: manual.temperature ?? 0,
    tint: manual.tint ?? 0,
    saturation: manual.saturation ?? 0,
    vibrance: manual.vibrance ?? 0,
    vignette: manual.vignette ?? 0,
    whites: 0,
    blacks: 0,
    hue: 0,
    sharpness: 0,
    clarity: 0,
    softLight: 0,
    glow: 0,
  };
}

async function loadImageToCanvas(
  imageSrc: string,
  maxDim?: number,
): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> {
  const img = new Image();
  if (!imageSrc.startsWith('blob:') && !imageSrc.startsWith('data:')) {
    img.crossOrigin = 'anonymous';
  }
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = imageSrc;
  });

  let w = img.naturalWidth;
  let h = img.naturalHeight;
  if (maxDim && Math.max(w, h) > maxDim) {
    const scale = maxDim / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  // LUT 烘焙会多次 getImageData；声明 willReadFrequently 避免 Canvas2D 读回警告
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D 不可用');
  ctx.drawImage(img, 0, 0, w, h);
  return { canvas, ctx };
}

/** 对 ImageData 应用 3D LUT + 强度 */
export function applyLutToImageData(
  data: Uint8ClampedArray,
  lut: Lut3DData,
  strength: number,
): void {
  const t = Math.max(0, Math.min(1, strength / 100));
  if (t <= 0) return;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const [lr, lg, lb] = sampleLut3D(lut, r, g, b);
    const [br, bg, bb] = blendLutResult(r, g, b, lr, lg, lb, t);
    data[i] = Math.round(Math.max(0, Math.min(255, br * 255)));
    data[i + 1] = Math.round(Math.max(0, Math.min(255, bg * 255)));
    data[i + 2] = Math.round(Math.max(0, Math.min(255, bb * 255)));
  }
}

export async function resolveLutData(
  state: LutColorState,
  customLut?: Lut3DData | null,
): Promise<Lut3DData | null> {
  if (state.presetId === 'custom' && customLut) return customLut;
  if (!state.presetId || state.presetId === 'none') return null;
  return ensureLutDataForPreset(state.presetId);
}

/**
 * 应用 LUT + 手动层，返回 data URL
 * @param previewMaxDim 预览时限制最长边，确定应用时不传
 */
export async function applyLutColorGrading(
  imageSrc: string,
  state: LutColorState,
  customLut?: Lut3DData | null,
  previewMaxDim?: number,
): Promise<string> {
  const lut = await resolveLutData(state, customLut);
  const hasManual = !isLutManualDefault(state.manual);
  const hasLut = lut && state.strength > 0;

  if (!hasLut && !hasManual) return imageSrc;

  const { canvas, ctx } = await loadImageToCanvas(imageSrc, previewMaxDim);

  if (hasLut && lut) {
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    applyLutToImageData(imageData.data, lut, state.strength);
    ctx.putImageData(imageData, 0, 0);
  }

  let result = canvas.toDataURL('image/png');

  if (hasManual) {
    result = await applyColorAdjust(result, manualToColorAdjust(state.manual));
  }

  return result;
}

/** 手动参数转 CSS filter（LUT 层需 Canvas；此处仅覆盖手动层节点预览） */
export function lutManualToCssFilter(manual: LutManualParams): string {
  return colorAdjustToCssFilter(manualToColorAdjust(manual));
}

export { DEFAULT_COLOR_ADJUST_PARAMS };
