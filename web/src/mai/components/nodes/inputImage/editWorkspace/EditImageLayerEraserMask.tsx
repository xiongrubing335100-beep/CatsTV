import React, { useRef } from 'react';
import type { EditImageLayerRecord } from '../inputImageEditImagePrimitives';
import { getImageContainRectInBounds, imageFitRectToNodeDisplayRect } from '../../../../utils/imageCoverLayout';
import { editImageBrushFeatherOuterSize, scaleEditImageEraserBrushToLayer } from '../utils/editImageEraserBrush';
import { useEraserRaster, type EraserSavePorts } from './useEraserRaster';

type Props = EraserSavePorts & { layer: EditImageLayerRecord; nodeWidth: number; nodeHeight: number;
  naturalWidth: number; naturalHeight: number; isDark: boolean; onClose: () => void;
  eraserBrushWidth: number; eraserBrushOpacity: number; eraserBrushFeather: number };

/** Presentation/coordinates only; the working raster and save validity have separate owners. */
export function EditImageLayerEraserMask(p: Props) {
  const raster = useEraserRaster(p.layer, p), cursor = useRef<HTMLDivElement>(null);
  const width = raster.size?.width || 1, height = raster.size?.height || 1;
  const fit = getImageContainRectInBounds(p.layer.bounds, width, height);
  const display = imageFitRectToNodeDisplayRect(fit, p.nodeWidth, p.nodeHeight, p.naturalWidth, p.naturalHeight);
  const brush = scaleEditImageEraserBrushToLayer(p.eraserBrushWidth, p.eraserBrushFeather, width / Math.max(1, fit.width));
  const brushSize = Math.max(8, brush.width / width * display.width);
  const featherSize = Math.max(brushSize, editImageBrushFeatherOuterSize(brushSize, brush.feather / width * display.width));
  function hideCursor() { if (cursor.current) cursor.current.style.display = 'none'; }
  function point(event: React.PointerEvent<HTMLDivElement>) {
    if (!raster.size) return null;
    const rect = event.currentTarget.getBoundingClientRect(), x = event.clientX - rect.left, y = event.clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) { hideCursor(); return null; }
    const rx = x / Math.max(1, rect.width), ry = y / Math.max(1, rect.height);
    if (cursor.current) { cursor.current.style.display = 'block'; cursor.current.style.left = `${rx * 100}%`; cursor.current.style.top = `${ry * 100}%`; }
    return { x: rx * width, y: ry * height };
  }
  function finish() { if (raster.session.finish()) raster.scheduleSave(); }
  return <div className="absolute z-40 overflow-hidden rounded-2xl" style={{
    visibility: raster.size ? 'visible' : 'hidden', pointerEvents: raster.size ? 'auto' : 'none',
    left: `${display.left / p.nodeWidth * 100}%`, top: `${display.top / p.nodeHeight * 100}%`,
    width: `${display.width / p.nodeWidth * 100}%`, height: `${display.height / p.nodeHeight * 100}%`,
  }} onMouseDown={event => event.stopPropagation()} onContextMenu={event => event.preventDefault()}
    onPointerDown={event => {
      if (event.button !== 0) return; const at = point(event); if (!at) return;
      event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture?.(event.pointerId);
      raster.cancelSave(); raster.session.begin(at, { width: brush.width, feather: brush.feather, opacity: p.eraserBrushOpacity });
    }} onPointerMove={event => {
      const at = point(event); if (!at || !raster.session.isDrawing()) return;
      event.preventDefault(); raster.session.move(at);
    }}
    onPointerUp={event => { event.currentTarget.releasePointerCapture?.(event.pointerId); finish(); }}
    onPointerCancel={finish} onPointerLeave={() => { hideCursor(); finish(); }}>
    <canvas ref={raster.canvas} className="block h-full w-full max-w-none" />
    <div ref={cursor} className="pointer-events-none absolute" style={{ display: 'none' }}>
      {featherSize > brushSize + 1 && <div className="absolute rounded-full border border-dashed border-white/55"
        style={{ width: featherSize, height: featherSize, transform: 'translate(-50%, -50%)', boxShadow: '0 0 0 1px rgba(0,0,0,0.35)' }} />}
      <div className="absolute rounded-full border border-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.65)]" style={{
        width: brushSize, height: brushSize, transform: 'translate(-50%, -50%)',
        backgroundColor: `rgba(255,255,255,${Math.max(0.06, Math.min(0.28, p.eraserBrushOpacity / 250))})`,
      }} />
    </div>
  </div>;
}
