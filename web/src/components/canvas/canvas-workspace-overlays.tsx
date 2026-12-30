import { motion, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useMemo } from "react";

import { CanvasMenuRow, type CanvasCreateCommand } from "@/components/canvas/canvas-create-menu";
import { useCanvasOverlayLayer } from "@/components/canvas/canvas-overlay-layer";
import { canvasThemes } from "@/lib/canvas-theme";
import { aceternityMotion } from "@/lib/aceternity-motion";
import { subscribeCanvasGraphicsViewportPreview, subscribeCanvasNodeDragPreview, subscribeCanvasViewportPreview } from "@/lib/canvas/canvas-live-viewport";
import { getNodeIcon } from "@/lib/canvas/node-registry";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeTypeId, type ConnectionHandle, type Position, type ViewportTransform } from "@/types/canvas";

export type PendingConnectionCreate = {
    connection: ConnectionHandle;
    position: Position;
    quick?: boolean;
    batchSourceNodeIds?: string[];
    anchorType?: CanvasNodeTypeId;
    imageInputs?: boolean;
};

export function CanvasSelectionToolbar({ anchorRef, containerRef, count, children }: { anchorRef: RefObject<HTMLDivElement | null>; containerRef: RefObject<HTMLDivElement | null>; count: number; children: ReactNode }) {
    const theme = canvasThemes[useActiveTheme()];
    const reducedMotion = useReducedMotion();
    const toolbarRef = useRef<HTMLDivElement>(null);
    const [anchor, setAnchor] = useState<{ left: number; top: number; placement: "above" | "below" } | null>(null);

    useLayoutEffect(() => {
        const element = anchorRef.current;
        const container = containerRef.current;
        if (!element || !container) {
            setAnchor(null);
            return;
        }

        const update = () => {
            const bounds = element.getBoundingClientRect();
            const containerBounds = container.getBoundingClientRect();
            const toolbarWidth = toolbarRef.current?.offsetWidth || 320;
            const toolbarHeight = toolbarRef.current?.offsetHeight || 38;
            const halfWidth = Math.min(toolbarWidth / 2, Math.max(0, containerBounds.width / 2 - 12));
            const center = bounds.left - containerBounds.left + bounds.width / 2;
            const left = Math.min(Math.max(center, 12 + halfWidth), Math.max(12 + halfWidth, containerBounds.width - 12 - halfWidth));
            const boundsTop = bounds.top - containerBounds.top;
            const boundsBottom = bounds.bottom - containerBounds.top;
            const placement = boundsTop - toolbarHeight - 8 >= 68 ? "above" : "below";
            const top = placement === "above" ? boundsTop - 8 : Math.min(boundsBottom + 8, containerBounds.height - toolbarHeight - 12);
            if (toolbarRef.current) {
                toolbarRef.current.style.left = `${left}px`;
                toolbarRef.current.style.top = `${top}px`;
                toolbarRef.current.classList.toggle("-translate-y-full", placement === "above");
                return;
            }
            setAnchor((current) => current?.left === left && current.top === top && current.placement === placement ? current : { left, top, placement });
        };

        update();
        const resizeObserver = new ResizeObserver(update);
        resizeObserver.observe(element);
        resizeObserver.observe(container);
        if (toolbarRef.current) resizeObserver.observe(toolbarRef.current);
        const viewportLayer = element.parentElement;
        const mutationObserver = new MutationObserver(update);
        if (viewportLayer) mutationObserver.observe(viewportLayer, { attributes: true, attributeFilter: ["style"] });
        const unsubscribeViewport = subscribeCanvasViewportPreview(container, update);
        window.addEventListener("resize", update);
        return () => {
            resizeObserver.disconnect();
            mutationObserver.disconnect();
            unsubscribeViewport();
            window.removeEventListener("resize", update);
        };
    }, [anchorRef, containerRef, count]);

    if (!anchor) return null;
    return (
        <div
            ref={toolbarRef}
            data-canvas-no-zoom
            className={`absolute z-[var(--z-panel-floating)] max-w-[calc(100%_-_24px)] -translate-x-1/2 ${anchor.placement === "above" ? "-translate-y-full" : ""}`}
            style={{ left: anchor.left, top: anchor.top, color: theme.node.text, transformOrigin: anchor.placement === "above" ? "bottom center" : "top center" }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            <motion.div initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: anchor.placement === "above" ? 8 : -8 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={aceternityMotion.spring.panel} className="flex items-center gap-2">
                <span className="aceternity-floating-panel shrink-0 rounded-full border px-2.5 py-1.5 text-[var(--fs-tiny)] font-semibold tabular-nums backdrop-blur-2xl" style={{ background: theme.spatial.elevated, borderColor: theme.toolbar.border, color: theme.accent.primary }}>已选 {count}</span>
                <div className="max-w-[min(560px,calc(100vw-90px))]">{children}</div>
            </motion.div>
        </div>
    );
}

export const CANVAS_MAIN_DOCK_CLEARANCE = 80;

export function CanvasNodePanelOverlay({ node, viewport, containerRef, panelWidth, panelMinWidth = 660, panelMaxWidth = 920, panelWidthScale = 1.5, panelHeight = 190, dragOffset, isDragging = false, allowOverflow = false, keepBelowNode = false, avoidBottomDock = false, className, children }: { node: CanvasNodeData; viewport: ViewportTransform; containerRef: RefObject<HTMLDivElement | null>; panelWidth?: number; panelMinWidth?: number; panelMaxWidth?: number; panelWidthScale?: number; panelHeight?: number; dragOffset?: Position | null; isDragging?: boolean; allowOverflow?: boolean; keepBelowNode?: boolean; avoidBottomDock?: boolean; className?: string; children: ReactNode }) {
    const panelRef = useRef<HTMLDivElement>(null);
    const { bringToFront, zIndex } = useCanvasOverlayLayer(`node-panel:${node.id}`, "var(--z-modal-overlay)");
    const initialWidth = resolveNodePanelWidth(node, viewport, panelWidth, panelMinWidth, panelMaxWidth, panelWidthScale);
    const initialPosition = getNodePanelPosition(node, viewport, { width: containerRef.current?.clientWidth || 0, height: containerRef.current?.clientHeight || 0 }, initialWidth, panelHeight, dragOffset, keepBelowNode, avoidBottomDock);

    useLayoutEffect(() => {
        bringToFront();
    }, [bringToFront]);

    useLayoutEffect(() => {
        const container = containerRef.current;
        const panel = panelRef.current;
        if (!container || !panel) return;
        let liveViewport = viewport;
        let liveDragOffset = dragOffset;
        let viewportSize = { width: container.clientWidth, height: container.clientHeight };
        const update = (nextViewport: ViewportTransform) => {
            liveViewport = nextViewport;
            const nextWidth = resolveNodePanelWidth(node, nextViewport, panelWidth, panelMinWidth, panelMaxWidth, panelWidthScale);
            panel.style.width = `${nextWidth}px`;
            const nodeElement = container.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(node.id)}"]`);
            const position = nodeElement
                ? getAttachedNodePanelPosition(nodeElement, container, nextWidth, panelHeight, keepBelowNode, avoidBottomDock)
                : getNodePanelPosition(node, nextViewport, viewportSize, nextWidth, panelHeight, liveDragOffset, keepBelowNode, avoidBottomDock);
            panel.style.transform = `translate3d(${position.left}px, ${position.top}px, 0)`;
        };
        update(viewport);
        const resizeObserver = new ResizeObserver(() => {
            viewportSize = { width: container.clientWidth, height: container.clientHeight };
            update(liveViewport);
        });
        resizeObserver.observe(container);
        const unsubscribeViewport = subscribeCanvasGraphicsViewportPreview(container, update);
        const unsubscribeDrag = subscribeCanvasNodeDragPreview(container, (preview) => {
            liveDragOffset = preview?.nodeIds.has(node.id) ? { x: preview.x, y: preview.y } : null;
            update(liveViewport);
        });
        return () => {
            resizeObserver.disconnect();
            unsubscribeViewport();
            unsubscribeDrag();
        };
    }, [avoidBottomDock, containerRef, dragOffset?.x, dragOffset?.y, isDragging, keepBelowNode, node.height, node.id, node.position.x, node.position.y, node.width, panelHeight, panelMaxWidth, panelMinWidth, panelWidth, panelWidthScale, viewport]);

    return (
        <div
            ref={panelRef}
            data-canvas-no-zoom
            data-canvas-node-panel
            className={`thin-scrollbar absolute max-w-[calc(100%_-_24px)] ${allowOverflow ? "overflow-visible" : "overflow-y-auto"}${className ? ` ${className}` : ""}`}
            style={{ left: 0, top: 0, transform: `translate3d(${initialPosition.left}px, ${initialPosition.top}px, 0)`, width: initialWidth, maxHeight: allowOverflow ? "none" : "calc(100% - 84px)", zIndex }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDownCapture={bringToFront}
            onFocusCapture={bringToFront}
            onPointerDown={(event) => event.stopPropagation()}
        >
            {children}
        </div>
    );
}

function resolveNodePanelWidth(node: CanvasNodeData, viewport: ViewportTransform, requestedWidth?: number, minWidth = 660, maxWidth = 920, widthScale = 1.5) {
    if (requestedWidth) return requestedWidth;
    return clamp(Math.round(node.width * viewport.k * widthScale), minWidth, maxWidth);
}

export type ConnectionCreateNodeType =
    | "layers" | "results"
    | CanvasNodeType.Image
    | CanvasNodeType.Text
    | CanvasNodeType.Script
    | CanvasNodeType.BatchTable
    | CanvasNodeType.Previs
    | CanvasNodeType.Video
    | CanvasNodeType.Audio
    | CanvasNodeType.Drawing
    | CanvasNodeType.Config;

export function buildConnectionCreateMenuSpec(
    pending: PendingConnectionCreate,
    getDisabledReason: (type: ConnectionCreateNodeType) => string,
    onCreate: (type: ConnectionCreateNodeType) => void,
    onClose: () => void,
): { title: string; commands: CanvasCreateCommand[] } {
    const create = (type: ConnectionCreateNodeType) => () => {
        onCreate(type);
        onClose();
    };
    const command = (id: string, label: string, type: ConnectionCreateNodeType, disabledReason?: string): CanvasCreateCommand => ({
        id,
        label,
        icon: getNodeIcon(type === "layers" || type === "results" ? CanvasNodeType.Image : type),
        section: "node",
        disabledReason,
        onClick: create(type),
    });
    const baseCommands = [
        command("text", "文本", CanvasNodeType.Text, getDisabledReason(CanvasNodeType.Text)),
        command("image", "图片", CanvasNodeType.Image, getDisabledReason(CanvasNodeType.Image)),
        command("video", "视频", CanvasNodeType.Video, getDisabledReason(CanvasNodeType.Video)),
        command("audio", "音频", CanvasNodeType.Audio, getDisabledReason(CanvasNodeType.Audio)),
    ];
    if (pending.connection.handleType === "target") {
        const commands = pending.anchorType ? baseCommands.filter(item => !item.disabledReason) : baseCommands;
        return { title: "添加上游输入", commands };
    }
    // A previs consumes a script and scene references. Its exported clips and
    // frames, not the editor node itself, can be used as media references.
    if (pending.anchorType && pending.anchorType !== CanvasNodeType.Previs && !getDisabledReason(CanvasNodeType.Previs)) {
        baseCommands.push(command("previs", "AI 白模预演", CanvasNodeType.Previs));
    }
    const preferred = pending.anchorType === CanvasNodeType.Image ? ["image","video","text"]
        : pending.anchorType === CanvasNodeType.Video ? ["video","audio","image"]
        : pending.anchorType === CanvasNodeType.Audio ? ["audio","video","text"] : ["text","image","video"];
    const rank = (id:string) => preferred.includes(id) ? preferred.indexOf(id) : preferred.length;
    baseCommands.sort((a,b) => rank(a.id) - rank(b.id));
    if (pending.imageInputs) baseCommands.unshift(command("layers","图层画板","layers"), command("results","多图预览与结果集","results"));
    const isBatch = Boolean(pending.batchSourceNodeIds && pending.batchSourceNodeIds.length > 1);
    return {
        title: isBatch ? "引用所选节点生成" : "引用该节点生成",
        commands: pending.anchorType ? baseCommands.filter(item => !item.disabledReason) : baseCommands,
    };
}

export function CanvasConnectionCreateMenu({ onVideoAnalysis, pending, viewport, viewportSize, containerRef, canCreateDrawing: _canCreateDrawing, getDisabledReason, onCreate, onClose }: { onVideoAnalysis?: (mode:"视频拆解"|"逐帧拉片")=>void; pending: PendingConnectionCreate; viewport: ViewportTransform; viewportSize: { width: number; height: number }; containerRef: RefObject<HTMLDivElement | null>; canCreateDrawing?: boolean; getDisabledReason: (type: ConnectionCreateNodeType) => string; onCreate: (type: ConnectionCreateNodeType) => void; onClose: () => void }) {
    const menuRef = useRef<HTMLDivElement>(null);
    const { bringToFront, zIndex } = useCanvasOverlayLayer("connection-create-menu", "var(--z-modal-overlay)");
    const menuWidth = Math.min(234, viewportSize.width - 24);
    const { title, commands } = useMemo(
        () => {
            const spec=buildConnectionCreateMenuSpec(pending, getDisabledReason, onCreate, onClose);
            if (onVideoAnalysis && pending.connection.handleType === "source" && !pending.batchSourceNodeIds?.length) {
                const extra = (["视频拆解","逐帧拉片"] as const).map((label):CanvasCreateCommand=>({
                    id:label,label,section:"node",icon:getNodeIcon(CanvasNodeType.Video),
                    onClick:()=>{onClose();onVideoAnalysis(label)}
                }));
                spec.commands.unshift(...extra);
            }
            return spec;
        },
        [getDisabledReason, onClose, onCreate, pending,onVideoAnalysis],
    );
    const menuHeight = 32 + 38 * commands.length;
    const gap = 12;
    const initialPosition = getConnectionMenuPosition(pending.position, viewport, viewportSize, menuWidth, menuHeight, gap);

    useLayoutEffect(() => {
        bringToFront();
    }, [bringToFront]);

    useLayoutEffect(() => {
        const container = containerRef.current;
        const menu = menuRef.current;
        if (!container || !menu) return;
        const update = (nextViewport: ViewportTransform) => {
            const containerBounds = container.getBoundingClientRect();
            const safeWidth = containerBounds.width;
            const position = getConnectionMenuPosition(pending.position, nextViewport, { width: safeWidth, height: containerBounds.height }, menu.offsetWidth || menuWidth, menu.offsetHeight || menuHeight, gap);
            menu.style.left = `${position.left}px`;
            menu.style.top = `${position.top}px`;
        };
        update(viewport);
        return subscribeCanvasViewportPreview(container, update);
    }, [containerRef, menuHeight, menuWidth, pending.position, viewport, viewportSize.height, viewportSize.width]);

    return (
        <motion.div
            ref={menuRef}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: aceternityMotion.duration.instant, ease: aceternityMotion.easing.enter }}
            className="canvas-create-menu-surface absolute origin-top-left"
            data-canvas-no-zoom
            data-connection-create-menu
            aria-label={title}
            onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}
            style={{ width: menuWidth, maxHeight: Math.max(120, viewportSize.height - 84), left: initialPosition.left, top: initialPosition.top, zIndex }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDownCapture={bringToFront}
            onFocusCapture={bringToFront}
            onPointerDown={(event) => event.stopPropagation()}
        >
            <div className="canvas-quick-list">
                <header>{title}</header>
                {commands.map(command => <CanvasMenuRow key={command.id} {...command} />)}
            </div>
        </motion.div>
    );
}

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max);
}

function getConnectionMenuPosition(position: Position, viewport: ViewportTransform, viewportSize: { width: number; height: number }, menuWidth: number, menuHeight: number, gap: number) {
    const screenX = viewport.x + position.x * viewport.k;
    const screenY = viewport.y + position.y * viewport.k;
    return {
        left: clamp(screenX, gap, Math.max(gap, viewportSize.width - menuWidth - gap)),
        top: clamp(screenY, 72, Math.max(72, viewportSize.height - menuHeight - gap)),
    };
}

function constrainNodePanelPosition(left: number, top: number, viewportSize: { width: number; height: number }, panelWidth: number, panelHeight: number, preferredTop: number, keepBelowNode = false, avoidBottomDock = false) {
    const gap = 16;
    // Keep the compact composer below the node on short viewports; LibTV
    // reserves only a small gap above the bottom controls.
    const bottomReserve = avoidBottomDock ? CANVAS_MAIN_DOCK_CLEARANCE : 16;
    const maxLeft = Math.max(gap, viewportSize.width - panelWidth - gap);
    const maxTop = Math.max(gap, viewportSize.height - panelHeight - bottomReserve);
    return {
        left: clamp(left, gap, maxLeft),
        top: keepBelowNode
            ? (avoidBottomDock ? Math.min(top, maxTop) : top)
            : clamp(top > maxTop ? Math.max(gap, preferredTop - panelHeight - gap) : top, gap, maxTop),
    };
}

function getAttachedNodePanelPosition(nodeElement: HTMLElement, container: HTMLElement, panelWidth: number, panelHeight: number, keepBelowNode = false, avoidBottomDock = false) {
    const gap = 16;
    const nodeRect = nodeElement.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const viewportSize = { width: container.clientWidth, height: container.clientHeight };
    const left = nodeRect.left - containerRect.left + nodeRect.width / 2 - panelWidth / 2;
    const preferredTop = nodeRect.top - containerRect.top;
    const top = nodeRect.bottom - containerRect.top + gap;
    return {
        ...constrainNodePanelPosition(left, top, viewportSize, panelWidth, panelHeight, preferredTop, keepBelowNode, avoidBottomDock),
        placement: "below" as const,
    };
}

export function getNodePanelPosition(node: CanvasNodeData, viewport: ViewportTransform, viewportSize: { width: number; height: number }, panelWidth: number, panelHeight: number, dragOffset?: Position | null, keepBelowNode = false, avoidBottomDock = false) {
    const gap = 16;
    const offsetX = dragOffset?.x || 0;
    const offsetY = dragOffset?.y || 0;
    const nodeCenterX = viewport.x + (node.position.x + offsetX + node.width / 2) * viewport.k;
    const nodeTop = viewport.y + (node.position.y + offsetY) * viewport.k;
    const nodeBottom = viewport.y + (node.position.y + offsetY + node.height) * viewport.k;
    return {
        ...constrainNodePanelPosition(nodeCenterX - panelWidth / 2, nodeBottom + gap, viewportSize, panelWidth, panelHeight, nodeTop, keepBelowNode, avoidBottomDock),
        placement: "below" as const,
    };
}
