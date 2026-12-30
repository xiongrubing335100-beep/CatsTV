import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ArrowUp,
    Brush,
    Eraser,
    Loader2,
    RectangleHorizontal,
    RotateCcw,
    RotateCw,
    X,
} from 'lucide-react';
import { redrawRequest } from '@/lib/canvas/image-edit';
import { NodeToolDock } from '../../../NodeToolDock';
import type { ImageToolProps } from '../../../ImageTools';
import { ImageToolControls, useToolParams } from './ImageToolControls';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';


type EraserMode = 'brush' | 'rectangle' | 'erase';
type Point = { x: number; y: number };
type StrokeOperation = {
    kind: 'stroke';
    action: 'add' | 'subtract';
    points: Point[];
    width: number;
};
type RectangleOperation = {
    kind: 'rectangle';
    action: 'add';
    start: Point;
    end: Point;
};
type MaskOperation = StrokeOperation | RectangleOperation;

const checkerColors = ['#d5d2ca', '#f2efe8'] as const;

function paintStroke(
    ctx: CanvasRenderingContext2D,
    points: Point[],
    width: number,
) {
    if (!points.length) return;
    ctx.beginPath();
    if (points.length === 1) {
        ctx.arc(points[0].x, points[0].y, width / 2, 0, Math.PI * 2);
        ctx.fill();
        return;
    }
    ctx.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index += 1) {
        ctx.lineTo(points[index].x, points[index].y);
    }
    ctx.lineWidth = width;
    ctx.stroke();
}

function renderMask(
    canvas: HTMLCanvasElement,
    operations: MaskOperation[],
) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    operations.forEach((operation) => {
        ctx.globalCompositeOperation =
            operation.action === 'subtract' ? 'destination-out' : 'source-over';
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#fff';
        if (operation.kind === 'stroke') {
            paintStroke(ctx, operation.points, operation.width);
            return;
        }
        const x = Math.min(operation.start.x, operation.end.x);
        const y = Math.min(operation.start.y, operation.end.y);
        const width = Math.abs(operation.end.x - operation.start.x);
        const height = Math.abs(operation.end.y - operation.start.y);
        ctx.fillRect(x, y, width, height);
    });
    ctx.globalCompositeOperation = 'source-over';
}

function maskHasVisiblePixels(mask: HTMLCanvasElement) {
    const probe = document.createElement('canvas');
    probe.width = 48;
    probe.height = 48;
    const probeCtx = probe.getContext('2d', { willReadFrequently: true });
    if (!probeCtx) return false;
    probeCtx.drawImage(mask, 0, 0, probe.width, probe.height);
    const pixels = probeCtx.getImageData(0, 0, probe.width, probe.height).data;
    for (let index = 3; index < pixels.length; index += 4) {
        if (pixels[index] > 4) return true;
    }
    return false;
}

function getCanvasPoint(canvas: HTMLCanvasElement, clientX: number, clientY: number): Point {
    const rect = canvas.getBoundingClientRect();
    return {
        x: ((clientX - rect.left) / Math.max(rect.width, 1)) * canvas.width,
        y: ((clientY - rect.top) / Math.max(rect.height, 1)) * canvas.height,
    };
}

function getCanvasLocalCursor(
    canvas: HTMLCanvasElement,
    clientX: number,
    clientY: number,
    brushWidth: number,
): { x: number; y: number; diameter: number } {
    const rect = canvas.getBoundingClientRect();
    const localWidth = canvas.clientWidth || rect.width;
    const localHeight = canvas.clientHeight || rect.height;
    return {
        x: ((clientX - rect.left) / Math.max(rect.width, 1)) * localWidth,
        y: ((clientY - rect.top) / Math.max(rect.height, 1)) * localHeight,
        diameter: Math.max(6, (brushWidth * localWidth) / Math.max(canvas.width, 1)),
    };
}

export function InputImageEraserToolPanel(props: ImageToolProps & {image:HTMLImageElement;isDark:boolean}) {
    const { image,node,isDark,run,close } = props;
    const params = useToolParams("mask",image.naturalWidth,image.naturalHeight);
    const [eraserBrushWidth, setEraserBrushWidth]=useState(32);
    const [eraserMaskBlob,setEraserMaskBlob]=useState<string|null>(null);
    const [eraseError,setEraseError]=useState("");
    const [isErasing,setErasing]=useState(false);
    const [progress,setProgress]=useState("");
    const submitting=useRef(false);
    const handleEraseUse=async()=>{
        if (submitting.current || !eraserMaskBlob) return;
        if(!params.route) return setEraseError("请先在设置中启用支持图片编辑的模型。");
        submitting.current=true;
        setErasing(true);
        setEraseError("");
        try{
            const request = redrawRequest("移除蒙版内的物体，用周围的背景、纹理、光照和透视自然补全，保留其余区域。",true,params.id,params.route);
            const result=await run(node, request,setProgress,undefined,eraserMaskBlob);
            if(result.length) close();
        }catch(e){ setEraseError(e instanceof Error ? e.message:"擦除失败"); }
        finally{ submitting.current=false;setErasing(false);setProgress(""); }
    };

    const canvasRef = useRef<HTMLCanvasElement>(null);
    const imageSize = useMemo(()=>({width:image.naturalWidth,height:image.naturalHeight}),[image]);
    const [mode, setMode] = useState<EraserMode>('brush');
    const [operations, setOperations] = useState<MaskOperation[]>([]);
    const [redoOperations, setRedoOperations] = useState<MaskOperation[]>([]);
    const [draftOperation, setDraftOperation] = useState<MaskOperation | null>(null);
    const [cursor, setCursor] = useState<{ x: number; y: number; diameter: number } | null>(null);

    const closeWorkspace = useCallback(()=>{ if (!submitting.current) close(); },[close]);

    const renderedOperations = useMemo(
        () => (draftOperation ? [...operations, draftOperation] : operations),
        [draftOperation, operations],
    );

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !image || !imageSize.width || !imageSize.height) return;
        if (canvas.width !== imageSize.width || canvas.height !== imageSize.height) {
            canvas.width = imageSize.width;
            canvas.height = imageSize.height;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

        if (!renderedOperations.length) return;
        const mask = document.createElement('canvas');
        mask.width = canvas.width;
        mask.height = canvas.height;
        renderMask(mask, renderedOperations);

        const checker = document.createElement('canvas');
        checker.width = canvas.width;
        checker.height = canvas.height;
        const checkerCtx = checker.getContext('2d');
        if (!checkerCtx) return;
        const cell = Math.max(5, Math.round(canvas.width / 64));
        const tile = document.createElement('canvas');
        tile.width = cell * 2;
        tile.height = cell * 2;
        const tileCtx = tile.getContext('2d');
        if (!tileCtx) return;
        tileCtx.fillStyle = checkerColors[0];
        tileCtx.fillRect(0, 0, tile.width, tile.height);
        tileCtx.fillStyle = checkerColors[1];
        tileCtx.fillRect(0, 0, cell, cell);
        tileCtx.fillRect(cell, cell, cell, cell);
        const pattern = checkerCtx.createPattern(tile, 'repeat');
        if (!pattern) return;
        checkerCtx.fillStyle = pattern;
        checkerCtx.fillRect(0, 0, checker.width, checker.height);
        checkerCtx.globalCompositeOperation = 'destination-in';
        checkerCtx.drawImage(mask, 0, 0);
        checkerCtx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 0.88;
        ctx.drawImage(checker, 0, 0);
        ctx.globalAlpha = 1;
    }, [imageSize, renderedOperations, image]);

    useEffect(() => {
        if (!image || !imageSize.width || !imageSize.height) return;
        if (!operations.length) {
            setEraserMaskBlob(null);
            return;
        }

        const mask = document.createElement('canvas');
        mask.width = imageSize.width;
        mask.height = imageSize.height;
        renderMask(mask, operations);
        if (!maskHasVisiblePixels(mask)) {
            setEraserMaskBlob(null);
            return;
        }

        // The host mask protects opaque pixels. Only the brushed area is transparent.
        const ctx=mask.getContext("2d")!;
        ctx.globalCompositeOperation="source-out";
        ctx.fillStyle="#fff";
        ctx.fillRect(0,0,mask.width,mask.height);
        setEraserMaskBlob(mask.toDataURL());
    }, [imageSize, operations, setEraserMaskBlob]);

    const commitDraft = useCallback(() => {
        setDraftOperation((draft) => {
            if (!draft) return null;
            const valid =
                draft.kind === 'stroke'
                    ? draft.points.length > 0
                    : Math.abs(draft.end.x - draft.start.x) > 2 &&
                      Math.abs(draft.end.y - draft.start.y) > 2;
            if (valid) {
                setOperations((current) => [...current, draft]);
                setRedoOperations([]);
            }
            return null;
        });
    }, []);

    const handlePointerDown = useCallback(
        (event: React.PointerEvent<HTMLCanvasElement>) => {
            if (event.button !== 0 || !imageSize.width || isErasing) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            const point = getCanvasPoint(event.currentTarget, event.clientX, event.clientY);
            if (mode === 'rectangle') {
                setDraftOperation({ kind: 'rectangle', action: 'add', start: point, end: point });
                return;
            }
            setDraftOperation({
                kind: 'stroke',
                action: mode === 'erase' ? 'subtract' : 'add',
                points: [point],
                width: eraserBrushWidth,
            });
        },
        [eraserBrushWidth, imageSize.width, isErasing, mode],
    );

    const updateCursor = useCallback(
        (event: React.PointerEvent<HTMLCanvasElement>) => {
            if (mode === 'rectangle') {
                setCursor(null);
                return;
            }
            setCursor(
                getCanvasLocalCursor(
                    event.currentTarget,
                    event.clientX,
                    event.clientY,
                    eraserBrushWidth,
                ),
            );
        },
        [eraserBrushWidth, mode],
    );

    const handlePointerMove = useCallback(
        (event: React.PointerEvent<HTMLCanvasElement>) => {
            updateCursor(event);
            event.preventDefault();
            // React 会在事件处理结束后清空 currentTarget；先同步完成坐标换算，
            // 不要在状态更新函数里继续读取 event.currentTarget。
            const point = getCanvasPoint(event.currentTarget, event.clientX, event.clientY);
            setDraftOperation((draft) => {
                if (!draft) return null;
                if (draft.kind === 'rectangle') return { ...draft, end: point };
                const last = draft.points[draft.points.length - 1];
                if (last && Math.hypot(point.x - last.x, point.y - last.y) < 0.8) return draft;
                return { ...draft, points: [...draft.points, point] };
            });
        },
        [updateCursor],
    );

    const handlePointerUp = useCallback(
        (event: React.PointerEvent<HTMLCanvasElement>) => {
            event.preventDefault();
            event.stopPropagation();
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
            }
            commitDraft();
        },
        [commitDraft],
    );

    const undo = useCallback(() => {
        setOperations((current) => {
            if (!current.length) return current;
            const removed = current[current.length - 1];
            setRedoOperations((redo) => [...redo, removed]);
            return current.slice(0, -1);
        });
    }, []);

    const redo = useCallback(() => {
        setRedoOperations((current) => {
            if (!current.length) return current;
            const restored = current[current.length - 1];
            setOperations((items) => [...items, restored]);
            return current.slice(0, -1);
        });
    }, []);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (target?.closest('input, select, textarea')) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                closeWorkspace();
                return;
            }
            if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
            event.preventDefault();
            if (event.shiftKey) redo();
            else undo();
        };
        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [closeWorkspace, redo, undo]);

    const interactiveStop = {
        onClick: (event: React.MouseEvent) => event.stopPropagation(),
        onMouseDown: (event: React.MouseEvent) => event.stopPropagation(),
        onPointerDown: (event: React.PointerEvent) => event.stopPropagation(),
    };

    const overlay = (
        <div
            className="pointer-events-none absolute inset-0 z-[95] overflow-visible"
            data-eraser-tool-panel
            data-qiaodoumayi-eraser-workspace
        >
            <div data-eraser-preview className="pointer-events-auto absolute inset-0 overflow-hidden rounded-2xl bg-zinc-950">
                <canvas
                    ref={canvasRef}
                    className={`block h-full w-full touch-none select-none ${mode === 'rectangle' ? 'cursor-crosshair' : 'cursor-none'}`}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    onPointerLeave={(event) => {
                        setCursor(null);
                        if (draftOperation && !event.currentTarget.hasPointerCapture(event.pointerId)) {
                            commitDraft();
                        }
                    }}
                    onContextMenu={(event) => event.preventDefault()}
                />
                {cursor && mode !== 'rectangle' ? (
                    <span
                        className="pointer-events-none absolute rounded-full border border-white/90 bg-black/10 shadow-[0_0_0_1px_rgba(0,0,0,0.45)]"
                        style={{
                            width: cursor.diameter,
                            height: cursor.diameter,
                            left: cursor.x - cursor.diameter / 2,
                            top: cursor.y - cursor.diameter / 2,
                        }}
                    />
                ) : null}
            </div>

            {/* 功能栏：抬到节点「Image / 分辨率」标签行之上，避免压住标题 */}
            <div
                data-eraser-brush-toolbar
                className={`pointer-events-auto absolute bottom-[calc(100%+40px)] left-1/2 flex h-[58px] -translate-x-1/2 items-center gap-1 rounded-full border p-2 ${
                    isDark
                        ? 'border-white/10 bg-[#1c1c1c] text-zinc-100'
                        : 'border-black/10 bg-white text-zinc-900'
                }`}
                {...interactiveStop}
            >
                <button
                    type="button"
                    aria-label={tUi("退出擦除")}
                    title={tUi("退出擦除 (Esc)")}
                    onClick={closeWorkspace}
                    className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                        isDark
                            ? 'text-zinc-500 hover:bg-white/10 hover:text-zinc-100'
                            : 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900'
                    }`}
                >
                    <X size={18} />
                </button>
                <span className={`mx-1 h-6 w-px ${isDark ? 'bg-white/10' : 'bg-black/10'}`} />
                <div className={`flex items-center gap-1 rounded-full p-1 ${isDark ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                    {([
                        ['brush', '画笔', Brush],
                        ['rectangle', '矩形选区', RectangleHorizontal],
                        ['erase', '擦除蒙版', Eraser],
                    ] as const).map(([value, label, Icon]) => (
                        <button
                            key={value}
                            type="button"
                            aria-label={label}
                            title={label}
                            aria-pressed={mode === value}
                            onClick={() => setMode(value)}
                            className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                                mode === value
                                    ? isDark
                                        ? 'bg-white/20 text-white'
                                        : 'bg-zinc-900 text-white'
                                    : isDark
                                      ? 'text-zinc-400 hover:bg-white/10 hover:text-white'
                                      : 'text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900'
                            }`}
                        >
                            <Icon size={17} />
                        </button>
                    ))}
                </div>
                <span className={`mx-1 h-6 w-px ${isDark ? 'bg-white/10' : 'bg-black/10'}`} />
                <div className="flex h-8 items-center gap-2 px-1">
                    <span className="flex h-6 w-6 rotate-90 items-center justify-center" aria-hidden>
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                            <path
                                d="M4 12 C8 6, 14 20, 20 12"
                                stroke="currentColor"
                                strokeWidth={Math.max(2, Math.min(5, eraserBrushWidth / 12))}
                                strokeLinecap="round"
                            />
                        </svg>
                    </span>
                    <input
                        aria-label={tUi("笔刷大小")}
                        title={tUi("笔刷大小 {0}", eraserBrushWidth)}
                        type="range"
                        min={8}
                        max={120}
                        step={1}
                        value={eraserBrushWidth}
                        onChange={(event) => setEraserBrushWidth(Number(event.target.value))}
                        className="qiaodoumayi-eraser-range h-1.5 w-24 cursor-pointer accent-white"
                    />
                </div>
                <span className={`mx-1 h-6 w-px ${isDark ? 'bg-white/10' : 'bg-black/10'}`} />
                <button
                    type="button"
                    aria-label={tUi("撤销")}
                    title={tUi("撤销 (Ctrl+Z)")}
                    disabled={!operations.length}
                    onClick={undo}
                    className={`flex h-8 w-8 items-center justify-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-25 ${
                        isDark
                            ? 'text-zinc-400 hover:bg-white/10 hover:text-white'
                            : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900'
                    }`}
                >
                    <RotateCcw size={16} />
                </button>
                <button
                    type="button"
                    aria-label={tUi("重做")}
                    title={tUi("重做 (Ctrl+Shift+Z)")}
                    disabled={!redoOperations.length}
                    onClick={redo}
                    className={`flex h-8 w-8 items-center justify-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-25 ${
                        isDark
                            ? 'text-zinc-400 hover:bg-white/10 hover:text-white'
                            : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900'
                    }`}
                >
                    <RotateCw size={16} />
                </button>
            </div>

        </div>
    );
    return <NodeToolDock {...props} toolbar image={image} title="橡皮擦" overlay={overlay} busy={isErasing}>
            <div
                data-eraser-composer
                className={`pointer-events-auto relative flex min-h-[44px] w-max min-w-[var(--mai-node-width)] max-w-[min(720px,calc(100vw-24px))] items-center gap-1.5 rounded-full border px-2.5 py-2 text-zinc-100 shadow-[0_10px_35px_rgba(0,0,0,0.4)] backdrop-blur-xl ${
                    isDark ? 'border-white/10 bg-[#151515]/95' : 'border-zinc-200 bg-white/95 text-zinc-800'
                }`}
                data-model-select-area
                {...interactiveStop}
            >
                <span
                    className={`min-w-24 flex-1 truncate pr-1 text-xs ${
                        isDark ? 'text-zinc-500' : 'text-zinc-400'
                    }`}
                >
                    {progress||tUi("绘制蒙版以擦除")}</span>
                <div className="eraser-toolbar-params flex shrink-0 flex-nowrap items-center gap-1.5 overflow-visible">
                    <ImageToolControls isDark={isDark} label="擦除模型" params={params} disabled={isErasing}/>
                </div>
                <button
                    type="button"
                    aria-label={tUi("开始擦除")}
                    title={!eraserMaskBlob ? tUi("请先绘制擦除区域") : tUi("开始擦除")}
                    disabled={!eraserMaskBlob || isErasing || !imageSize.width}
                    onClick={() => void handleEraseUse()}
                    className={`ml-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:scale-105 disabled:cursor-not-allowed disabled:opacity-35 ${
                        isDark
                            ? 'bg-white text-black hover:bg-zinc-200'
                            : 'bg-zinc-900 text-white hover:bg-black'
                    }`}
                >
                    {isErasing ? <Loader2 size={16} className="animate-spin" /> : <ArrowUp size={17} />}
                </button>
                {eraseError ? (
                    <div className="absolute left-2 right-2 top-[calc(100%+6px)] rounded-lg border border-red-400/20 bg-red-950/90 px-3 py-2 text-xs text-red-200 shadow-xl">
                        {eraseError}
                    </div>
                ) : null}
            </div>
    </NodeToolDock>;
}
