import { useContext } from "react";
import { CanvasNodeGraphContext } from "@/components/canvas/canvas-node-graph-context";
import type { CanvasNodeData } from "@/types/canvas";
import { hasEditableVideo, videoSourceIdentity } from "./videoActions";
import VideoTools from "./VideoTools";

export default function AnalysisNode({ node }: { node: CanvasNodeData }) {
    const { analysisTools, canvas, getNode } = useContext(CanvasNodeGraphContext);
    const spec = node.metadata?.analysisPanel;
    const source = spec && getNode?.(spec.source);
    if (!analysisTools || !spec || !hasEditableVideo(source) || videoSourceIdentity(source) !== spec.identity || !canvas?.connections.some((c) => c.fromNodeId === source.id && c.toNodeId === node.id))
        return <div className="grid size-full place-items-center text-xs">从左侧连入视频</div>;
    const previous = canvas.nodes
        .slice()
        .reverse()
        .find((n) => n.metadata?.shotAnalysis?.source === source.id && n.metadata.shotAnalysis.identity === spec.identity);
    return <VideoTools {...analysisTools} node={source} action={spec.action} previousAnalysis={previous?.metadata?.shotAnalysis?.result} />;
}
