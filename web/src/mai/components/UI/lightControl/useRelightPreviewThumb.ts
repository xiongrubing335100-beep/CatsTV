import { useEffect, useState } from 'react';
import { bitmapToJpegDataUrl, isRelightLocalDiskUrl, loadRelightBitmap } from './relightPreviewSource';

const THUMB_CACHE = new Map<string, string>();

export type RelightPreviewThumbOptions = {
  /**
   * 缓存未命中时是否先显示原 URL。
   * 重打光默认 true；角度立方体传 false，避免先闪一帧全分辨率原图。
   */
  fallbackToSource?: boolean;
};

/**
 * 重打光球体中心卡 / 角度立方体贴图只用小缩略图，避免拖动时解码/合成全分辨率原图。
 */
export function useRelightPreviewThumb(
  sourceUrl?: string,
  maxEdge = 96,
  options?: RelightPreviewThumbOptions,
): string | undefined {
  const fallbackToSource = options?.fallbackToSource !== false;
  const [thumbUrl, setThumbUrl] = useState<string | undefined>(() => {
    if (!sourceUrl) return undefined;
    const cached = THUMB_CACHE.get(sourceUrl);
    if (cached) return cached;
    // 本机 asset 地址不能直接当 WebGL 贴图，等读盘缩略图出来再给球体。
    if (isRelightLocalDiskUrl(sourceUrl)) return undefined;
    return fallbackToSource ? sourceUrl : undefined;
  });

  useEffect(() => {
    if (!sourceUrl) {
      setThumbUrl(undefined);
      return;
    }

    const cached = THUMB_CACHE.get(sourceUrl);
    if (cached) {
      setThumbUrl(cached);
      return;
    }

    let cancelled = false;
    if (isRelightLocalDiskUrl(sourceUrl)) {
      setThumbUrl(undefined);
      void loadRelightBitmap(sourceUrl)
        .then((bitmap) => {
          if (cancelled) {
            bitmap.close();
            return;
          }
          try {
            const dataUrl = bitmapToJpegDataUrl(bitmap, maxEdge);
            bitmap.close();
            THUMB_CACHE.set(sourceUrl, dataUrl);
            if (THUMB_CACHE.size > 24) {
              const oldest = THUMB_CACHE.keys().next().value;
              if (oldest) THUMB_CACHE.delete(oldest);
            }
            setThumbUrl(dataUrl);
          } catch {
            bitmap.close();
            if (!cancelled) setThumbUrl(undefined);
          }
        })
        .catch(() => {
          if (!cancelled) setThumbUrl(undefined);
        });
      return () => {
        cancelled = true;
      };
    }

    const image = new Image();
    image.decoding = 'async';
    if (!sourceUrl.startsWith('blob:') && !sourceUrl.startsWith('data:')) {
      image.crossOrigin = 'anonymous';
    }

    image.onload = () => {
      if (cancelled) return;
      try {
        const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
        const width = Math.max(1, Math.round((image.naturalWidth || maxEdge) * scale));
        const height = Math.max(1, Math.round((image.naturalHeight || maxEdge) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setThumbUrl(sourceUrl);
          return;
        }
        ctx.drawImage(image, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        THUMB_CACHE.set(sourceUrl, dataUrl);
        if (THUMB_CACHE.size > 24) {
          const oldest = THUMB_CACHE.keys().next().value;
          if (oldest) THUMB_CACHE.delete(oldest);
        }
        setThumbUrl(dataUrl);
      } catch {
        setThumbUrl(sourceUrl);
      }
    };

    image.onerror = () => {
      if (!cancelled) setThumbUrl(sourceUrl);
    };

    image.src = sourceUrl;
    if (fallbackToSource) {
      setThumbUrl(sourceUrl);
    }

    return () => {
      cancelled = true;
    };
  }, [sourceUrl, maxEdge, fallbackToSource]);

  return thumbUrl;
}
