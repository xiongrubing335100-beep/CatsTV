import { ChatCanvasDivider } from "../chat/chat-controls";
import { X } from "lucide-react";
import { App, Button } from "antd";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router";

import { CanvasDeleteConfirmation } from "@/components/canvas/canvas-delete-confirmation";
import type { CanvasNodeGraphContextValue } from "@/components/canvas/canvas-node-graph-context";
import { CanvasProjectSidebar } from "@/components/canvas/canvas-project-sidebar";
import { CanvasShortDramaGuide } from "@/components/canvas/canvas-short-drama-entry";
import { CanvasUploadModal } from "@/components/canvas/canvas-upload-modal";
import { CanvasOverlayLayerProvider } from "@/components/canvas/canvas-overlay-layer";
import { usePersonalAssetLibrary } from "@/hooks/use-personal-asset-library";
import { DEFAULT_DRAWING_ENGINE } from "@/lib/canvas/canvas-drawing-engine";
import { reorderCanvasResourceConnections, getContextResourceNodes, buildCanvasAgentMentionReferences } from "@/lib/canvas/canvas-resource-references";
import { listCanvasWorkspaceProjectCanvases } from "@/lib/canvas/canvas-workspace-project";
import { isEmbeddedRuntime } from "@/lib/embedded-runtime";
import { persistCanvasTimeline, refreshLocalCanvasProjectIfChanged } from "@/services/local-workspace-repository";
import { isLocalWorkspaceMode } from "@/services/workspace-mode";
import { createCanvasPageUiStore } from "@/stores/canvas/use-canvas-page-ui-store";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useCanvasThemeScope } from "@/stores/canvas/use-canvas-theme-store";
import { useAssetStore } from "@/stores/use-asset-store";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType, type CanvasNodeData, type CanvasWorkspaceMode } from "@/types/canvas";
import { highlightAssistantNodes } from "./canvas-assistant-highlight";
import { getCanvasDispatchRoute } from "@/lib/canvas/canvas-dispatch-route";
import { CanvasDispatchPanel } from "./canvas-dispatch-panel";
import { useCanvasWorkbenchPanels } from "./use-canvas-workbench-panels";
import { useCanvasNodeHandoff } from "./use-canvas-node-handoff";
import { useCanvasCreationPanels } from "./use-canvas-creation-panels";
import { CanvasProviderBalances } from "./canvas-provider-balances";
import { useCanvasExternalCreation } from "./use-canvas-external-creation";
import { CanvasAssistantSidebar, type GoalAdjustmentTarget } from "./canvas-assistant-sidebar";
import { direct, wantsPrevis } from "@/components/canvas/previs/agent";
import { canvasConnectionError } from "@/lib/canvas/canvas-connection-policy";
import { directorAgentTarget } from "./use-canvas-director";
import { CanvasProjectEditorDialogs } from "./canvas-project-editor-dialogs";
import { MediaComposerContext } from "@/components/canvas/media-editor-shell";
import { MediaComposer } from "./canvas-workbench-assistant";
import { CanvasProjectStage } from "./canvas-project-stage";
import { CanvasAssistantNodeGeneration } from "./canvas-assistant-node-generation";
import { CanvasTopBar } from "./canvas-project-top-bar";
import { CanvasRefreshShell } from "./canvas-refresh-shell";
import { CanvasSyncStatus } from "./canvas-sync-status";
import { CanvasVersionHistory, useCanvasVersionHistory } from "./canvas-version-history";
import { CanvasVersionPreview } from "./canvas-version-preview";
import { CanvasWorkflowWorkspace, type CanvasWorkflowsHandle } from "./canvas-workflow-workspace";
import { CanvasAssistantLauncher, useCanvasAssistantLauncher, useCanvasDeliveryReviewPanel } from "./canvas-workbench-assistant";
import { useCanvasActiveTasks } from "./use-canvas-active-tasks";
import { useCanvasAssistant, useCanvasAssistantDockable } from "./use-canvas-assistant";
import { CanvasCrewProvider } from "./canvas-crew-provider";
import { useCanvasGoalProjects } from "./use-canvas-goal-projects";
import { useCanvasAssistantContinuation } from "./use-canvas-assistant-continuation";
import { useCanvasGoalTextEdit } from "./use-canvas-goal-text-edit";
import { useCanvasAssistantProposal } from "./use-canvas-assistant-proposal";
import { useCanvasConnectedNodeVisibility } from "./use-canvas-connected-node-visibility";
import { useCanvasDocumentState } from "./use-canvas-document-state";
import { useCanvasGenerationOrchestration } from "./use-canvas-generation-orchestration";
import { useCanvasHistory } from "./use-canvas-history";
import { useCanvasImport } from "./use-canvas-import";
import { useCanvasLibTvVisualFixtures } from "./use-canvas-libtv-visual-fixtures";
import { useCanvasPreferences } from "./use-canvas-preferences";
import { useCanvasProjectActions } from "./use-canvas-project-actions";
import { useCanvasProjectDialogs } from "./use-canvas-project-dialogs";
import { useCanvasProjectLifecycle } from "./use-canvas-project-lifecycle";
import { useCanvasProjectMediaAndSelection } from "./use-canvas-project-media-and-selection";
import { useCanvasProjectMenu } from "./use-canvas-project-menu";
import { useCanvasSelectionContext } from "./use-canvas-selection-context";
import { useCanvasUpload } from "./use-canvas-upload";
import { useCanvasViewportController } from "./use-canvas-viewport-controller";
import { useCanvasDockedViewport, useCanvasViewportState } from "./use-canvas-viewport-state";
import { useCanvasWorkflowInstances } from "./use-canvas-workflow-instances";

export default function CanvasPage({ chat = false }: { chat?: boolean }) {
    useCanvasThemeScope();
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
    }, []);

    if (!mounted) return <CanvasRefreshShell />;

    if (chat && isEmbeddedRuntime()) return <Navigate to="/" replace />;
    return <InfiniteCanvasPage key={chat ? "chat" : "editor"} chat={chat} />;
}

function InfiniteCanvasPage({ chat }: { chat: boolean }) {
    // 命令式确认必须走 App.useApp().modal；静态 Modal.confirm 拿不到主题和 App 上下文。
    const { message, modal } = App.useApp();
    const params = useParams<{ id: string }>();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const projectId = params.id || "";
    const readOnly = searchParams.get("readonly") === "1" || searchParams.get("mode") === "readonly";
    const [projectLoaded, setProjectLoaded] = useState(false);
    const [chatCanvas, setChatCanvas] = useState<{ projectId: string; targets?: string[] }>();
    const split = chat && chatCanvas?.projectId === projectId;
    const showCanvas = !chat || split;
    const viewportState = useCanvasViewportState(projectId, projectLoaded && showCanvas);
    const { containerRef, viewport, viewportRef, setViewport, setVirtualizationViewport, size } = viewportState;

    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const assets = usePersonalAssetLibrary();
    const assetsHydrated = useAssetStore((state) => state.hydrated);
    const cleanupAssetImages = useAssetStore((state) => state.cleanupImages);
    const defaultDrawingEngine = DEFAULT_DRAWING_ENGINE;
    const shortDramaEnabled = useUserStore((state) => state.features.shortDramaEnabled);
    const storageMode = useUserStore((state) => state.storageMode);
    const user = useUserStore((state) => state.user);
    const localOnly = isLocalWorkspaceMode() || storageMode === "local" || user?.username === "local" || import.meta.env.VITE_CANVAS_LOCAL_MODE !== "false";
    const storedCanvasProjects = useCanvasStore((state) => state.projects);
    const workspaceCanvases = useMemo(
        () => listCanvasWorkspaceProjectCanvases(storedCanvasProjects, projectId),
        [projectId, storedCanvasProjects],
    );
    const workspaceProject = workspaceCanvases[0] || null;
    const canvasProjects = useMemo(
        () => workspaceCanvases.map((project, index) => ({
            id: project.id,
            title: project.canvasTitle?.trim() || `画布 ${index + 1}`,
        })),
        [workspaceCanvases],
    );
    const directorOnboardingScope = useUserStore((state) => state.user?.id?.trim() || "");
    const document = useCanvasDocumentState(projectId, projectLoaded);
    const { nodes, nodesRef, setNodes, adoptNodes, connections, connectionsRef, setConnections, chatSessions, chatSessionsRef, setChatSessions, activeChatId, activeChatIdRef, setActiveChatId } = document;
    const workflowsRef = useRef<CanvasWorkflowsHandle>(null);
    // 选中、悬停和面板属于这个页面实例。切画布时这些 id 不属于新画布，
    // 不清空会同时污染选中高亮和创作助手请求的归属校验（后端按画布校验选中对象）。
    const [pageUi] = useState(createCanvasPageUiStore);
    const selectedNodeIds = pageUi((state) => state.selectedNodeIds);
    const setSelectedNodeIds = pageUi((state) => state.setSelectedNodeIds);
    const workflowLibraryOpen = pageUi((state) => state.workflowLibraryOpen);
    const setWorkflowLibraryOpen = pageUi((state) => state.setWorkflowLibraryOpen);
    const selectedConnectionId = pageUi((state) => state.selectedConnectionId);
    const setSelectedConnectionId = pageUi((state) => state.setSelectedConnectionId);
    const hoveredNodeId = pageUi((state) => state.hoveredNodeId);
    // Overview LOD: the node under the pointer is promoted to a full DOM card.
    const lodHoverNodeId = pageUi((state) => state.lodHoverNodeId);
    const activeMediaNodeId = pageUi((state) => state.activeMediaNodeId);
    useEffect(() => {
        pageUi.getState().resetForProject();
    }, [pageUi, projectId]);
    // While the overview canvas is active it culls every frame itself, so
    // camera previews need not re-render this page to refresh virtualization.
    const lodActiveRef = useRef(false);
    const lodEnterScaleRef = useRef(0);
    const contextMenu = pageUi((state) => state.contextMenu);
    const preferences = useCanvasPreferences();
    const {
        snapToGrid,
        showConnections,
        canvasAppearance,
        backgroundMode,
        showImageInfo,
        mediaPerformanceMode,
        theme,
        resolvedCanvasAppearance,
        applyCanvasAppearance,
        setBackgroundMode,
        setShowImageInfo,
        setCanvasAppearance,
        setMediaPerformanceMode,
        setShowConnections,
        focusMode,
        enterFocusMode,
        exitFocusMode,
        toggleFocusMode,
    } = preferences;
    const workspaceMode: CanvasWorkspaceMode = "professional";
    const dialogs = useCanvasProjectDialogs(pageUi);
    const {
        setGenerationHistoryOpen,
        setTapNowImportOpen,
        setNodeSearchOpen,
        setLibTVImportOpen,
        textEditorNodeId,
        setScriptEditorNodeId,
        setVersionCompareRootId,
    } = dialogs;
    const setToolbarNodeId = pageUi((state) => state.setToolbarNodeId);
    const nodeImageSettingsOpen = pageUi((state) => state.nodeImageSettingsOpen);
    const setNodeImageSettingsOpen = pageUi((state) => state.setNodeImageSettingsOpen);
    const dialogNodeId = pageUi((state) => state.dialogNodeId);
    const setDialogNodeId = pageUi((state) => state.setDialogNodeId);
    const [shortcutRequestNonce, setShortcutRequestNonce] = useState(0);
    const [workspaceView, setWorkspaceView] = useState<"workflow" | "storyboard">("workflow");

    const { tasks: activeTasks } = useCanvasActiveTasks(projectId, projectLoaded);
    const selectedNodeIdsRef = useRef(selectedNodeIds);

    const { adoptExternalSnapshot, getHistoryCleanupContext, historyPausedRef, historyState, redoCanvas, resetHistory, undoCanvas } = useCanvasHistory({
        pageUi,
        projectId,
        projectLoaded,
        nodes,
        connections,
        chatSessions,
        activeChatId,
        canvasAppearance,
        backgroundMode,
        showImageInfo,
        setNodes,
        setConnections,
        setChatSessions,
        setActiveChatId,
        applyCanvasAppearance,
        setBackgroundMode,
        setShowImageInfo,
    });

    const cleanupCanvasFiles = useCallback(
        (extra?: unknown) => {
            cleanupAssetImages({ extra, ...getHistoryCleanupContext() });
        },
        [cleanupAssetImages, getHistoryCleanupContext],
    );

    const { loadError, retryLoad, addedSkills, clearCanvasFiles, createAndOpenCanvas, currentProject, deleteCurrentProject, renameCurrentProject, restoreCanvasProjectVersion, saveCanvasProject, forceSaveCanvasProject, flushDirectorScene, updateProject } = useCanvasProjectLifecycle({
        adoptNodes,
        projectId,
        projectLoaded,
        nodes,
        connections,
        chatSessions,
        activeChatId,
        canvasAppearance,
        backgroundMode,
        showImageInfo,
        viewport,
        nodesRef,
        connectionsRef,
        chatSessionsRef,
        activeChatIdRef,
        viewportRef,
        historyPausedRef,
        setNodes,
        setConnections,
        setChatSessions,
        setActiveChatId,
        setCanvasAppearance,
        setBackgroundMode,
        setShowImageInfo,
        setViewport,
        setProjectLoaded,
        resetHistory,
        adoptExternalSnapshot,
        cleanupAssetImages,
        cleanupCanvasFiles,
    });

    useCanvasLibTvVisualFixtures({
        pageUi,
        projectId,
        projectLoaded,
        readOnly,
        searchParams,
        nodes,
        nodesRef,
        connectionsRef,
        selectedNodeIdsRef,
        viewportRef,
        setNodes,
        setConnections,
        setViewport,
        saveCanvasProject,
    });

    const readLiveCanvasContent = useCallback(() => ({
        nodes: nodesRef.current,
        connections: connectionsRef.current,
        chatSessions: chatSessionsRef.current,
        activeChatId: activeChatIdRef.current,
        viewport: viewportRef.current,
    }), [activeChatIdRef, chatSessionsRef, connectionsRef, nodesRef, viewportRef]);
    const projectMenu = useCanvasProjectMenu({
        projectId,
        projectLoaded,
        currentProject,
        canvasProjects,
        workspaceTitle: workspaceProject?.title,
        readLiveContent: readLiveCanvasContent,
        renameCurrentProject,
        deleteCurrentProject,
    });

    const versions = useCanvasVersionHistory(projectId, restoreCanvasProjectVersion, currentProject);
    const internalAssistantEnabled = !isEmbeddedRuntime();
    const conversationRoute = chat ? { kind: "main" as const } : internalAssistantEnabled ? getCanvasDispatchRoute(searchParams) : undefined;
    const dispatchRoute = conversationRoute?.kind === "main" ? undefined : conversationRoute;
    const fixture = searchParams.get("fixture");
    const workbenchChrome = internalAssistantEnabled && (!fixture || fixture === "libtv-generating") && searchParams.get("libtvChrome") !== "1";
    const assistant = useCanvasAssistant({
        canvasId: projectId,
        initialOpen: false,
        onPrevis: readOnly || chat || dispatchRoute ? undefined : openPrevisTool,
        observeHistory: Boolean(conversationRoute),
        onCanvasChanged: (canvasId, changedNodeIds) => {
            if (canvasId !== projectId) return;
            void refreshLocalCanvasProjectIfChanged(canvasId).then(() => highlightAssistantNodes(containerRef.current, changedNodeIds));
        },
    });
    const onGoalTextSaved = useCanvasGoalTextEdit(projectId, assistant, projectLoaded && !readOnly && internalAssistantEnabled && isLocalWorkspaceMode(), nodesRef);
    const canvasMainRef = useRef<HTMLElement>(null);
    const assistantDockable = useCanvasAssistantDockable(canvasMainRef) || !!dialogs.previsNodeId;
    const { assistantVisible, dispatchVisible, navigateDispatch, openDispatchTask,
        openVersions, toggleVersions, openAssistant, toggleAssistant } = useCanvasWorkbenchPanels({
        projectId, conversationRoute, focusMode, exitFocusMode, setSearchParams, versions, workflowsRef, setVersionCompareRootId,
    });
    const goalData = useCanvasGoalProjects(projectId,
        projectLoaded && internalAssistantEnabled,
        assistant, nodeIds => {
            if (projectId) void refreshLocalCanvasProjectIfChanged(projectId).then(() => highlightAssistantNodes(containerRef.current, nodeIds));
        }, dispatchRoute?.kind === "project-task" ? dispatchRoute.goalId : undefined);
    const [goalAdjustment, setGoalAdjustment] = useState<GoalAdjustmentTarget>();
    const { openCanvasSettings, openCliSettings, openModelSettings, openExternalCreation, renderCreationPanels } = useCanvasCreationPanels({
        projectId, canvasTitle: currentProject?.title || "当前画布", sessionId: assistant.sessionId ?? "new",
        canCreate: !readOnly && !versions.preview, searchParams, setSearchParams, nodesRef, selectedNodeIdsRef,
    });
    const assistantLauncherEnabled = !chat && internalAssistantEnabled && !readOnly && !versions.preview;
    const dockPrevis = assistantLauncherEnabled && !!dialogs.previsNodeId;
    useEffect(() => {
        if (dockPrevis && !assistantVisible) openAssistant();
    }, [dockPrevis, assistantVisible, openAssistant]);
    const assistantLauncherVisible = assistantLauncherEnabled && !assistantVisible && !dispatchVisible && !focusMode;
    const [launcherDictationReady, setLauncherDictationReady] = useState(false);
    const assistantLaunch = useCanvasAssistantLauncher(canvasMainRef, assistantLauncherEnabled, openAssistant, projectId, selectedNodeIds);
    const handoffNode = useCanvasNodeHandoff(assistant, openAssistant, () => void message.info("Agent 正在处理另一项任务，完成后可以再交接这张卡。"));
    const { panel: deliveryReviewPanel, canOpenDeliveryReview, openDeliveryReview, dispatch } =
        useCanvasDeliveryReviewPanel(projectId, assistant, nodes, projectLoaded && internalAssistantEnabled, openAssistant, { load: internalAssistantEnabled, openTask: openDispatchTask });
    // 修复素材关联并重新核对画布媒体绑定。
    const confirmForceSaveCanvas = useCallback(() => {
        modal.confirm({
            title: "修复素材关联并保存？",
            content: "核对画布媒体与素材库的关联，补齐缺失素材并保存到本地工作区。",
            okText: "修复并保存",
            cancelText: "取消",
            onOk: () => forceSaveCanvasProject(),
        });
    }, [forceSaveCanvasProject, modal]);

    const { applyLibTVImport, applyTapNowImport } = useCanvasImport({ projectId, document, saveCanvasProject });
    const linkedProjectId = shortDramaEnabled ? currentProject?.projectId || "" : "";
    const { selectedIds: assistantSelectedNodeIds, askSelectedNodes } = useCanvasSelectionContext(projectId, currentProject?.title, nodes, selectedNodeIds, projectLoaded, assistantLauncherEnabled ? assistantLaunch.focusComposer : openAssistant);
    // 助手的 @ 菜单覆盖整张画布，而不是只覆盖能当生成输入的资源节点。
    const assistantMentionReferences = useMemo(() => buildCanvasAgentMentionReferences(nodes), [nodes]);
    // 扩展节点（对比/图表/调色）要读自己的上游才能渲染，经 Context 下发；
    // 取上游复用 canvas-resource-references 的实现，别在这里另写一份。必须 memo——
    // 每帧新对象会让所有节点跟着重渲染，错题本里多条崩溃都出在画布高频更新。


    // 清理历史书签中已停用的助手参数。
    useEffect(() => {
        if (!projectLoaded) return;
        if (!searchParams.has("agent") && !searchParams.has("conversation")) return;
        const next = new URLSearchParams(searchParams);
        next.delete("agent");
        next.delete("conversation");
        setSearchParams(next, { replace: true });
    }, [projectLoaded, searchParams, setSearchParams]);

    useEffect(() => {
        if (!dialogNodeId) setNodeImageSettingsOpen(false);
    }, [dialogNodeId, setNodeImageSettingsOpen]);

    useLayoutEffect(() => {
        selectedNodeIdsRef.current = selectedNodeIds;
    }, [selectedNodeIds]);

    const dockedPanelWidth = !assistantDockable ? 0 : (assistantVisible || dispatchVisible) ? assistant.width : workflowLibraryOpen && !focusMode && !versions.preview ? 380 : 0;
    useCanvasDockedViewport(dockedPanelWidth, viewportState);

    const viewportController = useCanvasViewportController({
        pageUi,
        projectId,
        containerRef,
        size,
        viewport,
        viewportRef,
        nodesRef,
        selectedNodeIdsRef,
        setViewport,
        setVirtualizationViewport,
        virtualizationPausedRef: lodActiveRef,
        lodEnterScaleRef,
    });
    const { focusCanvasNode, getCanvasCenter, screenToCanvas } = viewportController;

    const workflowInstances = useCanvasWorkflowInstances({
        canvasId: projectId,
        domainProjectId: currentProject?.projectId,
        readOnly,
        nodes,
        nodesRef,
        setNodes,
        connectionsRef,
        setConnections,
        getCanvasCenter,
        persist: () => saveCanvasProject(),
        focusNode: (node) => {
            const k = Math.min(1, (size.width - 96) / node.width, (size.height - 160) / node.height);
            const next = { x: size.width / 2 - (node.position.x + node.width / 2) * k, y: size.height / 2 - (node.position.y + node.height / 2) * k, k };
            viewportRef.current = next;
            setViewport(next);
            setSelectedNodeIds(new Set([node.id]));
            setDialogNodeId(null);
            setToolbarNodeId(null);
            setShowConnections(true);
        },
        onError: (error) => { void message.error(error); },
    });

    // Pan only the viewport (never the node) when a newly connected target
    // crosses the visible canvas safe area, including under the Agent dock.
    const keepConnectedNodeVisible = useCanvasConnectedNodeVisibility({
        size,
        containerRef,
        viewportRef,
        nodesRef,
        connectionsRef,
        setViewport,
    });

    const editGenerationInputRef = useRef<((node: CanvasNodeData) => void) | undefined>(undefined);
    const generation = useCanvasGenerationOrchestration({
        pageUi,
        readOnly,
        onEditGenerationInput: (target) => editGenerationInputRef.current?.(target),
        projectId,
        linkedProjectId,
        domainProjectId: currentProject?.projectId,
        projectLoaded,
        localOnly,
        addedSkills,
        assets,
        nodes,
        connections,
        nodesRef,
        connectionsRef,
        setNodes,
        setConnections,
        setGenerationHistoryOpen,
        getCanvasCenter,
    });

    const assistantContinuation = useCanvasAssistantContinuation(assistant, !readOnly && internalAssistantEnabled);
    const { runAssistantProposal, retryAssistantProductionTarget, assistantProposalFeedback, runningProposalIds } = useCanvasAssistantProposal({
        projectId,
        addedSkills,
        nodesRef,
        connectionsRef,
        handledProposals: assistant.handledProposals,
        markProposalHandled: assistant.markProposalHandled,
        continuationSessionId: assistant.sessionId,
        continuePlan: Boolean(assistant.plan?.items.some((item) => item.status !== "done")),
        onContinuationArmed: assistantContinuation.refresh,
        handleGenerateNode: generation.handleGenerateNode,
    });

    const uploads = useCanvasUpload({
        pageUi,
        canvasId: projectId,
        domainProjectId: linkedProjectId,
        nodesRef,
        connectionsRef,
        selectedNodeIdsRef,
        getCanvasCenter,
        screenToCanvas,
        setNodes,
        setConnections,
        onCancelNodeGeneration: generation.cancelNodeGeneration,
    });

    const externalCreationImports = useCanvasExternalCreation({ canvasId: projectId, readOnly, nodesRef, insert: uploads.handleAssetsInsert });
    const mediaSelection = useCanvasProjectMediaAndSelection({
        projectId,
        prewarmThumbnails: showCanvas,
        linkedProjectId,
        readOnly,
        directorScenes: currentProject?.directorScenes,
        addedSkills,
        projectLoaded,
        mediaPerformanceMode,
        showConnections,
        snapToGrid,
        defaultDrawingEngine,
        assets,
        assetsHydrated,
        effectiveConfig,
        searchParams,
        setSearchParams,
        pageUi,
        selectedNodeIds,
        selectedNodeIdsRef,
        selectedConnectionId,
        hoveredNodeId,
        lodHoverNodeId,
        activeMediaNodeId,
        nodeImageSettingsOpen,
        contextMenu,
        lodActiveRef,
        lodEnterScaleRef,
        historyPausedRef,
        viewportState,
        viewportController,
        document,
        dialogs,
        generation,
        uploads,
        workflowInstances,
        keepConnectedNodeVisible,
        cleanupCanvasFiles,
        message,
    });
    editGenerationInputRef.current = mediaSelection.canvasNodeActions.editGenerationInput;
    const askAboutNode = useCallback((node: CanvasNodeData) => {
        const selection = new Set([node.id]);
        selectedNodeIdsRef.current = selection;
        const ui = pageUi.getState();
        ui.setSelectedNodeIds(selection);
        ui.setSelectedConnectionId(null);
        ui.setDialogNodeId(null);
        handoffNode(node);
    }, [handoffNode, pageUi, selectedNodeIdsRef]);
    const removeLauncherSelection = useCallback((nodeId: string) => {
        if (!selectedNodeIdsRef.current.has(nodeId)) return;
        const selection = new Set(selectedNodeIdsRef.current);
        selection.delete(nodeId);
        selectedNodeIdsRef.current = selection;
        pageUi.getState().setSelectedNodeIds(selection);
    }, [pageUi, selectedNodeIdsRef]);
    const nodeDictationAvailable = assistantLauncherVisible && launcherDictationReady;
    const nodeActions = useMemo(() => ({ ...mediaSelection.canvasNodeActions, onTextSaved: onGoalTextSaved, canOpenDeliveryReview, openDeliveryReview,
        askAboutNode: assistantLauncherEnabled ? askAboutNode : undefined, nodeDictationAvailable }),
        [askAboutNode, assistantLauncherEnabled, canOpenDeliveryReview, mediaSelection.canvasNodeActions, nodeDictationAvailable, onGoalTextSaved, openDeliveryReview]);

    const actions = useCanvasProjectActions({
        pageUi,
        projectId,
        workspaceMode,
        currentProject,
        linkedProjectId,
        workspaceProject,
        shortDramaEnabled,
        localOnly,
        readOnly,
        internalAssistantEnabled,
        projectLoaded: projectLoaded && showCanvas,
        focusMode,
        config,
        theme,
        searchParams,
        setSearchParams,
        selectedNodeIds,
        selectedNodeIdsRef,
        selectedConnectionId,
        shortcutRequestNonceSetter: setShortcutRequestNonce,
        activeTasks,
        versions,
        clearCanvasFiles,
        enterFocusMode,
        exitFocusMode,
        toggleFocusMode,
        toggleAssistant,
        openAssistant,
        undoCanvas,
        redoCanvas,
        saveCanvasProject,
        updateProject,
        viewportState,
        viewportController,
        document,
        dialogs,
        generation,
        uploads,
        workflowInstances,
        mediaSelection,
        message,
    });

    const { linkedProjectQuery, timelineAssetInsert, mediaTools, nodeOperations, nodeEditor, handleProjectFolderInsert, renderModel, dialogNode } = mediaSelection;
    const sequenceCommands = useMemo(() => new Map(), [projectId]);
    const nodeGraphContext = useMemo<CanvasNodeGraphContextValue>(() => ({
        downloadMedia: nodeEditor.downloadNodeImage,
        analysisTools: readOnly ? undefined : {
            projectId, containerRef,viewportRef,changeViewport:viewportController.handleViewportChange,
            close:()=>{},askAboutResult:askSelectedNodes, nativeDepth:mediaTools.depthCaptureNode,
            upscale:async()=>{throw Error("请从视频节点打开高清放大")},
            save:async(source,outputs,signal)=>{await mediaTools.saveVideoResults(source,outputs,signal)},
            createImageDraft:async(source,prompt)=>{await mediaTools.saveVideoResults(source,[{kind:"draft",name:"分镜生图",file:new File([prompt],"prompt.txt")}],new AbortController().signal)}
        },
        applyInpaint: readOnly ? undefined : mediaTools.applyInpaint,
        runImageEdit: readOnly ? undefined : mediaTools.runImageEdit,
        getUpstreamNodes: (id) => getContextResourceNodes(id, nodes, connections),
        getNode: (id) => nodes.find(node => node.id === id),
        canvas: currentProject ? { ...currentProject, nodes, connections } : undefined,
        sequenceCommands,
        setFavorites: readOnly ? undefined : (ids, value) => setNodes(prev => prev.map(n =>
            ids.includes(n.id) ? { ...n, metadata: { ...n.metadata, canvasFavorite: value } } : n)),
        exportSequence: readOnly ? undefined : (node, timeline, download) =>
            void mediaTools.mergeVideosByIds(timeline.clips.map(c => c.nodeId), { node, timeline, download }),
        clipSources: nodes.filter(n => (n.type === CanvasNodeType.Video || n.type === CanvasNodeType.Audio || n.type === CanvasNodeType.Image) && (n.metadata?.content || n.metadata?.storageKey)),
        uploadClips: readOnly ? undefined : uploads.handleUploadFiles,
        orderClips: readOnly ? undefined : (target, ids) =>
            setConnections(prev => reorderCanvasResourceConnections(target, ids, nodes, prev)),
        setClip: readOnly ? undefined : (target, source, add) => {
            const id = crypto.randomUUID();
            setConnections(prev => {
                const matches = (edge: typeof prev[number]) => edge.toNodeId === target && edge.fromNodeId === source;
                if (!add) return prev.filter(edge => !matches(edge));
                return prev.some(matches) ? prev : [...prev, { id, fromNodeId: source, toNodeId: target }];
            });
        },
    }), [projectId,containerRef,viewportRef,viewportController.handleViewportChange,askSelectedNodes,mediaTools.depthCaptureNode,mediaTools.saveVideoResults,currentProject, sequenceCommands, setNodes, connections, nodes, readOnly, setConnections, uploads.handleUploadFiles, mediaTools.mergeVideosByIds, mediaTools.runImageEdit, mediaTools.applyInpaint, nodeEditor.downloadNodeImage]);
    const { handleFrameToggle, toggleBatchExpanded } = nodeEditor;
    const { deleteNodes, setPrimaryVersion } = nodeOperations;
    const { nodeById, toolbarNode } = renderModel;
    const { activateShortDramaStep, shortDramaGuide, skipShortDramaGuide, clearCanvas, locateAssistantNodes, locateProjectStyleNode, styles, director, addDirectorReferenceToCanvas } = actions;
    function openPrevisTool(text: string, ids: string[]): boolean | undefined {
        const selected = nodesRef.current.filter(n => ids.includes(n.id) || selectedNodeIds.has(n.id));
        const followUp = !selected.length && /白模|预演|^第.+镜/.test(text) && direct(text, true);
        const active = nodesRef.current.find(n => n.id === dialogs.previsNodeId && n.type === CanvasNodeType.Previs);
        if (dialogs.previsRequest?.canvas === projectId) {
            void message.info("正在处理白模指令，请稍候");
            return false;
        }
        const targets = active ? [active] : (followUp && followUp.op !== "local" ? nodesRef.current : selected).filter(n => n.type === CanvasNodeType.Previs);
        if (!active && !wantsPrevis(text, targets.length > 0)) return undefined;
        if (targets.length > 1 || targets[0]?.metadata?.locked) {
            void message.info("请选中一个未锁定的白模节点");
            return false;
        }
        const target = targets[0] ?? nodeOperations.createNode(CanvasNodeType.Previs);
        if (!target) return false;
        if (!targets.length && selected.length) {
            const edges = [...connectionsRef.current];
            for (const n of selected) {
                const edge = { id: crypto.randomUUID(), fromNodeId: n.id, toNodeId: target.id };
                if (!canvasConnectionError(effectiveConfig, nodesRef.current, edges, edge)) edges.push(edge);
            }
            setConnections(edges);
        }
        dialogs.setPrevisProgress("正在打开白模工作台…");
        dialogs.setPrevisRequest({ canvas: projectId, node: target.id, text, id: crypto.randomUUID(),
            session: assistant.sessionId ?? "", after: assistant.turns.at(-1)?.turnId ?? "", time: Date.now() });
        dialogs.setPrevisNodeId(target.id);
        return true;
    }
    const directorReview = useMemo(() => {
        if (!assistantLauncherEnabled || !assistantVisible || workspaceView !== "workflow" || selectedConnectionId || dialogs.directorNodeId) return;
        const target = directorAgentTarget(nodes, selectedNodeIds);
        return target && { title: target.title || target.metadata?.workflowTitle || "3D 导演台", open: (text: string) => director.openDirectorAgent(target, text) };
    }, [assistantLauncherEnabled, assistantVisible, workspaceView, selectedConnectionId, dialogs.directorNodeId, nodes, selectedNodeIds, director.openDirectorAgent]);

    useEffect(() => { setChatCanvas(undefined); }, [projectId]);
    useEffect(() => {
        if (!split || !chatCanvas.targets || !projectLoaded) return;
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect?.width || rect.width !== size.width || rect.height !== size.height) return;
        if (chatCanvas.targets.length) locateAssistantNodes(chatCanvas.targets);
        else viewportController.fitCanvasContent();
        setChatCanvas({ projectId });
    }, [split, chatCanvas, projectLoaded, containerRef, size, locateAssistantNodes, viewportController.fitCanvasContent, projectId]);

    const openChatCanvas = (nodeIds: string[] = [], tasks = false) => {
        if (!tasks) {
            setChatCanvas({ projectId, targets: nodeIds });
            return;
        }
        const query = new URLSearchParams();
        if (readOnly) query.set("readonly", "1");
        query.set("dispatch", "1");
        navigate({ pathname: "/canvas/" + encodeURIComponent(projectId), search: query.toString() });
    };
    useEffect(() => {
        if (chat || !projectLoaded || !size.width || !searchParams.has("chatResult")) return;
        locateAssistantNodes(searchParams.getAll("chatResult"));
        const next = new URLSearchParams(searchParams);
        next.delete("chatResult");
        setSearchParams(next, { replace: true });
    }, [chat, projectLoaded, size.width, searchParams, setSearchParams, locateAssistantNodes]);

    if (!projectLoaded && loadError)
        return (
            <main className="flex h-full flex-col items-center justify-center gap-4">
                <p role="alert">{loadError}</p>
                <Button onClick={retryLoad}>重新加载</Button>
                <Link to="/canvas">返回画布库</Link>
            </main>
        );
    if (!projectLoaded) return <CanvasRefreshShell />;

    return (
        <CanvasCrewProvider enabled={assistantLauncherEnabled} local={isLocalWorkspaceMode()} editable={generation.nativeGeneration.enabled}
            assistant={assistant} projects={goalData.projects} nodes={nodes} nodeById={nodeById} nativeGeneration={generation.nativeGeneration}
            connections={connections} runningProposalIds={runningProposalIds}>
            {projectMenu.deletingCanvas ? (
                <CanvasDeleteConfirmation
                    title="删除画布？"
                    description={`将删除「${projectMenu.deletingCanvasTitle}」，里面的节点和连线也会一起移除。`}
                    onCancel={projectMenu.cancelDeleteCanvas}
                    onConfirm={projectMenu.confirmDeleteCanvas}
                />
            ) : null}
            <a
                href="#canvas-main"
                onClick={(event) => {
                    event.preventDefault();
                    canvasMainRef.current?.focus();
                }}
                className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[var(--z-toast)] focus:rounded-md focus:border focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow-lg"
            >
                {chat ? "跳转到对话" : "跳转到画布主内容"}
            </a>
            <main ref={canvasMainRef} id="canvas-main" data-chat-split={split || undefined} data-canvas-focus-mode={focusMode} data-canvas-readonly={readOnly ? "true" : "false"} data-libtv-readonly-dense={searchParams.get("fixture") === "libtv-readonly-dense" ? "true" : "false"} tabIndex={-1} className="relative flex h-full min-h-0 overflow-hidden outline-none" style={{ background: resolvedCanvasAppearance.background, color: theme.node.text }}>
                {internalAssistantEnabled ? (
                    <CanvasAssistantSidebar
                        key={`assistant:${projectId}`}
                        chat={chat}
                        nativeGeneration={generation.nativeGeneration}
                        onOpenProviderSettings={openCliSettings}
                        hidden={!chat && !assistantVisible}
                        assistant={assistant}
                        goalProjects={goalData.projects}
                        onManageTasks={() => chat ? openChatCanvas([], true) : navigateDispatch({ kind: "hub" })}
                        goalAdjustment={goalAdjustment}
                        onClearGoalAdjustment={() => setGoalAdjustment(undefined)}
                        canvasTitle={workspaceProject?.title || "未命名工作区"}
                        dockable={assistantDockable}
                        readOnly={readOnly}
                        focusInputRequest={assistantLaunch.focusInputRequest}
                        onClose={chat ? () => openChatCanvas() : () => navigateDispatch()}
                        onRemoveSelection={removeLauncherSelection}
                        proposalFeedback={assistantProposalFeedback}
                        runningProposalIds={runningProposalIds}
                        continuation={assistantContinuation}
                        nodes={nodes}
                        connections={connections}
                        selectedNodeIds={assistantSelectedNodeIds}
                        directorReview={directorReview}
                        previsRequest={dialogs.previsRequest}
                        previsProgress={dialogs.previsProgress}
                        previsActive={dockPrevis}
                        openPrevisNode={readOnly || chat ? undefined : dialogs.setPrevisNodeId}
                        references={assistantMentionReferences}
                        onLocateNodes={chat ? ids => openChatCanvas(ids) : locateAssistantNodes}
                        onRunProposal={runAssistantProposal}
                        onRetryProductionTarget={retryAssistantProductionTarget}
                        onOpenModelSettings={openModelSettings}
                        onOpenCodexSettings={() => openCliSettings("codex")}
                        onOpenExternalProviders={isLocalWorkspaceMode() && !versions.preview ? openExternalCreation : undefined}
                    />
                ) : null}
                {renderCreationPanels(externalCreationImports, generation.nativeGeneration.submit)}
                {showCanvas && <>
                {dispatchVisible && dispatchRoute ? <CanvasDispatchPanel
                    key={`dispatch:${projectId}`} route={dispatchRoute} data={dispatch} assistant={assistant} goalData={goalData} dockable={assistantDockable}
                    readOnly={readOnly} nodes={nodes} onNavigate={navigateDispatch}
                    onSaveNote={readOnly ? undefined : (note, content) => setNodes(prev => prev.map(n =>
                        n.id === note.id && !n.metadata?.locked && n.metadata?.content === note.metadata?.content
                            ? { ...n, metadata: { ...n.metadata, content } } : n))}
                    onDeleteNote={readOnly ? undefined : note => deleteNodes(new Set([note.id]))}
                    onMain={adjustment => { setGoalAdjustment(adjustment); openAssistant(); }} onLocateNodes={locateAssistantNodes}
                /> : null}
                {!chat && !focusMode && !versions.preview && shortDramaEnabled && currentProject?.projectId ? (
                    <CanvasProjectSidebar projectId={currentProject.projectId} detail={linkedProjectQuery.data} onAddChapter={uploads.handleProjectChapterInsert} onLocateStyle={locateProjectStyleNode} onOpenAssets={() => timelineAssetInsert.openProjectAssets()} />
                ) : null}
                {split && <ChatCanvasDivider />}
                <CanvasOverlayLayerProvider>
                    <div className="canvas-editor-shell relative flex min-w-0 flex-1" data-canvas-editor-panel-open={dialogNode || textEditorNodeId ? "true" : "false"} data-canvas-toolbar-node={toolbarNode?.id || undefined}>
                        <section data-canvas-editor data-workbench-controls={workbenchChrome || undefined} inert={Boolean(versions.preview)} style={{ visibility: versions.preview ? "hidden" : undefined, opacity: versions.preview ? 0 : undefined }} className="relative min-w-0 flex-1 flex flex-col min-h-0 overflow-hidden">
                            {split && <div className="chat-canvas-heading">
                                <span>画布</span>
                                <button type="button" onClick={viewportController.fitCanvasContent}>适应画布</button>
                                <button type="button" onClick={() => setChatCanvas(undefined)} aria-label="关闭右侧画布" title="关闭右侧画布"><X size={16}/></button>
                            </div>}
                            {!chat && !focusMode ? (
                                <CanvasTopBar
                                    workspaceNavigation={workbenchChrome}
                                    providerBalances={isLocalWorkspaceMode() ? <CanvasProviderBalances onOpen={openCliSettings} /> : undefined}
                                    workspaceView={workspaceView}
                                    onWorkspaceViewChange={(view) => {
                                        if (view === "storyboard") {
                                            const script = nodesRef.current.find((node) => node.type === CanvasNodeType.Script);
                                            if (script) {
                                                setWorkspaceView(view);
                                                setScriptEditorNodeId(script.id);
                                                focusCanvasNode(script.id);
                                            } else {
                                                message.info("当前画布没有可打开的脚本");
                                            }
                                        } else {
                                            setWorkspaceView(view);
                                            setScriptEditorNodeId(null);
                                        }
                                    }}
                                    syncStatus={<CanvasSyncStatus projectId={projectId} onOpenVersions={openVersions} />}
                                    readOnly={readOnly}
                                    onDuplicateProject={projectMenu.duplicateCurrentProject}
                                    versionsOpen={versions.open}
                                    onToggleVersions={toggleVersions}
                                    assistantOpen={assistantVisible}
                                    onToggleAssistant={internalAssistantEnabled ? toggleAssistant : undefined}
                                    // LibTV 的画布工作区使用“未命名工作区”作为首屏默认标题；
                                    // 项目库仍保留“未命名项目”，因此只在画布顶栏做显示层映射。
                                    title={workspaceProject?.title === "未命名项目" || !workspaceProject?.title ? "未命名工作区" : workspaceProject.title}
                                    titleDraft={projectMenu.titleDraft}
                                    isTitleEditing={projectMenu.titleEditing}
                                    onTitleDraftChange={projectMenu.setTitleDraft}
                                    onStartTitleEditing={projectMenu.startTitleEditing}
                                    onFinishTitleEditing={projectMenu.finishTitleEditing}
                                    onCancelTitleEditing={projectMenu.cancelTitleEditing}
                                    canUndo={historyState.canUndo}
                                    canRedo={historyState.canRedo}
                                    onCreateCanvas={createAndOpenCanvas}
                                    projectCanvases={canvasProjects}
                                    currentCanvasId={projectId}
                                    onSwitchCanvas={(id) => navigate(`/canvas/${id}`)}
                                    onOpenCanvasInNewWindow={projectMenu.openCanvasInNewWindow}
                                    onRenameCanvas={projectMenu.renameCanvas}
                                    onDuplicateCanvas={projectMenu.duplicateCanvas}
                                    onDeleteCanvas={projectMenu.requestDeleteCanvas}
                                    onDeleteProject={() => projectMenu.requestDeleteCanvas(projectId)}
                                    onSave={() => void saveCanvasProject()}
                                    onForceSave={confirmForceSaveCanvas}
                                    localOnly={localOnly}
                                    libtvChrome={searchParams.get("libtvChrome") === "1"}
                                    libtvReadonlyChrome={searchParams.get("fixture") === "libtv-readonly-dense"}
                                    onImportImage={() => uploads.handleUploadRequest()}
                                    onImportLibTV={() => setLibTVImportOpen(true)}
                                    onImportTapNow={() => setTapNowImportOpen(true)}
                                    onUndo={undoCanvas}
                                    onRedo={redoCanvas}
                                    mediaPerformanceMode={mediaPerformanceMode}
                                    onMediaPerformanceModeChange={setMediaPerformanceMode}
                                    onOpenSearch={() => setNodeSearchOpen(true)}
                                    projectContext={
                                        shortDramaEnabled && currentProject?.projectId
                                            ? {
                                                  ...mediaSelection.canvasContext,
                                                  projectId: currentProject.projectId,
                                                  projectName: linkedProjectQuery.data?.project.name || workspaceProject?.title || currentProject.title,
                                              }
                                            : undefined
                                    }
                                    onEnterFocusMode={enterFocusMode}
                                    shortDramaGuide={shortDramaGuide}
                                />
                            ) : null}

                            {!chat && !focusMode && shortDramaGuide ? (
                                <CanvasShortDramaGuide progress={shortDramaGuide.progress} collapsed={shortDramaGuide.collapsed} onToggle={shortDramaGuide.onToggle} onSkip={skipShortDramaGuide} onStepClick={activateShortDramaStep} />
                            ) : null}

                            <MediaComposerContext.Provider value={assistantLauncherEnabled ? (source, root, close) =>
                                <MediaComposer key={source.id} scope={root} nodeId={source.id} assistant={assistant} references={assistantMentionReferences}
                                    canvasId={projectId} onOpen={() => { close(); openAssistant(); }} onLocateReferences={ids => { close(); actions.locateLauncherReferences(ids); }} /> : undefined}>
                            <CanvasProjectStage
                                onOpenCanvasSettings={openCanvasSettings}
                                projectId={projectId}
                                currentProject={currentProject}
                                workspaceMode={workspaceMode}
                                shortDramaEnabled={shortDramaEnabled}
                                readOnly={readOnly}
                                assets={assets}
                                effectiveConfig={effectiveConfig}
                                searchParams={searchParams}
                                shortcutRequestNonce={shortcutRequestNonce}
                                pageUi={pageUi}
                                workflowsRef={workflowsRef}
                                versions={versions}
                                activeTasks={activeTasks}
                                historyState={historyState}
                                undoCanvas={undoCanvas}
                                redoCanvas={redoCanvas}
                                openVersions={openVersions}
                                toggleVersions={toggleVersions}
                                nodeGraphContext={nodeGraphContext}
                                preferences={preferences}
                                viewportState={viewportState}
                                viewportController={viewportController}
                                document={document}
                                dialogs={dialogs}
                                generation={generation}
                                uploads={uploads}
                                mediaSelection={{ ...mediaSelection, canvasNodeActions: nodeActions }}
                                actions={actions}
                                askSelectedNodes={askSelectedNodes}
                                workbenchChrome={workbenchChrome}
                                assistantLauncher={assistantLauncherVisible ? <CanvasAssistantLauncher
                                    key={projectId} {...assistantLaunch.composer} assistant={assistant} references={assistantMentionReferences}
                                    hideAgent={Boolean(versions.open || workflowLibraryOpen || dialogNode || textEditorNodeId)}
                                    onDictationAvailabilityChange={setLauncherDictationReady}
                                    onLocateReferences={actions.locateLauncherReferences} onRemoveCanvasSelection={removeLauncherSelection} onOpen={openAssistant} /> : undefined}
                                assistantNodeGeneration={assistantLauncherEnabled && !focusMode ? <CanvasAssistantNodeGeneration
                                    key={projectId} assistant={assistant} nodes={nodes} viewportState={viewportState}
                                    launcherVisible={assistantLauncherVisible} feedback={assistantProposalFeedback} onFitEmpty={viewportController.focusNodesInView}
                                    onConfirm={runAssistantProposal} onLocate={locateAssistantNodes} /> : undefined}
                            />


                            <CanvasUploadModal open={uploads.uploadModalOpen} onClose={uploads.closeUploadModal} onUpload={uploads.handleUploadFiles} onImportUrl={uploads.handleImportUrl} />
                            <input ref={uploads.imageInputRef} type="file" accept="image/*,video/*,.mp4,.mov,.m4v,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav,.txt,.md,.markdown" multiple className="hidden" onChange={uploads.handleImageInputChange} />

                            <CanvasProjectEditorDialogs dockPrevis={dockPrevis}
                                projectId={projectId} domainProjectId={currentProject?.projectId}
                                onTextSaved={onGoalTextSaved}
                                readOnly={readOnly} theme={theme}
                                config={effectiveConfig}
                                document={document}
                                dialogs={dialogs}
                                renderModel={renderModel}
                                generation={generation}
                                nodeEditor={nodeEditor}
                                mediaTools={mediaTools}
                                styles={styles}
                                director={director}
                                viewport={viewport}
                                viewportSize={size}
                                onFocusNode={focusCanvasNode}
                                onOpenNodePromptPanel={(nodeId) => {
                                    const selection = new Set([nodeId]);
                                    selectedNodeIdsRef.current = selection;
                                    setSelectedNodeIds(selection);
                                    setSelectedConnectionId(null);
                                    setDialogNodeId(nodeId);
                                }}
                                onSearchFocusNode={(nodeId) => {
                                    const target = nodeById.get(nodeId);
                                    const parent = target?.parentId ? nodeById.get(target.parentId) : null;
                                    if (parent?.metadata?.frame?.collapsed) {
                                        handleFrameToggle(parent.id); if (parent.metadata.folder) { focusCanvasNode(parent.id); return; }
                                    }
                                    const batchRoot = target?.metadata?.batchRootId ? nodeById.get(target.metadata.batchRootId) : null;
                                    if (batchRoot && !batchRoot.metadata?.imageBatchExpanded) toggleBatchExpanded(batchRoot.id);
                                    const selection = new Set([nodeId]);
                                    selectedNodeIdsRef.current = selection; setSelectedNodeIds(selection); setSelectedConnectionId(null); focusCanvasNode(nodeId);
                                }}
                                imports={{ onApplyLibTV: applyLibTVImport, onApplyTapNow: applyTapNowImport }}
                                timeline={{
                                    project: currentProject?.timeline || null,
                                    onSave: (next) => persistCanvasTimeline(projectId, next),
                                    onUpdate: (next) => updateProject(projectId, { timeline: next }),
                                    onOpenAssetLibrary: timelineAssetInsert.openTimelineAssetLibrary,
                                    onOpenProjectAssets: () => timelineAssetInsert.openProjectAssets("all", undefined, "timeline"),
                                    onUploadLocalFiles: uploads.uploadTimelineMedia,
                                    addNodeToTimelineRef: timelineAssetInsert.timelineAddNodeRef,
                                    addMediaToTimelineRef: timelineAssetInsert.timelineMediaAddRef,
                                    onCreateAssembledNode: uploads.createVideoNodeFromBlob,
                                }}
                                directorOnboardingScope={directorOnboardingScope}
                                onDeleteNodes={deleteNodes}
                                onAddDirectorImage={addDirectorReferenceToCanvas}
                                onFlush={flushDirectorScene}
                                onClearCanvas={clearCanvas}
                                onSetPrimaryVersion={setPrimaryVersion}
                                assets={{
                                    pickerOpen: uploads.assetPickerOpen,
                                    multiple: timelineAssetInsert.assetInsertScope === "canvas",
                                    onInsertLibrary: timelineAssetInsert.handleLibraryAssetsInsert,
                                    onClosePicker: uploads.closeAssetPicker,
                                    projectOpen: timelineAssetInsert.projectAssetOpen,
                                    detail: linkedProjectQuery.data,
                                    initialCategory: timelineAssetInsert.projectAssetInitialCategory,
                                    initialFolderId: timelineAssetInsert.projectAssetInitialFolderId,
                                    onCloseProject: timelineAssetInsert.closeProjectAssets,
                                    onInsertProject: timelineAssetInsert.handleTimelineProjectAssetsInsert,
                                    onInsertFolder: timelineAssetInsert.projectAssetScope === "canvas" ? handleProjectFolderInsert : undefined,
                                }}
                            />
                            </MediaComposerContext.Provider>
                            {deliveryReviewPanel}
                        </section>
                        {versions.preview ? <CanvasVersionPreview key={versions.preview.key} preview={versions.preview} busy={versions.restoring || versions.confirming} onReturn={versions.returnToCurrent} onShowVersions={versions.show} /> : null}
                    </div>
                </CanvasOverlayLayerProvider>
                <CanvasVersionHistory history={versions} />
                {!chat && <CanvasWorkflowWorkspace
                    key={projectId}
                    ref={workflowsRef}
                    nodes={nodes}
                    connections={connections}
                    selection={selectedNodeIds}
                    readOnly={readOnly}
                    dockable={assistantDockable}
                    visible={!focusMode && !versions.preview}
                    onOpenChange={(open) => { setWorkflowLibraryOpen(open); if (open) { if (conversationRoute) navigateDispatch(); versions.close(); } }}
                    onInstantiate={workflowInstances.add}
                />}
                </>}
            </main>
        </CanvasCrewProvider>
    );
}
