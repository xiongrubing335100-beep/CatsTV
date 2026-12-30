import { derivedResultPosition } from "@/lib/canvas/canvas-generation-layout";
import { ensureMediaNodeMinimumSize } from "@/lib/canvas/canvas-node-size";
import type { CanvasNodeData } from "@/types/canvas";
import { hasEditableVideo } from "./videoActions";

export function videoEditDraftGeometry(nodes: CanvasNodeData[], source: CanvasNodeData, draft: CanvasNodeData) {
    // Portrait clips can have a saved width below the editor's minimum. Plan for
    // the draft's rendered size so opening the editor cannot grow it into a neighbour.
    const { width, height } = hasEditableVideo(source) ? ensureMediaNodeMinimumSize(draft) : draft;
    return { width, height, position: derivedResultPosition(nodes, source, { width, height }) };
}
