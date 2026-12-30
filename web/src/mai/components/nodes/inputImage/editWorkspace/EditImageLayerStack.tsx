import React from 'react';
import { EditImageLayerOverlay, type EditImageLayerRecord } from '../inputImageEditImagePrimitives';
import type { ImageBoundsRect } from '../../../../utils/imageCoverLayout';

type Props = {
  layers: EditImageLayerRecord[]; canvasNodeId: string;
  nodeWidth: number; nodeHeight: number; naturalWidth: number; naturalHeight: number;
  erasing: boolean; activeLayerId?: string; readyLayerKey: string | null;
  preview: { layerId: string; bounds: ImageBoundsRect } | null;
};

/** Shared display-only stack for the workspace and inline editor; geometry stays in natural-image units. */
export const EditImageLayerStack = React.memo(function EditImageLayerStack(p: Props) {
  if (!p.layers.length || !(p.naturalWidth > 0 && p.nodeWidth > 0)) return null;
  return <div className="pointer-events-none absolute inset-0 overflow-hidden">
    {p.layers.map(layer => p.erasing && p.activeLayerId === layer.id && p.readyLayerKey === `${layer.id}:${layer.content}`
      ? null : <EditImageLayerOverlay key={layer.id} layer={layer} canvasNodeId={p.canvasNodeId}
          boundsOverride={p.preview?.layerId === layer.id ? p.preview.bounds : undefined}
          nodeWidth={p.nodeWidth} nodeHeight={p.nodeHeight} naturalWidth={p.naturalWidth} naturalHeight={p.naturalHeight} />)}
  </div>;
});
