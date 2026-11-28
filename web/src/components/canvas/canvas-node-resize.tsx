import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { getNodeMinSize, shouldKeepAspectRatio } from "@/lib/canvas/node-registry";
import { storyboardMinNodeHeight } from "@/lib/canvas/canvas-storyboard-layout";
import { CanvasNodeType, type CanvasNodeData, type Position } from "@/types/canvas";

const cornerStyles = {
    "top-left": "-left-[14px] -top-[14px] cursor-nwse-resize",
    "top-right": "-right-[14px] -top-[14px] cursor-nesw-resize",
    "bottom-left": "-bottom-[14px] -left-[14px] cursor-nesw-resize",
    "bottom-right": "-bottom-[14px] -right-[14px] cursor-nwse-resize",
};

type Side = "left" | "right";
type Handle = keyof typeof cornerStyles | Side;
type Resize = (nodeId: string, width: number, height: number, position: Position) => void;

function resizeFrom(node: CanvasNodeData, handle: Handle, dx: number, dy: number, onResize: Resize) {
    const fromLeft = handle.endsWith("left");
    const fromTop = handle.startsWith("top");
    const horizontal = handle === "left" || handle === "right";
    const min = getNodeMinSize(node.type);
    const minWidth = horizontal ? Math.min(min.width, node.width) : min.width;
    const minHeight = node.type === CanvasNodeType.Script ? storyboardMinNodeHeight(node.metadata?.storyboardComposerHeight) || min.height : min.height;
    let width = Math.max(minWidth, node.width + (fromLeft ? -dx : dx));
    let height = horizontal ? node.height : Math.max(minHeight, node.height + (fromTop ? -dy : dy));

    if (!horizontal && shouldKeepAspectRatio(node)) {
        const ratio = (node.metadata?.naturalWidth || node.width) / (node.metadata?.naturalHeight || node.height || 1);
        if (Math.abs(dx) >= Math.abs(dy)) height = width / ratio;
        else width = height * ratio;
        if (height < minHeight) {
            height = minHeight;
            width = height * ratio;
        }
        if (width < minWidth) {
            width = minWidth;
            height = width / ratio;
        }
    }

    onResize(node.id, width, height, {
        x: fromLeft ? node.position.x + node.width - width : node.position.x,
        y: fromTop ? node.position.y + node.height - height : node.position.y,
    });
}

export function CanvasNodeResizeHandles({ node, scale, visible, allowWidthResize, onResize }: {
    node: CanvasNodeData;
    scale: number;
    visible: boolean;
    allowWidthResize: boolean;
    onResize: Resize;
}) {
    const [dragging, setDragging] = useState(false);
    const session = useRef<{ pointerId: number; node: CanvasNodeData; handle: Handle; scale: number; x: number; y: number } | null>(null);
    const showEdges = allowWidthResize && !node.metadata?.workflowSlot && !node.metadata?.reusableWorkflow
        && (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Video);

    const start = (event: PointerEvent<HTMLElement>, handle: Handle) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.stopPropagation();
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        session.current = { pointerId: event.pointerId, node, handle, scale, x: event.clientX, y: event.clientY };
        setDragging(true);
    };
    const move = (event: PointerEvent<HTMLElement>) => {
        const current = session.current;
        if (current?.pointerId !== event.pointerId) return;
        event.stopPropagation();
        resizeFrom(current.node, current.handle, (event.clientX - current.x) / current.scale, (event.clientY - current.y) / current.scale, onResize);
    };
    const finish = (event: PointerEvent<HTMLElement>) => {
        if (session.current?.pointerId !== event.pointerId) return;
        session.current = null;
        setDragging(false);
    };
    const keyboardResize = (event: KeyboardEvent<HTMLButtonElement>, side: Side) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        event.stopPropagation();
        resizeFrom(node, side, event.key === "ArrowLeft" ? -16 : 16, 0, onResize);
    };
    const pointerHandlers = (handle: Handle) => ({
        onPointerDown: (event: PointerEvent<HTMLElement>) => start(event, handle),
        onPointerMove: move,
        onLostPointerCapture: finish,
    });

    if (!visible && !dragging) return null;
    return <>
        {(Object.keys(cornerStyles) as (keyof typeof cornerStyles)[]).map(corner => (
            <div key={corner} className={`absolute z-[var(--node-z-handle)] size-7 touch-none ${cornerStyles[corner]}`} {...pointerHandlers(corner)} />
        ))}
        {showEdges ? (["left", "right"] as const).map(side => (
            <button key={side} type="button" data-canvas-no-zoom data-node-width-handle={side}
                className="canvas-node-width-handle"
                aria-label={side === "left" ? "从左侧调整宽度" : "从右侧调整宽度"}
                onKeyDown={event => keyboardResize(event, side)}
                {...pointerHandlers(side)}
            />
        )) : null}
    </>;
}
