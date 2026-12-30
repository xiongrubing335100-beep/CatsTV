import { editImageEraserStrokeSpacing, paintEditImageEraserDot } from '../utils/editImageEraserBrush';

export type EraserPoint = { x: number; y: number };
export type EraserBrush = { width: number; opacity: number; feather: number };

/** Mutable raster working copy. React owns layout, never the per-pointer pixel loop. */
export function createEraserRasterSession(canvas: () => HTMLCanvasElement | null) {
  let revision = 0, ready = false, last: EraserPoint | null = null, brush: EraserBrush | null = null;
  function dot(ctx: CanvasRenderingContext2D, point: EraserPoint, current: EraserBrush) {
    paintEditImageEraserDot(ctx, point.x, point.y, Math.max(0.5, current.width / 2),
      Math.max(0, current.feather), Math.min(1, Math.max(0.05, current.opacity / 100)));
  }
  function paint(draw: (ctx: CanvasRenderingContext2D) => void) {
    const ctx = canvas()?.getContext('2d'); if (!ctx) return;
    ctx.save();
    try { ctx.globalCompositeOperation = 'destination-out'; draw(ctx); }
    finally { ctx.restore(); }
  }
  const session = {
    reset() { revision++; ready = false; last = null; brush = null; },
    load(image: CanvasImageSource, width: number, height: number) {
      session.reset(); const target = canvas(); if (!target) return false;
      target.width = width; target.height = height;
      const ctx = target.getContext('2d'); if (!ctx) return false;
      ctx.drawImage(image, 0, 0, width, height); ready = true; return true;
    },
    begin(point: EraserPoint, nextBrush: EraserBrush) {
      if (!ready) return false;
      revision++; last = point; brush = { ...nextBrush }; paint(ctx => dot(ctx, point, brush!)); return true;
    },
    move(point: EraserPoint) {
      if (!ready || !last || !brush) return false;
      const previous = last, current = brush, distance = Math.hypot(point.x - previous.x, point.y - previous.y);
      if (distance < 1) return false;
      revision++; last = point;
      paint(ctx => {
        const steps = Math.max(1, Math.ceil(distance / editImageEraserStrokeSpacing(current.width)));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          dot(ctx, { x: previous.x + (point.x - previous.x) * t, y: previous.y + (point.y - previous.y) * t }, current);
        }
      });
      return true;
    },
    isDrawing() { return !!last; },
    finish() { const drawing = !!last; last = null; brush = null; return drawing; },
    snapshotCurrent() { const exported = revision; return () => ready && !last && revision === exported; },
  };
  return session;
}
