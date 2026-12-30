import type { ImageAction } from "@/mai/ImageTools";
import type { CanvasNodeData } from "@/types/canvas";
import { hasEditableVideo, type VideoEditor, videoSourceIdentity } from "@/mai/video/videoActions";
const VideoTools = lazy(() => import("@/mai/video/VideoTools"));
const ImageTools = lazy(() => import("@/mai/ImageTools"));
import { useState, lazy, Suspense, useEffect } from "react";
import { App } from "antd";
import { generationErrorMessage } from "@/lib/generation-error";
import { ArrowLeftRight } from "lucide-react";

import { localAssetToInsertPayload } from "@/lib/canvas/asset-insert-payload";
import { CanvasAssetTray } from "@/components/canvas/canvas-asset-tray";
import { CanvasEmotionWorkspace } from "@/components/canvas/canvas-emotion-workspace";
import { CanvasNodeAnglePanel } from "@/components/canvas/canvas-node-angle-dialog";
import { useCanvasBehaviorStore } from "@/stores/canvas/use-canvas-behavior-store";
import { CanvasNodeToolbar } from "@/components/canvas/canvas-node-toolbar";

const CanvasNodeLightingPanel = lazy(() =>
    import("@/components/canvas/canvas-node-lighting-dialog").then((module) => ({ default: module.CanvasNodeLightingPanel })),
);
import { CanvasOverlayLayerContainer } from "@/components/canvas/canvas-overlay-layer";
import { CanvasVideoInlineTrimOverlay } from "@/components/canvas/canvas-video-inline-trim";
import { CanvasConnectionCreateMenu, CanvasNodePanelOverlay } from "@/components/canvas/canvas-workspace-overlays";
import { CanvasZoomControls } from "@/components/canvas/canvas-zoom-controls";
import { Minimap } from "@/components/canvas/canvas-mini-map";
import type { CanvasImageEmotionPayload } from "@/components/canvas/canvas-node-emotion-panel";
import { AppModal } from "@/components/ui/product/app-modal";
import { isCanvasImageSourceNode } from "@/lib/canvas/canvas-image-source";
import { isFileUploadOverlayActive } from "@/lib/canvas/canvas-file-upload";
import { usesInlineMediaEditor, isCanvasMediaResultNode } from "@/lib/canvas/canvas-node-semantics";
import { useCanvasPickConnectStore } from "@/lib/canvas/canvas-text-mention";
import { CanvasNodeType } from "@/types/canvas";
import { shouldMountCanvasPromptPanel } from "./canvas-pointer-chrome";
import { CanvasProjectSelectionToolbar } from "./canvas-project-selection-toolbar";
import type { CanvasProjectStageProps } from "./canvas-project-stage";
import { useCanvasToolsLaunch } from "./use-canvas-tools-launch";

export type CanvasProjectStageOverlaysProps = Pick<
    CanvasProjectStageProps,
    | "projectId"
    | "currentProject"
    | "workspaceMode"
    | "readOnly"
    | "assets"
    | "searchParams"
    | "pageUi"
    | "workflowsRef"
    | "preferences"
    | "viewportState"
    | "viewportController"
    | "document"
    | "dialogs"
    | "generation"
    | "uploads"
    | "mediaSelection"
    | "actions"
    | "askSelectedNodes"
> & { compactAssetTray?: { open: boolean; onOpenChange: (open: boolean) => void } };

export function CanvasProjectStageOverlays(props: CanvasProjectStageOverlaysProps) {
    const {
        projectId,
        currentProject,
        workspaceMode,
        readOnly,
        assets,
        searchParams,
        pageUi,
        workflowsRef,
        preferences,
        viewportState,
        viewportController,
        document,
        dialogs,
        generation,
        uploads,
        mediaSelection,
        actions,
        askSelectedNodes,
        compactAssetTray,
    } = props;
    const { containerRef, viewport, size } = viewportState;
    const { fitCanvasContent, handleViewportChange, previewViewport, setZoomScale } = viewportController;
    const { nodes } = document;
    const selectedNodeIds = pageUi((state) => state.selectedNodeIds);
    const showHoverTools = useCanvasBehaviorStore((state) => state.settings.nodeHoverTools);
    const nodeImageSettingsOpen = pageUi((state) => state.nodeImageSettingsOpen);
    const setDialogNodeId = pageUi((state) => state.setDialogNodeId);
    const pickTargetId = useCanvasPickConnectStore((state) => state.pickConnectTargetNodeId);
    const {
        changeSnapToGrid,
        focusMode,
        isMiniMapOpen,
        showConnections,
        snapToGrid,
        toggleConnections,
        toggleMiniMap,
    } = preferences;
    const {
        openTextNodeEditor,
        setInfoNodeId,
        setPreviewNodeId,
        setSubtitleNodeId,
        setTimelineNodeId,
        textEditorNodeId,
    } = dialogs;
    const {
        mediaTools,
        createUpscaleProcessingNode,
        setAngleNodeId,
        setLightingNodeId,
        setEmotionNodeId,
        nodeOperations,
        connectionController,
        selectionController,
        toolbarHover,
        nodeEditor,
        renderModel,
        dialogNode,
        isCanvasNodeMoving,
        inlineTrimNode,
        canCreateDrawingFromConnection,
    } = mediaSelection;
    const { dragPreview, isNodeDragging, selectionBoundsElementRef, selectionBox } = selectionController;
    const {
        angleNode,
        canvasImageNodes,
        emotionNode,
        lightingNode,
        selectedNodeBounds,
        selectedVideoNodes,
        toolbarNode: selectedToolbarNode,
    } = renderModel;
    const hoverId = pageUi(state => state.toolbarNodeId);
    const target = !readOnly && selectedNodeIds.size < 2 && !dialogNode
        ? (showHoverTools ? hoverId : null) : null;
    const candidate = target ? nodes.find(item => item.id === target) : undefined;
    const toolbarNode = candidate && [CanvasNodeType.Image, CanvasNodeType.Video, CanvasNodeType.Audio, CanvasNodeType.Text, CanvasNodeType.Sequence].some(type => type === candidate.type)
        ? candidate : selectedToolbarNode;
    const { message } = App.useApp();
    const [videoTool, setVideoTool] = useState<{projectId:string;node:CanvasNodeData;action:VideoEditor}>();
    const openVideoEditor = async (node:CanvasNodeData, action:VideoEditor) => {
        if(action !== "视频拆解" && action !== "逐帧拉片") return setVideoTool({projectId,node,action});
        const existing=nodes.find(n=>n.metadata?.analysisPanel?.source===node.id && n.metadata.analysisPanel.action===action && n.metadata.analysisPanel.identity===videoSourceIdentity(node));
        try {
            const panels=existing?[existing]:await mediaTools.saveVideoResults(node,[{kind:"text",name:action,analysisPanel:action,file:new File([action],"panel.txt")}],new AbortController().signal);
            if(panels.length) viewportController.focusNodesInView([node,...panels],1);
        } catch(e) {message.error(generationErrorMessage(e))}
    };
    const videoSource = videoTool && !readOnly && videoTool.projectId === projectId ? nodes.find(n => n.id === videoTool.node.id) : undefined;
    const videoOpen = videoTool && hasEditableVideo(videoSource) && videoSourceIdentity(videoSource) === videoSourceIdentity(videoTool.node);
    useEffect(() => {
        if (videoTool && !videoOpen) setVideoTool(undefined);
    }, [videoTool,videoOpen]);
    const [imageTool, setImageTool] = useState<{node:CanvasNodeData; action:ImageAction}>();
    const openSelectedMediaInTools = useCanvasToolsLaunch(projectId, toolbarNode);
    const {
        beginBatchConnectionMode,
        cancelPendingConnectionCreate,
        connectionReplaceHover,
        createConnectedNode,
        getConnectionCreateDisabledReason,
        openQuickConnectionMenu,
        pendingConnectionCreate,
    } = connectionController;
    const {
        downloadNodeImage,
        handleFontSizeChange,
        saveNodeAsset,
        toggleNodeFreeResize,
    } = nodeEditor;
    const {
        alignSelectedNodes,
        arrangeSelectedNodes,
        createReferenceGroup,
        createStoryboardGroup,
        deleteNodes,
        packSelectedIntoFolder,
        toggleNodeLocked,
    } = nodeOperations;
    const {
        angleNodeId,
        annotationNodeId,
        closeInlineVideoTrim,
        confirmInlineVideoTrim,
        depthCaptureNode,
        emotionNodeId,
        extractAudioFromVideo,
        extractVideoFrameAt,
        extractingVideoFramesNodeId,
        generateAngleNode,
        generateEmotionNode,
        generateLightingNode,
        inlineTrimRunning,
        maskEditNodeId,
        mergeSelectedVideos,
        mergeVideoProgress,
        openInlineVideoTrim,
        openPanoramaConfig,
        openPortraitTextureEditor,
        openVideoCrop,
        segmentRunningMode,
        setAnnotationNodeId,
        setCropNodeId,
        setMaskEditNodeId,
        setUpscaleNodeId,
        splitImageNode,
    } = mediaTools;
    const { renderCanvasNodePanel, retryCanvasNode } = actions;
    const { recoverImageEdits } = mediaTools;
    const analysisSource = pendingConnectionCreate && nodes.find(n=>n.id===pendingConnectionCreate.connection.nodeId);
    const canRecover = !readOnly && !!nodes.length && currentProject?.id === projectId;
    useEffect(() => {
        if (canRecover) void recoverImageEdits();
    }, [canRecover, recoverImageEdits]);

    return (
        <>
            {angleNode?.metadata?.content || angleNode?.metadata?.storageKey ? (
                <CanvasNodePanelOverlay
                    node={angleNode}
                    viewport={viewport}
                    containerRef={containerRef}
                    panelWidth={640}
                    panelHeight={540}
                    allowOverflow
                    dragOffset={dragPreview?.nodeIds.has(angleNode.id) ? { x: dragPreview.x, y: dragPreview.y } : null}
                    isDragging={isNodeDragging && Boolean(dragPreview?.nodeIds.has(angleNode.id))}
                >
                    <CanvasNodeAnglePanel
                        dataUrl={angleNode.metadata?.content || ""}
                        storageKey={angleNode.metadata?.storageKey}
                        onClose={() => setAngleNodeId(null)}
                        onConfirm={(params, model) => {
                            void generateAngleNode(angleNode, params, model);
                        }}
                    />
                </CanvasNodePanelOverlay>
            ) : null}

            {lightingNode?.metadata?.content ? (
                <AppModal flush open centered title={null} closable={false} footer={null} width={720} onCancel={() => setLightingNodeId(null)}>
                    <Suspense fallback={null}>
                        <CanvasNodeLightingPanel
                            dataUrl={lightingNode.metadata.content}
                            onClose={() => setLightingNodeId(null)}
                            onConfirm={(options, prompt, model) => {
                                generateLightingNode(lightingNode, options, prompt, model);
                            }}
                        />
                    </Suspense>
                </AppModal>
            ) : null}

            {emotionNode?.metadata?.content && !isCanvasNodeMoving ? (
                <CanvasEmotionWorkspace
                    node={emotionNode}
                    viewport={viewport}
                    containerRef={containerRef}
                    dragOffset={dragPreview?.nodeIds.has(emotionNode.id) ? { x: dragPreview.x, y: dragPreview.y } : null}
                    isDragging={isNodeDragging && Boolean(dragPreview?.nodeIds.has(emotionNode.id))}
                    onClose={() => setEmotionNodeId(null)}
                    onConfirm={(payload: CanvasImageEmotionPayload) => {
                        void generateEmotionNode(emotionNode, payload);
                    }}
                />
            ) : null}

            {dialogNode && !imageTool && !videoOpen &&
            !usesInlineMediaEditor(dialogNode) &&
            !maskEditNodeId &&
            !isCanvasImageSourceNode(dialogNode) &&
            !isFileUploadOverlayActive(dialogNode.metadata) &&
            dialogNode.type !== CanvasNodeType.Script &&
            dialogNode.type !== CanvasNodeType.BatchTable &&
            dialogNode.type !== CanvasNodeType.Drawing &&
            dialogNode.type !== CanvasNodeType.Panorama &&
            !selectionBox &&
            shouldMountCanvasPromptPanel(dialogNode.id, isCanvasNodeMoving, pickTargetId) ? (
                <CanvasNodePanelOverlay
                    node={dialogNode}
                    viewport={viewport}
                    containerRef={containerRef}
                    className={isCanvasNodeMoving ? "invisible" : undefined}
                    panelHeight={dialogNode.type === CanvasNodeType.Text ? 148 : undefined}
                    allowOverflow={dialogNode.type !== CanvasNodeType.Config}
                    // Media composers follow the LibTV layout: keep the prompt
                    // panel attached below the node instead of flipping above it
                    // when the node is near the bottom of the canvas.
                    keepBelowNode={dialogNode.type === CanvasNodeType.Image || dialogNode.type === CanvasNodeType.Video || dialogNode.type === CanvasNodeType.Audio}
                    dragOffset={dragPreview?.nodeIds.has(dialogNode.id) ? { x: dragPreview.x, y: dragPreview.y } : null}
                    isDragging={isNodeDragging && Boolean(dragPreview?.nodeIds.has(dialogNode.id))}
                >
                    {renderCanvasNodePanel(dialogNode)}
                </CanvasNodePanelOverlay>
            ) : null}

            {pendingConnectionCreate ? (
                <CanvasConnectionCreateMenu
                    pending={pendingConnectionCreate}
                    onVideoAnalysis={!readOnly && hasEditableVideo(analysisSource) ? action=>void openVideoEditor(analysisSource,action):undefined}
                    viewport={viewport}
                    viewportSize={size}
                    containerRef={containerRef}
                    canCreateDrawing={canCreateDrawingFromConnection}
                    getDisabledReason={(type) => getConnectionCreateDisabledReason(type, pendingConnectionCreate)}
                    onCreate={(type) => void createConnectedNode(type, pendingConnectionCreate)}
                    onClose={cancelPendingConnectionCreate}
                />
            ) : null}

            {connectionReplaceHover ? (
                <div
                    className="pointer-events-none fixed z-[var(--z-dialog-popover)] flex select-none items-center gap-1.5 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 text-[11px] font-medium text-white/90 shadow-[0_8px_24px_rgba(0,0,0,0.4)] backdrop-blur-md transition-all"
                    style={{
                        left: connectionReplaceHover.clientX + 14,
                        top: connectionReplaceHover.clientY + 14,
                        transform: "translateY(-50%)",
                    }}
                >
                    <ArrowLeftRight className="size-3 text-blue-400" />
                    <span>松开替换</span>
                    <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-200">@{connectionReplaceHover.referenceLabel}</span>
                </div>
            ) : null}

            {selectedNodeBounds && !selectionBox && !isCanvasNodeMoving ? (
                <CanvasProjectSelectionToolbar
                    anchorRef={selectionBoundsElementRef}
                    containerRef={containerRef}
                    count={selectedNodeBounds.count}
                    selectedVideoCount={selectedVideoNodes.length}
                    mergingVideos={Boolean(mergeVideoProgress)}
                    onAlign={alignSelectedNodes}
                    onArrange={arrangeSelectedNodes}
                    onPackToFolder={packSelectedIntoFolder}
                    onCreateStoryboard={createStoryboardGroup}
                    onCreateReferenceGroup={createReferenceGroup}
                    onBatchConnect={() => beginBatchConnectionMode(Array.from(selectedNodeIds))}
                    onMergeVideos={() => void mergeSelectedVideos()}
                    onAskAssistant={askSelectedNodes}
                    onSaveWorkflow={readOnly ? undefined : () => workflowsRef.current?.saveSelection()}
                />
            ) : null}

            {imageTool && !readOnly && <Suspense fallback={null}>
                <ImageTools {...imageTool} startCrop={mediaTools.startCrop} sources={canvasImageNodes} key={imageTool.node.id + imageTool.action} containerRef={containerRef} viewportRef={viewportState.viewportRef} changeViewport={handleViewportChange} close={() => setImageTool(undefined)} save={mediaTools.saveAnnotatedImageNode}
                    upscale={async (node, settings) => {
                        const processor = createUpscaleProcessingNode(node, settings);
                        if (!processor) return;
                        setImageTool(undefined);
                        await new Promise(requestAnimationFrame);
                        await mediaSelection.startUpscaleBatch(processor).catch(error => message.error(generationErrorMessage(error)));
                    }}
                    run={mediaTools.runImageEdit} draft={mediaTools.createImageToolDraft} />
            </Suspense>}
            {videoOpen && videoTool && <Suspense fallback={null}>
                <VideoTools key={videoTool.node.id + videoTool.action} {...videoTool}
                    containerRef={containerRef} viewportRef={viewportState.viewportRef} changeViewport={handleViewportChange}
                    previousAnalysis={nodes.slice().reverse().find(n=>n.metadata?.shotAnalysis?.source===videoTool.node.id && n.metadata.shotAnalysis.identity===videoSourceIdentity(videoTool.node))?.metadata?.shotAnalysis?.result}
                    askAboutResult={askSelectedNodes}
                    createImageDraft={async (source,prompt)=>{
                        await mediaTools.saveVideoResults(source,[{kind:"draft",name:"分镜生图",file:new File([prompt],"prompt.txt")}],new AbortController().signal);
                    }}
                    close={() => setVideoTool(undefined)} nativeDepth={mediaTools.depthCaptureNode}
                    save={async (source, outputs, signal) => {
                        const results = await mediaTools.saveVideoResults(source, outputs, signal);
                        if (!signal.aborted && results.length && !["逐帧拉片","视频拆解"].includes(videoTool.action)) viewportController.focusNodesInView([source, ...results], 1);
                    }}
                    upscale={async (node, settings) => {
                        const processor = createUpscaleProcessingNode(node, settings);
                        if (!processor) return;
                        setVideoTool(undefined);
                        await new Promise(requestAnimationFrame);
                        await mediaSelection.startUpscaleBatch(processor).catch(error => message.error(generationErrorMessage(error)));
                    }} />
            </Suspense>}
            <CanvasNodeToolbar
                onVideoTool={readOnly ? undefined : (node,action) => {
                    if (hasEditableVideo(node)) void openVideoEditor(node,action);
                }}
                onImageBranch={readOnly ? undefined : (node,action) => setImageTool({node,action})}
                onEditImage={readOnly ? undefined : async (node, request, progress) => {
                    const results = await mediaTools.runImageEdit(node, request, progress);
                    if (results.length) viewportController.focusNodesInView([node, ...results], viewport.k);
                    return results;
                }}
                removeHistory={readOnly ? undefined : nodeEditor.removeNodeHistoryImage}
                onSaveImage={readOnly ? undefined : mediaTools.saveAnnotatedImageNode}
                node={videoOpen || imageTool || (!showHoverTools && toolbarNode && !selectedNodeIds.has(toolbarNode.id)) || isCanvasNodeMoving || nodeImageSettingsOpen || annotationNodeId || maskEditNodeId || emotionNodeId || angleNodeId || (dialogNode && !isCanvasMediaResultNode(dialogNode)) || textEditorNodeId ? null : toolbarNode}
                workspaceMode={workspaceMode}
                viewport={viewport}
                containerRef={containerRef}
                onKeep={toolbarHover.keepNodeToolbar}
                onLeave={toolbarHover.hideNodeToolbar}
                onInfo={(node) => (node.metadata?.workflowKind === "character" && node.metadata.characterAssetId ? openTextNodeEditor(node) : setInfoNodeId(node.id))}
                onEditText={openTextNodeEditor}
                onDecreaseFont={(node) => handleFontSizeChange(node.id, Math.max(10, (node.metadata?.fontSize || 14) - 2))}
                onIncreaseFont={(node) => handleFontSizeChange(node.id, Math.min(32, (node.metadata?.fontSize || 14) + 2))}
                onToggleDialog={(node) => setDialogNodeId((current) => (current === node.id ? null : node.id))}
                onGenerateImage={generation.generateImageFromTextNode}
                onUpload={(node) => uploads.handleUploadRequest(node.id)}
                onDownload={downloadNodeImage}
                onSaveAsset={(node) => void saveNodeAsset(node)}
                onAnnotate={(node) => setAnnotationNodeId(node.id)}
                onMaskEdit={(node) => { setDialogNodeId(null); setMaskEditNodeId(node.id); }}
                onEmotion={(node) => { setDialogNodeId(null); setEmotionNodeId((current) => (current === node.id ? null : node.id)); }}
                onPortraitTexture={openPortraitTextureEditor}
                onCrop={(node) => node.type === CanvasNodeType.Video ? openVideoCrop(node) : setCropNodeId(node.id)}
                onSplit={(node, params) => void splitImageNode(node, params)}
                onUpscale={(node) => setUpscaleNodeId(node.id)}
                generateLighting={generateLightingNode}
                generateAngle={generateAngleNode}
                onSuperResolve={createUpscaleProcessingNode}
                onDraftToFinal={generation.generateFinalVideoFromDraftNode}
                onVideoEditOperation={(source, operation, options) => {
                    if (operation === "extend" && options?.lastFrameMs != null) {
                        void mediaTools.extractVideoFrames(source, { timesMs: [options.lastFrameMs], preset: "last" }, frame =>
                            generation.createVideoEditNodeFromVideo(frame, operation, options));
                        return;
                    }
                    generation.createVideoEditNodeFromVideo(source, operation, options);
                }}
                onAngle={(node) => { setDialogNodeId(null); setAngleNodeId((current) => (current === node.id ? null : node.id)); }}
                onLighting={(node) => { setDialogNodeId(null); setLightingNodeId((current) => (current === node.id ? null : node.id)); }}
                onPanorama={openPanoramaConfig}
                onViewImage={(node) => setPreviewNodeId(node.id)}
                onOpenInTools={openSelectedMediaInTools}
                onExtractVideoFrames={extractVideoFrameAt}
                onExtractAudioFromVideo={(node) => void extractAudioFromVideo(node)}
                // 视频剪辑使用视频节点下方的内嵌时间轴，不再打开旧的片段重拍弹窗。
                onTrimVideoSegments={openInlineVideoTrim}
                onSubtitleErase={mediaTools.openVideoSubtitleErase}
                onDepthCapture={(node) => void depthCaptureNode(node)}
                onSubtitles={(node) => setSubtitleNodeId(node.id)}
                onTimeline={(node) => setTimelineNodeId(node.id)}
                extractingVideoFrames={toolbarNode?.id === extractingVideoFramesNodeId}
                extractingAudio={segmentRunningMode === "audio"}
                trimmingVideo={inlineTrimRunning}
                onReversePrompt={mediaTools.createImageReversePromptNodes}
                onRetry={retryCanvasNode}
                onToggleFreeResize={(node) => toggleNodeFreeResize(node.id)}
                onToggleLocked={(node) => toggleNodeLocked(node.id)}
                onQuickReference={readOnly ? undefined : (node) => openQuickConnectionMenu(node, "source")}
                onDelete={(node) => deleteNodes(new Set([node.id]))}
            />

            {isMiniMapOpen && !focusMode ? <Minimap nodes={nodes} viewport={viewport} viewportSize={size} canvasContainerRef={containerRef} onViewportPreviewChange={previewViewport} onViewportChange={handleViewportChange} align={compactAssetTray ? "end" : "start"} /> : null}


            {!focusMode ? (
                <CanvasOverlayLayerContainer
                    overlayId="asset-tray"
                    fallbackZIndex="var(--z-panel)"
                    className={compactAssetTray ? "canvas-workbench-view-controls" : `canvas-libtv-overlay-toolbar absolute bottom-[calc(var(--canvas-inset-y)+var(--space-16))] left-[var(--canvas-inset-x)] flex items-end gap-2 lg:bottom-[var(--canvas-inset-y)] ${searchParams.get("fixture") === "libtv-readonly-dense" ? "canvas-libtv-readonly-dock" : ""}`}
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                    onWheel={(event) => event.stopPropagation()}
                >
                    <CanvasAssetTray
                        libraryAssets={assets.filter((asset): asset is Extract<typeof asset, { kind: "image" | "video" | "audio" | "text" }> => ["image", "video", "audio", "text"].includes(asset.kind))}
                        canvasImages={canvasImageNodes}
                        showLibrary={!currentProject?.projectId}
                        activeNodeId={selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null}
                        onInsertAsset={(asset) => void uploads.handleAssetsInsert([localAssetToInsertPayload(asset)])}
                        onFocusCanvasImage={viewportController.focusCanvasImageNode}
                        controlled={compactAssetTray}
                    />
                    <CanvasZoomControls
                        scale={viewport.k}
                        compact={Boolean(compactAssetTray)}
                        libtvChrome={searchParams.get("libtvChrome") === "1"}
                        containerRef={containerRef}
                        onScaleChange={setZoomScale}
                        onFitContent={fitCanvasContent}
                        onAutoArrange={nodeOperations.autoArrangeCanvasNodes}
                        snapToGrid={snapToGrid}
                        onSnapToGridChange={changeSnapToGrid}
                        showConnections={showConnections}
                        onToggleConnections={toggleConnections}
                        isMiniMapOpen={isMiniMapOpen}
                        onToggleMiniMap={toggleMiniMap}
                    />
                </CanvasOverlayLayerContainer>
            ) : null}

            {inlineTrimNode ? (
                <CanvasVideoInlineTrimOverlay
                    node={inlineTrimNode}
                    viewport={viewport}
                    containerRef={containerRef}
                    dragOffset={dragPreview?.nodeIds.has(inlineTrimNode.id) ? { x: dragPreview.x, y: dragPreview.y } : null}
                    isDragging={isNodeDragging && Boolean(dragPreview?.nodeIds.has(inlineTrimNode.id))}
                    busy={inlineTrimRunning}
                    onCancel={closeInlineVideoTrim}
                    onConfirm={(range) => void confirmInlineVideoTrim(inlineTrimNode, range)}
                />
            ) : null}
        </>
    );
}
