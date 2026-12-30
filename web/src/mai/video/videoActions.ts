import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

export function hasEditableVideo(node?: CanvasNodeData | null): node is CanvasNodeData & { type: typeof CanvasNodeType.Video } {
    return node?.type === CanvasNodeType.Video && !node.metadata?.directorSceneId &&
        node.metadata?.workflowKind !== "video_retake" && Boolean(videoSourceIdentity(node));
}

// Separators are presentation only. The media actions keep a stable order.
export const videoActionGroups = [["视频拆解","逐帧拉片"],["视频续写", "视频局部修改", "即梦 CLI 补帧", "深度提取"], ["画幅裁切", "时长裁切", "时序倒置", "音视频分离"], ["视频压缩", "动图导出", "LUT 调色"], ["字幕", "视频去字幕", "视频去水印", "隐私打码"], ["剪辑"]] as const;

export type VideoAction = (typeof videoActionGroups)[number][number] | "高清放大" | "自定义抽帧" | "提取首尾帧";
export type VideoEditor = Exclude<VideoAction, "视频续写" | "视频局部修改" | "字幕" | "视频去字幕" | "视频去水印" | "隐私打码" | "剪辑">;

export function videoSourceIdentity(node: CanvasNodeData) {
    return node.metadata?.storageKey?.trim() || node.metadata?.content?.trim();
}

export type VideoResult = ({ file: File; kind: "video" | "audio" | "image" | "text" | "draft"; ownedVideo?: never } | { file?: never; kind: "video"; ownedVideo: import("@/services/file-storage").UploadedFile; resultId: string }) & {
    name: string;
    group?: string;
    timeMs?: number;
    prompt?: string;
    analysisPanel?: "视频拆解"|"逐帧拉片";
    createBoard?: boolean;
    shotNo?: number;
    breakdown?: import("../utils/shotBreakdown").ShotBreakdownResult;
    silent?: boolean;
    range?: { start: number; end: number };
};
export type SaveVideoResults = (node: CanvasNodeData, outputs: VideoResult[], signal: AbortSignal) => Promise<void>;
export type VideoSaveAndLocate = (...args: Parameters<SaveVideoResults>) => Promise<CanvasNodeData[]>;
