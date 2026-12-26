import { isTextEditableTarget } from "@/lib/backspace-navigation-guard";
import { hasCanvasKeyboardHost, hasDeleteOverlay } from "@/lib/canvas/canvas-keyboard-scope";
import { Dropdown, type MenuProps } from "antd";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Check, Hand, Images, LayoutTemplate, Map, MousePointer2, Plus, ScanFace, SlidersHorizontal, X } from "lucide-react";

import { FloatingDock, type FloatingDockCommand } from "@/components/ui/aceternity/floating-dock";
import { useCanvasOverlayLayer } from "@/components/canvas/canvas-overlay-layer";
import { CanvasCreateMenu } from "@/components/canvas/canvas-create-menu";
import { ToolbarSettingsModal } from "@/components/canvas/toolbars/toolbar-settings-modal";
import { CanvasAppearanceControls } from "@/components/canvas/canvas-appearance-controls";
import { CanvasShortcutsPopover } from "@/components/canvas/canvas-shortcuts-popover";
import { aceternityMotion } from "@/lib/aceternity-motion";
import { canvasDockStyle } from "@/lib/canvas/canvas-aceternity-style";
import type { CanvasAppearance } from "@/lib/canvas/canvas-appearance";
import type { CanvasWheelBehavior } from "@/lib/canvas/canvas-wheel";
import { canvasThemes, type CanvasBackgroundMode } from "@/lib/canvas-theme";
import { defaultToolbarPrefs, readToolbarPrefs, resolveToolbarEntries, resolveToolbarTools, type ToolContext, type ToolbarHandlers, type ToolbarPrefs } from "@/lib/canvas/tool-registry";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { CanvasNodeType, type CanvasNodeTypeId, type CanvasToolMode, type CanvasWorkspaceMode } from "@/types/canvas";
import "./canvas-workbench-controls.css";

export function CanvasToolbar({
    selectedCount,
    libtvChrome = false,
    assistantLauncher,
    workbench,
    workspaceMode,
    canvasTool,
    onToolChange,
    isProjectLinked,
    canUndo,
    canRedo,
    appearance,
    backgroundMode,
    showImageInfo,
    onAddImage,
    onAddVideo,
    onAddAudio,
    onAddText,
    onChooseStyle,
    onAddFolder,
    onAddDrawing,
    onAddExtensionNode,
    onAddWorkflow,
    onOpenDirector,
    onUndo,
    onRedo,
    onUpload,
    onDelete,
    onClear,
    onDeselect,
    onAppearanceChange,
    onSaveAppearanceDefault,
    onBackgroundModeChange,
    snapToGrid,
    onSnapToGridChange,
    showConnections,
    onShowConnectionsChange,
    wheelBehavior,
    onWheelBehaviorChange,
    onShowImageInfoChange,
    onOpenMyAssets,
    onOpenProjectCharacters,
    onOpenGenerationHistory,
    shortcutRequestNonce,
}: {
    selectedCount: number;
    /** 兼容 LibTV 视觉基线时，仅显示原版底部 Dock 的核心入口。 */
    libtvChrome?: boolean;
    assistantLauncher?: ReactNode;
    workbench?: {
        isMiniMapOpen: boolean;
        onToggleMiniMap: () => void;
        onOpenAssetTray: () => void;
        onOpenCanvasSettings?: () => void;
        onAutoArrange: () => void;
    };
    workspaceMode: CanvasWorkspaceMode;
    canvasTool: CanvasToolMode;
    onToolChange: (tool: CanvasToolMode) => void;
    isProjectLinked: boolean;
    canUndo: boolean;
    canRedo: boolean;
    appearance: CanvasAppearance;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    onAddImage: () => void;
    onAddVideo: () => void;
    onAddAudio: () => void;
    onAddText: () => void;
    onChooseStyle: () => void;
    onAddFolder: () => void;
    onAddDrawing: () => void;
    onAddExtensionNode: (type: CanvasNodeTypeId) => void;
    onAddWorkflow: () => void;
    onOpenDirector: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onUpload: () => void;
    onDelete: () => void;
    onClear: () => void;
    onDeselect: () => void;
    onAppearanceChange: (appearance: CanvasAppearance) => void;
    onSaveAppearanceDefault: (appearance: CanvasAppearance) => void;
    onBackgroundModeChange: (mode: CanvasBackgroundMode) => void;
    snapToGrid: boolean;
    onSnapToGridChange: (enabled: boolean) => void;
    showConnections: boolean;
    onShowConnectionsChange: (visible: boolean) => void;
    wheelBehavior: CanvasWheelBehavior;
    onWheelBehaviorChange: (behavior: CanvasWheelBehavior) => void;
    onShowImageInfoChange: (show: boolean) => void;
    onOpenMyAssets: () => void;
    onOpenProjectCharacters: () => void;
    onOpenGenerationHistory: () => void;
    shortcutRequestNonce: number;
}) {
    const rootRef = useRef<HTMLDivElement>(null);
    // Keep the overlay-layer contract for focus ordering; the dedicated CSS
    // layer below lifts the dock above expanded node panels while staying below
    // the Agent drawer.
    const { bringToFront, zIndex } = useCanvasOverlayLayer("main-toolbar", "calc(var(--z-modal-overlay) + 10)");
    const dockRef = useRef<HTMLDivElement>(null);
    const preferencesButtonRef = useRef<HTMLButtonElement>(null);
    const addButtonRef = useRef<HTMLButtonElement>(null);
    const addAnchor = useRef<HTMLElement | null>(null);
    const addPanel = useRef<HTMLDivElement>(null);
    const colorTheme = useActiveTheme();
    const theme = canvasThemes[colorTheme];
    const [addOpen, setAddOpen] = useState(false);
    const [appearanceOpen, setAppearanceOpen] = useState(false);
    const [modeMenuOpen, setModeMenuOpen] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [shortcutsOpen, setShortcutsOpen] = useState(false);
    const lastShortcutRequest = useRef(shortcutRequestNonce);
    const [panelX, setPanelX] = useState(0);
    const [prefs, setPrefs] = useState<ToolbarPrefs | null>(() => readToolbarPrefs("main"));

    useEffect(() => {
        if (addOpen || modeMenuOpen || appearanceOpen || shortcutsOpen) bringToFront();
    }, [addOpen, modeMenuOpen, appearanceOpen, shortcutsOpen, bringToFront]);

    useEffect(() => {
        if (lastShortcutRequest.current === shortcutRequestNonce) return;
        lastShortcutRequest.current = shortcutRequestNonce;
        const button = preferencesButtonRef.current ?? dockRef.current?.querySelector<HTMLElement>('[aria-label="画布快捷键"]');
        if (button) setPanelX(getPanelX(rootRef.current, button));
        setAddOpen(false);
        setAppearanceOpen(false);
        setModeMenuOpen(false);
        setSettingsOpen(false);
        setShortcutsOpen(true);
    }, [shortcutRequestNonce]);

    // 设置面板关闭后重新读取偏好（用户可能调整了排序/显隐）
    useEffect(() => {
        if (!settingsOpen) setPrefs(readToolbarPrefs("main"));
    }, [settingsOpen]);

    useLayoutEffect(() => {
        const anchor = addAnchor.current;
        const root = rootRef.current;
        const panel = addPanel.current;
        if (!addOpen || !root || !anchor || !panel) return;
        const position = () => {
            const toolbar = root.getBoundingClientRect();
            const button = anchor.getBoundingClientRect();
            const gap = anchor === addButtonRef.current ? 22 : 10;
            const left = button.left + (button.width - panel.offsetWidth) / 2 - toolbar.left;
            panel.style.left = Math.max(0, Math.min(left, toolbar.width - panel.offsetWidth)) + "px";
            panel.style.bottom = toolbar.bottom - button.top + gap + "px";
            panel.style.maxHeight = Math.max(0, button.top - gap - 12) + "px";
        };
        position();
        const observer = new ResizeObserver(position);
        observer.observe(root);
        observer.observe(anchor.parentElement ?? anchor);
        window.addEventListener("resize", position);
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", position);
        };
    }, [addOpen]);
    const placePanel = (event: ReactMouseEvent<HTMLElement>) => setPanelX(getPanelX(rootRef.current, event.currentTarget));
    const runAddAction = (action: () => void) => {
        action();
        setAddOpen(false);
    };

    // 点击外部关闭浮层面板
    useEffect(() => {
        if (!addOpen && !modeMenuOpen && !appearanceOpen && !shortcutsOpen) return;
        const closeFloatingPanels = (event: PointerEvent) => {
            const target = event.target instanceof Node ? event.target : null;
            if (target && rootRef.current?.contains(target)) return;
            const element = event.target instanceof Element ? event.target : null;
            if (element?.closest(".ant-color-picker,.ant-popover")) return;
            setAddOpen(false);
            setModeMenuOpen(false);
            setAppearanceOpen(false);
            setShortcutsOpen(false);
        };
        document.addEventListener("pointerdown", closeFloatingPanels, true);
        return () => document.removeEventListener("pointerdown", closeFloatingPanels, true);
    }, [addOpen, modeMenuOpen, appearanceOpen, shortcutsOpen]);

    useEffect(() => {
        if (!shortcutsOpen && !addOpen) return;
        const closeOnEscape = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            if (addOpen) {
                setAddOpen(false);
                (addButtonRef.current ?? preferencesButtonRef.current)?.focus();
            } else {
                setShortcutsOpen(false);
                (preferencesButtonRef.current ?? dockRef.current?.querySelector<HTMLButtonElement>('[aria-label="画布快捷键"]'))?.focus();
            }
        };
        window.addEventListener("keydown", closeOnEscape, true);
        return () => window.removeEventListener("keydown", closeOnEscape, true);
    }, [addOpen, shortcutsOpen]);

    useEffect(() => {
        const handleToolShortcut = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.isComposing || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
            const key = event.key.toLowerCase();
            if (!(key === "v" && event.shiftKey) && !(key === "h" && !event.shiftKey)) return;
            if (isTextEditableTarget(event.target) || isTextEditableTarget(document.activeElement) || hasCanvasKeyboardHost() || hasDeleteOverlay()) return;
            event.preventDefault();
            onToolChange(key === "h" ? "move" : "box-select");
            setModeMenuOpen(false);
        };
        window.addEventListener("keydown", handleToolShortcut);
        return () => window.removeEventListener("keydown", handleToolShortcut);
    }, [onToolChange]);

    // 构建 handlers（主工具栏只需要部分回调，其余用 no-op 占位满足类型）
    const handlers: ToolbarHandlers = {
        onToolChange,
        onDeselect,
        onUndo,
        onRedo,
        onClear,
        onAddText,
        onAddImage,
        onAddVideo,
        onAddAudio,
        onAddFolder,
        onAddDrawing,
        onAddExtensionNode,
        onAddWorkflow,
        onChooseStyle,
        onOpenDirector,
        onUpload,
        onOpenMyAssets,
        onOpenProjectCharacters,
        onOpenGenerationHistory,
        onOpenShortcuts: () => setShortcutsOpen((value) => !value),
        onBackgroundModeChange,
        onShowImageInfoChange,
        onToggleAddPanel: (event: ReactMouseEvent<HTMLElement>) => { addAnchor.current = event.currentTarget; setShortcutsOpen(false); setAppearanceOpen(false); setModeMenuOpen(false); setSettingsOpen(false); setAddOpen((value) => !value); },
        onToggleAppearancePanel: (event: ReactMouseEvent<HTMLElement>) => { placePanel(event); setShortcutsOpen(false); setAddOpen(false); setModeMenuOpen(false); setSettingsOpen(false); setAppearanceOpen((value) => !value); },
        onToggleSettingsPanel: () => { setShortcutsOpen(false); setAddOpen(false); setAppearanceOpen(false); setModeMenuOpen(false); setSettingsOpen((value) => !value); },
        onDeleteSelected: onDelete,
        // 以下为多选/节点悬停工具栏回调，主工具栏不使用，用 no-op 占位
        onAlign: () => {}, onArrange: () => {}, onCreateStoryboard: () => {}, onCreateReferenceGroup: () => {}, onBatchConnect: () => {}, onMergeVideos: () => {},
        onNodeInfo: () => {}, onNodeDelete: () => {}, onNodeRetry: () => {}, onNodeEditText: () => {}, onNodeDecreaseFont: () => {}, onNodeIncreaseFont: () => {},
        onNodeToggleDialog: () => {}, onNodeAnnotate: () => {}, onNodeGenerateImage: () => {}, onNodeUpload: () => {}, onNodeDownload: () => {}, onNodeSaveAsset: () => {},
        onNodeMaskEdit: () => {}, onNodeEmotion: () => {}, onNodePortraitTexture: () => {}, onNodeCrop: () => {}, onNodeSplit: () => {}, onNodeUpscale: () => {},
        onNodeSuperResolve: () => {}, onNodeAngle: () => {}, onNodeViewImage: () => {}, onNodeExtractVideoFrames: () => {}, onNodeExtractAudioFromVideo: () => {}, onNodeTrimVideoSegments: () => {}, onNodeCropVideo: () => {}, onNodeSubtitleErase: () => {}, onNodeDepthCapture: () => {}, onNodeSubtitles: () => {}, onNodeTimeline: () => {}, onNodeReversePrompt: () => {},
        onNodeToggleFreeResize: () => {}, onNodeToggleLocked: () => {}, onNodeCopyPrompt: () => {},
    } as ToolbarHandlers;

    const ctx: ToolContext = {
        selectedCount,
        selectedNodeTypes: new Set(),
        selectedVideoCount: 0,
        canvasTool,
        workspaceMode,
        isProjectLinked,
        canUndo,
        canRedo,
        extractingVideoFrames: false,
        extractingAudio: false,
        trimmingVideo: false,
        mergingVideos: false,
        addPanelOpen: addOpen,
        appearancePanelOpen: appearanceOpen,
        settingsPanelOpen: settingsOpen,
        handlers,
    };

    const resolvedMainItems = resolveToolbarEntries("main", ctx, prefs ?? defaultToolbarPrefs("main"));
    const libtvMainItems = resolvedMainItems;
    const mainItemsWithCanvasMode = libtvMainItems.map((item) => item.id === "tool-canvas-mode"
        ? createCanvasModeDockCommand(canvasTool, modeMenuOpen, (event) => {
            placePanel(event);
            setShortcutsOpen(false);
            setAddOpen(false);
            setAppearanceOpen(false);
            setSettingsOpen(false);
            setModeMenuOpen((value) => !value);
        })
        : item.id === "tool-shortcuts" ? {
            ...item,
            active: shortcutsOpen,
            expands: true,
            onClick: (event: ReactMouseEvent<HTMLButtonElement>) => {
                placePanel(event);
                setAddOpen(false);
                setAppearanceOpen(false);
                setModeMenuOpen(false);
                setSettingsOpen(false);
                setShortcutsOpen((value) => !value);
            },
        } : item);
    const items = [
        ...mainItemsWithCanvasMode.filter(item => !assistantLauncher || item.id !== "tool-add"),
        ...(libtvChrome ? [
            {
                id: "tool-portrait-studio",
                label: "人像造型室",
                icon: <ScanFace />,
                onClick: onOpenProjectCharacters,
            },
        ] : []),
    ];

    const createActions = {
        text: onAddText,
        image: onAddImage,
        video: onAddVideo,
        audio: onAddAudio,
        sequence: () => onAddExtensionNode(CanvasNodeType.Sequence),
        director: onOpenDirector,
        previs: () => onAddExtensionNode(CanvasNodeType.Previs),
        upload: onUpload,
    };
    const createDock = assistantLauncher ? <div className={`canvas-workbench-create${workbench ? "" : " canvas-workbench-create--stacked"}`}>
        {assistantLauncher}
        <button ref={addButtonRef} type="button" className="canvas-workbench-add" aria-label="添加节点" data-tooltip="添加节点" aria-expanded={addOpen} onClick={handlers.onToggleAddPanel}>
            {addOpen ? <X size={17} strokeWidth={2.2} aria-hidden /> : <Plus size={19} aria-hidden />}
        </button>
    </div> : null;
    const preferenceItems: MenuProps["items"] = workbench ? [
        ...(!assistantLauncher ? [{ key: "tool-add", label: "添加节点", icon: <Plus size={15} />, onClick: () => {
            addAnchor.current = preferencesButtonRef.current;
            setAddOpen(true);
        } }] : []),
        { key: "canvas-assets", label: "画布素材", icon: <Images size={15} />, onClick: workbench.onOpenAssetTray },
        ...(workbench.onOpenCanvasSettings ? [{ key: "canvas-settings", label: "画布功能", icon: <SlidersHorizontal size={15} />, onClick: workbench.onOpenCanvasSettings }] : []),
        { key: "auto-arrange", label: "自动整理节点", icon: <LayoutTemplate size={15} />, onClick: workbench.onAutoArrange },
        { type: "divider" },
        ...resolveToolbarTools("main", ctx, prefs)
            .filter(tool => tool.id !== "tool-add" && tool.id !== "tool-settings")
            .map(tool => {
                const mode = tool.switchGroup;
                return {
                    key: tool.id,
                    label: typeof tool.label === "function" ? tool.label(ctx) : tool.label,
                    icon: typeof tool.icon === "function" ? tool.icon(ctx) : tool.icon,
                    disabled: tool.disabled?.(ctx),
                    danger: tool.danger,
                    ...(mode ? {
                        children: mode.options.map(option => ({
                            key: tool.id + ":" + option.id,
                            label: option.label,
                            icon: mode.value(ctx) === option.value ? <Check size={15} /> : option.icon,
                            onClick: () => mode.onChange(ctx, option.value),
                        })),
                    } : {
                        onClick: () => {
                            if (tool.id === "tool-appearance") setAppearanceOpen(true);
                            else if (tool.id === "tool-shortcuts") {
                                const button = preferencesButtonRef.current;
                                if (button) setPanelX(getPanelX(rootRef.current, button));
                                setShortcutsOpen(true);
                            } else tool.run(ctx);
                        },
                    }),
                };
            }),
        { key: "tool-settings", label: "工具栏设置", icon: <SlidersHorizontal size={15} />, onClick: handlers.onToggleSettingsPanel },
    ] : [];

    return (
        <div ref={rootRef} data-onboarding="canvas-tools" data-canvas-no-zoom className={`canvas-main-toolbar pointer-events-none absolute inset-x-[var(--canvas-inset-x)] bottom-[var(--canvas-inset-y)] ${workbench ? "canvas-workbench-toolbar" : "flex justify-center"}${libtvChrome ? " canvas-libtv-compat-toolbar" : ""}`} style={{ zIndex }} onPointerDownCapture={bringToFront} onFocusCapture={bringToFront}>
            {shortcutsOpen ? <CanvasShortcutsPopover x={panelX} theme={theme} /> : null}
            <AnimatePresence>
                {modeMenuOpen ? (
                    <CanvasModeMenu
                        canvasTool={canvasTool}
                        x={panelX}
                        onSelect={(tool) => {
                            onToolChange(tool);
                            setModeMenuOpen(false);
                        }}
                    />
                ) : null}
            </AnimatePresence>

            {addOpen && (
                <div
                    ref={addPanel}
                    className="canvas-add-node-menu canvas-create-menu-surface absolute z-[var(--dock-z-popover)] max-w-full"
                    data-canvas-keyboard-scope
                    data-canvas-quick-menu
                    onWheel={event => event.stopPropagation()}
                >
                    <CanvasCreateMenu withUpload onChoose={id => runAddAction(createActions[id])} />
                </div>
            )}

            {appearanceOpen ? (
                <div role="dialog" aria-label="画布外观" className={`pointer-events-auto absolute bottom-[var(--canvas-dock-popover-offset)] w-[288px] max-w-full max-h-[70vh] overflow-y-auto rounded-[18px] border p-4 shadow-xl ${workbench ? "right-0" : "left-1/2 -translate-x-1/2"}`} style={{ background: theme.node.fill, borderColor: theme.toolbar.border, color: theme.node.text }} onWheel={(event) => event.stopPropagation()}>
                    <div className="text-sm font-semibold">画布外观</div>
                    <CanvasAppearanceControls appearance={appearance} backgroundMode={backgroundMode} colorTheme={colorTheme} theme={theme} onAppearanceChange={onAppearanceChange} onSaveAppearanceDefault={onSaveAppearanceDefault} onBackgroundModeChange={onBackgroundModeChange} snapToGrid={snapToGrid} onSnapToGridChange={onSnapToGridChange} showConnections={showConnections} onShowConnectionsChange={onShowConnectionsChange} wheelBehavior={wheelBehavior} onWheelBehaviorChange={onWheelBehaviorChange} />
                </div>
            ) : null}

            {workbench ? <>
                {createDock}
                <div className="canvas-workbench-utilities" role="group" aria-label="画布工具">
                    <button type="button" aria-label="切换小地图" data-tooltip="小地图" aria-pressed={workbench.isMiniMapOpen} onClick={workbench.onToggleMiniMap}>
                        <Map size={16} aria-hidden="true" />
                    </button>
                    <Dropdown trigger={["click"]} placement="topRight" classNames={{ root: "canvas-workbench-preference-menu" }} menu={{ items: preferenceItems }} onOpenChange={open => {
                        if (!open) return;
                        setAddOpen(false);
                        setAppearanceOpen(false);
                        setShortcutsOpen(false);
                    }}>
                        <button ref={preferencesButtonRef} type="button" aria-label="画布设置" data-tooltip="画布设置" aria-haspopup="menu">
                            <SlidersHorizontal size={16} aria-hidden="true" />
                        </button>
                    </Dropdown>
                </div>
            </> : <>
            {createDock}
            <FloatingDock
                ref={dockRef}
                items={items}
                size="libtv"
                // 宽度随实际命令数量收缩，避免末尾留下无功能的空白区域；窄屏仍由 FloatingDock 自己滚动收缩。
                className="canvas-floating-dock libtv-main-dock pointer-events-auto max-w-full"
                style={canvasDockStyle(theme)}
            />
            </>}
            {libtvChrome ? (
                <button type="button" className="canvas-libtv-director-entry pointer-events-auto" onClick={onOpenDirector} aria-label="TV Director">
                    <span className="canvas-libtv-director-orb" aria-hidden="true" />
                    <span>TV Director</span>
                </button>
            ) : null}

            <ToolbarSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} toolbar="main" />
        </div>
    );
}

export function createCanvasModeDockCommand(
    canvasTool: CanvasToolMode,
    open: boolean,
    onClick: NonNullable<FloatingDockCommand["onClick"]>,
): FloatingDockCommand {
    const grabbing = canvasTool === "move";
    return {
        kind: "command",
        id: "tool-canvas-mode-trigger",
        label: grabbing ? "抓手工具" : "移动",
        icon: grabbing ? <Hand /> : <MousePointer2 />,
        active: open,
        expands: true,
        onClick,
    };
}

export function CanvasModeMenu({ canvasTool, x, onSelect }: {
    canvasTool: CanvasToolMode;
    x: number;
    onSelect: (tool: CanvasToolMode) => void;
}) {
    const options: Array<{ tool: CanvasToolMode; label: string; shortcut: string; icon: ReactNode }> = [
        { tool: "box-select", label: "移动", shortcut: "Shift+V", icon: <MousePointer2 /> },
        { tool: "move", label: "抓手工具", shortcut: "H", icon: <Hand /> },
    ];
    return (
        <motion.div
            role="menu"
            aria-label="画布操作工具"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 6, transition: { duration: 0.08 } }}
            transition={{ duration: aceternityMotion.duration.instant, ease: aceternityMotion.easing.enter }}
            className="canvas-mode-menu pointer-events-auto absolute bottom-[var(--canvas-dock-popover-offset)] z-[var(--dock-z-popover)] w-[224px] rounded-[18px] border p-2"
            style={{ left: x || "50%", x: "-50%", transformOrigin: "bottom center" }}
        >
            {options.map((option) => {
                const active = option.tool === canvasTool;
                return (
                    <button
                        key={option.tool}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        className="canvas-mode-menu-item flex h-12 w-full items-center gap-3 rounded-[12px] px-3 text-left"
                        onClick={() => onSelect(option.tool)}
                    >
                        <span className="grid size-6 place-items-center [&_svg]:size-6" aria-hidden>{option.icon}</span>
                        <span className="flex-1 text-[15px] font-medium">{option.label}</span>
                        <kbd className="text-sm font-medium">{option.shortcut}</kbd>
                    </button>
                );
            })}
            <span className="canvas-mode-menu-caret" aria-hidden />
        </motion.div>
    );
}

function getPanelX(root: HTMLDivElement | null, target: HTMLElement) {
    if (!root) return 0;
    const rootBox = root.getBoundingClientRect();
    const box = target.getBoundingClientRect();
    return box.left - rootBox.left + box.width / 2;
}
