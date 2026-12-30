/** 360 全景视窗比例预设（smart-canvas） */

export type PanoramaRatioKey =
  | 'square'
  | 'portrait'
  | 'landscape'
  | 'portrait43'
  | 'landscape43'
  | 'story'
  | 'wide'
  | 'ultrawide'
  | 'ultratall'
  | 'custom';

export interface PanoramaRatio {
  w: number;
  h: number;
}

export const PANORAMA_RATIO_PRESETS: Record<Exclude<PanoramaRatioKey, 'custom'>, PanoramaRatio> = {
  square: { w: 1, h: 1 },
  portrait: { w: 2, h: 3 },
  landscape: { w: 3, h: 2 },
  portrait43: { w: 3, h: 4 },
  landscape43: { w: 4, h: 3 },
  story: { w: 9, h: 16 },
  wide: { w: 16, h: 9 },
  ultrawide: { w: 21, h: 9 },
  ultratall: { w: 9, h: 21 },
};

export const PANORAMA_RATIO_OPTIONS: { key: PanoramaRatioKey; label: string }[] = [
  { key: 'square', label: '1:1' },
  { key: 'portrait', label: '2:3' },
  { key: 'landscape', label: '3:2' },
  { key: 'portrait43', label: '3:4' },
  { key: 'landscape43', label: '4:3' },
  { key: 'story', label: '9:16' },
  { key: 'wide', label: '16:9' },
  { key: 'ultrawide', label: '21:9' },
  { key: 'ultratall', label: '9:21' },
  { key: 'custom', label: '自定义' },
];

export const DEFAULT_PANORAMA_FOV = 75;

export function getPanoramaRatio(
  ratioKey: PanoramaRatioKey,
  customW: number,
  customH: number,
): PanoramaRatio {
  const preset = PANORAMA_RATIO_PRESETS[ratioKey as Exclude<PanoramaRatioKey, 'custom'>];
  if (preset) return preset;
  return {
    w: Math.max(1, Number(customW) || 16),
    h: Math.max(1, Number(customH) || 9),
  };
}

/** 导出/渲染分辨率：长边 1536px */
export function getPanoramaRenderResolution(
  ratioKey: PanoramaRatioKey,
  customW: number,
  customH: number,
): { w: number; h: number } {
  const longSide = 1536;
  const ratio = getPanoramaRatio(ratioKey, customW, customH);
  const aspect = ratio.w / Math.max(1, ratio.h);
  if (aspect >= 1) {
    return { w: longSide, h: Math.max(1, Math.round(longSide / aspect)) };
  }
  return { w: Math.max(1, Math.round(longSide * aspect)), h: longSide };
}
