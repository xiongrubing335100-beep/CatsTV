/**
 * 图片调色处理 - 基于 Canvas 实现光线/曝光/对比度/高光/阴影/白黑调整
 * 类似 Lightroom 的调整滑块
 */

import {
  evaluateCurveSpline,
  DEFAULT_CURVE_POINTS,
  isDefaultCurve,
  type CurvePoint,
} from './colorAdjustCurves';
import {
  applyCalibrationInPlace,
  applyEmbeddedLut,
  applyLensBlur,
  applyOptics,
  DEFAULT_CALIBRATION,
  DEFAULT_COLOR_ADJUST_LUT,
  DEFAULT_LENS_BLUR,
  DEFAULT_OPTICS,
  isCalibrationDefault,
  isColorAdjustLutDefault,
  isLensBlurDefault,
  isOpticsDefault,
  type CalibrationParams,
  type ColorAdjustLutParams,
  type LensBlurParams,
  type OpticsParams,
} from './colorAdjustAdvanced';
import type { Lut3DData } from './lut3dCore';

export type {
  CalibrationParams,
  ColorAdjustLutParams,
  LensBlurParams,
  OpticsParams,
};
export {
  DEFAULT_CALIBRATION,
  DEFAULT_COLOR_ADJUST_LUT,
  DEFAULT_LENS_BLUR,
  DEFAULT_OPTICS,
  isCalibrationDefault,
  isColorAdjustLutDefault,
  isLensBlurDefault,
  isOpticsDefault,
  whiteBalanceFromSample,
} from './colorAdjustAdvanced';

export type { CurvePoint };

export type CurveChannel = 'c' | 'r' | 'g' | 'b';

export interface ColorAdjustParams {
  light?: number;      // 亮度补偿（加法）-100 ~ 100
  exposure?: number;   // 曝光（线性 × 2^EV，+100 = +1 EV）-100 ~ 100
  contrast?: number;   // 对比度 -100 ~ 100
  highlights?: number; // 高光 -100 ~ 100
  shadows?: number;    // 阴影 -100 ~ 100
  whites?: number;     // 白色 -100 ~ 100
  blacks?: number;     // 黑色 -100 ~ 100
  temperature?: number; // 色温 -100 ~ 100
  tint?: number;       // 色调 -100 ~ 100
  vibrance?: number;   // 自然饱和度 -100 ~ 100
  saturation?: number; // 饱和度 -100 ~ 100
  hue?: number;        // 色相 -100 ~ 100
  sharpness?: number;  // 锐化 0 ~ 100（细节）
  clarity?: number;    // 清晰度 -100 ~ 100（细节）
  vignette?: number;   // 晕影 -100 ~ 100（效果）
  softLight?: number;  // 柔光 0 ~ 100（效果）
  glow?: number;       // 辉光 0 ~ 100（效果）
  /** 曲线控制点 [x,y] 均为 0~1，至少含首尾两点 */
  curves?: Partial<Record<CurveChannel, [number, number][]>>;
  /** CR 颜色分级：阴影 / 中间调 / 高光 */
  colorGrade?: ColorGradingParams;
  /** CR 混色器：8 个色相的饱和度 */
  hslMixer?: HslMixerParams;
  optics?: OpticsParams;
  lensBlur?: LensBlurParams;
  calibration?: CalibrationParams;
  /** 嵌入 LUT 步骤；完整滤镜库仍在独立 LUT 面板 */
  lut?: ColorAdjustLutParams;
}

export interface ColorGradingParams {
  shadowsHue?: number;
  shadowsSat?: number;
  shadowsLum?: number;
  midsHue?: number;
  midsSat?: number;
  midsLum?: number;
  highlightsHue?: number;
  highlightsSat?: number;
  highlightsLum?: number;
  balance?: number;
}

export interface HslMixerParams {
  red?: number;
  orange?: number;
  yellow?: number;
  green?: number;
  aqua?: number;
  blue?: number;
  purple?: number;
  magenta?: number;
}

export const DEFAULT_COLOR_GRADE: Required<ColorGradingParams> = {
  shadowsHue: 0, shadowsSat: 0, shadowsLum: 0,
  midsHue: 0, midsSat: 0, midsLum: 0,
  highlightsHue: 0, highlightsSat: 0, highlightsLum: 0,
  balance: 0,
};

export const DEFAULT_HSL_MIXER: Required<HslMixerParams> = {
  red: 0, orange: 0, yellow: 0, green: 0, aqua: 0, blue: 0, purple: 0, magenta: 0,
};

export const DEFAULT_COLOR_ADJUST_PARAMS: Required<Omit<ColorAdjustParams, 'curves' | 'colorGrade' | 'hslMixer' | 'optics' | 'lensBlur' | 'calibration' | 'lut'>> = {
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

const DEFAULT_PARAMS = DEFAULT_COLOR_ADJUST_PARAMS;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function norm(v: number): number {
  return Math.max(-100, Math.min(100, v));
}

export function isColorGradeDefault(g?: ColorGradingParams): boolean {
  if (!g) return true;
  return (Object.keys(DEFAULT_COLOR_GRADE) as (keyof typeof DEFAULT_COLOR_GRADE)[]).every(
    (k) => (g[k] ?? 0) === 0,
  );
}

export function isHslMixerDefault(m?: HslMixerParams): boolean {
  if (!m) return true;
  return (Object.keys(DEFAULT_HSL_MIXER) as (keyof typeof DEFAULT_HSL_MIXER)[]).every(
    (k) => (m[k] ?? 0) === 0,
  );
}

/** 将 -100~100 映射为实际系数 */
function toFactor(v: number): number {
  if (v >= 0) return 1 + (v / 100) * 1.5;  // 0~100 -> 1~2.5
  return 1 + (v / 100) * 0.9;               // -100~0 -> 0.1~1
}

function rotateHue(r: number, g: number, b: number, deg: number): [number, number, number] {
  if (deg === 0) return [r, g, b];
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const matrix = [
    0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928,
    0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.140, 0.072 - cos * 0.072 - sin * 0.283,
    0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072,
  ];
  return [
    r * matrix[0] + g * matrix[1] + b * matrix[2],
    r * matrix[3] + g * matrix[4] + b * matrix[5],
    r * matrix[6] + g * matrix[7] + b * matrix[8],
  ];
}

function hueToRgbUnit(deg: number): [number, number, number] {
  const h = (((deg % 360) + 360) % 360) / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  if (h < 1) return [1, x, 0];
  if (h < 2) return [x, 1, 0];
  if (h < 3) return [0, 1, x];
  if (h < 4) return [0, x, 1];
  if (h < 5) return [x, 0, 1];
  return [1, 0, x];
}

function rgbHueDeg(R: number, G: number, B: number): number {
  const mx = Math.max(R, G, B);
  const mn = Math.min(R, G, B);
  const chroma = mx - mn;
  if (chroma < 1e-6) return 0;
  let hue = 0;
  if (mx === R) hue = ((G - B) / chroma) * 60;
  else if (mx === G) hue = 120 + ((B - R) / chroma) * 60;
  else hue = 240 + ((R - G) / chroma) * 60;
  return hue < 0 ? hue + 360 : hue;
}

const HSL_HUE_DEGS: [keyof HslMixerParams, number][] = [
  ['red', 0], ['orange', 30], ['yellow', 60], ['green', 120],
  ['aqua', 180], ['blue', 240], ['purple', 270], ['magenta', 300],
];

function applyHslMixer(R: number, G: number, B: number, m: Required<HslMixerParams>): [number, number, number] {
  const mx = Math.max(R, G, B);
  const mn = Math.min(R, G, B);
  const chroma = mx - mn;
  if (chroma < 1e-6) return [R, G, B];
  const hue = rgbHueDeg(R, G, B);
  let boost = 0;
  for (const [key, deg] of HSL_HUE_DEGS) {
    const raw = Math.abs(hue - deg);
    const dist = raw > 180 ? 360 - raw : raw;
    const w = Math.max(0, 1 - dist / 40);
    boost += (m[key] / 100) * 0.7 * w;
  }
  if (boost === 0) return [R, G, B];
  const lum = 0.299 * R + 0.587 * G + 0.114 * B;
  const s = 1 + boost;
  return [clamp01((R - lum) * s + lum), clamp01((G - lum) * s + lum), clamp01((B - lum) * s + lum)];
}

function applyColorGrade(
  R: number, G: number, B: number, g: Required<ColorGradingParams>,
): [number, number, number] {
  const lum = 0.299 * R + 0.587 * G + 0.114 * B;
  const bal = (g.balance / 100) * 0.25;
  const shadowEnd = 0.35 + bal;
  const highStart = 0.65 + bal;
  const wS = lum < shadowEnd ? 1 - lum / Math.max(shadowEnd, 1e-6) : 0;
  const wH = lum > highStart ? (lum - highStart) / Math.max(1 - highStart, 1e-6) : 0;
  const wM = Math.max(0, 1 - wS - wH);
  const tint = (w: number, hue: number, sat: number, lift: number) => {
    if (w <= 0 || (!sat && !lift)) return;
    const [cr, cg, cb] = hueToRgbUnit((hue / 100) * 360);
    const a = (sat / 100) * w * 0.45;
    const l = (lift / 100) * w * 0.22;
    R = clamp01(R + (cr - 0.5) * 2 * a + l);
    G = clamp01(G + (cg - 0.5) * 2 * a + l);
    B = clamp01(B + (cb - 0.5) * 2 * a + l);
  };
  tint(wS, g.shadowsHue, g.shadowsSat, g.shadowsLum);
  tint(wM, g.midsHue, g.midsSat, g.midsLum);
  tint(wH, g.highlightsHue, g.highlightsSat, g.highlightsLum);
  return [R, G, B];
}

/** 从曲线控制点生成 256 级 LUT（PS 单调三次样条） */
export function buildCurveLut(points: CurvePoint[] | undefined): Uint8Array | null {
  if (!points || points.length < 2) return null;
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    const y = evaluateCurveSpline(sorted, x);
    lut[i] = Math.max(0, Math.min(255, Math.round(y * 255)));
  }
  return lut;
}

export { DEFAULT_CURVE_POINTS };

/** 应用单通道调整（含色温/色调/饱和度） */
function adjustPixel(
  r: number, g: number, b: number,
  light: number, exposure: number, contrast: number,
  highlights: number, shadows: number, whites: number, blacks: number,
  temperature: number, tint: number, vibrance: number, saturation: number,
  hue: number,
  lutC: Uint8Array | null, lutR: Uint8Array | null, lutG: Uint8Array | null, lutB: Uint8Array | null,
  grade: Required<ColorGradingParams> | null,
  mixer: Required<HslMixerParams> | null,
): [number, number, number] {
  let R = r / 255, G = g / 255, B = b / 255;

  // 原始亮度（用于阴影/高光权重）
  const lum0 = 0.299 * R + 0.587 * G + 0.114 * B;

  // 1. 亮度（加法补偿）+ 曝光（线性 × 2^EV，+100 = +1 EV）
  if (light !== 0) {
    const lift = (light / 100) * 0.3;
    R = clamp01(R + lift);
    G = clamp01(G + lift);
    B = clamp01(B + lift);
  }
  if (exposure !== 0) {
    const mul = 2 ** (exposure / 100);
    R = clamp01(R * mul);
    G = clamp01(G * mul);
    B = clamp01(B * mul);
  }

  // 2. 对比度
  const c = toFactor(contrast);
  const mid = 0.5;
  R = (R - mid) * c + mid;
  G = (G - mid) * c + mid;
  B = (B - mid) * c + mid;

  // 3. 阴影（正=提亮暗部，负=压暗暗部）
  const sh = shadows / 100;
  const shadowWeight = Math.max(0, 1 - lum0 * 2); // 暗部权重大
  const shadowLift = shadowWeight * sh * 0.4;
  R = Math.max(0, Math.min(1, R + shadowLift));
  G = Math.max(0, Math.min(1, G + shadowLift));
  B = Math.max(0, Math.min(1, B + shadowLift));

  // 4. 高光（正=提亮亮部，负=压暗亮部）
  const hl = highlights / 100;
  const highlightWeight = Math.max(0, lum0 * 2 - 1); // 亮部权重大
  const highlightLift = highlightWeight * hl * 0.4;
  R = Math.max(0, Math.min(1, R + highlightLift));
  G = Math.max(0, Math.min(1, G + highlightLift));
  B = Math.max(0, Math.min(1, B + highlightLift));

  // 5. 黑点（正=加深黑，负=减轻黑）- 输入色阶左端点
  const bp = (blacks / 100) * 0.25;
  R = (R - bp) / (1 - bp);
  G = (G - bp) / (1 - bp);
  B = (B - bp) / (1 - bp);

  // 6. 白点（正=压低白，负=提升白）- 输入色阶右端点
  const wp = 1 - (whites / 100) * 0.25;
  R = R / wp;
  G = G / wp;
  B = B / wp;

  // 7. 色温（正=暖黄，负=冷蓝）
  const temp = (temperature / 100) * 0.15;
  R = Math.max(0, Math.min(1, R + temp));
  B = Math.max(0, Math.min(1, B - temp));

  // 8. 色调（正=洋红，负=绿）
  const t = (tint / 100) * 0.1;
  R = Math.max(0, Math.min(1, R + t));
  G = Math.max(0, Math.min(1, G - t));

  // 9. 色相旋转（PS ±180°）
  if (hue !== 0) {
    [R, G, B] = rotateHue(R, G, B, (hue / 100) * 180);
    R = clamp01(R);
    G = clamp01(G);
    B = clamp01(B);
  }

  // 10. 饱和度 / 自然饱和度（vibrance 按色度反比，保护已饱和色）
  const lum = 0.299 * R + 0.587 * G + 0.114 * B;
  const satMul = 1 + (saturation / 100) * 0.8;
  const chroma = Math.max(R, G, B) - Math.min(R, G, B);
  const vibMul = 1 + (vibrance / 100) * 0.6 * (1 - chroma);
  const s = satMul * vibMul;
  R = (R - lum) * s + lum;
  G = (G - lum) * s + lum;
  B = (B - lum) * s + lum;

  if (mixer) [R, G, B] = applyHslMixer(R, G, B, mixer);
  if (grade) [R, G, B] = applyColorGrade(R, G, B, grade);

  // 11. 曲线：单通道先、主通道后（PS 叠加）
  if (lutC || lutR || lutG || lutB) {
    let ir = Math.round(clamp01(R) * 255);
    let ig = Math.round(clamp01(G) * 255);
    let ib = Math.round(clamp01(B) * 255);
    if (lutR) R = lutR[ir] / 255;
    if (lutG) G = lutG[ig] / 255;
    if (lutB) B = lutB[ib] / 255;
    if (lutC) {
      ir = Math.round(clamp01(R) * 255);
      ig = Math.round(clamp01(G) * 255);
      ib = Math.round(clamp01(B) * 255);
      R = lutC[ir] / 255;
      G = lutC[ig] / 255;
      B = lutC[ib] / 255;
    }
  }

  return [
    Math.round(Math.max(0, Math.min(255, R * 255))),
    Math.round(Math.max(0, Math.min(255, G * 255))),
    Math.round(Math.max(0, Math.min(255, B * 255)))
  ];
}

function applySoftLight(data: Uint8ClampedArray, amount: number): void {
  if (amount <= 0) return;
  const a = amount / 100;
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const x = data[i + c] / 255;
      const blended = x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x);
      data[i + c] = Math.round((x * (1 - a) + blended * a) * 255);
    }
  }
}

function applyGlow(data: Uint8ClampedArray, w: number, h: number, amount: number): void {
  if (amount <= 0) return;
  const a = (amount / 100) * 0.35;
  const tmp = new Uint8ClampedArray(data.length);
  tmp.set(data);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      let sr = 0, sg = 0, sb = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = ((y + dy) * w + (x + dx)) * 4;
          sr += tmp[j]; sg += tmp[j + 1]; sb += tmp[j + 2];
        }
      }
      data[i] = Math.min(255, Math.round(data[i] + (sr / 9 - data[i]) * a));
      data[i + 1] = Math.min(255, Math.round(data[i + 1] + (sg / 9 - data[i + 1]) * a));
      data[i + 2] = Math.min(255, Math.round(data[i + 2] + (sb / 9 - data[i + 2]) * a));
    }
  }
}

function applyVignette(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, w: number, h: number, amount: number): void {
  if (amount === 0) return;
  const strength = Math.abs(amount) / 100;
  const isDarken = amount > 0;
  const cx = w / 2;
  const cy = h / 2;
  const maxR = Math.sqrt(cx * cx + cy * cy);
  const grad = ctx.createRadialGradient(cx, cy, maxR * 0.25, cx, cy, maxR);
  if (isDarken) {
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${strength * 0.75})`);
  } else {
    grad.addColorStop(0, `rgba(255,255,255,${strength * 0.35})`);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
  }
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** 载图到 canvas；maxDim 限制最长边（预览降采样） */
export async function loadImageToCanvas(
  src: string,
  maxDim?: number,
): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> {
  const img = new Image();
  if (!src.startsWith('blob:') && !src.startsWith('data:')) img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = src;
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
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D 不可用');
  ctx.drawImage(img, 0, 0, w, h);
  return { canvas, ctx };
}

/** 就地写回像素（不含晕影，晕影要画在 ctx 上） */
export function applyColorAdjustToImageData(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: ColorAdjustParams,
): void {
  const p = { ...DEFAULT_PARAMS, ...params };
  const light = norm(p.light);
  const exposure = norm(p.exposure);
  const contrast = norm(p.contrast);
  const highlights = norm(p.highlights);
  const shadows = norm(p.shadows);
  const whites = norm(p.whites);
  const blacks = norm(p.blacks);
  const temperature = norm(p.temperature ?? 0);
  const tint = norm(p.tint ?? 0);
  const vibrance = norm(p.vibrance ?? 0);
  const saturation = norm(p.saturation ?? 0);
  const hue = norm(p.hue ?? 0);
  const curves = params.curves;
  const lutC = buildCurveLut(curves?.c);
  const lutR = buildCurveLut(curves?.r);
  const lutG = buildCurveLut(curves?.g);
  const lutB = buildCurveLut(curves?.b);
  const grade = isColorGradeDefault(params.colorGrade)
    ? null
    : { ...DEFAULT_COLOR_GRADE, ...params.colorGrade };
  const mixer = isHslMixerDefault(params.hslMixer)
    ? null
    : { ...DEFAULT_HSL_MIXER, ...params.hslMixer };

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const [nr, ng, nb] = adjustPixel(
      data[i], data[i + 1], data[i + 2],
      light, exposure, contrast, highlights, shadows, whites, blacks,
      temperature, tint, vibrance, saturation, hue, lutC, lutR, lutG, lutB,
      grade, mixer,
    );
    data[i] = nr;
    data[i + 1] = ng;
    data[i + 2] = nb;
  }

  if (!isCalibrationDefault(params.calibration)) {
    applyCalibrationInPlace(data, { ...DEFAULT_CALIBRATION, ...params.calibration });
  }

  applySoftLight(data, Math.max(0, Math.min(100, p.softLight ?? 0)));
  applyGlow(data, w, h, Math.max(0, Math.min(100, p.glow ?? 0)));

  const sharpness = Math.max(0, Math.min(100, p.sharpness ?? 0));
  const clarity = norm(p.clarity ?? 0);
  if (sharpness > 0 || clarity !== 0) {
    const getIdx = (x: number, y: number) => (y * w + x) * 4;
    const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    if (sharpness > 0) {
      const amount = (sharpness / 100) * 1.5;
      const tmp = new Uint8ClampedArray(data.length);
      tmp.set(data);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = getIdx(x, y);
          const blurR = (tmp[i - w * 4 - 4] + tmp[i - w * 4] + tmp[i - w * 4 + 4] +
            tmp[i - 4] + tmp[i] + tmp[i + 4] +
            tmp[i + w * 4 - 4] + tmp[i + w * 4] + tmp[i + w * 4 + 4]) / 9;
          const blurG = (tmp[i - w * 4 - 3] + tmp[i - w * 4 + 1] + tmp[i - w * 4 + 5] +
            tmp[i - 3] + tmp[i + 1] + tmp[i + 5] +
            tmp[i + w * 4 - 3] + tmp[i + w * 4 + 1] + tmp[i + w * 4 + 5]) / 9;
          const blurB = (tmp[i - w * 4 - 2] + tmp[i - w * 4 + 2] + tmp[i - w * 4 + 6] +
            tmp[i - 2] + tmp[i + 2] + tmp[i + 6] +
            tmp[i + w * 4 - 2] + tmp[i + w * 4 + 2] + tmp[i + w * 4 + 6]) / 9;
          data[i] = clamp(data[i] + (data[i] - blurR) * amount);
          data[i + 1] = clamp(data[i + 1] + (data[i + 1] - blurG) * amount);
          data[i + 2] = clamp(data[i + 2] + (data[i + 2] - blurB) * amount);
        }
      }
    }
    if (clarity !== 0 && w >= 8 && h >= 8) {
      applyClarity(data, w, h, clarity);
    }
  }
}

function applyClarity(data: Uint8ClampedArray, w: number, h: number, clarity: number): void {
  const amount = (clarity / 100) * 0.55;
  const radius = Math.max(4, Math.round(Math.min(w, h) * 0.018));
  const blur = boxBlurRgb(data, w, h, radius);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const lum = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
    const k = amount * (1 - Math.abs(lum - 0.5) * 2);
    data[i] = clamp(data[i] + (data[i] - blur[i]) * k);
    data[i + 1] = clamp(data[i + 1] + (data[i + 1] - blur[i + 1]) * k);
    data[i + 2] = clamp(data[i + 2] + (data[i + 2] - blur[i + 2]) * k);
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
  return out;
}

/**
 * 对图片应用调色参数，返回新的 data URL。
 * @param maxDim 可选：限制最长边（面板实时预览用）。不传 = 全分辨率烘焙。
 */
export async function resolveEmbeddedLut(lut?: ColorAdjustLutParams): Promise<Lut3DData | null> {
  if (isColorAdjustLutDefault(lut)) return null;
  const id = lut?.presetId;
  if (lut?.cubeText) {
    const { parseCubeFile } = await import('./lutCubeParser');
    try {
      return parseCubeFile(lut.cubeText);
    } catch {
      return null;
    }
  }
  if (!id || id === 'none' || id === 'custom') return null;
  const { ensureLutDataForPreset, loadFilmLutCatalog } = await import('./lutFilmCatalog');
  await loadFilmLutCatalog();
  return ensureLutDataForPreset(id);
}

export async function applyColorAdjust(
  imageSrc: string,
  params: ColorAdjustParams,
  maxDim?: number,
): Promise<string> {
  const { canvas, ctx } = await loadImageToCanvas(imageSrc, maxDim);
  applyColorAdjustToCanvas(canvas, ctx, params, await resolveEmbeddedLut(params.lut));
  return canvas.toDataURL('image/png');
}

/** 预览 Worker 与原尺寸导出共用同一条像素处理管线。 */
export function applyColorAdjustToCanvas(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  params: ColorAdjustParams,
  embeddedLut: Lut3DData | null = null,
): void {
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  applyColorAdjustToImageData(imageData.data, canvas.width, canvas.height, params);
  if (embeddedLut) {
    applyEmbeddedLut(imageData.data, embeddedLut, params.lut?.strength ?? 100);
  }
  if (!isOpticsDefault(params.optics)) {
    applyOptics(imageData.data, canvas.width, canvas.height, { ...DEFAULT_OPTICS, ...params.optics });
  }
  ctx.putImageData(imageData, 0, 0);
  applyVignette(ctx, canvas.width, canvas.height, norm(params.vignette ?? 0));
  if (!isLensBlurDefault(params.lensBlur) && (params.lensBlur?.amount ?? 0) > 0) {
    const after = ctx.getImageData(0, 0, canvas.width, canvas.height);
    applyLensBlur(after.data, canvas.width, canvas.height, { ...DEFAULT_LENS_BLUR, ...params.lensBlur });
    ctx.putImageData(after, 0, 0);
  }
}

/**
 * 生成 CSS filter 字符串，用于实时预览（含白/黑近似，图片输入节点上显示）
 */
export function colorAdjustToCssFilter(params: ColorAdjustParams): string {
  if (isColorAdjustDefault(params)) return '';
  const p = { ...DEFAULT_PARAMS, ...params };
  const ev = 2 ** (p.exposure / 100);
  const lift = 1 + (p.light / 100) * 0.3;
  const c = 1 + (p.contrast / 100) * 0.8;
  const sh = p.shadows / 100;
  const hl = p.highlights / 100;
  const wh = p.whites / 100;
  const bk = p.blacks / 100;
  const sat = 1 + (p.saturation ?? 0) / 100 * 0.8 + (p.vibrance ?? 0) / 100 * 0.5;
  const temp = (p.temperature ?? 0) / 100;
  const tintVal = (p.tint ?? 0) / 100;
  const hueVal = (p.hue ?? 0) / 100;
  let b = Math.max(0.3, lift * ev + sh * 0.25 + hl * 0.15);
  b *= 1 + wh * 0.2;
  b *= 1 - bk * 0.2;
  // 细节：清晰度用 contrast 近似，锐化用轻微 contrast 近似（真实锐化需 Canvas，仅 Apply 时生效）
  const clarityAdd = ((p.clarity ?? 0) / 100) * 0.15;
  const sharpAdd = ((p.sharpness ?? 0) / 100) * 0.12;
  const softAdd = ((p.softLight ?? 0) / 100) * 0.08;
  const glowAdd = ((p.glow ?? 0) / 100) * 0.1;
  const parts: string[] = [
    `brightness(${Math.max(0.3, Math.min(2, b))})`,
    `contrast(${Math.max(0.5, Math.min(2, c + clarityAdd + sharpAdd + softAdd))})`,
    `saturate(${Math.max(0, Math.min(3, sat))})`,
  ];
  const hueRot = temp * 15 + tintVal * 10 + hueVal * 180;
  if (hueRot !== 0) {
    parts.push(`hue-rotate(${hueRot}deg)`);
  }
  if (glowAdd > 0) {
    parts.push(`drop-shadow(0 0 ${8 + glowAdd * 40}px rgba(255,255,255,${0.15 + glowAdd}))`);
  }
  return parts.join(' ');
}

export function mergeColorAdjustParams(base?: ColorAdjustParams, patch?: ColorAdjustParams): ColorAdjustParams {
  return {
    ...DEFAULT_PARAMS,
    ...base,
    ...patch,
    colorGrade: { ...DEFAULT_COLOR_GRADE, ...base?.colorGrade, ...patch?.colorGrade },
    hslMixer: { ...DEFAULT_HSL_MIXER, ...base?.hslMixer, ...patch?.hslMixer },
    optics: { ...DEFAULT_OPTICS, ...base?.optics, ...patch?.optics },
    lensBlur: { ...DEFAULT_LENS_BLUR, ...base?.lensBlur, ...patch?.lensBlur },
    calibration: { ...DEFAULT_CALIBRATION, ...base?.calibration, ...patch?.calibration },
    lut: { ...DEFAULT_COLOR_ADJUST_LUT, ...base?.lut, ...patch?.lut },
  };
}

export function isColorAdjustDefault(params: ColorAdjustParams): boolean {
  const p = { ...DEFAULT_PARAMS, ...params };
  const slidersDefault = (Object.keys(DEFAULT_PARAMS) as (keyof typeof DEFAULT_PARAMS)[]).every(
    (k) => p[k] === DEFAULT_PARAMS[k],
  );
  const curvesDefault = !params.curves || (Object.keys(params.curves) as CurveChannel[]).every((ch) =>
    isDefaultCurve(params.curves?.[ch]),
  );
  return (
    slidersDefault &&
    curvesDefault &&
    isColorGradeDefault(params.colorGrade) &&
    isHslMixerDefault(params.hslMixer) &&
    isOpticsDefault(params.optics) &&
    isLensBlurDefault(params.lensBlur) &&
    isCalibrationDefault(params.calibration) &&
    isColorAdjustLutDefault(params.lut)
  );
}

function normalizeHist(hist: number[]): number[] {
  let max = 0;
  for (const v of hist) if (v > max) max = v;
  if (max === 0) return hist;
  return hist.map((v) => v / max);
}

/** 真实亮度直方图（256 桶，归一化到 0~1） */
export function computeLuminanceHistogram(data: Uint8ClampedArray): number[] {
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const y = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    hist[y < 0 ? 0 : y > 255 ? 255 : y]++;
  }
  return normalizeHist(hist);
}

/** RGB 三通道直方图，叠画用 */
export function computeRgbHistogram(data: Uint8ClampedArray): { r: number[]; g: number[]; b: number[]; y: number[] } {
  const r = new Array<number>(256).fill(0);
  const g = new Array<number>(256).fill(0);
  const b = new Array<number>(256).fill(0);
  const y = new Array<number>(256).fill(0);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    r[data[i]]++;
    g[data[i + 1]]++;
    b[data[i + 2]]++;
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    y[lum < 0 ? 0 : lum > 255 ? 255 : lum]++;
  }
  return { r: normalizeHist(r), g: normalizeHist(g), b: normalizeHist(b), y: normalizeHist(y) };
}
