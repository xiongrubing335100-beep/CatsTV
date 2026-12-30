import { createContext, useContext } from "react";

import type { CanvasNodeData } from "@/types/canvas";

// 扩展节点（对比/图表/调色等）要读自己的上游才能工作，但节点经 CanvasProjectWorldLayers
// 渲染、CanvasNodeContentProps 里只有 node 本身，没有 nodes/connections。
// 与 canvas-node-action-context 同一个理由：通过 Context 注入，避免改动 world-layers 的透传链。
// 无 Provider 时静默降级为「没有上游」，节点自行显示空状态而不是崩。
export type CanvasNodeGraphContextValue = {
    downloadMedia?: (node:CanvasNodeData)=>void;
    analysisTools?: Omit<import("@/mai/video/VideoDock").VideoToolProps,"node"|"action"|"previousAnalysis">;
    applyInpaint?: import("@/mai/utils/inpaint").ApplyInpaint;
    runImageEdit?: import("@/services/canvas-image-edit").RunImageEdit;
    getUpstreamNodes?: (nodeId: string) => CanvasNodeData[];
    exportSequence?: (node: CanvasNodeData, timeline: import("@/types/timeline").TimelineProject, download?: boolean) => void;
    canvas?: import("@/stores/canvas/canvas-store-persistence").CanvasProject;
    setFavorites?: (ids: string[], value: boolean) => void;
    sequenceCommands?: Map<string, (command: "edit" | "export" | "download" | "fullscreen") => void>;
    clipSources?: CanvasNodeData[];
    orderClips?: (target: string, ids: string[]) => void;
    setClip?: (target: string, source: string, add: boolean) => void;
    uploadClips?: (files: File[], node: CanvasNodeData) => Promise<boolean>;
    getNode?: (nodeId: string) => CanvasNodeData | undefined;
};

export const CanvasNodeGraphContext = createContext<CanvasNodeGraphContextValue>({});

/** 取该节点的直接上游素材节点；无 Provider 或无上游时返回空数组。 */
export function useUpstreamNodes(nodeId: string) {
    const { getUpstreamNodes } = useContext(CanvasNodeGraphContext);
    return getUpstreamNodes?.(nodeId) ?? [];
}
