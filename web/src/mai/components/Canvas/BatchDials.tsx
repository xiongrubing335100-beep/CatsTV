import { useEffect, useState, type Dispatch, type PointerEvent as ReactPointerEvent, type SetStateAction } from "react";
import { Plus } from "lucide-react";
import { useConnectorMagnet } from "./useConnectorMagnet";
import "./BoxPlus.css";
import { App } from "antd";
import { createPortal } from "react-dom";
import { useCanvasThemeStore } from "@/stores/canvas/use-canvas-theme-store";
import { canNodeAcceptInputConnection, canNodeOutputConnection } from "@/lib/canvas/node-registry";
import type { CanvasConnection, CanvasNodeData, Position } from "@/types/canvas";
import type { AiConfig } from "@/stores/use-config-store";
import { CanvasBatchConnectionDials } from "./CanvasBatchConnectionDials";
import { batchPairs } from "./batchPairs";

type Props = {
    ids: string[];
    bounds: { left: number; top: number; width: number; height: number };
    scale: number;
    nodes: CanvasNodeData[];
    visible: CanvasNodeData[];
    config: AiConfig;
    connections: CanvasConnection[];
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    startForward: (event: ReactPointerEvent, ids: string[]) => void;
    screenToCanvas: (x: number, y: number) => Position;
};
type Drag = { start: Position; point: Position; pointer: number };
const client = (e: PointerEvent | ReactPointerEvent) => ({ x: e.clientX, y: e.clientY });

export function BatchDials(p: Props) {
    const { message } = App.useApp();
    const dark = useCanvasThemeStore((s) => s.theme === "dark");
    const [shift, setShift] = useState(false);
    const [reverse, setReverse] = useState(false);
    const [pairing, setPairing] = useState(false);
    const [drag, setDrag] = useState<Drag | null>(null);
    const { bounds, scale, screenToCanvas } = p;
    const selection = p.ids.join(",");
    useEffect(() => {
        const reset = () => {
            setDrag(null);
            setPairing(false);
            setReverse(false);
            setShift(false);
        };
        reset();
        const mode = (e: PointerEvent) => {
            if (!e.buttons) setShift(e.shiftKey);
            if (!e.buttons) setReverse(e.shiftKey && screenToCanvas(e.clientX, e.clientY).x < bounds.left + bounds.width / 2);
        };
        const key = (e: KeyboardEvent) => {
            if (e.key === "Escape") reset();
            if (e.key === "Shift") {
                setShift(e.type === "keydown");
                if (e.type === "keyup") setReverse(false);
            }
        };
        window.addEventListener("pointermove", mode);
        window.addEventListener("keydown", key);
        window.addEventListener("keyup", key);
        window.addEventListener("blur", reset);
        window.addEventListener("pointercancel", reset);
        return () => {
            window.removeEventListener("pointermove", mode);
            window.removeEventListener("keydown", key);
            window.removeEventListener("keyup", key);
            window.removeEventListener("blur", reset);
            window.removeEventListener("pointercancel", reset);
        };
    }, [selection, bounds.left, bounds.width, screenToCanvas]);

    const begin = (e: ReactPointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ start: client(e), point: client(e), pointer: e.pointerId });
    };
    const finish = (e: ReactPointerEvent) => {
        if (!drag || drag.pointer !== e.pointerId) return;
        e.stopPropagation();
        setDrag(null);
        setPairing(false);
        const start = screenToCanvas(drag.start.x, drag.start.y);
        const end = screenToCanvas(e.clientX, e.clientY);
        const selected = p.nodes.filter((n) => p.ids.includes(n.id));
        const available = p.visible.filter((n) => !p.ids.includes(n.id));
        const targets = available.filter((n) => {
            const x = n.position.x + n.width / 2,
                y = n.position.y + n.height / 2;
            return canNodeAcceptInputConnection(n) && (x - start.x) * (x - end.x) <= 0 && (y - start.y) * (y - end.y) <= 0;
        });
        const source = available.reverse().find((n) => canNodeOutputConnection(n) && end.x >= n.position.x && end.x <= n.position.x + n.width + 32 / scale && end.y >= n.position.y && end.y <= n.position.y + n.height);
        if (!pairing && !source) return;
        const plan = pairing ? batchPairs(selected, targets, p) : batchPairs(source ? [source] : [], selected, p);
        if (!plan.edges.length) return message.warning(plan.reason || "没有可建立的连接");
        p.setConnections((current) => [...current, ...plan.edges]);
        message.success("已连接 " + plan.edges.length + " 个节点" + (plan.reason ? "，部分跳过 · " + plan.reason : ""));
    };
    const move = (e: ReactPointerEvent) => {
        if (drag?.pointer === e.pointerId) setDrag({ ...drag, point: client(e) });
    };
    const forward = (ids: string[], e: ReactPointerEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.altKey) setPairing(true);
        else p.startForward(e, ids);
    };
    const left = reverse || (!!drag && !pairing);
    return (
        <div data-canvas-no-zoom onPointerMove={move} onPointerUp={finish} style={{ position: "absolute", top: "50%", left: left ? 0 : "100%", transform: "scale(" + 1 / scale + ")" }}>
            <CanvasBatchConnectionDials
                viewZoom={1}
                viewOffset={{ x: 0, y: 0 }}
                isDark={dark}
                multiImageSelection={left || !shift ? null : { nodeIds: p.ids, dialPosition: { x: 30 * scale - 12, y: 0 } }}
                reverseBatchSelection={left ? { nodeIds: p.ids, dialPosition: { x: 12 - 30 * scale, y: 0 } } : null}
                onStartMultiConnection={forward}
                onStartReverseBatchConnection={(_, e) => begin(e)}
            />
            {!shift && !left && <BoxPlus isDark={dark} zoom={scale} onStart={(e) => forward(p.ids, e)} />}
            {(pairing || drag) &&
                createPortal(
                    <div className="fixed inset-0 z-[9999] cursor-crosshair" style={{ pointerEvents: pairing ? "auto" : "none" }} onPointerDown={pairing ? begin : undefined}>
                        {pairing && <div className="absolute left-1/2 top-6 -translate-x-1/2 rounded-full bg-zinc-900 px-4 py-2 text-sm text-white">框选 {p.ids.length} 个目标 · 按从上至下、从左至右配对 · Esc 取消</div>}
                        {drag && (
                            <svg className="pointer-events-none absolute inset-0 size-full" stroke="#73a4ff" strokeWidth={2}>
                                {pairing ? (
                                    <rect x={Math.min(drag.start.x, drag.point.x)} y={Math.min(drag.start.y, drag.point.y)} width={Math.abs(drag.point.x - drag.start.x)} height={Math.abs(drag.point.y - drag.start.y)} fill="#73a4ff22" />
                                ) : (
                                    <line x1={drag.start.x} y1={drag.start.y} x2={drag.point.x} y2={drag.point.y} />
                                )}
                            </svg>
                        )}
                    </div>,
                    document.body,
                )}
        </div>
    );
}

function BoxPlus({ zoom, isDark, onStart }: { zoom: number; isDark: boolean; onStart: (event: ReactPointerEvent) => void }) {
    const { elementRef, onMouseEnter, onMouseMove, onMouseLeave } = useConnectorMagnet(zoom, () => {});
    const [active, setActive] = useState(false);
    useEffect(() => {
        const frame = requestAnimationFrame(() => setActive(true));
        return () => cancelAnimationFrame(frame);
    }, []);
    return (
        <div
            data-box-select-batch-connect
            className="absolute flex items-center justify-center pointer-events-auto touch-none"
            title="拖动以批量连接 · 按住 Alt 点击后框选目标，按顺序逐一连接"
            style={{ left: 8 * zoom - 12, top: -40 * zoom, width: 80, height: 80, transformOrigin: "top left", transform: "scale(" + zoom + ")" }}
            onMouseEnter={onMouseEnter}
            onMouseMove={onMouseMove}
            onMouseLeave={onMouseLeave}
            onPointerDown={onStart}
        >
            <div className={`catstv-batch-handle-slide ${active ? "is-active" : ""}`}>
                <div
                    ref={elementRef}
                    className="catstv-batch-handle"
                    role="button"
                    aria-label="从框选批量连接下游节点"
                    tabIndex={-1}
                    style={
                        {
                            "--qiaodoumayi-handle-color": isDark ? "rgb(122 122 122)" : "rgb(113 113 122)",
                            "--qiaodoumayi-handle-hover-color": isDark ? "rgb(245 245 245)" : "rgb(24 24 27)",
                            "--qiaodoumayi-handle-bg": isDark ? "transparent" : "rgba(255,255,255,0.94)",
                        } as React.CSSProperties
                    }
                >
                    <Plus size={22} strokeWidth={2} aria-hidden style={{ pointerEvents: "none" }} />
                </div>
            </div>
        </div>
    );
}
