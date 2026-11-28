import { expect, mock, test } from "bun:test";
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { canvasThemes } from "@/lib/canvas-theme";
import type { GenerationTaskDeliveryProgress } from "@/services/api/task-center";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import type { OperationProgress } from "@/lib/operation-progress";

// Server rendering only sees zustand's initial snapshot, so the progress store
// is replaced with a plain selector over a test-owned map.
const byTask: Record<string, GenerationTaskDeliveryProgress> = {};
mock.module("@/stores/use-generation-delivery-progress", () => ({
    useGenerationDeliveryProgress: <T,>(selector: (state: { byTask: typeof byTask }) => T) => selector({ byTask }),
    publishGenerationDeliveryProgress: () => {},
}));
const { CanvasNodeContent } = await import("@/components/canvas/canvas-node-content");
const { CanvasNodeGenerationProgress } = await import("@/components/canvas/canvas-node-generation-progress");

function render(node: CanvasNodeData, isBatchRoot = false) {
    return renderToStaticMarkup(<CanvasNodeContent node={node} theme={canvasThemes.dark} isEditingContent={false} textareaRef={createRef<HTMLTextAreaElement>()} isBatchRoot={isBatchRoot} batchCount={isBatchRoot ? 3 : 0} batchExpanded={false} batchOpening={false} batchRecovering={false} onContentChange={() => {}} onStopEditing={() => {}} onCancelTask={() => {}} mentionReferences={[]} />);
}

const loadingVideo: CanvasNodeData = { id: "video-1", type: CanvasNodeType.Video, title: "镜头", position: { x: 0, y: 0 }, width: 320, height: 220, metadata: { status: "loading", taskId: "task-1", taskStatus: "succeeded" } };

test("图片、视频、音频和文本的生成动效只跟随正在生成的阶段", () => {
    for (const type of [CanvasNodeType.Image, CanvasNodeType.Video, CanvasNodeType.Audio, CanvasNodeType.Text]) {
        const generating = { ...loadingVideo, type, metadata: { ...loadingVideo.metadata, taskStatus: "running" as const } };
        expect(render(generating)).toContain('data-generation-feedback="rendering"');
        expect(render({ ...generating, metadata: { ...generating.metadata, taskStatus: "queued" } })).not.toContain('data-generation-feedback="rendering"');
        expect(render({ ...generating, metadata: { ...generating.metadata, taskStatus: "succeeded" } })).not.toContain('data-generation-feedback="rendering"');
        expect(render({ ...generating, metadata: { ...generating.metadata, status: "success", taskStatus: "succeeded", content: "result.txt" } })).not.toContain('data-generation-feedback="rendering"');
    }
});

test("初次提交与结果未确认时使用等待状态，失败和取消时停止动画", () => {
    const submitting = render({ ...loadingVideo, metadata: { status: "loading", generationSubmissionState: "submitting" } });
    expect(submitting).toContain("正在提交生成任务");
    expect(submitting).not.toContain('data-generation-feedback="rendering"');
    const uncertain = render({ ...loadingVideo, metadata: { status: "loading", generationSubmissionState: "unknown" } });
    expect(uncertain).toContain("提交结果待确认");
    expect(uncertain).not.toContain("animate-spin");
    for (const [status, label] of [["failed", "生成失败"], ["cancelled", "已取消"]] as const) {
        const markup = render({ ...loadingVideo, metadata: { ...loadingVideo.metadata, taskStatus: status } });
        expect(markup).toContain(label);
        expect(markup).not.toContain("animate-spin");
    }
});

test("批量图片保留上一次结果时，批量主节点仍显示本轮生成动效", () => {
    const image = { ...loadingVideo, type: CanvasNodeType.Image, metadata: { status: "loading" as const, content: "previous.png" } };
    expect(render(image, true)).toContain('data-generation-feedback="rendering"');
});

test("取回结果时节点显示进度、大小和速度，而不是「生成中」", () => {
    byTask["task-1"] = { outputIndex: 0, downloadedBytes: 12_900_000, totalBytes: 41_943_040, bytesPerSecond: 1_258_291, state: "downloading", updatedAt: Date.now() };
    const markup = render(loadingVideo);
    delete byTask["task-1"];
    expect(markup).toContain("正在取回结果");
    expect(markup).toContain("30%");
    expect(markup).toContain("12 MB / 40 MB");
    expect(markup).toContain("1.2 MB/s");
    expect(markup).toContain("预计剩余 24 秒");
    expect(markup).not.toContain("生成中");
});

test("下载中断时显示正在重试", () => {
    byTask["task-1"] = { outputIndex: 0, downloadedBytes: 2_000_000, totalBytes: 4_000_000, bytesPerSecond: 0, state: "retrying" };
    const markup = render(loadingVideo);
    delete byTask["task-1"];
    expect(markup).toContain("下载中断，正在重试");
    expect(markup).toContain("50%");
});

test("任务已成功但还没有进度时显示正在取回结果", () => {
    const markup = render(loadingVideo);
    expect(markup).toContain("正在取回结果");
    expect(markup).not.toContain("生成中");
    expect(markup).toContain("停止取回结果");
    expect(markup).not.toContain("取消生成任务");
});

test("结果已保留的失败节点提供「继续取回」", () => {
    const markup = render({ ...loadingVideo, metadata: { status: "error", taskId: "task-1", taskStatus: "succeeded", generationErrorCode: "download_failed", taskOutcome: { phase: "retrievable", regenerate: "blocked", reason: "delivery_pending" } } });
    expect(markup).toContain("继续取回");
    expect(markup).not.toContain("重新加载资源");
});

test("正在取回生成结果阶段即使还没有字节也显示取回中，不显示已用时间", () => {
    const fetchingNode: CanvasNodeData = { ...loadingVideo, metadata: { status: "loading", taskId: "task-1", taskStatus: "running", taskStage: "正在取回生成结果" } };
    const markup = render(fetchingNode);
    expect(markup).toContain("正在取回结果");
    expect(markup).not.toContain("已用");
    expect(markup).not.toContain("生成中");
});

test("任务创建前在节点内上传参考素材，不暴露旧任务的取消操作", () => {
    const operation: OperationProgress = { id: "upload", title: "上传参考素材", detail: "正在上传参考视频 1", phase: "transferring", target: { projectId: "canvas-a", nodeId: loadingVideo.id }, loadedBytes: 2 * 1024 ** 2, totalBytes: 8 * 1024 ** 2, bytesPerSecond: 1024 ** 2, startedAt: Date.now() - 2000, updatedAt: Date.now() };
    const markup = renderToStaticMarkup(<CanvasNodeGenerationProgress node={loadingVideo} theme={canvasThemes.dark} operation={operation} onCancelTask={() => {}} />);
    expect(markup).toContain("正在上传参考视频 1");
    expect(markup).toContain("25%");
    expect(markup).toContain("2.0 MB / 8.0 MB");
    expect(markup).toContain("1.0 MB/s");
    expect(markup).toContain("预计剩余 6 秒");
    expect(markup).not.toContain("取消生成任务");
    expect(markup).not.toContain("停止取回结果");
});

test("保存结果时节点保持等待，不把传输完成显示成已可用", () => {
    const operation: OperationProgress = { id: "save", title: "保存生成结果", detail: "正在保存视频并更新画布", phase: "processing", target: { projectId: "canvas-a", nodeId: loadingVideo.id, taskId: "task-1" }, loadedBytes: 1024, totalBytes: 1024, startedAt: Date.now() - 2000, updatedAt: Date.now() };
    const markup = renderToStaticMarkup(<CanvasNodeGenerationProgress node={{ ...loadingVideo, metadata: { ...loadingVideo.metadata, status: "success" } }} theme={canvasThemes.dark} operation={operation} onCancelTask={() => {}} />);
    expect(markup).toContain("正在保存视频并更新画布");
    expect(markup).toContain('role="progressbar"');
    expect(markup).not.toContain("100%");
    expect(markup).not.toContain("停止取回结果");
});
