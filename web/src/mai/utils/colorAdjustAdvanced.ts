/**
 * CR 光学 / 镜头模糊 / 校准 / 嵌入 LUT — 画布调色管线的后段
 * 不替代独立 LUT 面板；这里只作为同一次烘焙里的可选步骤。
 */

import type { Lut3DData } from './lut3dCore';
import { blendLutResult, sampleLut3D } from './lut3dCore';

export interface OpticsParams {
  /** 畸变：负桶形 / 正枕形 */
  distortion?: number;
  /** 红/青边 */
  caRed?: number;
  /** 蓝/黄边 */
  caBlue?: number;
}

export interface LensBlurParams {
  amount?: number;
  /** 焦点：0 中心清晰，100 边缘清晰 */
  focal?: number;
  highlights?: number;
}

export interface CalibrationParams {
  shadowTint?: number;
  redHue?: number;
  redSat?: number;
  greenHue?: number;
  greenSat?: number;
  blueHue?: number;
  blueSat?: number;
}

export interface ColorAdjustLutParams {
  presetId?: string | null;
  strength?: number;
  customName?: string;
  /** 用户上传的 .cube 原文，随草稿落盘以便重开还能预览 */
  cubeText?: string;
}

export const DEFAULT_OPTICS: Required<OpticsParams> = {
  distortion: 0,
  caRed: 0,
  caBlue: 0,
};

export const DEFAULT_LENS_BLUR: Required<LensBlurParams> = {
  amount: 0,
  focal: 0,
  highlights: 0,
};

export const DEFAULT_CALIBRATION: Required<CalibrationParams> = {
  shadowTint: 0,
  redHue: 0,
  redSat: 0,
  greenHue: 0,
  greenSat: 0,
  blueHue: 0,
  blueSat: 0,
};

export const DEFAULT_COLOR_ADJUST_LUT: Required<Pick<ColorAdjustLutParams, 'strength'>> & {
  presetId: string | null;
} = {
  presetId: null,
  strength: 100,
};

export function isOpticsDefault(p?: OpticsParams): boolean {
  if (!p) return true;
  return (Object.keys(DEFAULT_OPTICS) as (keyof OpticsParams)[]).every((k) => (p[k] ?? 0) === 0);
}

export function isLensBlurDefault(p?: LensBlurParams): boolean {
  if (!p) return true;
  return (p.amount ?? 0) === 0 && (p.focal ?? 0) === 0 && (p.highlights ?? 0) === 0;
}

export function isCalibrationDefault(p?: CalibrationParams): boolean {
  if (!p) return true;
  return (Object.keys(DEFAULT_CALIBRATION) as (keyof CalibrationParams)[]).every((k) => (p[k] ?? 0) === 0);
}

export function isColorAdjustLutDefault(p?: ColorAdjustLutParams): boolean {
  if (!p) return true;
  const id = p.presetId;
  const noLut = !id || id === 'none';
  return noLut && !p.cubeText && (p.strength ?? 100) === 100;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

export function applyCalibrationInPlace(data: Uint8ClampedArray, cal: CalibrationParams): void {
  const p = { ...DEFAULT_CALIBRATION, ...cal };
  if (isCalibrationDefault(p)) return;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    let R = data[i] / 255;
    let G = data[i + 1] / 255;
    let B = data[i + 2] / 255;
    const lum = 0.299 * R + 0.587 * G + 0.114 * B;
    const wS = Math.max(0, 1 - lum * 2);
    const st = (p.shadowTint / 100) * wS * 0.12;
    G += st;
    R -= st * 0.5;
    B -= st * 0.5;

    const rSat = 1 + (p.redSat / 100) * 0.45;
    const gSat = 1 + (p.greenSat / 100) * 0.45;
    const bSat = 1 + (p.blueSat / 100) * 0.45;
    const rh = p.redHue / 100;
    const gh = p.greenHue / 100;
    const bh = p.blueHue / 100;
    const r0 = R;
    const g0 = G;
    const b0 = B;
    R = (r0 - lum) * rSat + lum + g0 * rh * 0.08 - b0 * rh * 0.08;
    G = (g0 - lum) * gSat + lum + b0 * gh * 0.08 - r0 * gh * 0.08;
    B = (b0 - lum) * bSat + lum + r0 * bh * 0.08 - g0 * bh * 0.08;

    data[i] = Math.round(clamp255(R * 255));
    data[i + 1] = Math.round(clamp255(G * 255));
    data[i + 2] = Math.round(clamp255(B * 255));
  }
}

export function applyEmbeddedLut(
  data: Uint8ClampedArray,
  lut: Lut3DData,
  strength: number,
): void {
  const t = Math.max(0, Math.min(1, strength / 100));
  if (t <= 0) return;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const [lr, lg, lb] = sampleLut3D(lut, r, g, b);
    const [br, bg, bb] = blendLutResult(r, g, b, lr, lg, lb, t);
    data[i] = Math.round(clamp255(br * 255));
    data[i + 1] = Math.round(clamp255(bg * 255));
    data[i + 2] = Math.round(clamp255(bb * 255));
  }
}

function sampleBilinear(src: Uint8ClampedArray, w: number, h: number, x: number, y: number, c: number): number {
  const xx = Math.max(0, Math.min(w - 1.001, x));
  const yy = Math.max(0, Math.min(h - 1.001, y));
  const x0 = Math.floor(xx);
  const y0 = Math.floor(yy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = xx - x0;
  const fy = yy - y0;
  const i00 = (y0 * w + x0) * 4 + c;
  const i10 = (y0 * w + x1) * 4 + c;
  const i01 = (y1 * w + x0) * 4 + c;
  const i11 = (y1 * w + x1) * 4 + c;
  return src[i00] * (1 - fx) * (1 - fy) + src[i10] * fx * (1 - fy) + src[i01] * (1 - fx) * fy + src[i11] * fx * fy;
}

export function applyOptics(data: Uint8ClampedArray, w: number, h: number, optics: OpticsParams): void {
  const p = { ...DEFAULT_OPTICS, ...optics };
  if (isOpticsDefault(p)) return;
  const src = new Uint8ClampedArray(data);
  const k = (p.distortion / 100) * 0.42;
  const caR = (p.caRed / 100) * 0.018;
  const caB = (p.caBlue / 100) * 0.018;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const maxR = Math.sqrt(cx * cx + cy * cy) || 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (src[i + 3] === 0) continue;
      const nx = (x - cx) / maxR;
      const ny = (y - cy) / maxR;
      const r2 = nx * nx + ny * ny;
      const scale = 1 + k * r2;
      const sx = cx + (x - cx) * scale;
      const sy = cy + (y - cy) * scale;
      data[i] = sampleBilinear(src, w, h, cx + (sx - cx) * (1 + caR), cy + (sy - cy) * (1 + caR), 0);
      data[i + 1] = sampleBilinear(src, w, h, sx, sy, 1);
      data[i + 2] = sampleBilinear(src, w, h, cx + (sx - cx) * (1 + caB), cy + (sy - cy) * (1 + caB), 2);
    }
  }
}

function boxBlurRgb(src: Uint8ClampedArray, w: number, h: number, radius: number): Uint8ClampedArray {
  const tmp = new Uint8ClampedArray(src.length);
  const out = new Uint8ClampedArray(src.length);
  const span = radius * 2 + 1;
  for (let y = 0; y < h; y++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let x = -radius; x <= radius; x++) {
        const xx = x < 0 ? 0 : x >= w ? w - 1 : x;
        sum += src[(y * w + xx) * 4 + c];
      }
      for (let x = 0; x < w; x++) {
        tmp[(y * w + x) * 4 + c] = sum / span;
        const leave = x - radius;
        const enter = x + radius + 1;
        const lx = leave < 0 ? 0 : leave >= w ? w - 1 : leave;
        const ex = enter < 0 ? 0 : enter >= w ? w - 1 : enter;
        sum += src[(y * w + ex) * 4 + c] - src[(y * w + lx) * 4 + c];
      }
    }
  }
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let y = -radius; y <= radius; y++) {
        const yy = y < 0 ? 0 : y >= h ? h - 1 : y;
        sum += tmp[(yy * w + x) * 4 + c];
      }
      for (let y = 0; y < h; y++) {
        out[(y * w + x) * 4 + c] = sum / span;
        const leave = y - radius;
        const enter = y + radius + 1;
        const ly = leave < 0 ? 0 : leave >= h ? h - 1 : leave;
        const ey = enter < 0 ? 0 : enter >= h ? h - 1 : enter;
        sum += tmp[(ey * w + x) * 4 + c] - tmp[(ly * w + x) * 4 + c];
      }
    }
  }
  for (let i = 3; i < src.length; i += 4) out[i] = src[i];
  return out;
}

export function applyLensBlur(data: Uint8ClampedArray, w: number, h: number, blur: LensBlurParams): void {
  const p = { ...DEFAULT_LENS_BLUR, ...blur };
  if ((p.amount ?? 0) <= 0 || w < 8 || h < 8) return;
  const amount = p.amount / 100;
  const focal = p.focal / 100;
  const boost = p.highlights / 100;
  const r1 = Math.max(1, Math.round(Math.min(w, h) * 0.01 * (1 + amount)));
  const r2 = Math.max(r1 + 1, Math.round(Math.min(w, h) * 0.03 * (1 + amount * 1.4)));
  const soft = boxBlurRgb(data, w, h, r1);
  const heavy = boxBlurRgb(data, w, h, r2);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const maxR = Math.sqrt(cx * cx + cy * cy) || 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] === 0) continue;
      const dist = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy)) / maxR;
      const depth = Math.abs(dist - focal);
      const mix = Math.min(1, depth * 1.65 * amount);
      const srcA = mix < 0.5 ? data : soft;
      const srcB = mix < 0.5 ? soft : heavy;
      const t = mix < 0.5 ? mix * 2 : (mix - 0.5) * 2;
      const lum = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
      const spark = boost * Math.max(0, lum - 0.72) * mix;
      for (let c = 0; c < 3; c++) {
        const v = srcA[i + c] * (1 - t) + srcB[i + c] * t;
        data[i + c] = Math.round(clamp255(v + spark * 40));
      }
    }
  }
}

/** 吸管取样 → 抵消到中性灰的色温/色调（对应本管线的通道偏移公式） */
export function whiteBalanceFromSample(r: number, g: number, b: number): { temperature: number; tint: number } {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const temperature = Math.max(-100, Math.min(100, ((B - R) / 0.3) * 100));
  const tint = Math.max(-100, Math.min(100, ((G - (R + B) / 2) / 0.1) * 100));
  return {
    temperature: Math.round(temperature),
    tint: Math.round(tint),
  };
}
