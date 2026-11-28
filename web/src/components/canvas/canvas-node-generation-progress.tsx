import { useEffect, useRef, useState, type RefObject } from "react";
import { AlertCircle, Clock3, FileText, Square } from "lucide-react";
import type { CanvasTheme } from "@/lib/canvas-theme";
import { generationDeliveryProgressView, generationTaskFetchingResult } from "@/lib/generation-delivery-progress";
import { formatGenerationElapsed, generationProgressDisplay, generationTaskShowsProgress, isGenerationTaskSubmissionUncertain, trackGenerationProgressChange, type GenerationProgressRecord } from "@/lib/generation-task-display";
import { operationProgressView, type OperationProgress } from "@/lib/operation-progress";
import type { GenerationTask } from "@/services/api/task-center";
import { useGenerationDeliveryProgress } from "@/stores/use-generation-delivery-progress";
import { useGenerationTaskTelemetry } from "@/stores/use-generation-task-telemetry";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import "./canvas-node-generation-progress.css";

type Props = {
    node: CanvasNodeData;
    theme: CanvasTheme;
    operation?: OperationProgress;
    onOpenTaskDetails?: (node: CanvasNodeData) => void;
    onCancelTask?: (node: CanvasNodeData) => void;
};

export function CanvasNodeGenerationProgress({ node, theme, operation, onOpenTaskDetails, onCancelTask }: Props) {
    const rootRef = useRef<HTMLDivElement>(null);
    const taskId = node.metadata?.taskId;
    const liveTelemetry = useGenerationTaskTelemetry(state => taskId ? state.byTask[taskId] : undefined);
    // Before task creation, old task controls must not act on a previous result.
    const hasTaskIdentity = operation ? Boolean(operation.target?.taskId) : Boolean(taskId) || node.metadata?.fixture === "libtv-generating";
    const canCancelLocalLoading = !operation && !taskId && Boolean(onCancelTask) && node.metadata?.status === "loading";
    const displayTask = {
        status: ((hasTaskIdentity ? (liveTelemetry?.status ?? node.metadata?.taskStatus) : undefined) || "running") as GenerationTask["status"],
        stage: liveTelemetry?.stage ?? node.metadata?.taskStage,
        officialStatus: liveTelemetry?.officialStatus ?? node.metadata?.taskOfficialStatus,
    };
    const terminalLabel = !operation ? (
        displayTask.status === "cancelled" ? "已取消" :
        displayTask.status === "failed" || displayTask.status === "text_replay" ? "生成失败" : undefined
    ) : undefined;
    const now = useSecondTick(!terminalLabel && (hasTaskIdentity || Boolean(operation) || canCancelLocalLoading), rootRef);
    const createdAt = operation?.startedAt ?? new Date(node.metadata?.taskCreatedAt || "").getTime();
    const elapsed = Number.isFinite(createdAt) ? `已用 ${formatGenerationElapsed(now - createdAt)}` : "刚刚开始";
    const rawProgress = liveTelemetry?.progress ?? node.metadata?.taskProgress;
    const progress = generationTaskShowsProgress(displayTask) && (Boolean(taskId) || node.metadata?.fixture === "libtv-generating") && typeof rawProgress === "number" ? Math.max(0, Math.min(100, Math.round(rawProgress))) : null;
    const record = progress !== null ? rememberProgressChange(taskId || node.id, progress, now) : undefined;
    const generation = generationProgressDisplay({ status: displayTask.status, progress, progressChangedAt: record?.changedAt, now, isVideo: node.type === CanvasNodeType.Video });
    const deliveryProgress = useGenerationDeliveryProgress(state => taskId ? state.byTask[taskId] : undefined);
    const delivery = deliveryProgress ? generationDeliveryProgressView(deliveryProgress, now) : undefined;
    const fetching = generationTaskFetchingResult(displayTask, Boolean(deliveryProgress));
    const pendingStage = ["正在准备生成任务", "正在准备参考素材", "正在提交生成任务"].includes(displayTask.stage || "")
        ? displayTask.stage : node.metadata?.generationSubmissionState === "submitting" ? "正在提交生成任务" : undefined;
    const queued = displayTask.status === "queued";
    const fileMetrics = operation ? operationProgressView(operation, now) : undefined;
    const metrics = fileMetrics || delivery;
    const uncertain = !operation && !terminalLabel && (
        node.metadata?.generationSubmissionState === "unknown" || isGenerationTaskSubmissionUncertain(displayTask)
    );
    const title = operation?.detail || terminalLabel || (uncertain ? "提交结果待确认" : delivery?.title) ||
        (fetching ? "正在取回结果" : queued ? "排队中" : pendingStage || "生成中");
    const showProgress = !terminalLabel && !uncertain;
    const waiting = Boolean(metrics || fetching || queued || pendingStage);
    const percent = showProgress ? (metrics ? metrics.percent : waiting ? null : generation.percent) : null;
    const bar = showProgress ? (waiting ? (percent === null ? "indeterminate" : "determinate") : generation.bar) : "none";
    const timing = showProgress ? metrics?.timing || (!fetching ? elapsed : "") : "";
    const controls = hasTaskIdentity && (!operation || displayTask.status !== "succeeded");
    const rendering = displayTask.status === "running" && !operation && !waiting && !uncertain;

    return <div ref={rootRef} data-canvas-generation-progress data-generation-feedback={rendering ? "rendering" : undefined} role="status" aria-label={title} className="canvas-node-generation-surface flex h-full w-full flex-col items-center justify-center gap-3 px-5 text-center" style={{ background: theme.node.fill, color: theme.node.activeStroke }}>
        {rendering ? <GenerationMark type={node.type} />
            : displayTask.status === "cancelled" && terminalLabel ? <Square className="size-8" aria-hidden="true" />
            : uncertain || terminalLabel ? <AlertCircle className="size-8" aria-hidden="true" />
            : <div className="size-10 animate-spin rounded-full border-2 motion-reduce:animate-none" style={{ borderColor: theme.node.stroke, borderTopColor: theme.node.activeStroke }} aria-hidden="true" />}
        <span className="max-w-full text-xs font-semibold leading-5 break-words">{title}</span>
        {hasTaskIdentity || operation || canCancelLocalLoading ? <div className="flex w-full max-w-[260px] flex-col items-center gap-2">
            {percent !== null ? <span className="text-[var(--fs-label)] font-medium tabular-nums" style={{ color: theme.node.text }}>{percent}%</span> : null}
            {bar !== "none" ? <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined} className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: theme.node.stroke }}>
                <div className={bar === "indeterminate" ? "canvas-node-progress-indeterminate h-full rounded-full" : "h-full rounded-full transition-[width]"} style={{ width: percent === null ? undefined : `${percent}%`, background: theme.node.activeStroke }} />
            </div> : null}
            {showProgress && metrics?.size ? <span className="whitespace-nowrap text-xs tabular-nums" style={{ color: theme.node.text }}>{metrics.size}</span> : null}
            {showProgress && (metrics?.speed || fileMetrics?.count) ? <div className="flex max-w-full flex-wrap justify-center gap-x-3 gap-y-1 text-[var(--fs-tiny)] tabular-nums" style={{ color: theme.node.muted }}>
                {metrics?.speed ? <span className="whitespace-nowrap">{metrics.speed}</span> : null}
                {fileMetrics?.count ? <span className="whitespace-nowrap">{fileMetrics.count}</span> : null}
            </div> : null}
            {timing ? <span className="whitespace-nowrap text-[var(--fs-tiny)] tabular-nums" style={{ color: theme.node.muted }}>{timing.startsWith("已用") ? <Clock3 className="mr-1 inline size-3 align-[-2px]" /> : null}{timing}</span> : null}
            {controls || canCancelLocalLoading ? <div className="mt-0.5 flex items-center gap-1.5">
                {controls ? <button type="button" className="inline-flex h-7 items-center gap-1 rounded-[var(--r-sm)] px-2 text-[var(--fs-tiny)] font-medium" style={{ background: theme.toolbar.itemHover, color: theme.node.text }} onMouseDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); onOpenTaskDetails?.(node); }}><FileText className="size-3" />详情</button> : null}
                {onCancelTask && (canCancelLocalLoading || (controls && ["queued", "running", "succeeded"].includes(displayTask.status))) ? <button type="button" className="inline-flex h-7 items-center gap-1 rounded-[var(--r-sm)] px-2 text-[var(--fs-tiny)] font-medium" style={{ background: theme.toolbar.itemHover, color: theme.node.muted }} onMouseDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); onCancelTask(node); }} aria-label={controls && displayTask.status === "succeeded" ? "停止取回结果" : "取消生成任务"}><Square className="size-3" />{controls && displayTask.status === "succeeded" ? "停止取回" : "取消"}</button> : null}
            </div> : null}
        </div> : null}
    </div>;
}

function GenerationMark({ type }: { type: CanvasNodeData["type"] }) {
    if (type === CanvasNodeType.Image) return <span data-generation-scene="image" aria-hidden="true">
        <span className="canvas-generation-image-tiles">{Array.from({ length: 12 }, (_, index) => <i key={index} />)}</span>
        <span className="canvas-generation-exposure" />
    </span>;
    if (type === CanvasNodeType.Video) return <span data-generation-scene="video" aria-hidden="true">
        <span className="canvas-generation-film">{Array.from({ length: 8 }, (_, index) => <i key={index} />)}</span>
        <span className="canvas-generation-playhead" />
    </span>;
    if (type === CanvasNodeType.Audio) return <span data-generation-scene="audio" aria-hidden="true">
        <span className="canvas-generation-wave">{Array.from({ length: 21 }, (_, index) => <i key={index} />)}</span>
    </span>;
    return <span data-generation-scene="text" aria-hidden="true"><i /><i /><i /><i /></span>;
}

function useSecondTick(active: boolean, rootRef: RefObject<HTMLDivElement | null>) {
    const [, setTick] = useState(0);
    useEffect(() => {
        if (!active) return;
        const viewport = rootRef.current?.closest<HTMLElement>("[data-canvas-viewport]");
        // The camera already transforms the card. Avoid invalidating its text
        // surface mid-gesture; the next tick uses wall time, so none is lost.
        const timer = window.setInterval(() => {
            if (viewport?.dataset.canvasViewportInteracting === "true" || viewport?.dataset.canvasNodeDragging === "true") return;
            setTick(value => value + 1);
        }, 1000);
        return () => window.clearInterval(timer);
    }, [active, rootRef]);
    return Date.now();
}

const progressChangeByTask = new Map<string, GenerationProgressRecord>();
function rememberProgressChange(key: string, progress: number, now: number) {
    const previous = progressChangeByTask.get(key);
    const next = trackGenerationProgressChange(previous, progress, now);
    if (next !== previous) {
        progressChangeByTask.delete(key);
        progressChangeByTask.set(key, next);
        if (progressChangeByTask.size > 200) {
            const oldest = progressChangeByTask.keys().next().value;
            if (oldest !== undefined) progressChangeByTask.delete(oldest);
        }
    }
    return next;
}
