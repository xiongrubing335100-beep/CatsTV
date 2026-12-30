import { MultiImageConnectionDial } from './MultiImageConnectionDial';
import { ReverseBatchConnectionDial } from './ReverseBatchConnectionDial';

export type CanvasBatchConnectionDialSelection = {
    nodeIds: string[];
    dialPosition: { x: number; y: number };
} | null;

/** Viewport-fixed batch connect dials; not part of canvas-world transform. */
export function CanvasBatchConnectionDials({
    multiImageSelection,
    reverseBatchSelection,
    viewZoom,
    viewOffset,
    isDark,
    onStartMultiConnection,
    onStartReverseBatchConnection,
}: {
    multiImageSelection: CanvasBatchConnectionDialSelection;
    reverseBatchSelection: CanvasBatchConnectionDialSelection;
    viewZoom: number;
    viewOffset: { x: number; y: number };
    isDark: boolean;
    onStartMultiConnection: (sourceNodeIds: string[], event: React.PointerEvent) => void;
    onStartReverseBatchConnection: (targetNodeIds: string[], event: React.PointerEvent) => void;
}) {
    if (!multiImageSelection && !reverseBatchSelection) return null;
    return (
        <>
            {multiImageSelection && (
                <MultiImageConnectionDial
                    visible={true}
                    nodeIds={multiImageSelection.nodeIds}
                    position={multiImageSelection.dialPosition}
                    viewZoom={viewZoom}
                    viewOffset={viewOffset}
                    isDark={isDark}
                    onStartConnection={onStartMultiConnection}
                />
            )}
            {reverseBatchSelection && (
                <ReverseBatchConnectionDial
                    visible={true}
                    nodeIds={reverseBatchSelection.nodeIds}
                    position={reverseBatchSelection.dialPosition}
                    viewZoom={viewZoom}
                    viewOffset={viewOffset}
                    isDark={isDark}
                    onStartConnection={onStartReverseBatchConnection}
                />
            )}
        </>
    );
}
