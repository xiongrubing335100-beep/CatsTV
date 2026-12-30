import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import {
    ArrowLeft,
    AudioLines,
    Check,
    ChevronRight,
    Clapperboard,
    Clipboard,
    Copy,
    Download,
    FolderOpen,
    FolderPlus,
    Image as ImageIcon,
    Info,
    Layers3,
    LayoutTemplate,
    Film, Lock, Unlock, Toolbox, RotateCcw,
    Maximize2,
    Music2,
    PanelTop,
    Pencil,
    Plus,
    Sparkles,
    Tags,
    Trash2,
    UserRound,
} from "lucide-react";

import { CanvasCreateMenu, canvasCreateMenuHeight } from "@/components/canvas/canvas-create-menu";
import { CanvasStoryboardBindSubmenu, type CanvasStoryboardMenuTarget } from "@/components/canvas/canvas-context-menu-storyboard";
import { ASSET_CATEGORY_OPTIONS } from "@/lib/asset-category";
import { aceternityMotion } from "@/lib/aceternity-motion";
import { SpotlightSurface } from "@/components/ui/aceternity/spotlight-surface";
import { canvasThemes } from "@/lib/canvas-theme";
import { canvasNodeAssetCategory } from "@/lib/canvas/canvas-node-asset";
import { isCanvasFolderNode, isFrameNode } from "@/lib/canvas/canvas-frame";
import { formatShortcutLabel } from "@/lib/keyboard-shortcuts";
import { usePluginSlot } from "@/lib/plugins/slot-registry";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeTypeId, type CanvasWorkspaceMode, type ContextMenuState, type Position } from "@/types/canvas";

type CanvasAssetCategory = NonNullable<NonNullable<CanvasNodeData["metadata"]>["assetCategory"]>;

const assetCategoryOptions: Array<{ value: CanvasAssetCategory; label: string }> = ASSET_CATEGORY_OPTIONS;

export type VideoContextActions = {
    freeResize: () => void;
    lock: () => void;
    openTools?: () => void;
    finalVideo?: (size: "720p" | "1080p") => void;
    editPrompt?: () => void;
    retry?: () => void;
};

type CanvasNodeContextMenuProps = {
    videoActions?: VideoContextActions;
    menu: ContextMenuState;
    node?: CanvasNodeData | null;
    workspaceMode?: CanvasWorkspaceMode;
    canUndo: boolean;
    canRedo: boolean;
    canPaste: boolean;
    selectedCount?: number;
    onClose: () => void;
    onAddNode: (type: CanvasNodeTypeId, position?: Position) => void;
    onOpenDirector: (position: Position) => void;
    onUpload: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onPaste: () => void;
    onCopyNode: () => void;
    onCreateGenerationCopy: () => void;
    onDuplicate: () => void;
    onDelete: () => void;
    onSaveAsset: () => void;
    onViewMedia: () => void;
    onNodeInfo?: () => void;
    onEditText: () => void;
    onEditTextPrompt?: () => void;
    onOpenDrawing: () => void;
    onGenerateImage: () => void;
    onCopyContent: () => void;
    onCopyMediaUrl: () => void;
    onUploadToArkPrivateAsset: () => void;
    onSetAssetCategory?: (category: CanvasAssetCategory) => void;
    onToggleFrame: () => void;
    onUnpackFolder?: () => void;
    onSpreadSelection?: () => void;
    onPackSelectionToFolder?: () => void;
    onCopySelection?: () => void;
    onDeleteSelection?: () => void;
    downloadableSelectionCount?: number;
    onBatchDownloadSelection?: () => void;
    bindableAssetCount?: number;
    storyboardTargets?: CanvasStoryboardMenuTarget[];
    onBindAssetsToStoryboardShots?: (scriptNodeId: string, rowIds: string[]) => void;
    extractingAudio?: boolean;
    extractingAudioNode?: boolean;
    trimmingVideo?: boolean;
    onExtractAudio?: () => void;
    onExtractAudioNode?: () => void;
};

export function CanvasNodeContextMenu({
    menu,
    node,
    workspaceMode = "professional",
    canUndo,
    canRedo,
    canPaste,
    selectedCount = 0,
    onClose,
    onAddNode,
    onOpenDirector,
    onUpload,
    onUndo,
    onRedo,
    onPaste,
    onCopyNode,
    onCreateGenerationCopy,
    onDuplicate,
    onDelete,
    onSaveAsset,
    onViewMedia,
    onNodeInfo,
    videoActions,
    onEditText,
    onEditTextPrompt,
    onOpenDrawing,
    onGenerateImage,
    onCopyContent,
    onCopyMediaUrl,
    onUploadToArkPrivateAsset,
    onSetAssetCategory,
    onToggleFrame,
    onUnpackFolder,
    onSpreadSelection,
    onPackSelectionToFolder,
    onCopySelection,
    onDeleteSelection,
    downloadableSelectionCount = 0,
    onBatchDownloadSelection,
    bindableAssetCount = 0,
    storyboardTargets = [],
    onBindAssetsToStoryboardShots,
    extractingAudio = false,
    extractingAudioNode = false,
    trimmingVideo = false,
    onExtractAudio,
    onExtractAudioNode,
}: CanvasNodeContextMenuProps) {
    const theme = canvasThemes[useActiveTheme()];
    const [addOpen, setAddOpen] = useState(menu.type === "canvas" && Boolean(menu.createOpen));
    const [categoryOpen, setCategoryOpen] = useState(false);
    const [storyboardOpen, setStoryboardOpen] = useState(false);

    useEffect(() => {
        const close = (event: PointerEvent) => {
            const target = event.target;
            if (target instanceof Element && target.closest(".ant-popover")) return;
            onClose();
        };
        const closeOnEscape = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            if (categoryOpen) setCategoryOpen(false);
            else if (storyboardOpen) setStoryboardOpen(false);
            else onClose();
        };
        window.addEventListener("pointerdown", close);
        window.addEventListener("keydown", closeOnEscape);
        return () => {
            window.removeEventListener("pointerdown", close);
            window.removeEventListener("keydown", closeOnEscape);
        };
    }, [categoryOpen, onClose, storyboardOpen]);

    useEffect(() => {
        setAddOpen(menu.type === "canvas" && Boolean(menu.createOpen));
        setCategoryOpen(false);
        setStoryboardOpen(false);
    }, [menu]);

    const runAction = (action: () => void) => {
        action();
        onClose();
    };
    const nodeContent = typeof node?.metadata?.content === "string" ? node.metadata.content : "";
    const isImage = node?.type === CanvasNodeType.Image;
    const isText = node?.type === CanvasNodeType.Text;
    const isCharacterReference = Boolean(isText && node?.metadata?.workflowKind === "character" && node.metadata.characterAssetId);
    const isDrawing = node?.type === CanvasNodeType.Drawing;
    const isVideo = node?.type === CanvasNodeType.Video;
    const isMedia = isImage || isVideo;
    const isAudio = node?.type === CanvasNodeType.Audio;
    const isFrame = isFrameNode(node);
    const isFolder = isCanvasFolderNode(node);
    const hasNodeContent = isText ? Boolean(nodeContent.trim()) : Boolean(nodeContent);
    const canSaveAsset = Boolean(node && !isCharacterReference && (isText ? hasNodeContent : hasNodeContent && (isImage || isVideo || isAudio)));
    const canOpenPreview = Boolean(isMedia && hasNodeContent);
    const hasVideoPayload = Boolean(isVideo && (nodeContent || node?.metadata?.storageKey));
    const canGenerateFromText = Boolean(isText && !isCharacterReference && hasNodeContent);
    const canCopyMediaUrl = Boolean(isMedia && hasNodeContent);
    const assetCategory = node ? canvasNodeAssetCategory(node) : "other";
    const hasMultiSelection = selectedCount >= 2;
    const canBindToStoryboard = Boolean(bindableAssetCount > 0 && storyboardTargets.length > 0 && onBindAssetsToStoryboardShots);
    const storyboardMenuButton = canBindToStoryboard ? (
        <MenuButton
            icon={<Clapperboard className="size-4" />}
            label="关联至分镜镜头"
            detail={bindableAssetCount > 1 ? `批量关联 ${bindableAssetCount} 个素材` : undefined}
            chevron
            onClick={() => setStoryboardOpen(true)}
        />
    ) : null;
    const batchDownload = {
        icon: <Download />,
        label: downloadableSelectionCount ? `批量下载素材 (${downloadableSelectionCount})` : "批量下载素材",
        onClick: () => onBatchDownloadSelection && runAction(onBatchDownloadSelection),
    };
    const selectionAction = hasMultiSelection && downloadableSelectionCount > 0 && onBatchDownloadSelection ? batchDownload : undefined;
    const position = getContextMenuPosition(menu, hasMultiSelection, canvasCreateMenuHeight(addOpen, Boolean(selectionAction)));
    const pluginContextMenuEntries = usePluginSlot("canvas.contextMenu");
    if (menu.type === "canvas") {
        return (
            <div
                data-canvas-context-menu
                data-canvas-quick-menu
                data-canvas-no-zoom
                className="canvas-create-menu-surface"
                style={position}
                onContextMenu={event => event.preventDefault()}
                onWheel={event => event.stopPropagation()}
                onPointerDown={event => event.stopPropagation()}
            >
                <CanvasCreateMenu
                    canvas={addOpen ? undefined : {
                        onAdd: () => setAddOpen(true),
                        onUndo: () => runAction(onUndo),
                        onRedo: () => runAction(onRedo),
                        onPaste: () => runAction(onPaste),
                        selectionAction,
                        canUndo, canRedo, canPaste,
                    }}
                    onChoose={id => runAction(() => {
                        if (id === "upload") onUpload();
                        else if (id === CanvasNodeType.Director) onOpenDirector(menu.position);
                        else onAddNode(id, menu.position);
                    })}
                />
            </div>
        );
    }
    const pluginContextTarget = hasMultiSelection ? "selection" : "node";
    const pluginContextMenuCtx = {
        target: pluginContextTarget as "canvas" | "node" | "selection",
        node: node ?? null,
        selectedNodeIds: node ? [node.id] : [],
        selectedNodes: node ? [node] : [],
        position: { x: menu.x, y: menu.y },
    };
    const visiblePluginMenuItems = pluginContextMenuEntries.filter((entry) =>
        entry.payload.when ? entry.payload.when(pluginContextMenuCtx) : true,
    );

    return (
        <SpotlightSurface
            spotlightColor={theme.toolbar.itemHover}
            data-canvas-context-menu
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: aceternityMotion.duration.instant, ease: aceternityMotion.easing.enter }}
            className="aceternity-floating-panel fixed z-[var(--z-popover)] flex w-[224px] max-h-[calc(100vh-84px)] origin-top-left flex-col overflow-hidden rounded-xl border p-1.5 backdrop-blur-2xl"
            style={{ left: position.left, top: position.top, background: theme.spatial.elevated, borderColor: theme.toolbar.border, color: theme.node.text }}
            onContextMenu={(event) => event.preventDefault()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            <div className="absolute inset-x-8 top-0 h-px" style={{ background: `linear-gradient(90deg, transparent, ${theme.toolbar.border}, transparent)` }} />
            <div className="thin-scrollbar min-h-0 overflow-y-auto">
                {storyboardOpen && canBindToStoryboard && onBindAssetsToStoryboardShots ? (
                    <CanvasStoryboardBindSubmenu
                        targets={storyboardTargets}
                        assetCount={bindableAssetCount}
                        onBack={() => setStoryboardOpen(false)}
                        onBindShots={(scriptNodeId, rowIds) => runAction(() => onBindAssetsToStoryboardShots(scriptNodeId, rowIds))}
                    />
                ) : menu.type === "node" && isMedia && categoryOpen && onSetAssetCategory ? (
                    <>
                        <MenuHeader title="资产分类" description={node?.title || nodeTypeLabel(node)} onBack={() => setCategoryOpen(false)} />
                        <MenuSection label="项目用途" />
                        {assetCategoryOptions.map((option) => (
                            <MenuButton key={option.value} icon={assetCategory === option.value ? <Check /> : <Tags />} label={option.label} active={assetCategory === option.value} onClick={() => runAction(() => onSetAssetCategory(option.value))} />
                        ))}
                    </>
                ) : menu.type === "node" && hasMultiSelection ? (
                    <>
                        <MenuHeader title={`已选 ${selectedCount} 个节点`} />
                        <MenuSection label="选区" />
                        {storyboardMenuButton}
                        <MenuButton icon={<FolderPlus />} label="收纳到文件夹" detail="合并进新建画布文件夹" disabled={!onPackSelectionToFolder} onClick={() => onPackSelectionToFolder && runAction(onPackSelectionToFolder)} />
                        <MenuButton icon={<LayoutTemplate />} label="自适应整理画布" detail="保持相对布局并加大边距" disabled={!onSpreadSelection} onClick={() => onSpreadSelection && runAction(onSpreadSelection)} />
                        <MenuButton {...batchDownload} disabled={!selectionAction} />
                        <MenuDivider />
                        <MenuButton icon={<Copy />} label={`复制 ${selectedCount} 个节点`} shortcut="⌘C" disabled={!onCopySelection} onClick={() => onCopySelection && runAction(onCopySelection)} />
                        <MenuButton icon={<Trash2 />} label={`删除 ${selectedCount} 个节点`} danger disabled={!onDeleteSelection} onClick={() => onDeleteSelection && runAction(onDeleteSelection)} />
                    </>
                ) : menu.type === "node" ? (
                    <>
                        {isCharacterReference ? (
                            <>
                                <MenuHeader title="角色卡" description={node?.metadata?.characterName || node?.title} />
                                <MenuSection label="角色引用" />
                                <MenuButton icon={<UserRound />} label="查看角色详情" onClick={() => runAction(onEditText)} />
                                {storyboardMenuButton}
                                <MenuDivider />
                                <MenuSection label="节点" />
                                        <MenuButton icon={<Copy />} label="复制角色引用" shortcut="⌘C" onClick={() => runAction(onCopyNode)} />
                                <MenuButton icon={<Layers3 />} label="创建引用副本" shortcut="⌘D" onClick={() => runAction(onDuplicate)} />
                                <MenuButton icon={<Trash2 />} label="删除节点" danger onClick={() => runAction(onDelete)} />
                            </>
                        ) : isMedia ? (
                            <>
                                {isImage ? (
                                    <>
                                        <MenuButton icon={<Maximize2 />} label="全景预览" disabled={!canOpenPreview} onClick={() => runAction(onViewMedia)} />
                                        <MenuButton
                                            icon={<Info />}
                                            label={(node?.metadata?.imageHistory?.length || 0) > 1 ? `生成信息与历史 (${node!.metadata!.imageHistory!.length})` : "生成信息"}
                                            disabled={!canOpenPreview && !(node?.metadata?.imageHistory?.length)}
                                            onClick={() => runAction(onViewMedia)}
                                        />
                                        {storyboardMenuButton}
                                        {onNodeInfo ? <MenuButton icon={<Tags />} label="节点信息与标签" onClick={() => runAction(onNodeInfo)} /> : null}
                                        {onSetAssetCategory ? <MenuButton icon={<Tags />} label="资产分类" chevron onClick={() => setCategoryOpen(true)} /> : null}
                                        <MenuButton icon={<Copy />} label="复制节点" shortcut="⌘C" onClick={() => runAction(onCopyNode)} />
                                    </>
                                ) : (
                                    <>
                                        <MenuButton icon={<Maximize2 />} label="全景预览" disabled={!canOpenPreview} onClick={() => runAction(onViewMedia)} />
                                        {videoActions && <>
                                            {onNodeInfo && <MenuButton icon={<Info />} label="生成信息与节点标签" onClick={() => runAction(onNodeInfo)} />}
                                            {videoActions.editPrompt && <MenuButton icon={<Pencil />} label="编辑生成提示词" onClick={() => runAction(videoActions.editPrompt!)} />}
                                            {videoActions.retry && <MenuButton icon={<RotateCcw />} label="重试" onClick={() => runAction(videoActions.retry!)} />}
                                            {videoActions.finalVideo && (["720p","1080p"] as const).map(size => <MenuButton key={size} icon={<Film />} label={`转成片 ${size}`} onClick={() => runAction(() => videoActions.finalVideo?.(size))} />)}
                                            {videoActions.openTools && <MenuButton icon={<Toolbox />} label="在工具中打开" onClick={() => runAction(videoActions.openTools!)} />}
                                            <MenuButton icon={<FolderPlus />} label="保存到我的素材" disabled={!canSaveAsset} onClick={() => runAction(onSaveAsset)} />
                                            <MenuButton icon={node?.metadata?.freeResize ? <Lock/> : <Unlock/>} label={node?.metadata?.freeResize ? "锁定宽高比" : "解除宽高比锁定"} disabled={!!node?.metadata?.locked} onClick={() => runAction(videoActions.freeResize)}/>
                                            <MenuButton icon={node?.metadata?.locked ? <Unlock/> : <Lock/>} label={node?.metadata?.locked ? "解锁尺寸和位置" : "锁定尺寸和位置"} onClick={() => runAction(videoActions.lock)}/>
                                        </>}
                                        {onExtractAudioNode ? (
                                            <MenuButton
                                                icon={<Music2 />}
                                                label={extractingAudioNode ? "正在提取音频" : "提取音频为节点"}
                                                detail="仅保留声音，避免参考画面串脸"
                                                disabled={!hasVideoPayload || extractingAudioNode || extractingAudio || trimmingVideo}
                                                onClick={() => runAction(onExtractAudioNode)}
                                            />
                                        ) : null}
                                        {workspaceMode !== "simple" && onExtractAudio ? (
                                            <MenuButton
                                                icon={<AudioLines />}
                                                label={extractingAudio ? "正在分离音视频" : "音视频分离"}
                                                disabled={!hasVideoPayload || extractingAudio || extractingAudioNode || trimmingVideo}
                                                onClick={() => runAction(onExtractAudio)}
                                            />
                                        ) : null}
                                        {storyboardMenuButton}
                                        {onSetAssetCategory ? <MenuButton icon={<Tags />} label="资产分类" chevron onClick={() => setCategoryOpen(true)} /> : null}
                                        <MenuButton icon={<Copy />} label="复制节点" shortcut="⌘C" onClick={() => runAction(onCopyNode)} />
                                    </>
                                )}
                                <MenuButton icon={<Trash2 />} label="删除节点" danger onClick={() => runAction(onDelete)} />
                            </>
                        ) : (
                            <>
                                <MenuHeader title={node?.title || nodeTypeLabel(node)} />
                                <MenuSection label="节点操作" />
                                {isFrame ? (
                                    <>
                                        <MenuButton
                                            icon={isFolder ? <FolderOpen /> : <PanelTop />}
                                            label={node?.metadata?.frame?.collapsed ? (isFolder ? "打开文件夹" : "展开背板") : (isFolder ? "收起文件夹" : "折叠背板")}
                                            onClick={() => runAction(onToggleFrame)}
                                        />
                                        {isFolder && !node?.metadata?.folder?.assetFolderId && onUnpackFolder ? (
                                            <MenuButton
                                                icon={<Layers3 />}
                                                label="解散文件夹"
                                                detail="将内部节点释放回画布"
                                                onClick={() => runAction(onUnpackFolder)}
                                            />
                                        ) : null}
                                    </>
                                ) : (
                                    <MenuButton icon={<FolderPlus />} label="保存到我的素材" disabled={!canSaveAsset} onClick={() => runAction(onSaveAsset)} />
                                )}
                                {isAudio || isDrawing ? storyboardMenuButton : null}
                                {isText ? <MenuButton icon={<Maximize2 />} label="放大编辑" onClick={() => runAction(onEditText)} /> : null}
                                {isText && onEditTextPrompt ? <MenuButton icon={<Sparkles />} label="生成文本…" onClick={() => runAction(onEditTextPrompt)} /> : null}
                                {isDrawing ? <MenuButton icon={<Pencil />} label="打开绘图" onClick={() => runAction(onOpenDrawing)} /> : null}
                                {isText ? <MenuButton icon={<ImageIcon />} label="用文本生图" disabled={!canGenerateFromText} onClick={() => runAction(onGenerateImage)} /> : null}
                                <MenuDivider />
                                <MenuSection label="副本与内容" />
                                        <MenuButton icon={<Copy />} label={isFrame ? `复制${isFolder ? "文件夹" : "背板"}及内容` : "复制节点"} shortcut="⌘C" onClick={() => runAction(onCopyNode)} />
                                {isText ? <MenuButton icon={<Clipboard />} label="复制文本" disabled={!hasNodeContent} onClick={() => runAction(onCopyContent)} /> : null}
                                <MenuButton icon={<Copy />} label={isFrame ? `创建${isFolder ? "文件夹" : "背板"}副本` : "创建参数变体"} shortcut="⌘D" onClick={() => runAction(onDuplicate)} />
                                <MenuButton icon={<Clipboard />} label="粘贴" shortcut="⌘V" disabled={!canPaste} onClick={() => runAction(onPaste)} />
                                <MenuButton icon={<Trash2 />} label={isFrame ? `删除${isFolder ? "文件夹" : "背板"}` : "删除节点"} danger onClick={() => runAction(onDelete)} />
                            </>
                        )}
                    </>
                ) : (
                    <>
                        <MenuHeader title="连接" />
                        <MenuButton icon={<Trash2 className="size-4" />} label="删除连接" danger onClick={() => runAction(onDelete)} />
                    </>
                )}
                {!categoryOpen && !storyboardOpen && visiblePluginMenuItems.length > 0 ? (
                    <>
                        <MenuDivider />
                        <MenuSection label="插件扩展" />
                        {visiblePluginMenuItems.map((entry) => (
                            <MenuButton
                                key={entry.entryId}
                                icon={entry.payload.icon ?? <Plus className="size-4" />}
                                label={entry.payload.label}
                                shortcut={entry.payload.shortcut}
                                onClick={() => runAction(() => void entry.payload.onSelect(pluginContextMenuCtx))}
                            />
                        ))}
                    </>
                ) : null}
            </div>
        </SpotlightSurface>
    );
}

function MenuHeader({ title, description, onBack }: { title: string; description?: string; onBack?: () => void }) {
    const theme = canvasThemes[useActiveTheme()];
    return (
        <div className="mb-0.5 flex items-start gap-1 px-1.5 py-1.5">
            {onBack ? (
                <button type="button" onClick={onBack} className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-md outline-none hover:bg-black/5 focus-visible:ring-2 dark:hover:bg-white/8" aria-label="返回媒体操作">
                    <ArrowLeft className="size-3.5" />
                </button>
            ) : null}
            <span className="min-w-0">
                <span className="block truncate text-xs font-semibold">{title}</span>
                {description && description !== title ? (
                    <span className="mt-0.5 block truncate text-[var(--fs-micro)]" style={{ color: theme.node.muted }}>
                        {description}
                    </span>
                ) : null}
            </span>
        </div>
    );
}

function MenuSection({ label }: { label: string }) {
    return <div className="px-2 pb-1 pt-1.5 text-[var(--fs-micro)] font-medium opacity-45">{label}</div>;
}

function MenuButton({
    icon,
    label,
    detail,
    shortcut,
    badge,
    chevron = false,
    active = false,
    disabled = false,
    danger = false,
    onClick,
}: {
    icon: ReactNode;
    label: string;
    detail?: string;
    shortcut?: string;
    badge?: string;
    chevron?: boolean;
    active?: boolean;
    disabled?: boolean;
    danger?: boolean;
    onClick?: () => void;
}) {
    const theme = canvasThemes[useActiveTheme()];
    const color = danger ? theme.accent.danger : theme.node.text;
    return (
        <button
            type="button"
            className="canvas-menu-item group flex min-h-9 w-full items-center gap-2 rounded-lg border border-transparent px-1.5 py-1 text-left outline-none enabled:hover:border-black/15 enabled:hover:bg-black/8 focus-visible:border-black/15 focus-visible:bg-black/8 focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-35 dark:enabled:hover:border-white/15 dark:enabled:hover:bg-white/10 dark:focus-visible:border-white/15 dark:focus-visible:bg-white/10"
            data-danger={danger || undefined}
            style={{ color, background: active ? theme.toolbar.activeBg : undefined, "--tw-ring-color": theme.node.muted } as CSSProperties}
            disabled={disabled}
            onClick={onClick}
        >
            <span
                className="canvas-menu-item-icon grid size-7 shrink-0 place-items-center rounded-md border opacity-75 group-hover:opacity-100 [&_svg]:size-3.5"
                style={{ background: danger ? `${theme.accent.danger}12` : theme.spatial.surface, borderColor: danger ? `${theme.accent.danger}33` : theme.toolbar.border, color: danger ? theme.accent.danger : theme.node.text }}
            >
                {icon}
            </span>
            <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 text-xs font-medium">
                    <span className="truncate">{label}</span>
                    {badge ? (
                        <span className="rounded-full border px-1 py-0.5 text-[var(--fs-nano)] font-bold" style={{ background: theme.toolbar.activeBg, borderColor: theme.toolbar.border, color: theme.node.muted }}>
                            {badge}
                        </span>
                    ) : null}
                </span>
                {detail ? (
                    <span className="mt-0.5 block truncate text-[var(--fs-micro)]" style={{ color: theme.node.muted }}>
                        {detail}
                    </span>
                ) : null}
            </span>
            {shortcut ? <span className="shrink-0 text-[var(--fs-micro)] opacity-38">{formatShortcutLabel(shortcut)}</span> : null}
            {chevron ? <ChevronRight className="size-3 shrink-0 opacity-45" /> : null}
        </button>
    );
}

function MenuDivider() {
    const theme = canvasThemes[useActiveTheme()];
    return <div className="mx-1.5 my-1 h-px" style={{ background: `linear-gradient(90deg, transparent, ${theme.toolbar.border}, transparent)` }} />;
}

function getContextMenuPosition(menu: ContextMenuState, hasMultiSelection: boolean, canvasHeight: number) {
    if (typeof window === "undefined" || typeof document === "undefined") return { left: menu.x, top: menu.y };
    const width = menu.type === "canvas" ? 234 : 224;
    // Text/media node menus contain several action groups. Reserve enough
    // vertical space before clamping so the destructive action stays inside
    // the viewport instead of ending below the fold.
    const estimatedHeight = menu.type === "node" ? Math.min(hasMultiSelection ? 300 : 480, window.innerHeight - 72) : menu.type === "canvas" ? canvasHeight : 84;
    const agentPanel = document.querySelector<HTMLElement>(".canvas-agent-panel");
    const agentLeft = agentPanel?.getBoundingClientRect().left;
    const rightEdge = typeof agentLeft === "number" && agentLeft > 0 ? Math.min(window.innerWidth - width - 12, agentLeft - width - 8) : window.innerWidth - width - 12;
    return {
        // LibTV keeps context menus clear of the docked Agent surface; when
        // the click lands in the panel's horizontal band, place the menu just
        // to its left instead of allowing the two overlays to overlap.
        left: clamp(menu.x, 12, Math.max(12, rightEdge)),
        top: clamp(menu.y, 68, Math.max(68, window.innerHeight - estimatedHeight - 12)),
    };
}

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max);
}

function nodeTypeLabel(node?: CanvasNodeData | null) {
    if (!node) return "节点";
    if (node.type === CanvasNodeType.Image) return "图片节点";
    if (node.type === CanvasNodeType.Text) return "文本节点";
    if (node.type === CanvasNodeType.Script) return "分镜脚本节点";
    if (node.type === CanvasNodeType.Skill) return "技能节点";
    if (node.type === CanvasNodeType.Video) return "视频节点";
    if (node.type === CanvasNodeType.Audio) return "音频节点";
    if (node.type === CanvasNodeType.Drawing) return "绘图节点";
    if (isFrameNode(node)) return node.type === CanvasNodeType.Workflow ? "工作流" : isCanvasFolderNode(node) ? "文件夹" : "背板";
    return "生成配置节点";
}
