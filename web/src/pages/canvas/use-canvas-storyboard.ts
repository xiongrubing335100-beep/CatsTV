import {useBoardLocalSubmit,type BoardNative} from "./use-board-local-submit";
import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { App } from "antd";
import { nanoid } from "nanoid";

import { placeNewResultGroup } from "@/lib/canvas/canvas-generation-layout";
import { NODE_DEFAULT_SIZE } from "@/constant/canvas";
import { equalSerializedValue } from "@/lib/canvas/canvas-node-metadata-contract";
import {
    backendProviderConfig,
    buildGenerationConfig,
    generationTaskMetadata,
    resetGenerationTaskMetadata,
} from "@/lib/canvas/canvas-project-generation";
import {
    cinematicStoryboardColumns,
    createCanvasNode,
    createStoryboardRow,
    buildCanvasStoryboardExecutionPrompt,
    composeStoryboardSourcePrompt,
    storyboardRowsFromTask,
    storyboardPromptTemplateMetadata,
} from "@/lib/canvas/canvas-project-domain";
import { buildNodeMentionReferences } from "@/lib/canvas/canvas-resource-references";
import { buildStoryboardAssetCatalog } from "@/lib/canvas/canvas-storyboard-assets";
import { resolveStoryboardGenerationContext } from "@/lib/canvas/canvas-storyboard-context";
import { boardOverrides, storyboardCostTargets } from "@/lib/canvas/canvas-storyboard-cost";
import { isSharedVideoOutput, sharedStoryboardVideoIds, uniqueStoryboardVideoRows } from "@/lib/canvas/canvas-storyboard-videos";
import { reconcileStoryboardTargetConnections, storyboardComposerContent, storyboardRowReferenceNodeIds, syncBoundStoryboardNodesForRows } from "@/lib/canvas/canvas-storyboard-materializer";
import { generationErrorMessage } from "@/lib/generation-error";
import { isNodeRegenerateBlocked, nodeRequiresRegenerateConfirmation } from "@/lib/task-outcome";
import { promptModelSetup } from "./model-setup";
import { estimateBatchCostSummaryText } from "@/lib/generation-cost-estimate";
import type { CostEstimateTarget } from "@/services/api/cost-estimate";
import type { Skill } from "@/services/api/skills";
import { createGenerationTask, waitForGenerationTask } from "@/services/api/task-center";
import { skillRuntime } from "@/services/skill-runtime";
import { submitStoryboardTask } from "@/services/storyboard-submission";
import { getActiveUserScope } from "@/lib/user-scope";
import { modelDisplayName, resolveModelRequestConfig, useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { workspaceCapabilities } from "@/services/workspace-mode";
import type { CanvasPageUiStoreHook } from "@/stores/canvas/use-canvas-page-ui-store";
import {
    CanvasNodeType,
    type CanvasConnection,
    type CanvasGenerationBatchMode,
    type CanvasNodeData,
    type StoryboardRow,
} from "@/types/canvas";

type UseCanvasStoryboardOptions = {
    nativeGeneration: BoardNative;
    pageUi: CanvasPageUiStoreHook;
    projectId: string;
    addedSkills: Skill[];
    nodesRef: { current: CanvasNodeData[] };
    connectionsRef: { current: CanvasConnection[] };
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    enqueueGenerationBatch: (sourceNodeId: string, mode: CanvasGenerationBatchMode, targets: Array<{ rowId: string; nodeId: string }>) => string | undefined;
    startGenerationRequest: (targetNodeId: string, originNodeId: string, runningId?: string, controller?: AbortController) => AbortController;
    finishGenerationRequest: (targetNodeId: string, controller: AbortController) => void;
};

const NODE_STATUS_IDLE = "idle" as const;
const NODE_STATUS_LOADING = "loading" as const;
const NODE_STATUS_SUCCESS = "success" as const;
const NODE_STATUS_ERROR = "error" as const;

export function useCanvasStoryboard({
    nativeGeneration,
    pageUi,
    projectId,
    addedSkills,
    nodesRef,
    connectionsRef,
    setNodes,
    setConnections,
    enqueueGenerationBatch,
    startGenerationRequest,
    finishGenerationRequest,
}: UseCanvasStoryboardOptions) {
    const submitLocal = useBoardLocalSubmit(nativeGeneration,nodesRef);
    const { message, modal } = App.useApp();
    const effectiveConfig = useEffectiveConfig();
    const localMode = workspaceCapabilities().local;
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const storyboardRequests = useRef(new Set<string>());
    const storyboardLifetime = useRef(new AbortController());
    useEffect(() => {
        const controller = new AbortController();
        storyboardLifetime.current = controller;
        return () => controller.abort();
    }, [projectId]);

    const confirmGenerationSubmission = useCallback(async (count: number, model: string, taskLabel: string, costTargets: CostEstimateTarget[] = [], note = "") => {
        if (!count) return false;
        const models = [...new Set(costTargets.length ? costTargets.map((target) => target.modelKey) : [model])];
        const signal = storyboardLifetime.current.signal;
        const cost = await estimateBatchCostSummaryText(costTargets, signal);
        if (signal.aborted) return false;
        return new Promise<boolean>((resolve) => {
            modal.confirm({
                title: `确认提交 ${count} 个${taskLabel}任务`,
                content: [`任务数：${count}；模型：${models.map((key) => modelDisplayName(effectiveConfig, key)).join("、")}`, note, cost, localMode ? "确认后将提交到本地任务队列" : `将提交 ${count} 个外部模型任务`].filter(Boolean).join("。") + "。",
                okText: "确认生成",
                cancelText: "取消",
                centered: true,
                onOk: () => resolve(true),
                onCancel: () => resolve(false),
            });
        });
    }, [effectiveConfig, localMode, modal]);

    const updateScriptRows = useCallback((nodeId: string, updater: (rows: StoryboardRow[]) => StoryboardRow[]) => {
        setNodes((current) => {
            const scriptNode = current.find((node) => node.id === nodeId);
            if (!scriptNode) return current;
            const previousRows = scriptNode.metadata?.storyboard?.rows || [];
            const nextRows = updater(previousRows);
            return syncBoundStoryboardNodesForRows(scriptNode, previousRows, nextRows, current, connectionsRef.current);
        });
    }, [connectionsRef, setNodes]);

    const replaceScriptRows = useCallback((nodeId: string, rows: StoryboardRow[]) => {
        const rowIds = new Set(rows.map((row) => `row:${row.id}`));
        const storyboardRowIds = new Set(rows.map((row) => row.id));
        const previousRows = new Map((nodesRef.current.find((node) => node.id === nodeId)?.metadata?.storyboard?.rows || []).map((row) => [row.id, row]));
        const nextRows = rows.map((row) => invalidateEditedPromptVariables(previousRows.get(row.id), row));
        const removedVideoIds = new Set([...previousRows.values()].map((row) => row.videoNodeId));
        nextRows.forEach((row) => removedVideoIds.delete(row.videoNodeId));
        setConnections((current) => current
            .filter((connection) => !isSharedVideoOutput(connection, nodeId) || !removedVideoIds.has(connection.toNodeId))
            .filter((connection) => connection.fromNodeId !== nodeId && connection.toNodeId !== nodeId || !connection.storyboardRowId || storyboardRowIds.has(connection.storyboardRowId))
            .filter((connection) => connection.fromNodeId !== nodeId || !connection.fromHandleId?.startsWith("row:") || rowIds.has(connection.fromHandleId))
            .filter((connection) => connection.toNodeId !== nodeId || !connection.toHandleId?.startsWith("row:") || rowIds.has(connection.toHandleId)));
        updateScriptRows(nodeId, () => nextRows);
    }, [nodesRef, setConnections, updateScriptRows]);

    const addScriptRow = useCallback((nodeId: string) => {
        updateScriptRows(nodeId, (rows) => [...rows, createStoryboardRow(rows.length + 1)]);
    }, [updateScriptRows]);

    const updateScriptRow = useCallback((nodeId: string, rowId: string, patch: Partial<StoryboardRow>) => {
        if ("videoNodeId" in patch) {
            const rows = nodesRef.current.find((node) => node.id === nodeId)?.metadata?.storyboard?.rows;
            if (rows) replaceScriptRows(nodeId, rows.map((row) => row.id === rowId ? { ...row, ...patch } : row));
            return;
        }
        updateScriptRows(nodeId, (rows) => rows.map((row) => row.id === rowId ? invalidateEditedPromptVariables(row, { ...row, ...patch }) : row));
    }, [nodesRef, replaceScriptRows, updateScriptRows]);

    const removeScriptRow = useCallback((nodeId: string, rowId: string) => {
        const node = nodesRef.current.find((item) => item.id === nodeId);
        const rows = (node?.metadata?.storyboard?.rows || []).filter((row) => row.id !== rowId).map((row, index) => ({ ...row, shotNumber: index + 1 }));
        replaceScriptRows(nodeId, rows);
    }, [nodesRef, replaceScriptRows]);

    const generateScriptRows = useCallback(async (nodeId: string, prompt: string, callerSignal?: AbortSignal) => {
        const scriptNode = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        if (!scriptNode) return;
        const mentionReferences = buildNodeMentionReferences(scriptNode, nodesRef.current, connectionsRef.current);
        const expandedPrompt = composeStoryboardSourcePrompt(prompt, mentionReferences, nodesRef.current);
        if (!expandedPrompt) return;
        if (storyboardRequests.current.has(nodeId) || scriptNode.metadata?.status === NODE_STATUS_LOADING) { message.warning("当前分镜正在处理，请等待原任务完成"); return false; }
        const lifetimeSignal = storyboardLifetime.current.signal;
        // 拆镜登记为画布上的进行中请求：切换画布、同一节点上发起新请求时随之取消。
        const requestController = new AbortController();
        const signal = AbortSignal.any([lifetimeSignal, requestController.signal, ...(callerSignal ? [callerSignal] : [])]);
        const scope = getActiveUserScope();
        const originalRows = JSON.stringify(scriptNode.metadata?.storyboard?.rows || []);
        const assertCurrent = () => {
            signal.throwIfAborted();
            const current = nodesRef.current.find((node) => node.id === nodeId);
            if (getActiveUserScope() !== scope || !current || JSON.stringify(current.metadata?.storyboard?.rows || []) !== originalRows) throw new Error("画布、账号或分镜内容已变化，未覆盖现有镜头，请重新读取后处理");
        };
        let storyboardContext: ReturnType<typeof resolveStoryboardGenerationContext>;
        try {
            storyboardContext = resolveStoryboardGenerationContext(nodesRef.current, {
                requireStyle: scriptNode.metadata?.workflowKind === "storyboard",
            });
        } catch (error) {
            message.warning(error instanceof Error ? error.message : "分镜上下文不完整");
            return;
        }
        const shotDuration = scriptNode.metadata?.storyboardShotDuration || "auto";
        const shotDurationSeconds = shotDuration === "auto" ? 0 : Number(shotDuration);
        const shotCount = scriptNode.metadata?.storyboardShotCount || "auto";
        const requestedShotCount = shotCount === "auto" ? 0 : Number(shotCount);
        const generationConfig = buildGenerationConfig(effectiveConfig, scriptNode, "text");
        if (!isAiConfigReady(generationConfig, generationConfig.model)) {
            promptModelSetup(modal, "拆分镜头");
            return;
        }
        storyboardRequests.current.add(nodeId);
        startGenerationRequest(nodeId, nodeId, nodeId, requestController);
        try {
            const skillExecution = await skillRuntime.prepare({
                profile: "shortDrama",
                prompt: expandedPrompt,
                skills: addedSkills,
            });
            assertCurrent();
            setNodes((current) => current.map((node) => node.id === nodeId ? { ...node, metadata: { ...node.metadata, composerContent: prompt, status: NODE_STATUS_LOADING, taskStage: "正在创建任务", taskProgress: 0, errorDetails: undefined, resultOrigin: undefined, fileUploadAttemptId: undefined, ...skillExecution.metadata } } : node));
            assertCurrent();
            const canvasAssets = buildStoryboardAssetCatalog(nodesRef.current);
            const executionPrompt = buildCanvasStoryboardExecutionPrompt({
                preparedPrompt: skillExecution.prompt,
                projectStyle: storyboardContext.projectStyle,
                characters: storyboardContext.characters,
                canvasAssets,
                shotDurationSeconds,
                shotCount: requestedShotCount,
            });
            const request = {
                projectId,
                type: "canvas_text",
                operation: "storyboard",
                prompt: executionPrompt,
                model: generationConfig.model,
                input: {
                    mode: "text",
                    prompt: executionPrompt,
                    canvasAssets,
                    requirements: "输出可直接编辑并用于批量生成图片和视频的分镜表。",
                    ...(storyboardContext.projectStyle ? { projectStyle: storyboardContext.projectStyle } : {}),
                    characters: storyboardContext.characters,
                    shotDurationSeconds,
                    shotCount: requestedShotCount,
                    config: backendProviderConfig(generationConfig),
                    metadata: { nodeId, ...skillExecution.metadata },
                },
            };
            const managed = Boolean(resolveModelRequestConfig(generationConfig, generationConfig.model).channelId);
            const task = managed ? await submitStoryboardTask(request, { signal, assertCurrent, confirm: (submission) => localMode ? Promise.resolve(true) : new Promise<boolean>((resolve) => {
                const execution = submission.execution;
                const dialog = modal.confirm({
                    title: "确认生成分镜",
                    content: `使用 ${modelDisplayName(effectiveConfig, execution.model)} 拆分镜头。${(scriptNode.metadata?.storyboard?.rows || []).length ? "本次将替换现有分镜行，原图片视频保留，镜头关联需要重新核对。" : "确认后生成可编辑的分镜表。"}`,
                    okText: "确认生成", cancelText: "取消", centered: true,
                    onOk: () => resolve(true), onCancel: () => resolve(false),
                    afterClose: () => signal.removeEventListener("abort", cancel),
                });
                const cancel = () => { dialog.destroy(); resolve(false); };
                signal.addEventListener("abort", cancel, { once: true });
                if (signal.aborted) cancel();
            }) }) : await (async () => {
                const confirmed = await confirmGenerationSubmission(1, generationConfig.model, `专业拆镜${(scriptNode.metadata?.storyboard?.rows || []).length ? "（替换现有镜头，保留原媒体）" : ""}`);
                if (!confirmed) return undefined;
                assertCurrent();
                return createGenerationTask(request);
            })();
            if (!task) {
                if (!signal.aborted && scope === getActiveUserScope()) setNodes((current) => current.map((node) => node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: scriptNode.metadata?.status || NODE_STATUS_IDLE, taskStage: undefined } } : node));
                return false;
            }
            assertCurrent();
            setNodes((current) => current.map((node) => node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...generationTaskMetadata(task), status: NODE_STATUS_LOADING } } : node));
            const completed = await waitForGenerationTask(task.id, {
                initialTask: task,
                signal,
                useTextEvents: true,
                onTaskUpdate: (next) => {
                    if (!signal.aborted && scope === getActiveUserScope()) {
                        setNodes((current) => {
                            let changed = false;
                            const mapped = current.map((node) => {
                                if (node.id !== nodeId) return node;
                                const nextMetadata = { ...node.metadata, ...generationTaskMetadata(next), status: NODE_STATUS_LOADING };
                                if (equalSerializedValue(node.metadata, nextMetadata)) return node;
                                changed = true;
                                return { ...node, metadata: nextMetadata };
                            });
                            return changed ? mapped : current;
                        });
                    }
                },
            });
            const result = storyboardRowsFromTask(completed);
            assertCurrent();
            replaceScriptRows(nodeId, result.rows);
            setNodes((current) => current.map((node) => node.id === nodeId ? {
                ...node,
                title: result.title || node.title,
                metadata: {
                    ...node.metadata,
                    status: NODE_STATUS_SUCCESS,
                    errorDetails: undefined,
                    resultOrigin: undefined,
                    fileUploadAttemptId: undefined,
                    ...generationTaskMetadata(completed),
                    storyboard: {
                        rows: result.rows,
                        visibleColumns: cinematicStoryboardColumns(node.metadata?.storyboard?.visibleColumns),
                        referenceNodeIds: node.metadata?.storyboard?.referenceNodeIds || [],
                    },
                },
            } : node));
            message.success(`已生成 ${result.rows.length} 个镜头`);
            return true;
        } catch (error) {
            if (signal.aborted || scope !== getActiveUserScope()) return false;
            const details = generationErrorMessage(error);
            setNodes((current) => current.map((node) => node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails: details } } : node));
            message.error(details);
            return false;
        } finally {
            // 被同一节点上的新请求接替时，节点归新请求，这里不再改它的状态。
            if (signal.aborted && !lifetimeSignal.aborted && !requestController.signal.aborted && scope === getActiveUserScope()) setNodes((current) => current.map((node) => {
                if (node.id !== nodeId) return node;
                const active = node.metadata?.taskStatus === "queued" || node.metadata?.taskStatus === "running";
                return { ...node, metadata: { ...node.metadata, status: active ? NODE_STATUS_LOADING : NODE_STATUS_IDLE, taskStage: active ? "已提交后台任务，等待结果" : undefined } };
            }));
            storyboardRequests.current.delete(nodeId);
            finishGenerationRequest(nodeId, requestController);
        }
    }, [addedSkills, confirmGenerationSubmission, connectionsRef, effectiveConfig, finishGenerationRequest, isAiConfigReady, localMode, message, modal, nodesRef, projectId, replaceScriptRows, setNodes, startGenerationRequest]);

    const ensureScriptImageNodes = useCallback((nodeId: string, rowIds: string[]) => {
        const scriptNode = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        const rows = (scriptNode?.metadata?.storyboard?.rows || []).filter((row) => rowIds.includes(row.id));
        if (!scriptNode || !rows.length) return [];
        const imageSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
        const startX = scriptNode.position.x + scriptNode.width + 120;
        const nextNodes = [...nodesRef.current];
        let nextConnections = [...connectionsRef.current];
        const targets: Array<{ row: StoryboardRow; node: CanvasNodeData; prompt: string }> = [];
        rows.forEach((row, index) => {
            const prompt = (row.imageGenerationPrompt || row.plotDescription).trim();
            const existing = row.imageNodeId ? nextNodes.find((node) => node.id === row.imageNodeId && node.type === CanvasNodeType.Image) : undefined;
            const existingMetadata = existing?.metadata?.content ? existing.metadata : resetGenerationTaskMetadata(existing?.metadata);
            const referenceIds = storyboardRowReferenceNodeIds(scriptNode, row, nextNodes, nextConnections, false, existing?.id);
            const composerContent = storyboardComposerContent(prompt, referenceIds, nextNodes);
            const imageNode = existing
                ? { ...existing, metadata: { ...existingMetadata, prompt, composerContent, ...storyboardPromptTemplateMetadata(row, "image"), workflowKind: "shot" as const, workflowTitle: `镜头 ${row.shotNumber} 分镜图`, shotIndex: row.shotNumber } }
                : createCanvasNode(CanvasNodeType.Image, { x: startX + imageSpec.width / 2, y: scriptNode.position.y + index * (imageSpec.height + 36) + imageSpec.height / 2 }, { prompt, composerContent, ...storyboardPromptTemplateMetadata(row, "image"), workflowKind: "shot", workflowTitle: `镜头 ${row.shotNumber} 分镜图`, shotIndex: row.shotNumber, status: NODE_STATUS_IDLE });
            if (row.boardSettings) imageNode.metadata = {...imageNode.metadata,...boardOverrides(row,"image")};
            if (!existing) {
                imageNode.title = `镜头 ${row.shotNumber} · 分镜图`;
                imageNode.position = placeNewResultGroup(nextNodes, [imageNode])[0].position;
                nextNodes.push(imageNode);
            } else {
                const existingIndex = nextNodes.findIndex((node) => node.id === existing.id);
                nextNodes[existingIndex] = imageNode;
            }
            nextConnections = reconcileStoryboardTargetConnections(nextConnections, scriptNode, row, imageNode.id, referenceIds);
            targets.push({ row, node: imageNode, prompt });
        });
        const imageNodeByRowId = new Map(targets.map((target) => [target.row.id, target.node.id]));
        const scriptIndex = nextNodes.findIndex((node) => node.id === scriptNode.id);
        nextNodes[scriptIndex] = {
            ...scriptNode,
            metadata: {
                ...scriptNode.metadata,
                storyboard: {
                    ...scriptNode.metadata?.storyboard,
                    rows: (scriptNode.metadata?.storyboard?.rows || []).map((row) => ({ ...row, imageNodeId: imageNodeByRowId.get(row.id) || row.imageNodeId })),
                    visibleColumns: scriptNode.metadata?.storyboard?.visibleColumns || ["shotNumber", "durationSeconds", "videoMotionPrompt", "dialogue", "assets"],
                    referenceNodeIds: scriptNode.metadata?.storyboard?.referenceNodeIds || [],
                },
            },
        };
        nodesRef.current = nextNodes;
        connectionsRef.current = nextConnections;
        setNodes(nextNodes);
        setConnections(nextConnections);
        return targets;
    }, [connectionsRef, nodesRef, setConnections, setNodes]);

    const createScriptImageNodes = useCallback((nodeId: string, rowIds?: string[]) => {
        const scriptNode = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        const rows = scriptNode?.metadata?.storyboard?.rows || [];
        const selectedRows = rowIds?.length ? rows.filter((row) => rowIds.includes(row.id)) : rows;
        if (!scriptNode || !selectedRows.length) return;
        const missing = selectedRows.filter((row) => !(row.imageGenerationPrompt || row.plotDescription).trim());
        if (missing.length) return message.warning(`有 ${missing.length} 个镜头缺少画面描述或图片提示词`);
        const createdCount = selectedRows.filter((row) => !row.imageNodeId || !nodesRef.current.some((node) => node.id === row.imageNodeId && node.type === CanvasNodeType.Image)).length;
        ensureScriptImageNodes(nodeId, selectedRows.map((row) => row.id));
        message.success(createdCount ? `已创建 ${createdCount} 个图片节点` : "已同步现有图片节点的提示词");
    }, [ensureScriptImageNodes, message, nodesRef]);

    const generateScriptImages = useCallback(async (nodeId: string, rowIds: string[]) => {
        const scriptNode = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        const rows = (scriptNode?.metadata?.storyboard?.rows || []).filter((row) => rowIds.includes(row.id));
        if (!scriptNode || !rows.length) return;
        const missing = rows.filter((row) => !(row.imageGenerationPrompt || row.plotDescription).trim());
        if (missing.length) return message.warning(`有 ${missing.length} 个镜头缺少画面描述或图片提示词`);
        const imageModel = buildGenerationConfig(effectiveConfig, undefined, "image").model;
        const activeNodeIds = activeGenerationBatchNodeIds(scriptNode, "storyboard_image");
        const targetRows = rows.filter((row) => {
            const imageNode = row.imageNodeId ? nodesRef.current.find((node) => node.id === row.imageNodeId && node.type === CanvasNodeType.Image) : undefined;
            return !imageNode?.metadata?.content && (!imageNode || !activeNodeIds.has(imageNode.id));
        });
        if (!targetRows.length) return message.info("所选分镜图已生成或正在生成");
        const materialize = () => ensureScriptImageNodes(nodeId,targetRows.map(r=>r.id)).map(t=>({rowId:t.row.id,nodeId:t.node.id}));
        if(await submitLocal("image",scriptNode,targetRows,storyboardLifetime.current.signal,materialize))return;
        if (targetRows.some(row => !isAiConfigReady(effectiveConfig, row.boardSettings?.imageModel || imageModel))) {
            promptModelSetup(modal, "生成分镜图");
            return;
        }
        if (!await confirmGenerationSubmission(targetRows.length, imageModel, "图片生成", storyboardCostTargets(effectiveConfig, "image", scriptNode, targetRows, nodesRef.current, connectionsRef.current))) return;
        if (storyboardLifetime.current.signal.aborted || !equalSerializedValue(nodesRef.current.find(n=>n.id===nodeId)?.metadata?.storyboard,scriptNode.metadata?.storyboard)) return message.warning("分镜已变化，请重新确认");
        const targets = materialize();
        if (enqueueGenerationBatch(nodeId, "storyboard_image", targets)) message.success("分镜图已加入生成队列");
    }, [submitLocal, connectionsRef, effectiveConfig, enqueueGenerationBatch, ensureScriptImageNodes, confirmGenerationSubmission, isAiConfigReady, message, nodesRef]);

    const materializeVideoNodes = useCallback((scriptNode: CanvasNodeData, rows: StoryboardRow[], mode?: "text_to_video" | "image_to_video") => {
        const videoSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
        const startLeft = scriptNode.position.x + scriptNode.width + 120;
        const videoModel = buildGenerationConfig(effectiveConfig, undefined, "video").model;
        const sharedIds = sharedStoryboardVideoIds(scriptNode, connectionsRef.current, nodesRef.current);
        const nextNodes = [...nodesRef.current];
        const videoIndex = new Map<string, number>();
        nextNodes.forEach((node, index) => { if (node.type === CanvasNodeType.Video) videoIndex.set(node.id, index); });
        let nextConnections = connectionsRef.current;
        const videoNodeByRowId = new Map<string, string>();
        let createdCount = 0;
        let updatedCount = 0;
        rows.forEach((row, index) => {
            const existingIndex = row.videoNodeId ? videoIndex.get(row.videoNodeId) ?? -1 : -1;
            const existing = nextNodes[existingIndex];
            if (row.videoNodeId && sharedIds.has(row.videoNodeId)) {
                if (!existing) return;
                // The row only identifies the queue item. The whole clip, including
                // timecodes, generation mode and references, belongs to its node.
                if (mode && (existing.metadata?.status === NODE_STATUS_ERROR || existing.metadata?.taskId)) {
                    nextNodes[existingIndex] = { ...existing, metadata: resetGenerationTaskMetadata(existing.metadata) };
                    updatedCount += 1;
                }
                videoNodeByRowId.set(row.id, existing.id);
                return;
            }
            const prompt = (row.videoMotionPrompt || row.plotDescription).trim();
            const operation = mode || existing?.metadata?.videoEditOperation || "text_to_video";
            const referenceIds = storyboardRowReferenceNodeIds(scriptNode, row, nextNodes, nextConnections, operation === "image_to_video", existing?.id);
            const composerContent = storyboardComposerContent(prompt, referenceIds, nextNodes);
            const videoNode = existing || createCanvasNode(CanvasNodeType.Video, {
                x: startLeft + videoSpec.width / 2,
                y: scriptNode.position.y + index * (videoSpec.height + 36) + videoSpec.height / 2,
            });
            const metadata = videoNode.metadata?.content ? videoNode.metadata : resetGenerationTaskMetadata(videoNode.metadata);
            const output: CanvasNodeData = {
                ...videoNode,
                title: existing?.title || `镜头 ${row.shotNumber} · 视频`,
                metadata: {
                    ...metadata, prompt, composerContent, model: videoModel, ...boardOverrides(row,"video"), ...storyboardPromptTemplateMetadata(row, "video"),
                    workflowKind: "shot", workflowTitle: `镜头 ${row.shotNumber} 视频`, shotIndex: row.shotNumber,
                    generationMode: "video", videoEditOperation: operation, seconds: String(row.durationSeconds),
                    ...(mode ? { videoStartFrameNodeId: mode === "image_to_video" ? row.imageNodeId : undefined } : {}),
                },
            };
            if (existing) {
                nextNodes[existingIndex] = output;
                updatedCount += 1;
            } else {
                output.position = placeNewResultGroup(nextNodes, [output])[0].position;
                nextNodes.push(output);
                createdCount += 1;
            }
            nextConnections = reconcileStoryboardTargetConnections(nextConnections, scriptNode, row, output.id, referenceIds);
            videoNodeByRowId.set(row.id, output.id);
        });
        const storyboard = scriptNode.metadata?.storyboard;
        if (createdCount && storyboard) {
            const scriptIndex = nextNodes.findIndex((node) => node.id === scriptNode.id);
            const updatedRows = storyboard.rows.map((row) => videoNodeByRowId.has(row.id) ? { ...row, videoNodeId: videoNodeByRowId.get(row.id) } : row);
            nextNodes[scriptIndex] = { ...scriptNode, metadata: { ...scriptNode.metadata, storyboard: { ...storyboard, rows: updatedRows } } };
        }
        if (createdCount || updatedCount) {
            nodesRef.current = nextNodes;
            setNodes(nextNodes);
        }
        if (nextConnections !== connectionsRef.current) {
            connectionsRef.current = nextConnections;
            setConnections(nextConnections);
        }
        const targets = Array.from(videoNodeByRowId, ([rowId, nodeId]) => ({ rowId, nodeId }));
        return { targets, createdCount, updatedCount };
    }, [connectionsRef, effectiveConfig, nodesRef, setConnections, setNodes]);

    const createScriptVideoNodes = useCallback((nodeId: string, silent = false, rowIds?: string[]) => {
        const script = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        const rows = script?.metadata?.storyboard?.rows || [];
        if (!script || !rows.length) return;
        const active = activeGenerationBatchNodeIds(script, "storyboard_video");
        const byId = new Map(nodesRef.current.map((node) => [node.id, node]));
        const selected = rows.filter((row) => (!rowIds?.length || rowIds.includes(row.id))
            && (!row.videoNodeId || (!active.has(row.videoNodeId) && !videoAlreadySubmitted(byId.get(row.videoNodeId)))));
        if (!selected.length) return;
        const { createdCount, updatedCount } = materializeVideoNodes(script, uniqueStoryboardVideoRows(selected));
        if (!silent) message.success(createdCount ? `已创建 ${createdCount} 个视频节点` : updatedCount ? "已同步现有视频节点的提示词" : "已保留合拍视频的设置");
    }, [materializeVideoNodes, message, nodesRef]);

    const submitScriptVideos = useCallback(async (nodeId: string, rowIds: string[] | undefined, mode: "text_to_video" | "image_to_video") => {
        const script = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        const rows = script?.metadata?.storyboard?.rows || [];
        if (!script || !rows.length) return;
        const selected = uniqueStoryboardVideoRows(rows.filter((row) => !rowIds || rowIds.includes(row.id)));
        if (!selected.length) return;
        const sharedIds = sharedStoryboardVideoIds(script, connectionsRef.current, nodesRef.current);
        const active = activeGenerationBatchNodeIds(script, "storyboard_video");
        const byId = new Map(nodesRef.current.map((node) => [node.id, node]));
        const pending = selected.filter((row) => !row.videoNodeId || (!active.has(row.videoNodeId) && !videoAlreadySubmitted(byId.get(row.videoNodeId))));
        if (!pending.length) return message.info("所选镜头视频已生成或正在生成");
        const shared = pending.filter((row) => row.videoNodeId && sharedIds.has(row.videoNodeId));
        const sharedNodes = shared.map((row) => byId.get(row.videoNodeId!));
        if (sharedNodes.some((node) => node?.type !== CanvasNodeType.Video || !(node.metadata?.composerContent || node.metadata?.prompt || "").trim())) {
            return message.warning("请先检查合拍视频节点和完整提示词");
        }
        const targetRows = pending.filter((row) => (row.videoNodeId && sharedIds.has(row.videoNodeId)) || mode === "image_to_video" || Boolean((row.videoMotionPrompt || row.plotDescription).trim()));
        if (!targetRows.length) return message.warning("请先补充镜头画面描述");
        if(!shared.length && await submitLocal("video",script,targetRows,storyboardLifetime.current.signal,()=>materializeVideoNodes(script,targetRows,mode).targets,mode==="image_to_video"))return;
        const missingFrames = targetRows.filter((row) => {
            const sharedNode = row.videoNodeId && sharedIds.has(row.videoNodeId) ? byId.get(row.videoNodeId) : undefined;
            if ((sharedNode ? sharedNode.metadata?.videoEditOperation : mode) !== "image_to_video") return false;
            const frameId = sharedNode ? sharedNode.metadata?.videoStartFrameNodeId : row.imageNodeId;
            const frame = frameId ? byId.get(frameId) : undefined;
            return frame?.type !== CanvasNodeType.Image || !(frame.metadata?.content || frame.metadata?.storageKey);
        });
        if (missingFrames.length) return message.warning(`${missingFrames.length} 个视频还没有可用首帧，请检查后再确认`);
        const videoModel = buildGenerationConfig(effectiveConfig, undefined, "video").model;
        const costTargets = storyboardCostTargets(effectiveConfig, mode, script, targetRows, nodesRef.current, connectionsRef.current, videoModel);
        if (costTargets.some(({ modelKey }) => !isAiConfigReady(effectiveConfig, modelKey))) {
            promptModelSetup(modal, "生成分镜视频");
            return;
        }
        const signal = storyboardLifetime.current.signal;
        const sharedTargets = new Set(shared.map((row) => row.videoNodeId));
        const inputs = () => connectionsRef.current.filter((edge) => sharedTargets.has(edge.toNodeId));
        const sharedInputs = inputs();
        const note = shared.length ? `其中 ${shared.length} 个合拍视频将按视频节点的完整分镜、时长和参考素材生成` : "";
        if (!await confirmGenerationSubmission(costTargets.length, videoModel, "视频生成", costTargets, note) || signal.aborted) return;
        const current = nodesRef.current.find((node) => node.id === nodeId);
        if (!current || !equalSerializedValue(current.metadata?.storyboard, script.metadata?.storyboard)) return message.info("分镜有变化，请重新确认生成");
        const activeNow = activeGenerationBatchNodeIds(current, "storyboard_video");
        const liveNodes = new Map(nodesRef.current.map((node) => [node.id, node]));
        if (targetRows.some(({ videoNodeId }) => videoNodeId && (activeNow.has(videoNodeId) || videoAlreadySubmitted(liveNodes.get(videoNodeId))))) {
            return message.info("已有视频提交生成，请检查最新进度");
        }
        if (!equalSerializedValue(sharedInputs, inputs()) || sharedNodes.some((node) => node && !equalSerializedValue(node.metadata, liveNodes.get(node.id)?.metadata))) {
            return message.info("合拍视频有变化，请重新确认生成");
        }
        const { targets } = materializeVideoNodes(current, targetRows, mode);
        if (mode === "text_to_video") pageUi.getState().setSelectedNodeIds(new Set(targets.map((target) => target.nodeId)));
        if (enqueueGenerationBatch(nodeId, "storyboard_video", targets)) message.success("镜头视频已加入生成队列");
    }, [submitLocal, connectionsRef, confirmGenerationSubmission, effectiveConfig, enqueueGenerationBatch, isAiConfigReady, materializeVideoNodes, message, nodesRef, pageUi]);

    const createAndGenerateScriptVideos = useCallback((nodeId: string, rowIds?: string[]) => submitScriptVideos(nodeId, rowIds, "text_to_video"), [submitScriptVideos]);
    const generateScriptVideos = useCallback((nodeId: string, rowIds: string[]) => submitScriptVideos(nodeId, rowIds, "image_to_video"), [submitScriptVideos]);

    const createScriptActionBoards = useCallback(async (nodeId: string) => {
        const scriptNode = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        const rows = scriptNode?.metadata?.storyboard?.rows || [];
        if (!scriptNode || !rows.length) return;
        const imageModel = buildGenerationConfig(effectiveConfig, undefined, "image").model;
        if (!isAiConfigReady(effectiveConfig, imageModel)) {
            promptModelSetup(modal, "生成分镜图");
            return;
        }
        const actionBoardRows = rows.filter((row) => !nodesRef.current.some((node) => node.type === CanvasNodeType.Image && node.metadata?.workflowKind === "action_board" && node.metadata.shotIndex === row.shotNumber && Boolean(node.metadata.content)));
        if (!actionBoardRows.length) {
            message.info("动作拆分板已存在");
            return;
        }
        if (!await confirmGenerationSubmission(actionBoardRows.length, imageModel, "动作板生成", storyboardCostTargets(effectiveConfig, "action_board", scriptNode, actionBoardRows, nodesRef.current, connectionsRef.current))) return;
        const imageSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
        const startX = scriptNode.position.x + scriptNode.width + 120;
        const nextNodes = [...nodesRef.current];
        const nextConnections = [...connectionsRef.current];
        const targets: Array<{ row: StoryboardRow; node: CanvasNodeData; prompt: string }> = [];
        actionBoardRows.forEach((row, index) => {
            const prompt = [
                "生成一张电影动作拆分 12 宫格参考图，严格 3 列 4 行，12 个格子清晰分隔，保持同一角色、服装、场景和光线连续。",
                `镜头 ${row.shotNumber}：${row.plotDescription || row.videoMotionPrompt || "根据镜头剧情补全动作"}`,
                row.characters.length ? `角色：${row.characters.map((item) => item.characterName).join("、")}` : "",
                "按时间顺序展示动作起势、推进、转折、落点和结束姿态，不要添加文字、边框标题或额外画面。",
            ].filter(Boolean).join("\n");
            const existingIndex = nextNodes.findIndex((node) => node.type === CanvasNodeType.Image && node.metadata?.workflowKind === "action_board" && node.metadata.shotIndex === row.shotNumber);
            if (existingIndex >= 0 && nextNodes[existingIndex].metadata?.content) return;
            const imageNode = existingIndex >= 0
                ? { ...nextNodes[existingIndex], metadata: { ...resetGenerationTaskMetadata(nextNodes[existingIndex].metadata), prompt } }
                : createCanvasNode(CanvasNodeType.Image, { x: startX + imageSpec.width / 2, y: scriptNode.position.y + index * (imageSpec.height + 36) + imageSpec.height / 2 }, { prompt, workflowKind: "action_board", workflowTitle: `镜头 ${row.shotNumber} 动作板`, shotIndex: row.shotNumber, actionBoardRows: 4, actionBoardColumns: 3, status: NODE_STATUS_IDLE });
            imageNode.title = `镜头 ${row.shotNumber} · 动作板`;
            if (existingIndex >= 0) nextNodes[existingIndex] = imageNode;
            else {
                imageNode.position = placeNewResultGroup(nextNodes, [imageNode])[0].position;
                nextNodes.push(imageNode);
                nextConnections.push({ id: nanoid(), fromNodeId: scriptNode.id, toNodeId: imageNode.id, fromHandleId: `row:${row.id}` });
            }
            targets.push({ row, node: imageNode, prompt });
        });
        nodesRef.current = nextNodes;
        connectionsRef.current = nextConnections;
        setNodes(nextNodes);
        setConnections(nextConnections);
        if (enqueueGenerationBatch(nodeId, "action_board", targets.map((target) => ({ rowId: target.row.id, nodeId: target.node.id })))) message.success("动作拆分板已加入生成队列");
    }, [connectionsRef, confirmGenerationSubmission, effectiveConfig, enqueueGenerationBatch, isAiConfigReady, message, nodesRef, setConnections, setNodes]);

    return {
        addScriptRow,
        createAndGenerateScriptVideos,
        createScriptActionBoards,
        createScriptImageNodes,
        createScriptVideoNodes,
        generateScriptImages,
        generateScriptRows,
        generateScriptVideos,
        removeScriptRow,
        replaceScriptRows,
        updateScriptRow,
        updateScriptRows,
    };
}

function invalidateEditedPromptVariables(previous: StoryboardRow | undefined, next: StoryboardRow) {
    if (!previous) return next;
    return {
        ...next,
        imagePromptTemplateVariables: next.imageGenerationPrompt === previous.imageGenerationPrompt ? next.imagePromptTemplateVariables : undefined,
        videoPromptTemplateVariables: next.videoMotionPrompt === previous.videoMotionPrompt ? next.videoPromptTemplateVariables : undefined,
    };
}

function activeGenerationBatchNodeIds(node: CanvasNodeData, mode: CanvasGenerationBatchMode) {
    return new Set((node.metadata?.generationBatches || [])
        .filter((batch) => batch.mode === mode)
        .flatMap((batch) => batch.items
            .filter((item) => item.status === "waiting" || item.status === "submitting" || item.status === "queued" || item.status === "running")
            .map((item) => item.nodeId)));
}

function videoAlreadySubmitted(node?: CanvasNodeData) {
    const metadata = node?.metadata;
    return Boolean(metadata?.content || metadata?.storageKey) || metadata?.status === NODE_STATUS_LOADING
        || metadata?.generationSubmissionState === "unknown" || metadata?.generationSubmissionState === "submitting"
        || Boolean(metadata?.taskId && metadata.taskStatus !== "failed" && metadata.taskStatus !== "cancelled")
        || isNodeRegenerateBlocked(metadata) || nodeRequiresRegenerateConfirmation(metadata);
}
