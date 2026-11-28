import { useCallback } from "react";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import type { CanvasAssistantController } from "./use-canvas-assistant";

const nodeGoals = {
    [CanvasNodeType.Text]: "写这张文字卡",
    [CanvasNodeType.Markdown]: "写这张 Markdown 卡",
    [CanvasNodeType.Image]: "请参考相邻的画布内容，为这张卡写图片提示词并准备生成。",
    [CanvasNodeType.Video]: "请参考相邻的画布内容，为这张卡写视频提示词并准备生成。",
    [CanvasNodeType.Audio]: "请参考相邻的画布内容，为这张卡准备配音、音乐或音效。",
};

export function useCanvasNodeHandoff(
    { send, canvasId }: Pick<CanvasAssistantController, "send" | "canvasId">,
    open: () => void,
    onBusy: () => void,
) {
    return useCallback((node: Pick<CanvasNodeData, "id" | "type">) => {
        if (!canvasId || !Object.hasOwn(nodeGoals, node.type)) return;
        const kind = node.type as keyof typeof nodeGoals;
        open();
        void send(nodeGoals[kind], [node.id], [], { agentMode: "super", nodeHandoff: kind }, { canvasId }).then(result => {
            if (result === false) onBusy();
        });
    }, [canvasId, onBusy, open, send]);
}
