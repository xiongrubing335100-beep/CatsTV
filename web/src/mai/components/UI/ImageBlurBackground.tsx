import React, { memo, useEffect, useRef } from 'react';

/** 只在换图时生成一次 256px 模糊底图，拖动/缩放不重新解码或计算模糊。 */
export const ImageBlurBackground = memo(function ImageBlurBackground({ src, isDark = true }: { src: string; isDark?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, 256, 256);
    if (!src) return;
    const img = new Image();
    img.onload = () => {
      const scale = 320 / Math.min(img.naturalWidth, img.naturalHeight);
      const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
      ctx.filter = 'blur(12px)';
      ctx.drawImage(img, (256 - w) / 2, (256 - h) / 2, w, h);
    };
    img.src = src;
    return () => { img.onload = null; };
  }, [src]);
  return <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden data-image-blur-background>
    <canvas ref={ref} width={256} height={256} className="absolute inset-0 h-full w-full" />
    <div className={`absolute inset-0 ${isDark ? 'bg-black/60' : 'bg-white/60'}`} />
  </div>;
});
