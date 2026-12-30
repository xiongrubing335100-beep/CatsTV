import type { EraserSaveTicket } from './layerEraserSave';

export async function exportEraserCanvas(canvas: Pick<HTMLCanvasElement, 'toBlob'>,
  ticket: EraserSaveTicket | undefined, legacySave?: (blob: Blob) => void) {
  try {
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png', 0.95));
    if (!blob) throw new Error('橡皮图层导出失败');
    if (ticket) await ticket.save(blob); else legacySave?.(blob);
  } catch (error) { if (ticket) ticket.fail(error); else console.error('Eraser canvas export failed', error); }
}
