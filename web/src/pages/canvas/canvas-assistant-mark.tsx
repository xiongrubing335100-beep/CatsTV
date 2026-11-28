import { useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
import { canvasNodeMentionToken } from "@/lib/canvas/canvas-resource-references";

type Point = { x: number; y: number };
type NodeTarget = { id: string; x: number; y: number };
type MarkKind = "point" | "area" | "arrow";
export type CanvasAssistantMark = { kind: MarkKind; position: Point; nodes: NodeTarget[]; extent?: Point };
const MARK_NAMES = { point: "点选", area: "圈选", arrow: "箭头" };
const MARK_SEPARATOR = "\n\n画布标记 · ";

export function appendCanvasAssistantMark(text: string, mark: CanvasAssistantMark) {
    const { position, nodes, kind, extent } = mark;
    const area = extent ? `，范围约 ${extent.x} × ${extent.y}` : "";
    const target = nodes.map(node => `${canvasNodeMentionToken(node.id)}（从左上角向右 ${node.x}%，向下 ${node.y}%）`).join("、");
    return `${text.trim()}${MARK_SEPARATOR}${MARK_NAMES[kind]}，画布坐标 (${position.x}, ${position.y})${area}${target ? `，关联 ${target}` : ""}`;
}

export function extractCanvasAssistantMark(text: string) {
    const offset = text.lastIndexOf(MARK_SEPARATOR);
    if (offset < 0 || !/^(点选|圈选|箭头)，画布坐标 \(-?\d+, -?\d+\)[^\n]*$/.test(text.slice(offset + MARK_SEPARATOR.length))) {
        return { text, hasMark: false };
    }
    return { text: text.slice(0, offset), hasMark: true };
}

function markFromStroke(viewport: HTMLElement, points: Point[]): CanvasAssistantMark {
    const first = points[0], last = points[points.length - 1];
    const xs = points.map(point => point.x), ys = points.map(point => point.y);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    const spread = Math.hypot(right - left, bottom - top);
    const kind: MarkKind = spread < 10 ? "point" : Math.hypot(last.x - first.x, last.y - first.y) < spread * .48 ? "area" : "arrow";
    const aim = kind === "area" ? { x: (left + right) / 2, y: (top + bottom) / 2 } : last;
    const viewportRect = viewport.getBoundingClientRect();
    const style = getComputedStyle(viewport);
    const scale = parseFloat(style.getPropertyValue("--canvas-live-scale")) || 1;
    const world = (point: Point) => ({
        x: Math.round((point.x - (parseFloat(style.getPropertyValue("--canvas-live-x")) || 0)) / scale),
        y: Math.round((point.y - (parseFloat(style.getPropertyValue("--canvas-live-y")) || 0)) / scale),
    });
    const client = { x: viewportRect.left + aim.x, y: viewportRect.top + aim.y };
    const hit = document.elementsFromPoint(client.x, client.y).map(item => item.closest<HTMLElement>("[data-node-id]"))
        .find(item => item && viewport.contains(item));
    const candidates = kind === "area" ? Array.from(viewport.querySelectorAll<HTMLElement>("[data-node-id]"))
        .filter(node => {
            const rect = node.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && left + viewportRect.left <= rect.right && right + viewportRect.left >= rect.left
                && top + viewportRect.top <= rect.bottom && bottom + viewportRect.top >= rect.top;
        }) : hit ? [hit] : [];
    const nodes = [...new Map(candidates.filter(node => node.dataset.nodeId).map(node => [node.dataset.nodeId, node])).values()].slice(0, 12).map(node => {
        const rect = node.getBoundingClientRect();
        const percent = (offset: number, size: number) => Math.round(Math.max(0, Math.min(1, offset / size)) * 100);
        return { id: node.dataset.nodeId!, x: percent(client.x - rect.left, rect.width), y: percent(client.y - rect.top, rect.height) };
    });
    return { kind, position: world(aim), nodes, extent: kind === "area" ? { x: Math.round((right - left) / scale), y: Math.round((bottom - top) / scale) } : undefined };
}

type Props = {
    viewport: HTMLElement;
    value: string;
    onChange: (value: string) => void;
    onDone: (mark: CanvasAssistantMark) => void;
    onClose: () => void;
};

export function CanvasAssistantMarkOverlay({ viewport, value, onChange, onDone, onClose }: Props) {
    const stroke = useRef<Point[]>([]);
    const activePointer = useRef<number | null>(null);
    const [points, setPoints] = useState<Point[]>([]);
    const [mark, setMark] = useState<CanvasAssistantMark | null>(null);
    const last = points[points.length - 1];
    const path = points.map(({ x, y }) => `${x},${y}`).join(" ");
    const localPoint = (event: PointerEvent<HTMLElement>) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    };
    const move = (event: PointerEvent<HTMLElement>) => {
        if (activePointer.current !== event.pointerId || stroke.current.length >= 500) return;
        const point = localPoint(event), previous = stroke.current.at(-1)!;
        if (Math.hypot(point.x - previous.x, point.y - previous.y) < 3) return;
        stroke.current.push(point);
        setPoints([...stroke.current]);
    };
    const complete = () => { if (mark) onDone(mark); };
    return createPortal(<div className="canvas-assistant-mark-layer" data-canvas-no-zoom data-canvas-wheel-scroll
        onPointerDown={event => {
            event.stopPropagation();
            if (event.button !== 0 || event.target instanceof Element && event.target.closest("[data-mark-note]")) return;
            activePointer.current = event.pointerId;
            event.currentTarget.setPointerCapture(event.pointerId);
            stroke.current = [localPoint(event)];
            setPoints([...stroke.current]);
            setMark(null);
        }}
        onPointerMove={move}
        onPointerUp={event => {
            if (activePointer.current !== event.pointerId) return;
            activePointer.current = null;
            const next = [...stroke.current, localPoint(event)];
            setPoints(next);
            setMark(markFromStroke(viewport, next));
        }}
        onPointerCancel={() => { activePointer.current = null; setPoints([]); setMark(null); }}
        onDoubleClick={event => event.stopPropagation()}
        onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
        onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
        <svg className="canvas-assistant-mark-ink" width="100%" height="100%" aria-hidden="true">
            {last && (!mark || mark.kind !== "point") ? <polyline points={path} /> : null}
            {last && mark ? <circle cx={last.x} cy={last.y} r={mark.kind === "point" ? 7 : 4} /> : null}
            {last && mark?.kind === "arrow" ? (() => {
                const previous = points.slice(0, -1).findLast(point => Math.hypot(last.x - point.x, last.y - point.y) > 9) || points[0];
                const angle = Math.atan2(last.y - previous.y, last.x - previous.x);
                return <path d="M -10 -5 L 0 0 L -10 5" transform={`translate(${last.x} ${last.y}) rotate(${angle * 180 / Math.PI})`} />;
            })() : null}
        </svg>
        {mark && last ? <div data-mark-note className="canvas-assistant-mark-note" style={{
            left: Math.min(Math.max(12, last.x + 12), Math.max(12, viewport.clientWidth - 280)),
            top: Math.min(Math.max(12, last.y + 12), Math.max(12, viewport.clientHeight - 128)),
        }}>
            <textarea autoFocus aria-label="描述标记处" placeholder="这里要改什么？" value={value} onChange={event => onChange(event.target.value)}
                onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); complete(); } }} />
            <button type="button" title="完成标记" aria-label="完成标记" onClick={complete}><Check size={16} /></button>
            <button type="button" title="取消标记" aria-label="取消标记" onClick={onClose}><X size={16} /></button>
        </div> : null}
    </div>, viewport);
}
