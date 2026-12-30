import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EditImageLayerRecord } from '../inputImageEditImagePrimitives';

import { createEraserRasterSession } from './eraserRasterSession';
import type { EraserSaveTicket } from './layerEraserSave';
import { exportEraserCanvas } from './exportEraserCanvas';

export type EraserSavePorts = { prepareSave?: (snapshotCurrent: () => boolean) => EraserSaveTicket;
  onSave?: (blob: Blob) => void; onReady?: () => void };

export function useEraserRaster(layer: EditImageLayerRecord, ports: EraserSavePorts) {
  const canvas = useRef<HTMLCanvasElement>(null), latest = useRef({ layer, ports });
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const session = useMemo(() => createEraserRasterSession(() => canvas.current), []);
  const url=layer.content;
  useLayoutEffect(() => { latest.current = { layer, ports }; });
  const cancelSave = () => { if (timer.current !== null) clearTimeout(timer.current); timer.current = null; };
  // Attribute-only updates (opacity, bounds, name) never reset the raster working copy.
  useLayoutEffect(() => {
    let cancelled = false; cancelSave(); session.reset(); setSize(null);
    if (!url) return;
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      const current = latest.current.layer;
      const width = Math.max(1, Math.round(current.resultWidth || img.naturalWidth || img.width || current.bounds.width));
      const height = Math.max(1, Math.round(current.resultHeight || img.naturalHeight || img.height || current.bounds.height));
      if (session.load(img, width, height)) setSize({ width, height });
    };
    img.src = url;
    return () => { cancelled = true; img.onload = null; cancelSave(); session.reset(); };
  }, [layer.id, layer.content, layer.resultWidth, layer.resultHeight, url, session]);
  useEffect(() => { if (size) latest.current.ports.onReady?.(); }, [size]);
  return { canvas, size, session, cancelSave,
    scheduleSave() {
      cancelSave(); const originPorts = latest.current.ports, valid = session.snapshotCurrent();
      // Snapshot before a layer switch can unmount the working canvas.
      if (originPorts.prepareSave && canvas.current && valid()) {
        const ticket = originPorts.prepareSave(valid);
        void exportEraserCanvas(canvas.current, ticket);
        return;
      }
      timer.current = setTimeout(() => {
        timer.current = null; if (!valid() || !canvas.current) return;
        // Preserve the scheduling render's document identity; properties alone do not cancel this timer.
        void exportEraserCanvas(canvas.current, undefined, blob => { if (valid()) originPorts.onSave?.(blob); });
      }, 120);
    },
  };
}
