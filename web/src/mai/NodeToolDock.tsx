import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import type { CanvasNodeData, ViewportTransform } from "@/types/canvas";
import { subscribeCanvasGraphicsViewportPreview } from "@/lib/canvas/canvas-live-viewport";
import { containBox } from "./features/videoAspectCrop/cropGeometry";

export type DockTarget = {
    containerRef: RefObject<HTMLDivElement | null>;
    viewportRef: RefObject<ViewportTransform>;
    changeViewport: (next: ViewportTransform) => void;
};
type DockProps = DockTarget & {
    node: CanvasNodeData;
    image: HTMLImageElement | HTMLVideoElement;
    title: string;
    children: ReactNode;
    overlay?: ReactNode;
    close: () => void;
    busy?: boolean;
    side?: boolean;
    toolbar?: boolean;
    preview?: boolean;
    replaceFrame?: boolean;
};

// Anchor to the same painted node as its toolbar. Only the camera may move.
export function NodeToolDock({
    node,
    image,
    title,
    containerRef,
    viewportRef,
    changeViewport,
    children,
    close,
    overlay,
    busy,
    side,
    preview,
    replaceFrame,
    toolbar,
}: DockProps) {
    const holder = useRef<HTMLDivElement>(null);
    const panel = useRef<HTMLDivElement>(null);
    const handlers = useRef({ close, busy, changeViewport });
    handlers.current = { close, busy, changeViewport };
    useLayoutEffect(() => {
        const host = containerRef.current;
        const target = host?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(node.id)}"]`);
        const root = holder.current,
            sheet = panel.current;
        if (!host || !target || !root || !sheet) return;
        if (replaceFrame) target.setAttribute("data-mai-replaced-frame", "");
        // A manually resized node can letterbox its image. Use the visible pixels
        // for both viewport fitting and crop gestures, leaving the node intact.
        const frameFor = ({ width, height }: { width: number; height: number }) =>
            replaceFrame
                ? containBox(width, height, "videoWidth" in image ? image.videoWidth : image.naturalWidth, "videoHeight" in image ? image.videoHeight : image.naturalHeight)
                : { left: 0, top: 0, width, height };
        const frame = frameFor(node);
        let disposed = false;
        const position = () => {
            if (disposed) return;
            const bounds = target.getBoundingClientRect();
            const media = frameFor(bounds);
            root.style.left = bounds.left + media.left + "px";
            root.style.top = bounds.top + media.top + "px";
            root.style.width = media.width + "px";
            root.style.height = media.height + "px";
            sheet.style.setProperty("--mai-node-width", media.width / Number(sheet.style.getPropertyValue("--mai-scale") || 1) + "px");
        };
        // Keep the node and its original-size panel together, including expanded preset rows.
        const fit = () => {
            if (disposed) return;
            const box = host.getBoundingClientRect();
            const viewport = viewportRef.current;
            const availableW = Math.min(box.width, window.innerWidth) - 32;
            const marginTop = toolbar ? 172 : 72;
            const availableH = Math.min(box.height, window.innerHeight) - marginTop - 18;
            const sw = sheet.offsetWidth,
                sh = sheet.offsetHeight;
            if (!sw || !sh || availableW < 80 || availableH < 80) return;
            const right = side && availableW > sw + 190;
            const zoom = Math.min(1, Math.max(0.88, viewport.k), availableW / sw, (availableH - (right ? 0 : 108)) / sh);
            const scale = Math.max(0.55, zoom);
            sheet.dataset.side = right ? "right" : "below";
            sheet.style.setProperty("--mai-scale", String(scale));
            root.style.setProperty("--mai-stage-scale", String(scale));
            const panelWidth = sw * scale,
                panelHeight = sh * scale;
            const roomW = availableW - (right ? panelWidth + 14 : 0);
            const roomH = availableH - (right ? 0 : panelHeight + 12);
            // Atelier's image frame has a 250px short edge. Match it via the viewport only.
            const displayK = (250 * scale) / Math.min(frame.width, frame.height);
            const k = Math.max(0.1, Math.min(displayK, roomW / frame.width, roomH / frame.height));
            const w = frame.width * k,
                h = frame.height * k;
            const cx = node.position.x + node.width / 2;
            const top = node.position.y + frame.top;
            const half = right ? w / 2 : Math.max(panelWidth, w, toolbar ? Math.min(490, availableW) : 0) / 2;
            const x = Math.max(16 + half, Math.min(16 + roomW - half, viewport.x + cx * viewport.k)) - cx * k;
            const y =
                Math.max(
                    marginTop + (right ? Math.max(0, panelHeight - h) / 2 : 0),
                    Math.min(marginTop + roomH - h - (right ? Math.max(0, panelHeight - h) / 2 : 0), viewport.y + top * viewport.k),
                ) -
                top * k;
            if (Math.abs(viewport.x - x) > 0.5 || Math.abs(viewport.y - y) > 0.5 || Math.abs(viewport.k - k) > 0.001) {
                handlers.current.changeViewport({ x, y, k });
            }
            position();
        };
        const outside = (event: PointerEvent) => {
            if (!(event.target instanceof Element) || handlers.current.busy || root.contains(event.target)) return;
            if (event.target.closest('[data-mai-popover], [role="listbox"], [role="menu"], .ant-select-dropdown')) return;
            if (host.contains(event.target) && !event.target.closest("[data-canvas-wheel-scroll]")) handlers.current.close();
        };
        const escape = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || e.defaultPrevented || handlers.current.busy) return;
            e.preventDefault();
            handlers.current.close();
        };
        const observer = new ResizeObserver(fit);
        observer.observe(sheet);
        observer.observe(host);
        const follow = new ResizeObserver(position);
        follow.observe(target);
        const unsubscribe = subscribeCanvasGraphicsViewportPreview(host, position);
        document.addEventListener("pointerdown", outside, true);
        document.addEventListener("keydown", escape);
        window.addEventListener("resize", fit);
        fit();
        return () => {
            disposed = true;
            if (replaceFrame) target.removeAttribute("data-mai-replaced-frame");
            unsubscribe();
            observer.disconnect();
            follow.disconnect();
            document.removeEventListener("pointerdown", outside, true);
            document.removeEventListener("keydown", escape);
            window.removeEventListener("resize", fit);
        };
    }, [node, image, side, toolbar, viewportRef, containerRef, replaceFrame]);
    return (
        <div
            className="mai-node-tool"
            ref={holder}
            data-canvas-keyboard-scope
            data-canvas-no-zoom
            data-canvas-wheel-scroll
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
        >
            {preview && <img className="mai-source-preview" src={image.src} alt="" draggable={false} />}
            {overlay}
            <div ref={panel} className="mai-node-sheet" role="dialog" aria-modal="false" aria-label={title} data-side={side ? "right" : "below"}>
                {children}
            </div>
        </div>
    );
}
