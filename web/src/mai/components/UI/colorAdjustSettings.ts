import type {
    CalibrationParams,
    ColorAdjustParams,
    ColorGradingParams,
    HslMixerParams,
    LensBlurParams,
    OpticsParams,
} from '../../utils/colorAdjustProcessor';
import { DEFAULT_COLOR_ADJUST_PARAMS, mergeColorAdjustParams } from '../../utils/colorAdjustProcessor';
import { isDefaultCurve } from '../../utils/colorAdjustCurves';

export interface SliderDef {
  key: keyof ColorAdjustParams;
  label: string;
  min: number;
  max: number;
  gradient?: string;
}

const LIGHT_SLIDERS: SliderDef[] = [
  { key: 'light', label: '亮度', min: -100, max: 100 },
  { key: 'exposure', label: '曝光', min: -100, max: 100 },
  { key: 'contrast', label: '对比度', min: -100, max: 100 },
  { key: 'highlights', label: '高光', min: -100, max: 100 },
  { key: 'shadows', label: '阴影', min: -100, max: 100 },
  { key: 'whites', label: '白色', min: -100, max: 100 },
  { key: 'blacks', label: '黑色', min: -100, max: 100 },
];

const COLOR_SLIDERS: SliderDef[] = [
  { key: 'temperature', label: '色温', min: -100, max: 100, gradient: 'linear-gradient(90deg,#38bdf8,#fef08a)' },
  { key: 'tint', label: '色调', min: -100, max: 100, gradient: 'linear-gradient(90deg,#4ade80,#f472b6)' },
  { key: 'vibrance', label: '自然饱和度', min: -100, max: 100 },
  { key: 'saturation', label: '饱和度', min: -100, max: 100 },
  { key: 'hue', label: '色相', min: -100, max: 100, gradient: 'linear-gradient(90deg,red,yellow,lime,cyan,blue,magenta,red)' },
];

const DETAIL_SLIDERS: SliderDef[] = [
  { key: 'sharpness', label: '锐化', min: 0, max: 100 },
  { key: 'clarity', label: '清晰度', min: -100, max: 100 },
];

const EFFECT_SLIDERS: SliderDef[] = [
  { key: 'vignette', label: '晕影', min: -100, max: 100 },
  { key: 'softLight', label: '柔光', min: 0, max: 100 },
  { key: 'glow', label: '辉光', min: 0, max: 100 },
];

export type SectionId = 'light' | 'color' | 'effect' | 'curves' | 'mixer' | 'grade' | 'detail' | 'optics' | 'lensBlur' | 'calibration' | 'lut';

export const SECTIONS: { id: SectionId; title: string; sliders?: SliderDef[] }[] = [
  { id: 'light', title: '光影', sliders: LIGHT_SLIDERS },
  { id: 'color', title: '颜色', sliders: COLOR_SLIDERS },
  { id: 'effect', title: '效果', sliders: EFFECT_SLIDERS },
  { id: 'curves', title: '曲线' },
  { id: 'mixer', title: '混色器' },
  { id: 'grade', title: '颜色分级' },
  { id: 'detail', title: '细节', sliders: DETAIL_SLIDERS },
  { id: 'optics', title: '光学' },
  { id: 'lensBlur', title: '镜头模糊' },
  { id: 'calibration', title: '校准' },
  { id: 'lut', title: 'LUT' },
];

export const SECTION_KEYS: Record<SectionId, (keyof typeof DEFAULT_COLOR_ADJUST_PARAMS)[]> = {
  light: ['light', 'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
  color: ['temperature', 'tint', 'vibrance', 'saturation', 'hue'],
  effect: ['vignette', 'softLight', 'glow'],
  detail: ['sharpness', 'clarity'],
  curves: [],
  mixer: [],
  grade: [],
  optics: [],
  lensBlur: [],
  calibration: [],
  lut: [],
};

export const OPTICS_SLIDERS: { key: keyof OpticsParams; label: string; min: number; max: number }[] = [
  { key: 'distortion', label: '畸变', min: -100, max: 100 },
  { key: 'caRed', label: '红青边', min: -100, max: 100 },
  { key: 'caBlue', label: '蓝黄边', min: -100, max: 100 },
];

export const BLUR_SLIDERS: { key: keyof LensBlurParams; label: string; min: number; max: number }[] = [
  { key: 'amount', label: '数量', min: 0, max: 100 },
  { key: 'focal', label: '焦点', min: 0, max: 100 },
  { key: 'highlights', label: '高光', min: 0, max: 100 },
];

export const CAL_SLIDERS: { key: keyof CalibrationParams; label: string; min: number; max: number }[] = [
  { key: 'shadowTint', label: '阴影色调', min: -100, max: 100 },
  { key: 'redHue', label: '红原色相', min: -100, max: 100 },
  { key: 'redSat', label: '红原饱和', min: -100, max: 100 },
  { key: 'greenHue', label: '绿原色相', min: -100, max: 100 },
  { key: 'greenSat', label: '绿原饱和', min: -100, max: 100 },
  { key: 'blueHue', label: '蓝原色相', min: -100, max: 100 },
  { key: 'blueSat', label: '蓝原饱和', min: -100, max: 100 },
];

export const MIXER_SLIDERS: { key: keyof HslMixerParams; label: string; gradient: string }[] = [
  { key: 'red', label: '红', gradient: 'linear-gradient(90deg,#7f1d1d,#ef4444)' },
  { key: 'orange', label: '橙', gradient: 'linear-gradient(90deg,#7c2d12,#f97316)' },
  { key: 'yellow', label: '黄', gradient: 'linear-gradient(90deg,#713f12,#eab308)' },
  { key: 'green', label: '绿', gradient: 'linear-gradient(90deg,#14532d,#22c55e)' },
  { key: 'aqua', label: '青', gradient: 'linear-gradient(90deg,#155e75,#22d3ee)' },
  { key: 'blue', label: '蓝', gradient: 'linear-gradient(90deg,#1e3a8a,#3b82f6)' },
  { key: 'purple', label: '紫', gradient: 'linear-gradient(90deg,#581c87,#a855f7)' },
  { key: 'magenta', label: '品红', gradient: 'linear-gradient(90deg,#831843,#ec4899)' },
];

export const GRADE_ZONES: { title: string; hue: keyof ColorGradingParams; sat: keyof ColorGradingParams; lum: keyof ColorGradingParams }[] = [
  { title: '阴影', hue: 'shadowsHue', sat: 'shadowsSat', lum: 'shadowsLum' },
  { title: '中间调', hue: 'midsHue', sat: 'midsSat', lum: 'midsLum' },
  { title: '高光', hue: 'highlightsHue', sat: 'highlightsSat', lum: 'highlightsLum' },
];

export function maskBypassed(
  params: ColorAdjustParams,
  bypassed: Partial<Record<SectionId, boolean>>,
): ColorAdjustParams {
  const next: ColorAdjustParams = { ...params };
  (Object.keys(SECTION_KEYS) as SectionId[]).forEach((id) => {
    if (!bypassed[id]) return;
    SECTION_KEYS[id].forEach((k) => {
      next[k] = DEFAULT_COLOR_ADJUST_PARAMS[k];
    });
    if (id === 'curves') next.curves = undefined;
    if (id === 'mixer') next.hslMixer = undefined;
    if (id === 'grade') next.colorGrade = undefined;
    if (id === 'optics') next.optics = undefined;
    if (id === 'lensBlur') next.lensBlur = undefined;
    if (id === 'calibration') next.calibration = undefined;
    if (id === 'lut') next.lut = undefined;
  });
  return next;
}

export async function sampleContainedRgb(
  src: string,
  box: HTMLElement,
  clientX: number,
  clientY: number,
): Promise<{ r: number; g: number; b: number } | null> {
  const img = new Image();
  if (!src.startsWith('blob:') && !src.startsWith('data:')) img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('sample failed'));
    img.src = src;
  });
  const rect = box.getBoundingClientRect();
  const scale = Math.min(rect.width / img.naturalWidth, rect.height / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  const left = rect.left + (rect.width - dw) / 2;
  const top = rect.top + (rect.height - dh) / 2;
  const px = Math.round((clientX - left) / scale);
  const py = Math.round((clientY - top) / scale);
  if (px < 0 || py < 0 || px >= img.naturalWidth || py >= img.naturalHeight) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, px, py, 1, 1, 0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return { r, g, b };
}

export function initParams(saved?: ColorAdjustParams): ColorAdjustParams {
  return mergeColorAdjustParams(DEFAULT_COLOR_ADJUST_PARAMS, saved);
}

export function sectionHasEdits(id: SectionId, params: ColorAdjustParams): boolean {
  const keys = SECTION_KEYS[id];
  if (keys.length > 0) {
    return keys.some((k) => (params[k] ?? DEFAULT_COLOR_ADJUST_PARAMS[k]) !== DEFAULT_COLOR_ADJUST_PARAMS[k]);
  }
  if (id === 'curves') {
    if (!params.curves) return false;
    return Object.values(params.curves).some((pts) => pts && pts.length > 0 && !isDefaultCurve(pts));
  }
  if (id === 'mixer') {
    return Boolean(params.hslMixer && Object.values(params.hslMixer).some((v) => v !== 0));
  }
  if (id === 'grade') {
    return Boolean(params.colorGrade && Object.values(params.colorGrade).some((v) => v !== 0));
  }
  if (id === 'optics') {
    return Boolean(params.optics && Object.values(params.optics).some((v) => v !== 0));
  }
  if (id === 'lensBlur') {
    return Boolean(params.lensBlur && Object.values(params.lensBlur).some((v) => v !== 0));
  }
  if (id === 'calibration') {
    return Boolean(params.calibration && Object.values(params.calibration).some((v) => v !== 0));
  }
  if (id === 'lut') {
    return Boolean(params.lut?.customName || params.lut?.cubeText);
  }
  return false;
}

