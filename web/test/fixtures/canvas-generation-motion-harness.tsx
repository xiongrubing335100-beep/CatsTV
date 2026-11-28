import React from "react";
import { createRoot } from "react-dom/client";
import { CanvasNodeGenerationProgress } from "../../src/components/canvas/canvas-node-generation-progress";
import { canvasThemes } from "../../src/lib/canvas-theme";
import { CanvasNodeType } from "../../src/types/canvas";

const createdAt = new Date(Date.now() - 10_000).toISOString();
const activeTypes = [CanvasNodeType.Image, CanvasNodeType.Video, CanvasNodeType.Audio, CanvasNodeType.Text];
createRoot(document.getElementById("root")!).render(<div data-canvas-viewport>
    {Array.from({ length: 12 }, (_, index) => <CanvasNodeGenerationProgress key={index}
        node={{ id: `node-${index}`, title: "镜头", type: CanvasNodeType.Image, position: { x: 0, y: 0 }, width: 320, height: 180,
            metadata: { status: "loading", taskId: `task-${index}`, taskStatus: "queued", taskCreatedAt: createdAt } }}
        theme={canvasThemes.dark} />)}
    {activeTypes.map(type => <section key={type} data-media-type={type}><CanvasNodeGenerationProgress
        node={{ id: `making-${type}`, title: type, type, position: { x: 0, y: 0 }, width: 320, height: 180,
            metadata: { status: "loading", taskId: `active-${type}`, taskStatus: "running", taskCreatedAt: createdAt } }}
        theme={canvasThemes.dark} /></section>)}
</div>);
