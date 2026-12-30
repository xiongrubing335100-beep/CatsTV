import { isLocalMediaCLI } from "@/lib/creation-channels";
import { resolveNativeSettings } from "@/lib/canvas/native-model-settings";
import { modelOptionsQuery, staticOptions } from "./use-native-model-settings";
import { App } from "antd";
import { useQueryClient } from "@tanstack/react-query";
import { decodeChannelModel } from "@/stores/use-config-store";
import { localCreationStatusKey } from "@/hooks/use-local-creation-status";
import type { LocalCreationStatus } from "@/services/api/local-creation";
import { ownedResourceIdFromMediaRef } from "@/services/api/resources";
import { storyboardNativeSettings } from "@/mai/video/storyboard-native";
import type { CanvasNodeData, StoryboardRow } from "@/types/canvas";
import { useAssistantLocalMediaOptions } from "./assistant-local-media-options";
import type { useCanvasNativeNodeGeneration, CanvasNativeNodeRequest } from "./use-canvas-native-node-generation";
import { isCanvasNodeGenerating } from "@/lib/canvas/canvas-node-task-state";
export type BoardNative = ReturnType<typeof useCanvasNativeNodeGeneration>;

export function useBoardLocalSubmit(native: BoardNative, nodes: { current: CanvasNodeData[] }) {
    const local = useAssistantLocalMediaOptions(native.enabled && nodes.current.some((n) => n.metadata?.storyboard?.fromAnalysisId));
    const cache = useQueryClient();
    const { modal, message } = App.useApp();
    return async (kind: "image" | "video", script: CanvasNodeData, rows: StoryboardRow[], signal: AbortSignal, materialize: () => { rowId: string; nodeId: string }[], requireFrame = false) => {
        const key = (row: StoryboardRow) => row.boardSettings?.[kind === "image" ? "imageModel" : "videoModel"] || "";
        if (!rows.some((row) => decodeChannelModel(key(row))?.channelId.startsWith("local-"))) return false;
        const find = (id?: string) => nodes.current.find((n) => n.id === id);
        const requests = new Map<string, CanvasNativeNodeRequest>();
        const choices = local(kind).options;
        const adjustments = new Set<string>();
        let withReference = 0;
        for (const row of rows) {
            const opt = choices.find((o) => o.value === key(row) && !o.disabledReason);
            if (!native.enabled || !opt) {
                message.warning("请确认所选订阅已连接，API 与订阅镜头请分批提交");
                return true;
            }
            const old = find(kind === "image" ? row.imageNodeId : row.videoNodeId);
            if (old && (isCanvasNodeGenerating(old) || old.metadata?.nativeCreation?.state === "awaiting_confirmation" || old.metadata?.locked)) {
                message.warning("请先处理正在生成、待确认或已锁定的镜头");
                return true;
            }
            const settings = storyboardNativeSettings(opt.settings, row, kind, opt.provider);
            const status = cache.getQueryData<LocalCreationStatus>(localCreationStatusKey(opt.provider));
            const ref = (kind === "video" ? find(row.imageNodeId) : undefined) || row.assetBindings.map((b) => find(b.nodeId)).find((n) => n?.type === "image");
            const supports = kind === "image" ? status?.referenceImageModels?.includes(settings.model || "") : opt.provider === "pippit";
            const referenceResourceId = supports && ref ? ownedResourceIdFromMediaRef(ref.metadata?.storageKey, ref.metadata?.content) : undefined;
            if (requireFrame && !referenceResourceId) {
                message.warning("当前模型或首帧不支持图生视频，请更换模型或使用文生视频");
                return true;
            }
            if (referenceResourceId) withReference++;
            const prompt = ((kind === "image" ? row.imageGenerationPrompt : row.videoMotionPrompt) || row.plotDescription).trim();
            if (!prompt) {
                message.warning("请先补充镜头提示词");
                return true;
            }
            let options = staticOptions(opt.provider, kind);
            if (isLocalMediaCLI(opt.provider)) {
                try {
                    options = await cache.fetchQuery(modelOptionsQuery(opt.provider, kind, settings.model || "", !!referenceResourceId));
                } catch {
                    message.error("无法核对模型规格，本次没有提交任务");
                    return true;
                }
            }
            if (signal.aborted) return true;
            const checked = resolveNativeSettings(settings, options);
            if (checked.error) {
                message.warning(checked.error);
                return true;
            }
            if (checked.adjustment) adjustments.add(checked.adjustment);
            requests.set(row.id, { ...checked.settings, kind, provider: opt.provider, modelLabel: String(opt.label), referenceResourceId, request: { prompt } });
        }
        const confirmed = await new Promise<boolean>((resolve) =>
            modal.confirm({
                title: "确认提交 " + requests.size + " 个" + (kind === "image" ? "图片" : "视频") + "任务",
                content: [...new Set([...requests.values()].map((r) => r.provider + " · " + r.modelLabel))].join("、") + "。" + withReference + " 个任务使用首张参考图，其余仅使用提示词。将使用所选渠道额度。" + [...adjustments].join("。"),
                onOk: () => resolve(true),
                onCancel: () => resolve(false),
            }),
        );
        if (!confirmed || signal.aborted) return true;
        if (JSON.stringify(find(script.id)?.metadata?.storyboard) !== JSON.stringify(script.metadata?.storyboard)) {
            message.warning("分镜已变化，请重新确认");
            return true;
        }
        for (const target of materialize()) {
            if (signal.aborted) break;
            const request = requests.get(target.rowId);
            if (!request || !(await native.submit(target.nodeId, request))) {
                message.warning("已暂停后续提交，请检查镜头任务状态");
                break;
            }
        }
        return true;
    };
}
