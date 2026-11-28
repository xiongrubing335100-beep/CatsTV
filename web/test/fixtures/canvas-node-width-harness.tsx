import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { CanvasNode } from "@/components/canvas/canvas-node";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { CanvasNodeType, type Position } from "@/types/canvas";

const noop = () => {};
const params = new URLSearchParams(location.search);
const type = params.get("type") === "video" ? CanvasNodeType.Video : CanvasNodeType.Image;
const picture = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="orange"/></svg>');
const scale = 0.75;

function Harness() {
    const [node, setNode] = useState(() => {
        const fresh = createCanvasNode(type, { x: 580, y: 366 }, { size: "9:16" });
        return params.has("result") ? {
            ...fresh, title: "测试素材", width: 520, height: 380,
            metadata: {
                ...fresh.metadata,
                content: type === CanvasNodeType.Image ? picture : "/preview.mp4",
                ...(type === CanvasNodeType.Video ? { previewContent: picture } : {}),
                freeResize: true,
                naturalWidth: 400,
                naturalHeight: 200,
            },
        } : fresh;
    });
    const resize = (_: string, width: number, height: number, position?: Position) => {
        setNode(current => ({
            ...current, width, height, position: position ?? current.position,
            metadata: { ...current.metadata, manualSize: true },
        }));
    };
    return (
        <div className="dark" style={{ position: "absolute", top: 40, left: 35, transformOrigin: "top left", transform: `scale(${scale})` }}>
            <CanvasNode data={node} scale={scale} isSelected isRelated={false} isFocusRelated={false} isConnectionTarget={false} showImageInfo={false}
                onMouseDown={noop} onHoverStart={noop} onHoverEnd={noop} onConnectStart={noop} onResize={resize} onContextMenu={noop} />
        </div>
    );
}

createRoot(document.getElementById("root")!).render(<Harness />);
