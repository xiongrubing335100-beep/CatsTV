import { useLayoutEffect, useState } from 'react';

export type CanvasContainerRect = { top: number; left: number; width: number; height: number };

/** 读取画布容器的视口位置，用于让全屏浮层只覆盖画布区域；找不到容器时返回 null。 */
export function useCanvasContainerRect(enabled = true): CanvasContainerRect | null {
  const [rect, setRect] = useState<CanvasContainerRect | null>(null);
  useLayoutEffect(() => {
    if (!enabled) return;
    const el = document.querySelector<HTMLElement>('[data-canvas-container="true"]');
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [enabled]);
  return rect;
}
