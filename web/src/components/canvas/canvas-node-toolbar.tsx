import { hasEditableVideo, type VideoAction, type VideoEditor } from "@/mai/video/videoActions";
import { videoFrameTools, videoMenuTools } from "./filled-video-actions";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Box, PencilLine, Aperture, Crop, Eraser, Lightbulb, ScanFace, Smile, SlidersHorizontal, Globe2, Layers, Expand, ImageMinus } from "lucide-react";
import type { ImageAction } from "@/mai/ImageTools";
import { App, Dropdown, Popover } from "antd";
import type { MenuProps } from "antd";
import {
    Ellipsis,
    Check,
    Tag,
    Upload,
    Camera,
    Download,
    Film,
    Maximize2,
    Scissors,
    Star,
    Brush,
    Grip,
    Palette,
    Share2,
    Sparkles,
    Toolbox,
    WandSparkles,
} from "lucide-react";
import { CanvasNodeGraphContext } from "./canvas-node-graph-context";
import { CanvasDocumentCopy } from "./canvas-document-copy";
import { useCanvasNodeActions } from "./canvas-node-action-context";
import { AudioWorkbench } from "./canvas-audio-player";
import { CanvasMediaWorkbench, type WorkbenchProps } from "./canvas-media-workbench";
import { NodeSharePanel } from "./canvas-node-share";
import { sequenceSource } from "@/lib/canvas/canvas-sequence";
import { canvasDockStyle } from "@/lib/canvas/canvas-aceternity-style";
import { useCanvasBehaviorStore } from "@/stores/canvas/use-canvas-behavior-store";
import { canvasThemes } from "@/lib/canvas-theme";
import { resolveNodeToolbarPlacement, resolveToolbarTools, type ToolContext, type ToolbarHandlers } from "@/lib/canvas/tool-registry";
import { subscribeCanvasGraphicsViewportPreview } from "@/lib/canvas/canvas-live-viewport";
import { canShowCanvasMediaStarter, canQuickReferenceCanvasMediaNode } from "@/lib/canvas/canvas-node-semantics";
import type { ImageSplitParams } from "@/lib/canvas/canvas-image-data";
import { useCopyText } from "@/hooks/use-copy-text";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { CanvasNodeType, type CanvasNodeData, type CanvasWorkspaceMode, type ViewportTransform } from "@/types/canvas";
import { buildImageToolbarTools } from "./canvas-image-toolbar-tools";
import { resolveVideoToolbarSections, type ToolbarTool } from "./canvas-video-toolbar-tools";
import { CanvasGridSplitPicker } from "./canvas-grid-split-picker";

type CanvasNodeToolbarProps = {
    onVideoTool?: (node: CanvasNodeData, operation: VideoEditor) => void;
    onImageBranch?: (node: CanvasNodeData, operation: ImageAction) => void;
    removeHistory?: (id: string, item: string) => void;
    onEditImage?: import("@/services/canvas-image-edit").RunImageEdit;
    onSaveImage?: (node: CanvasNodeData, url: string, name: string, sources?:string[]) => Promise<void>;
    node: CanvasNodeData | null;
    viewport: ViewportTransform;
    containerRef: RefObject<HTMLDivElement | null>;
    onKeep: (nodeId: string) => void;
    onLeave: () => void;
    onInfo: (node: CanvasNodeData) => void;
    onEditText: (node: CanvasNodeData) => void;
    onDecreaseFont: (node: CanvasNodeData) => void;
    onIncreaseFont: (node: CanvasNodeData) => void;
    onToggleDialog: (node: CanvasNodeData) => void;
    onAnnotate: (node: CanvasNodeData) => void;
    onGenerateImage: (node: CanvasNodeData) => void;
    onUpload: (node: CanvasNodeData) => void;
    onDownload: (node: CanvasNodeData) => void;
    onSaveAsset: (node: CanvasNodeData) => void;
    onMaskEdit: (node: CanvasNodeData) => void;
    onEmotion: (node: CanvasNodeData) => void;
    onPortraitTexture: (node: CanvasNodeData) => void;
    onCrop: (node: CanvasNodeData) => void;
    onSplit: (node: CanvasNodeData, params: ImageSplitParams) => void;
    onUpscale: (node: CanvasNodeData) => void;
    onSuperResolve: (node: CanvasNodeData, settings?: import("@/lib/canvas/canvas-upscale").CanvasUpscaleSettings) => void;
    generateLighting: WorkbenchProps["lighting"];
    generateAngle: WorkbenchProps["angle"];
    onDraftToFinal?: (node: CanvasNodeData, resolution: "720p" | "1080p") => void;
    onVideoEditOperation?: (node: CanvasNodeData, operation: "extend" | "inpaint", options?: import("./media-generation-panels").ExtendOptions) => void;
    onAngle: (node: CanvasNodeData) => void;
    onLighting: (node: CanvasNodeData) => void;
    onPanorama: (node: CanvasNodeData) => void;
    onViewImage: (node: CanvasNodeData) => void;
    onOpenInTools?: () => void;
    onExtractVideoFrames: (node: CanvasNodeData, preset?: "current" | "first" | "last") => void;
    onExtractAudioFromVideo: (node: CanvasNodeData) => void;
    onTrimVideoSegments: (node: CanvasNodeData) => void;
    onDepthCapture: (node: CanvasNodeData) => void;
    onSubtitleErase: (node: CanvasNodeData, eraseType?: "subtitle" | "watermark" | "privacy") => void;
    onSubtitles: (node: CanvasNodeData) => void;
    onTimeline: (node: CanvasNodeData) => void;
    extractingVideoFrames: boolean;
    extractingAudio: boolean;
    trimmingVideo: boolean;
    onReversePrompt: (node: CanvasNodeData) => void;
    onRetry: (node: CanvasNodeData) => void;
    onToggleFreeResize: (node: CanvasNodeData) => void;
    onToggleLocked: (node: CanvasNodeData) => void;
    onDelete: (node: CanvasNodeData) => void;
    onQuickReference?: (node: CanvasNodeData) => void;
    workspaceMode?: CanvasWorkspaceMode;
};

const hiddenImageMenuTools = new Set(["resize", "view", "info", "generationInfo", "saveAsset", "copyPrompt", "delete"]);

export function CanvasNodeToolbar({
    onVideoTool,
    onImageBranch,
    node,
    onEditImage,
    removeHistory,
    onSaveImage,
    viewport,
    containerRef,
    onKeep,
    onLeave,
    onInfo,
    onEditText,
    onDecreaseFont,
    onIncreaseFont,
    onToggleDialog,
    onAnnotate,
    onGenerateImage,
    onUpload,
    onDownload,
    onSaveAsset,
    onMaskEdit,
    onEmotion,
    onPortraitTexture,
    onCrop,
    onSplit,
    onUpscale,
    generateLighting, generateAngle, onSuperResolve,
    onDraftToFinal,
    onVideoEditOperation,
    onAngle,
    onLighting,
    onPanorama,
    onViewImage,
    onOpenInTools,
    onExtractVideoFrames,
    onExtractAudioFromVideo,
    onTrimVideoSegments,
    onDepthCapture,
    onSubtitleErase,
    onSubtitles,
    onTimeline,
    extractingVideoFrames,
    extractingAudio,
    trimmingVideo,
    onReversePrompt,
    onRetry,
    onToggleFreeResize,
    onToggleLocked,
    onDelete,
    onQuickReference,
    workspaceMode = "professional",
}: CanvasNodeToolbarProps) {
    const [editId, editMedia] = useState<string>();
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);
    const [containerWidth, setContainerWidth] = useState(1000);
    const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null);
    const toolbarRef = useRef<HTMLDivElement>(null);
    const { message, modal } = App.useApp();
    const graph = useContext(CanvasNodeGraphContext);
    const actions = useCanvasNodeActions();
    const copyText = useCopyText();
    const themeName = useActiveTheme();
    const theme = canvasThemes[themeName];
    const simpleMode = workspaceMode === "simple";
    const showNodeDelete = useCanvasBehaviorStore((state) => state.settings.showNodeDelete);

    useEffect(() => {
        setOpenMenuId(null);
        editMedia(undefined);
    }, [node?.id]);

    useLayoutEffect(() => {
        const container = containerRef.current;
        if (!node || !container) {
            setAnchor(null);
            return;
        }
        const element = container.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(node.id)}"]`);
        if (!element) {
            setAnchor(null);
            return;
        }
        let disposed = false;
        let queued = false;
        let containerRect = container.getBoundingClientRect();
        let toolbarWidth = toolbarRef.current?.offsetWidth || 0;
        let toolbarHeight = toolbarRef.current?.offsetHeight || 40;
        const update = () => {
            const nodeRect = element.getBoundingClientRect();
            const preferredLeft = nodeRect.left - containerRect.left + nodeRect.width / 2;
            const halfToolbar = toolbarWidth / 2;
            const canClamp = toolbarWidth > 0 && toolbarWidth <= containerRect.width - 20;
            let left = canClamp ? Math.min(Math.max(preferredLeft, halfToolbar + 10), containerRect.width - halfToolbar - 10) : preferredLeft;
            const above = nodeRect.top - containerRect.top - 30;
            let top = Math.max(toolbarHeight + 8, Math.min(above, containerRect.height - 8));
            // Node-specific panels live inside the canvas container, while the
            // docked Agent is a sibling overlay. Treat both as occluders so a
            // toolbar never becomes half-unusable beneath the Agent surface.
            const occludingPanels = [
                ...Array.from(container.querySelectorAll<HTMLElement>("[data-canvas-node-panel]")),
                ...Array.from(document.querySelectorAll<HTMLElement>(".canvas-agent-panel")),
            ];
            for (const panel of occludingPanels) {
                const panelRect = panel.getBoundingClientRect();
                const panelLeft = panelRect.left - containerRect.left;
                const panelRight = panelRect.right - containerRect.left;
                const panelTop = panelRect.top - containerRect.top;
                const panelBottom = panelRect.bottom - containerRect.top;
                if (left + halfToolbar <= panelLeft || left - halfToolbar >= panelRight || top <= panelTop || top - toolbarHeight >= panelBottom) continue;
                if (panelLeft >= toolbarWidth + 18) left = panelLeft - halfToolbar - 8;
                else if (containerRect.width - panelRight >= toolbarWidth + 18) left = panelRight + halfToolbar + 8;
                else if (panelTop >= toolbarHeight + 16) top = panelTop - 8;
                else if (containerRect.height - panelBottom >= toolbarHeight + 16) top = panelBottom + toolbarHeight + 8;
            }
            if (toolbarRef.current) {
                toolbarRef.current.style.transform = `translate3d(${left}px, ${top}px, 0)`;
                return;
            }
            setAnchor((current) => (current?.left === left && current.top === top ? current : { left, top }));
        };
        const scheduleUpdate = () => {
            if (queued || disposed) return;
            queued = true;
            queueMicrotask(() => {
                queued = false;
                if (!disposed) update();
            });
        };
        const measure = () => {
            containerRect = container.getBoundingClientRect();
            toolbarWidth = toolbarRef.current?.offsetWidth || 0;
            toolbarHeight = toolbarRef.current?.offsetHeight || 40;
            setContainerWidth(containerRect.width);
            scheduleUpdate();
        };
        measure();
        const resizeObserver = new ResizeObserver(measure);
        resizeObserver.observe(element);
        resizeObserver.observe(container);
        if (toolbarRef.current) resizeObserver.observe(toolbarRef.current);
        const unsubscribeViewport = subscribeCanvasGraphicsViewportPreview(container, scheduleUpdate);
        window.addEventListener("resize", measure);
        return () => {
            disposed = true;
            resizeObserver.disconnect();
            unsubscribeViewport();
            window.removeEventListener("resize", measure);
        };
    }, [anchor === null, containerRef, node, viewport.k, viewport.x, viewport.y]);

    if (!node || !anchor || node.type === CanvasNodeType.Director || node.type === CanvasNodeType.Previs || node.metadata?.directorSceneId) return null;

    const isImage = node.type === CanvasNodeType.Image;
    const isVideo = node.type === CanvasNodeType.Video;
    const isAudio = node.type === CanvasNodeType.Audio;
    const videoActions = hasEditableVideo(node) && !!onVideoTool;
    const hasImage = isImage && sequenceSource(node);
    const canDraftToFinal =
        isVideo && Boolean(sequenceSource(node)) && node.metadata?.draft === "true" && Boolean(node.metadata?.taskProviderRequestId?.trim());
    const copyImagePrompt = (target: CanvasNodeData) => {
        const prompt = target.metadata?.prompt?.trim();
        if (!prompt) {
            message.warning("暂无可复制的提示词");
            return;
        }
        copyText(prompt, "提示词已复制");
    };
    const imageTools = buildImageToolbarTools(node, {
        onUpload,
        onToggleFreeResize,
        onAnnotate,
        onMaskEdit,
        onEmotion,
        onPortraitTexture,
        onCrop,
        onUpscale,
        onSuperResolve,
        onAngle,
        onLighting,
        onPanorama,
        onViewImage,
        onCopyPrompt: copyImagePrompt,
        onReversePrompt,
    });

    // 构建 ToolContext——供注册表解析工具
    const nodeHoverHandlers = {
        onNodeInfo: onInfo,
        onNodeDelete: onDelete,
        onNodeRetry: onRetry,
        onNodeEditText: onEditText,
        onNodeDecreaseFont: onDecreaseFont,
        onNodeIncreaseFont: onIncreaseFont,
        onNodeToggleDialog: onToggleDialog,
        onNodeAnnotate: onAnnotate,
        onNodeGenerateImage: onGenerateImage,
        onNodeUpload: onUpload,
        onNodeDownload: onDownload,
        onNodeSaveAsset: onSaveAsset,
        onNodeMaskEdit: onMaskEdit,
        onNodeEmotion: onEmotion,
        onNodePortraitTexture: onPortraitTexture,
        onNodeCrop: onCrop,
        onNodeSplit: (target) => onSplit(target, { rows: 2, columns: 2 }),
        onNodeUpscale: onUpscale,
        onNodeSuperResolve: onSuperResolve,
        onNodeAngle: onAngle,
        onNodeViewImage: onViewImage,
        onNodeExtractVideoFrames: onExtractVideoFrames,
        onNodeExtractAudioFromVideo: onExtractAudioFromVideo,
        onNodeTrimVideoSegments: onTrimVideoSegments,
        onNodeCropVideo: onCrop,
        onNodeDepthCapture: onDepthCapture,
        onNodeSubtitleErase: onSubtitleErase,
        onNodeReversePrompt: onReversePrompt,
        onNodeToggleFreeResize: onToggleFreeResize,
        onNodeSubtitles: onSubtitles,
        onNodeTimeline: onTimeline,
        onNodeToggleLocked: onToggleLocked,
        onNodeCopyPrompt: copyImagePrompt,
    } as Partial<ToolbarHandlers> as ToolbarHandlers;

    const nodeHoverCtx: ToolContext = {
        selectedCount: 0,
        selectedNodeTypes: new Set(),
        selectedVideoCount: 0,
        canvasTool: "move",
        workspaceMode: workspaceMode || "professional",
        isProjectLinked: false,
        canUndo: false,
        canRedo: false,
        node,
        nodeMetadata: node.metadata,
        extractingVideoFrames,
        extractingAudio,
        trimmingVideo,
        mergingVideos: false,
        addPanelOpen: false,
        appearancePanelOpen: false,
        settingsPanelOpen: false,
        handlers: nodeHoverHandlers,
    };

    // 注册表统一提供动作合同、适用性和节点 Dock 层级。
    const registryTools = resolveToolbarTools("node-hover", nodeHoverCtx, null).filter((tool) => showNodeDelete || tool.id !== "delete");
    const registryToolbarTools: ToolbarTool[] = registryTools.map((tool) => {
        const placement = resolveNodeToolbarPlacement(tool, nodeHoverCtx);
        return {
            id: tool.id,
            label: tool.displayLabel
                ? typeof tool.displayLabel === "function"
                    ? tool.displayLabel(nodeHoverCtx)
                    : tool.displayLabel
                : typeof tool.label === "function"
                  ? tool.label(nodeHoverCtx)
                  : tool.label,
            icon: typeof tool.icon === "function" ? tool.icon(nodeHoverCtx) : tool.icon,
            group: placement.group,
            order: placement.order,
            section: tool.nodeToolbar?.section,
            description: tool.nodeToolbar?.description,
            active: tool.active?.(nodeHoverCtx),
            danger: tool.danger,
            disabled: tool.disabled?.(nodeHoverCtx),
            onClick: () => tool.run(nodeHoverCtx),
        };
    });
    const allTools: ToolbarTool[] = hasImage && !simpleMode ? [...registryToolbarTools, ...imageTools] : registryToolbarTools;
    const isText = node.type === CanvasNodeType.Text;
    const sequence = node.type === CanvasNodeType.Sequence;
    const empty = !sequence && !isText && canShowCanvasMediaStarter(node);
    const targets = sequence ? (graph.getUpstreamNodes?.(node.id).filter(sequenceSource) ?? []) : [node];
    const favorite = targets.length > 0 && targets.every((n) => n.metadata?.canvasFavorite);
    const command = (name: "edit" | "export" | "download" | "fullscreen") => {
        const run = graph.sequenceCommands?.get(node.id);
        if (run) run(name);
        else message.warning("序列尚未就绪");
    };
    const share = () => {
        if (!graph.canvas) return;
        const dialog = modal.info({
            title: "分享「" + graph.canvas.title + "」",
            icon: null,
            closable: true,
            footer: null,
            maskClosable: true,
            content: <NodeSharePanel canvas={graph.canvas} initialId={node.id} close={() => dialog.destroy()} />,
        });
    };
    const presets = resolveVideoToolbarSections({
        containerWidth,
        registryToolbarTools,
        canDraftToFinal: !!canDraftToFinal,
        onExtractVideoFrames: (preset) => onExtractVideoFrames(node, preset),
    });
    const more = new Map<string, ToolbarTool>();
    const add = (id: string, label: string, icon: ReactNode, onClick: () => void) => more.set(id, { id, label, icon, onClick, group: "primary", order: 0 });
    const editPrompt = () => {
        if (actions.editGenerationInput && actions.canEditGenerationInput?.(node)) actions.editGenerationInput(node);
        else onToggleDialog(node);
    };
    if (node.metadata?.externalCreation && !node.metadata.locked) add("external-prompt", "编辑生成提示词", <WandSparkles />, editPrompt);
    if (isAudio && onQuickReference && !simpleMode && canQuickReferenceCanvasMediaNode(node))
        add("quick-reference", "引用生成", <Sparkles />, () => onQuickReference(node));
    if (canDraftToFinal && onDraftToFinal)
        for (const size of ["720p", "1080p"] as const) add(size, "转成片 " + size, <Film />, () => onDraftToFinal(node, size));
    if (isVideo && onVideoEditOperation) {
        add("extend", "视频续写", <Film />, () => onVideoEditOperation(node, "extend"));
        add("inpaint", "视频局部修改", <Brush />, () => onVideoEditOperation(node, "inpaint"));
    }
    for (const tool of allTools.sort(compareToolbarTools)) {
        if (["split", "annotation", "download", "viewImage"].includes(tool.id)) continue;
        // 已锁定的图片仍需能从这里解锁。
        if (hasImage && (hiddenImageMenuTools.has(tool.id) || (tool.id === "node-lock" && !node.metadata?.locked))) continue;
        if (![...more.values()].some((t) => t.label === tool.label)) more.set(tool.id, tool);
    }
    if (hasImage && onImageBranch) {
        more.clear();
        const imageAction = (name: ImageAction, icon: ReactNode) => add(name, name, icon, () => onImageBranch(node, name));
        imageAction("深度提取", <Aperture />);
        imageAction("画幅裁切", <Crop />);
        imageAction("橡皮擦", <Eraser />);
        imageAction("标注工具", <Brush />);
        imageAction("重打光", <Lightbulb />);
        imageAction("人像质感调节", <ScanFace />);
        imageAction("人像精修", <Sparkles />);
        imageAction("情绪调节", <Smile />);
        imageAction("调色编辑", <SlidersHorizontal />);
        imageAction("LUT 调色", <Film />);
        imageAction("360 全景", <Globe2 />);
        imageAction("自由裁切", <Scissors />);
        imageAction("图层分解", <Layers />);
        imageAction("智能扩图", <Expand />);
        imageAction("智能抠图", <ImageMinus />);
        imageAction("去除背景", <ImageMinus />);
    }
    if (!isImage && onOpenInTools) add("open-in-tools", "在工具中打开", <Toolbox />, onOpenInTools);
    const button = (label: string, icon: ReactNode, run: () => void, disabled = false, pressed?: boolean) => (
        <button type="button" className="aceternity-dock-command" aria-label={label} data-tooltip={label} disabled={disabled} aria-pressed={pressed} onClick={run}>
            {icon}
        </button>
    );
    const runVideo = (action: VideoAction) => {
        if (!videoActions) return;
        onKeep(node.id);
        switch (action) {
            case "视频续写": return onVideoEditOperation?.(node, "extend");
            case "视频局部修改": return onVideoEditOperation?.(node, "inpaint");
            case "字幕": return onSubtitles(node);
            case "视频去字幕": return onSubtitleErase(node, "subtitle");
            case "视频去水印": return onSubtitleErase(node, "watermark");
            case "隐私打码": return onSubtitleErase(node, "privacy");
            case "剪辑": return onTimeline(node);
            default: return onVideoTool(node, action);
        }
    };
    const framePresets = presets.videoCompact
        ? presets.videoProcessingTools.filter((tool) => tool.id.startsWith("keyframe-")) : presets.inlineKeyframeTools;
    const divider = <span className="node-tool-divider" />;
    const colors = ["", "#38322b", "#3c292d", "#303a2e", "#283744", "#352f46"];
    const fullscreen = () => {
        if (sequence) command("fullscreen");
        else if (isText) onEditText(node);
        else if (isAudio) { onKeep(node.id); editMedia(node.id); }
        else onViewImage(node);
    };
    const handleMenuOpenChange = (menuId: string, open: boolean) => {
        setOpenMenuId((current) => (open ? menuId : current === menuId ? null : current));
        if (open) onKeep(node.id);
        else if (!toolbarRef.current?.contains(document.activeElement)) onLeave();
    };
    const dockStyle = canvasDockStyle(theme, theme.node.text);

    return (
        <div
            ref={toolbarRef}
            className="canvas-node-toolbar absolute z-[var(--z-node-toolbar)] -translate-x-1/2 -translate-y-full"
            style={{
                left: 0,
                top: 0,
                transform: `translate3d(${anchor.left}px, ${anchor.top}px, 0)`,
                width: "max-content",
                maxWidth: "calc(100% - 20px)",
                color: theme.node.text,
            }}
            onMouseEnter={() => onKeep(node.id)}
            onMouseLeave={() => {
                if (!openMenuId && !editId) onLeave();
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            data-canvas-no-zoom
            onKeyDown={(event) => event.stopPropagation()}
            onFocus={() => onKeep(node.id)}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget) && !openMenuId && !editId) onLeave();
            }}
        >
            <div
                role="toolbar"
                aria-label="节点快捷工具"
                className="flex h-10 max-w-full items-center gap-0.5 overflow-visible rounded-[var(--dock-radius-tight)] px-1.5 backdrop-blur-2xl"
                style={{ ...dockStyle, border: 0 }}
            >
                {isText && <CanvasDocumentCopy className="aceternity-dock-command" getDocument={() => node.metadata ?? {}} />}
                {isText && (
                    <Popover
                        trigger="click"
                        open={openMenuId === "color"}
                        onOpenChange={(v) => handleMenuOpenChange("color", v)}
                        content={
                            <div className="flex gap-2">
                                {colors.map((c, i) => (
                                    <button
                                        key={c}
                                        aria-label={["默认", "茶色", "玫瑰", "松绿", "海蓝", "紫色"][i]}
                                        className="size-7 cursor-pointer rounded-full border border-white/30"
                                        style={{ background: c && themeName === "light" ? `color-mix(in srgb, ${c} 25%, white)` : c || theme.node.fill }}
                                        onClick={() => {
                                            actions.updateMetadata?.(node.id, { textCardColor: c });
                                            handleMenuOpenChange("color", false);
                                        }}
                                    />
                                ))}
                            </div>
                        }
                    >
                        <button className="aceternity-dock-command" aria-label="背景颜色" data-tooltip="背景颜色">
                            <Palette />
                        </button>
                    </Popover>
                )}
                {videoActions && <>
                    <NodeDockMenuButton menuId="frames" label="提取视频帧" icon={<Film />}
                        compactImageMenu tools={videoFrameTools(runVideo, framePresets)}
                        openMenuId={openMenuId} onOpenChange={handleMenuOpenChange} />
                    {button("高清放大", <strong className="text-xs">HD</strong>, () => runVideo("高清放大"))}
                    <NodeDockMenuButton menuId="actions" label="更多操作" icon={<Ellipsis />}
                        compactImageMenu grouped tools={videoMenuTools(runVideo)}
                        openMenuId={openMenuId} onOpenChange={handleMenuOpenChange} />
                    {divider}
                </>}
                {actions.updateMetadata && (
                    <Popover
                        trigger="click"
                        open={openMenuId === "tag"}
                        onOpenChange={(v) => handleMenuOpenChange("tag", v)}
                        content={
                            <div className="flex gap-2">
                                {["#f26464", "#f89645", "#f4cc51", "#66c887", "#659bf6", "#ae86ee"].map((color, i) => {
                                    const checked = node.metadata?.pinColor === color;
                                    return (
                                        <button
                                            key={color}
                                            type="button"
                                            aria-pressed={checked}
                                            aria-label={["红色", "橙色", "黄色", "绿色", "蓝色", "紫色"][i]}
                                            className="grid size-6 cursor-pointer place-items-center rounded-full text-black"
                                            style={{ background: color }}
                                            onClick={() => {
                                                actions.updateMetadata?.(node.id, { pinColor: checked ? "" : color });
                                                handleMenuOpenChange("tag", false);
                                            }}
                                        >
                                            {checked && <Check size={15} />}
                                        </button>
                                    );
                                })}
                            </div>
                        }
                    >
                        <button type="button" className="aceternity-dock-command" aria-label="Pin" data-tooltip="颜色标记">
                            <Tag fill={node.metadata?.pinColor || "none"} color={node.metadata?.pinColor || "currentColor"} />
                        </button>
                    </Popover>
                )}
                {hasImage && !empty && <>
                    {button("角度调整", <Box />, () => onImageBranch?.(node, "角度调整"))}
                    {button("框选裁剪区域", <Scissors />, () => onImageBranch?.(node, "框选裁剪区域"))}
                    {button("智能改图", <PencilLine />, () => onImageBranch?.(node, "智能改图"))}
                </>}
                {!videoActions && !empty && !sequence && more.size > 0 && (isText || ((isImage || isAudio || isVideo) && sequenceSource(node))) && (
                    <NodeDockMenuButton
                        menuId="actions"
                        compactImageMenu={!!hasImage}
                        label="更多操作"
                        icon={<Ellipsis />}
                        tools={[...more.values()]}
                        openMenuId={openMenuId}
                        onOpenChange={handleMenuOpenChange}
                    />
                )}
                {hasImage && !empty && button("高清放大", <strong className="text-xs">HD</strong>, () => onImageBranch?.(node, "高清放大"))}
                {empty ? (
                    <>
                        {divider}
                        {button("上传", <Upload />, () => onUpload(node))}
                    </>
                ) : (
                    <>
                        {!isText &&
                            button(
                                (favorite ? "取消收藏" : "收藏") + (sequence ? "全部片段" : ""),
                                <Star fill={favorite ? "currentColor" : "none"} />,
                                () =>
                                    graph.setFavorites?.(
                                        targets.map((t) => t.id),
                                        !favorite,
                                    ),
                                !targets.length || !graph.setFavorites,
                                favorite,
                            )}
                        {divider}
                        {sequence ? (
                            <>
                                {button("去编辑", <Scissors />, () => command("edit"))}
                                {button("导出为视频节点", <Film />, () => command("export"), !targets.length)}
                            </>
                        ) : (
                            !isText && (
                                <>
                                    {isAudio && sequenceSource(node) ? <>
                                        {button("更多编辑", <WandSparkles />, fullscreen)}
                                        {editId === node.id && <AudioWorkbench node={node} close={()=>editMedia(undefined)} download={()=>onDownload(node)} />}
                                    </> : (isVideo || isImage) && sequenceSource(node) ? (
                                        <>
                                            {button("更多编辑", <WandSparkles />, () => {
                                                onKeep(node.id);
                                                editMedia(node.id);
                                            })}
                                            {editId === node.id && (
                                                <CanvasMediaWorkbench
                                                    node={node}
                                                    inputs={graph.getUpstreamNodes?.(node.id) ?? []}
                                                    removeHistory={removeHistory}
                                                    enhance={onSuperResolve}
                                                    extend={onVideoEditOperation ? (source,options) => onVideoEditOperation(source, "extend",options) : undefined}
                                                    audio={onExtractAudioFromVideo}
                                                    lighting={generateLighting}
                                                    angle={generateAngle}
                                                    runEdit={onEditImage}
                                                    save={onSaveImage}
                                                    download={onDownload}
                                                    edit={target => target.id === node.id ? editPrompt() : actions.editGenerationInput?.(target)}
                                                    close={() => editMedia(undefined)}
                                                />
                                            )}
                                        </>
                                    ) : (
                                        !!more.size && (
                                            <NodeDockMenuButton
                                                menuId="more"
                                                label="更多编辑"
                                                icon={<WandSparkles />}
                                                tools={[...more.values()]}
                                                openMenuId={openMenuId}
                                                onOpenChange={handleMenuOpenChange}
                                            />
                                        )
                                    )}
                                    {hasImage && (
                                        <>
                                            <Popover
                                                trigger="click"
                                                placement="bottom"
                                                open={openMenuId === "split"}
                                                onOpenChange={(v) => handleMenuOpenChange("split", v)}
                                                content={
                                                    <CanvasGridSplitPicker
                                                        onPick={(params) => {
                                                            handleMenuOpenChange("split", false);
                                                            onSplit(node, params);
                                                        }}
                                                    />
                                                }
                                            >
                                                <button type="button" className="aceternity-dock-command" aria-label="快速切分" data-tooltip="快速切分">
                                                    <Grip />
                                                </button>
                                            </Popover>
                                            {button("圈画", <Brush />, () => onAnnotate(node))}
                                        </>
                                    )}
                                    {videoActions && button("替换视频", <Upload />, () => onUpload(node))}
                                    {isVideo && !videoActions && (
                                        <NodeDockMenuButton
                                            menuId="frames"
                                            label="截取当前帧"
                                            icon={<Camera />}
                                            tools={framePresets}
                                            openMenuId={openMenuId}
                                            onOpenChange={handleMenuOpenChange}
                                        />
                                    )}
                                </>
                            )
                        )}
                        {!isText && (
                            <>
                                {divider}
                                {button("下载", <Download />, () => (sequence ? command("download") : onDownload(node)), !targets.length)}
                            </>
                        )}
                        {button("分享", <Share2 />, share, !graph.canvas)}
                        {button("全屏查看", <Maximize2 />, fullscreen)}
                    </>
                )}
            </div>
        </div>
    );
}

function compareToolbarTools(left: ToolbarTool, right: ToolbarTool) {
    if (left.danger !== right.danger) return left.danger ? 1 : -1;
    return left.order - right.order;
}

function NodeDockMenuButton({
    menuId,
    compactImageMenu,
    grouped,
    label,
    icon,
    tools,
    openMenuId,
    onOpenChange,
}: {
    menuId: string;
    compactImageMenu?: boolean;
    grouped?: boolean;
    label: string;
    icon: ReactNode;
    tools: ToolbarTool[];
    openMenuId: string | null;
    onOpenChange: (menuId: string, open: boolean) => void;
}) {
    const open = openMenuId === menuId;
    const items: MenuProps["items"] = [];
    let dangerDividerAdded = false;
    let previousSection: string | undefined;
    for (const tool of tools) {
        if (grouped && previousSection !== undefined && previousSection !== tool.section) {
            items.push({ type: "divider", key: menuId + "-" + tool.id });
        }
        previousSection = tool.section;
        if (tool.danger && !dangerDividerAdded && items.length > 0) {
            items.push({ type: "divider", key: `${menuId}-danger-divider` });
            dangerDividerAdded = true;
        }
        items.push({
            key: tool.id,
            label: tool.label,
            icon: tool.icon,
            disabled: tool.disabled,
            danger: tool.danger,
            onClick: () => {
                onOpenChange(menuId, false);
                tool.onClick();
            },
        });
    }
    return (
        <Dropdown
            trigger={["click"]}
            placement="bottom"
            open={open}
            menu={{ items }}
            autoFocus
            onOpenChange={(v) => onOpenChange(menuId, v)}
            popupRender={(menu) => (
                <div
                    data-canvas-no-zoom
                    data-canvas-wheel-scroll
                    className="canvas-node-toolbar-menu"
                    data-image-actions={compactImageMenu || undefined}
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onWheel={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Escape") onOpenChange(menuId, false);
                    }}
                >
                    {menu}
                </div>
            )}
        >
            <button
                type="button"
                className="aceternity-dock-command"
                aria-label={label}
                data-tooltip={label}
                aria-expanded={open}
                aria-haspopup="menu"
                disabled={!tools.length}
            >
                {icon}
            </button>
        </Dropdown>
    );
}
