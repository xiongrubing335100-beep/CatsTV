import { AnalysisStoryboard } from "@/mai/components/nodes/AnalysisStoryboard";
import { Dropdown, type MenuProps } from "antd";
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ChevronDown, Expand, Film, Grid3X3, Image as ImageIcon, ListTree, Merge, MoreHorizontal, Plus, RefreshCw, Square, Table2, Trash2, Upload, Video } from "lucide-react";

import { Tooltip } from "@/components/ui/base/tooltip";
import { AppModal } from "@/components/ui/product/app-modal";
import { StoryboardAssetsCell } from "@/components/canvas/storyboard-assets-cell";
import { preferredShotContent, STORYBOARD_CONTENT_COLUMNS, type StoryboardContentColumn } from "@/lib/canvas/canvas-storyboard-columns";
import type { CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import type { CanvasStoryboardPipelineProgress } from "@/lib/canvas/canvas-storyboard-progress";
import { generationErrorMessage, isContentModerationError } from "@/lib/generation-error";
import { generationTaskShowsProgress, generationTaskStageLabel } from "@/lib/generation-task-display";
import { canvasThemes } from "@/lib/canvas-theme";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { useGenerationTaskTelemetry } from "@/stores/use-generation-task-telemetry";
import { STORYBOARD_TOOLBAR_HEIGHT, STORYBOARD_LABEL_HEIGHT, storyboardLayout } from "@/lib/canvas/canvas-storyboard-layout";
import { StoryboardSplitDialog } from "./storyboard-split-dialog";
import { CopyStoryboard, ShotDuration, ShotText } from "./storyboard-sheet-cells";
import styles from "./storyboard-sheet.module.css";
import type {
    CanvasGenerationBatch,
    CanvasGenerationBatchItem,
    CanvasGenerationBatchItemStatus,
    CanvasNodeData,
    CanvasWorkspaceMode,
    StoryboardRow,
    StoryboardShotCount,
    StoryboardShotDuration,
    StoryboardVideoInputMode,
} from "@/types/canvas";
import type { TaskStatus } from "@/services/api/task-center";

export { CanvasScriptEditor } from "./canvas-script-editor";

type AutoColumn = StoryboardContentColumn | "shotSize" | "motion" | "camera";

export type ScriptNodeProps = {
    node: CanvasNodeData;
    nodes: CanvasNodeData[];
    batch?: CanvasGenerationBatch;
    pipeline: CanvasStoryboardPipelineProgress;
    mentionReferences: CanvasResourceReference[];
    onOpen: () => void;
    onCreateImageNodes: () => void;
    onCreateVideoNodes: () => void;
    onGenerateImages: (rowIds: string[]) => void;
    onGenerateVideos: (rowIds: string[]) => void;
    onVideoInputModeChange: (mode: StoryboardVideoInputMode) => void;
    onMergeVideos: () => void;
    onCreateActionBoards: () => void;
    onRetryBatch: (batchId: string) => void;
    onRetryBatchItem: (batchId: string, itemId: string) => void;
    onStopBatch: (batchId: string) => void;
    onAddRow: () => void;
    onReplaceRows?: (rows: StoryboardRow[]) => void;
    onUploadImage?: (id: string, file: File) => void;
    onSendVideo?: (id: string) => void;
    onRemoveRow: (rowId: string) => void;
    onUpdateRow: (rowId: string, patch: Partial<StoryboardRow>) => void;
    onPromptChange: (prompt: string) => void;
    onGenerateScript: (prompt: string) => void;
    onModelChange: (model: string) => void;
    onShotDurationChange: (duration: StoryboardShotDuration) => void;
    onShotCountChange: (count: StoryboardShotCount) => void;
    selectedCanvasNodeIds?: Iterable<string>;
    readOnly?: boolean;
    workspaceMode?: CanvasWorkspaceMode;
};

export function CanvasScriptNodeContent(props: ScriptNodeProps) {
    if (props.node.metadata?.storyboard?.fromAnalysisId && props.onReplaceRows && !props.readOnly)
        return <AnalysisStoryboard {...props} onReplaceRows={props.onReplaceRows} />;
    return <ScriptSheet {...props} />;
}

function ScriptSheet(props: ScriptNodeProps) {
    const {
        node, nodes, batch, pipeline, onOpen, onCreateImageNodes, onCreateVideoNodes,
        onGenerateImages, onGenerateVideos, onVideoInputModeChange, onMergeVideos, onCreateActionBoards,
        onRetryBatch, onRetryBatchItem, onStopBatch, onAddRow, onRemoveRow, onUpdateRow,
        selectedCanvasNodeIds, readOnly = false, workspaceMode,
    } = props;
    const theme = canvasThemes[useActiveTheme()];
    const simpleMode = workspaceMode === "simple";
    const rows = node.metadata?.storyboard?.rows || [];
    const [feedbackOpen, setFeedbackOpen] = useState(false);
    const [splitOpen, setSplitOpen] = useState(false);
    const [selectedContent, setSelectedContent] = useState<StoryboardContentColumn | "auto">("auto");
    const scroller = useRef<HTMLDivElement>(null);
    const adding = useRef(false);
    const { rowHeight } = storyboardLayout(node);
    const totalDuration = Number(rows.reduce((sum, row) => sum + (Number(row.durationSeconds) || 0), 0).toFixed(2));
    // Clearing the last value while typing must not hide a column or retarget a prompt.
    const [editing, setEditing] = useState<{ rowId: string; field: AutoColumn }>();
    const pinField = (rowId: string, field: AutoColumn) => ({
        onFocus: () => setEditing({ rowId, field }),
        onBlur: () => setEditing(undefined),
    });
    const showSize = editing?.field === "shotSize" || rows.some(row => row.shotSize?.trim());
    const movement = editing?.field === "motion" || editing?.field === "camera" ? editing.field
        : rows.some(row => row.motion?.trim()) ? "motion" : rows.some(row => row.camera?.trim()) ? "camera" : null;
    const columns = [
        "56px", "74px", showSize && "88px", "minmax(0, 1.65fr)", movement && "minmax(100px, .66fr)",
        "minmax(0, 1.12fr)", "152px",
    ].filter(Boolean).join(" ");
    useLayoutEffect(() => {
        if (!adding.current || !scroller.current) return;
        adding.current = false;
        scroller.current.scrollTop = scroller.current.scrollHeight;
        scroller.current.querySelector<HTMLTextAreaElement>("tbody tr:last-child [data-shot-content] textarea")?.focus({ preventScroll: true });
    }, [rows.length]);
    const videoInputMode = node.metadata?.storyboardVideoInputMode || "direct";
    const batchItemByRowId = useMemo(() => {
        if (batch?.mode !== "storyboard_video") return new Map((batch?.items || []).map((item) => [item.rowId, item]));
        const byVideo = new Map(batch.items.map((item) => [item.nodeId, item]));
        const byRow = new Map<string, CanvasGenerationBatchItem>();
        for (const row of rows) {
            const item = row.videoNodeId && byVideo.get(row.videoNodeId);
            if (item) byRow.set(row.id, item);
        }
        return byRow;
    }, [batch, rows]);
    const batchSummary = batch ? generationBatchSummary(batch) : null;
    const hasFailedBatchItems = Boolean(batch?.items.some((item) => item.status === "failed"));
    const hasWaitingBatchItems = Boolean(batch?.items.some((item) => item.status === "waiting" || item.status === "submitting"));
    const hasActiveBatchItems = Boolean(batch?.items.some((item) => item.status === "waiting" || item.status === "submitting" || item.status === "queued" || item.status === "running"));
    const liveTaskTelemetry = useGenerationTaskTelemetry((state) => (node.metadata?.taskId ? state.byTask[node.metadata.taskId] : undefined));
    const taskStatus = liveTaskTelemetry?.status ?? node.metadata?.taskStatus;
    const displayStatus: TaskStatus = taskStatus === "queued" || taskStatus === "succeeded" || taskStatus === "failed" || taskStatus === "cancelled" ? taskStatus : "running";
    const displayTask = node.metadata?.taskId
        ? {
              provider: node.metadata.taskProvider,
              status: displayStatus,
              stage: liveTaskTelemetry?.stage ?? node.metadata.taskStage,
              officialStatus: liveTaskTelemetry?.officialStatus ?? node.metadata.taskOfficialStatus,
              errorCode: node.metadata.taskErrorCode,
          }
        : null;
    const rawTaskProgress = liveTaskTelemetry?.progress ?? node.metadata?.taskProgress;
    const nodeErrorCode = node.metadata?.generationErrorCode || node.metadata?.taskErrorCode;
    const taskFeedback =
        node.metadata?.status === "loading"
            ? displayTask
                ? `${generationTaskStageLabel(displayTask)}${generationTaskShowsProgress(displayTask) && typeof rawTaskProgress === "number" ? ` · ${rawTaskProgress}%` : ""}`
                : "正在创建任务"
            : node.metadata?.status === "error"
              ? generationErrorMessage(nodeErrorCode ? { code: nodeErrorCode, message: node.metadata.errorDetails } : node.metadata.errorDetails)
              : "";
    const [batchDetailsOpen, setBatchDetailsOpen] = useState(false);
    const pipelineDisabled = !rows.length || node.metadata?.status === "loading" || hasActiveBatchItems;
    const missingImages = Math.max(0, pipeline.images.total - pipeline.images.created);
    const missingVideos = Math.max(0, pipeline.videos.total - pipeline.videos.created);
    const canMerge = pipeline.successfulVideoNodeIds.length >= 2 && pipeline.final.success === 0;
    const allRowIds = pipeline.rows.map((item) => item.row.id);
    const moreMenuItems: MenuProps["items"] = [
        { key: "import-script-doc", icon: <Upload className="size-3.5" />, label: "按剧本拆镜…", onClick: () => setSplitOpen(true), disabled: hasActiveBatchItems || node.metadata?.status === "loading" },
        { type: "divider" },
        { key: "generate-images", icon: <ImageIcon className="size-3.5" />, label: "生成未完成分镜图", disabled: pipelineDisabled || pipeline.images.incomplete === 0, onClick: () => onGenerateImages(allRowIds) },
        { key: "generate-videos", icon: <Video className="size-3.5" />, label: "生成未完成视频", disabled: pipelineDisabled || pipeline.videos.incomplete === 0, onClick: () => onGenerateVideos(allRowIds) },
        {
            key: "merge",
            icon: <Merge className="size-3.5" />,
            label: pipeline.final.success ? "成片已完成" : pipeline.successfulVideoNodeIds.length >= 2 ? `合并 ${pipeline.successfulVideoNodeIds.length} 段视频` : "合并成片（至少 2 段视频）",
            disabled: !canMerge,
            onClick: () => onMergeVideos(),
        },
        { type: "divider" },
        {
            key: "video-input",
            icon: <Film className="size-3.5" />,
            label: "视频输入模式",
            children: [
                { key: "video-input-direct", label: videoInputMode === "direct" ? "✓ 直接生成" : "直接生成", onClick: () => onVideoInputModeChange("direct") },
                { key: "video-input-keyframe", label: videoInputMode === "keyframe" ? "✓ 先做首帧" : "先做首帧", onClick: () => onVideoInputModeChange("keyframe") },
            ],
        },
        ...(!simpleMode
            ? [
                  { type: "divider" as const },
                  { key: "create-image-nodes", icon: <Grid3X3 className="size-3.5" />, label: missingImages ? `创建 ${missingImages} 个图片节点` : "图片节点已创建", disabled: pipelineDisabled || missingImages === 0, onClick: () => onCreateImageNodes() },
                  { key: "create-video-nodes", icon: <Film className="size-3.5" />, label: missingVideos ? `创建 ${missingVideos} 个视频节点` : "视频节点已创建", disabled: pipelineDisabled || missingVideos === 0, onClick: () => onCreateVideoNodes() },
                  { key: "action-boards", icon: <Grid3X3 className="size-3.5" />, label: "生成动作拆分 12 宫格", disabled: !rows.length || hasActiveBatchItems, onClick: () => onCreateActionBoards() },
              ]
            : []),
        ...(batch
            ? [
                  { type: "divider" as const },
                  { key: "retry", icon: <RefreshCw className="size-3.5" />, label: "重试失败项", disabled: !hasFailedBatchItems, onClick: () => onRetryBatch(batch.id) },
                  { key: "stop", icon: <Square className="size-3.5" />, label: "停止剩余任务", disabled: !hasWaitingBatchItems, onClick: () => onStopBatch(batch.id) },
                  { key: "details", icon: <ListTree className="size-3.5" />, label: "查看批次详情", onClick: () => setBatchDetailsOpen(true) },
              ]
            : []),
    ];

    const feedback = taskFeedback || (hasActiveBatchItems || hasFailedBatchItems ? batchSummary : "");
    const failed = node.metadata?.status === "error" || hasFailedBatchItems;
    const progress = pipeline.final.success ? "已合并" : pipeline.videos.created
        ? `视频 ${pipeline.videos.success}/${pipeline.videos.total}`
        : pipeline.images.created ? `分镜图 ${pipeline.images.success}/${rows.length}` : "";
    const addShot = () => { adding.current = true; onAddRow(); };
    return (
        <div className={styles.sheet} style={{
            "--sheet-grid": columns,
            "--sheet-toolbar": `${STORYBOARD_TOOLBAR_HEIGHT}px`,
            "--sheet-labels": `${STORYBOARD_LABEL_HEIGHT}px`,
            "--sheet-row": `${rowHeight}px`,
            "--sheet-inset": `${5 + Math.floor(((rowHeight - 11) % 21) / 2)}px`,
            "--sheet-panel": theme.node.panel,
            "--sheet-text": theme.node.text,
            "--sheet-subtle": theme.node.muted,
        } as CSSProperties} onDoubleClick={event => event.stopPropagation()}>
            <div className={styles.toolbar}>
                <Table2 size={16} aria-hidden />
                <strong>分镜表</strong>
                <span className={styles.summary}>{rows.length} 镜 · {totalDuration} 秒</span>
                {feedback || progress ? (
                    <button type="button" disabled={!feedback} className={styles.progress} title={feedback || progress}
                        style={{ color: failed ? theme.accent.danger : undefined }}
                        onMouseDown={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}
                        onClick={() => taskFeedback ? setFeedbackOpen(true) : setBatchDetailsOpen(true)}>
                        {feedback || progress}
                    </button>
                ) : null}
                <div className={styles.actions} onMouseDown={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}>
                    {!readOnly && <button type="button" className={styles.tool} onClick={addShot} title="新增镜头" aria-label="新增镜头"><Plus size={17} /></button>}
                    <CopyStoryboard rows={rows} nodes={nodes} />
                    <button type="button" className={styles.tool} onClick={onOpen} title="展开分镜表" aria-label="展开分镜表"><Expand size={16} /></button>
                    {!readOnly && (
                        <Dropdown menu={{ items: moreMenuItems }} trigger={["click"]} placement="bottomRight">
                            <button type="button" className={styles.tool} aria-label="更多操作" title="更多操作"><MoreHorizontal size={18} /></button>
                        </Dropdown>
                    )}
                </div>
            </div>
            <div ref={scroller} data-canvas-wheel-scroll data-canvas-no-zoom data-canvas-node-inline-editor
                className={styles.viewport} role="region" aria-label="分镜镜头列表" tabIndex={0}
                onWheel={event => event.stopPropagation()}
                onMouseDown={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}>
                <table aria-label={node.title || "分镜表"}>
                    <thead>
                        <tr>
                            <th>镜号</th>
                            <th>时长</th>
                            {showSize && <th>景别</th>}
                            <th>
                                <label className={styles.column}>
                                    <select aria-label="分镜内容列" value={selectedContent}
                                        onChange={event => setSelectedContent(event.target.value as StoryboardContentColumn | "auto")}>
                                        <option value="auto">画面</option>
                                        {STORYBOARD_CONTENT_COLUMNS.map(col => <option key={col.value} value={col.value}>{col.label}</option>)}
                                    </select>
                                    <ChevronDown size={13} />
                                </label>
                            </th>
                            {movement && <th>{movement === "motion" ? "运镜" : "镜头设计"}</th>}
                            <th>台词 / 旁白</th>
                            <th>关联素材</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(row => {
                            const item = batchItemByRowId.get(row.id);
                            const pinned = editing?.rowId === row.id ? editing.field : null;
                            const field = selectedContent !== "auto" ? selectedContent
                                : pinned === "plotDescription" || pinned === "videoMotionPrompt" || pinned === "imageGenerationPrompt"
                                  ? pinned : preferredShotContent(row);
                            const columnLabel = STORYBOARD_CONTENT_COLUMNS.find(col => col.value === field)?.label;
                            const shot = `第 ${row.shotNumber} 镜`;
                            const number = String(row.shotNumber).padStart(2, "0");
                            return (
                                <tr key={row.id}>
                                    <td>
                                        {readOnly ? number : (
                                            <Dropdown trigger={["click"]} menu={{ items: [
                                                { key: "delete", label: "删除镜头", icon: <Trash2 size={14} />, danger: true, disabled: rows.length <= 1, onClick: () => onRemoveRow(row.id) },
                                            ] }}>
                                                <button type="button" className={styles.shot} aria-label={`${shot}操作`} title={`${shot}操作`}>
                                                    <span>{number}</span><MoreHorizontal size={15} />
                                                </button>
                                            </Dropdown>
                                        )}
                                        {item && <span className={styles.item} title={generationBatchItemLabel(item)}>{generationBatchItemLabel(item)}</span>}
                                    </td>
                                    <td><ShotDuration row={row} readOnly={readOnly} onChange={durationSeconds => onUpdateRow(row.id, { durationSeconds })} /></td>
                                    {showSize && <td {...pinField(row.id, "shotSize")}><ShotText label={shot + "景别"} value={row.shotSize} readOnly={readOnly} onChange={shotSize => onUpdateRow(row.id, { shotSize })} /></td>}
                                    <td data-shot-content {...pinField(row.id, field)}>
                                        <ShotText label={shot + columnLabel} value={row[field]} readOnly={readOnly}
                                            onChange={value => onUpdateRow(row.id, { [field]: value })} />
                                    </td>
                                    {movement && <td {...pinField(row.id, movement)}><ShotText label={shot + (movement === "motion" ? "运镜" : "镜头设计")} value={row[movement]} readOnly={readOnly}
                                        onChange={value => onUpdateRow(row.id, { [movement]: value })} /></td>}
                                    <td><ShotText label={shot + "台词或旁白"} value={row.dialogue} readOnly={readOnly} onChange={dialogue => onUpdateRow(row.id, { dialogue })} /></td>
                                    <td className={styles.assets}>
                                        <StoryboardAssetsCell compact bindings={row.assetBindings || []} nodes={nodes} selectedCanvasNodeIds={selectedCanvasNodeIds}
                                            limit={3} onChange={readOnly ? undefined : assetBindings => onUpdateRow(row.id, { assetBindings })} />
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
                {!rows.length && <div className={styles.empty}>{readOnly ? "暂无镜头" : <button type="button" onClick={addShot}><Plus size={16} />添加第一个镜头</button>}</div>}
            </div>
            {!readOnly && splitOpen && <StoryboardSplitDialog {...props} onClose={() => setSplitOpen(false)} />}
            {feedbackOpen && <AppModal open title="分镜任务" onCancel={() => setFeedbackOpen(false)} footer={null} scrollBody><p>{taskFeedback}</p></AppModal>}
            {!readOnly && batch && batchDetailsOpen && (
                <AppModal title="批次详情" open onCancel={() => setBatchDetailsOpen(false)} footer={null} width={560} scrollBody>
                    <GenerationBatchDetails batch={batch} rows={rows} onRetryItem={itemId => onRetryBatchItem(batch.id, itemId)} />
                </AppModal>
            )}
        </div>
    );
}

function GenerationBatchDetails({ batch, rows, onRetryItem }: { batch: CanvasGenerationBatch; rows: StoryboardRow[]; onRetryItem: (itemId: string) => void }) {
    const shotNumbers = new Map<string, number[]>();
    for (const row of rows) {
        const id = batch.mode === "storyboard_video" ? row.videoNodeId : row.id;
        if (!id) continue;
        const shots = shotNumbers.get(id);
        if (shots) shots.push(row.shotNumber);
        else shotNumbers.set(id, [row.shotNumber]);
    }
    return (
        <div className="w-80" onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-3">
                <span className="text-sm font-semibold">{generationBatchModeLabel(batch)}详情</span>
                <span className="text-xs text-foreground/50">{batch.items.length} 项</span>
            </div>
            <div className="thin-scrollbar max-h-72 overflow-y-auto">
                {batch.items.map((item) => {
                    const shots = shotNumbers.get(batch.mode === "storyboard_video" ? item.nodeId : item.rowId);
                    const label = `镜头 ${shots?.join("、") || "--"}`;
                    const itemErrorInput = item.errorCode ? { code: item.errorCode, message: item.errorDetails } : item.errorDetails;
                    const requiresPromptChange = isContentModerationError(itemErrorInput);
                    return (
                        <div key={item.id} className="flex min-h-9 items-center gap-2 border-t border-foreground/10 py-1.5 first:border-t-0">
                            <span className="min-w-14 max-w-36 shrink-0 truncate text-xs font-medium" title={label}>{label}</span>
                            <span className="min-w-0 flex-1 truncate text-xs text-foreground/60" title={item.errorDetails ? generationErrorMessage(itemErrorInput) : undefined}>
                                {generationBatchItemLabel(item)}
                                {item.retryCount ? ` · 重试 ${item.retryCount}` : ""}
                            </span>
                            {item.status === "failed" ? (
                                <Tooltip title={requiresPromptChange ? "请先修改提示词，再重试" : (shots?.length || 0) > 1 ? "重试整段合拍视频" : "只重试这个镜头"}>
                                    <button
                                        type="button"
                                        className="grid size-7 shrink-0 place-items-center rounded outline-none transition hover:bg-black/5 focus-visible:ring-2 dark:hover:bg-white/10"
                                        onClick={() => onRetryItem(item.id)}
                                        aria-label={`重试${label}`}
                                    >
                                        <RefreshCw className="size-3.5" />
                                    </button>
                                </Tooltip>
                            ) : null}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

function generationBatchModeLabel(batch: CanvasGenerationBatch) {
    return batch.mode === "storyboard_video" ? "视频生成" : batch.mode === "storyboard_image" ? "分镜图生成" : "动作板生成";
}

function generationBatchSummary(batch: CanvasGenerationBatch) {
    const count = (status: CanvasGenerationBatchItemStatus) => batch.items.filter((item) => item.status === status).length;
    const generating = count("submitting") + count("queued") + count("running");
    const stopped = count("cancelled");
    return `${generationBatchModeLabel(batch)}${batch.status === "completed" ? "完成" : batch.status === "cancelled" ? "已停止" : "中"} · 完成 ${count("succeeded")}/${batch.items.length} / 失败 ${count("failed")} / 生成中 ${generating} / 等待 ${count("waiting")}${stopped ? ` / 已停止 ${stopped}` : ""}`;
}

function generationBatchItemLabel(item: CanvasGenerationBatchItem) {
    if (item.submissionUncertain) return "状态待确认";
    if (isContentModerationError(item.errorCode ? { code: item.errorCode, message: item.errorDetails } : item.errorDetails)) return "审核未通过，需修改提示词";
    const labels: Record<CanvasGenerationBatchItemStatus, string> = { waiting: "等待", submitting: "提交中", queued: "排队", running: "生成中", succeeded: "成功", failed: "失败", cancelled: "已停止" };
    return labels[item.status];
}
