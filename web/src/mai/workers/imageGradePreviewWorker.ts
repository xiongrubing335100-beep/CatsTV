import { applyColorAdjustToCanvas, isColorAdjustDefault, type ColorAdjustParams } from '../utils/colorAdjustProcessor';
import { applyLutToImageData } from '../utils/lutProcessor';
import type { Lut3DData } from '../utils/lut3dCore';

export type GradePreviewRequest = {
  id: number; imageSrc: string; params: ColorAdjustParams;
  lut?: Lut3DData | null; strength?: number; embeddedLut?: Lut3DData | null;
};

let source: ImageData | undefined;
let pending: GradePreviewRequest | undefined;
let busy = false;

// 每个打开的编辑器独占一个 Worker；保留一份 1024px 源像素，只处理最新待办。
self.onmessage = async ({ data }: MessageEvent<GradePreviewRequest>) => {
  pending = data;
  if (busy) return;
  busy = true;
  while (pending) {
    const request = pending;
    pending = undefined;
    try {
      if (!source) {
        const response = await fetch(request.imageSrc);
        if (!response.ok) throw new Error('预览图片加载失败');
        const bitmap = await createImageBitmap(await response.blob());
        try {
          const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
          const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          source = ctx.getImageData(0, 0, canvas.width, canvas.height);
        } finally { bitmap.close(); }
      }
      if (pending) continue;
      const canvas = new OffscreenCanvas(source.width, source.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      const pixels = new ImageData(new Uint8ClampedArray(source.data), source.width, source.height);
      if (request.lut) applyLutToImageData(pixels.data, request.lut, request.strength ?? 100);
      ctx.putImageData(pixels, 0, 0);
      if (!isColorAdjustDefault(request.params)) applyColorAdjustToCanvas(canvas, ctx, request.params, request.embeddedLut);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      self.postMessage({ id: request.id, blob });
    } catch (error) {
      self.postMessage({ id: request.id, error: String(error) });
    }
  }
  busy = false;
};
