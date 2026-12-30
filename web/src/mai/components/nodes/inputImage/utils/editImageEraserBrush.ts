/** 妙绘 v140：羽化从画笔外侧向外扩，外圈直径 = 画笔 + 两侧羽化 */
export function editImageBrushFeatherOuterSize(brushSize: number, feather: number): number {
    const brush = Math.max(2, Number(brushSize) || 0);
    const featherValue = Math.max(0, Number(feather) || 0);
    if (featherValue <= 0) return brush;
    return brush + featherValue * 2;
}

/** 橡皮大小/羽化与图层像素对齐，避免大图上羽化几乎看不见 */
export function scaleEditImageEraserBrushToLayer(
    brushSize: number,
    feather: number,
    layerScale: number,
): { width: number; feather: number } {
    const scale = Math.max(0.0001, Number(layerScale) || 1);
    return {
        width: Math.max(0.5, Number(brushSize) * scale),
        feather: Math.max(0, Number(feather) * scale),
    };
}

/** 笔触间距：略小于半径，透明度不会被过密叠点立刻叠满 */
export function editImageEraserStrokeSpacing(brushWidth: number): number {
    const radius = Math.max(0.5, Number(brushWidth) / 2);
    return Math.max(2, Math.min(radius * 1.15, 74));
}

function clamp01(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.min(1, Math.max(0, value));
}

type EraserStamp = HTMLCanvasElement & { _drawSize?: number };

const eraserStampCache = new Map<string, EraserStamp>();

/** 硬核 + 外侧羽化的橡皮图章，透明度作用在整颗笔刷上 */
export function getEditImageEraserStamp(
    radius: number,
    feather: number,
    opacity: number,
): { canvas: HTMLCanvasElement; drawSize: number } {
    const safeRadius = Math.max(0.5, Number(radius) || 0.5);
    const safeFeather = Math.max(0, Number(feather) || 0);
    const safeOpacity = Math.min(1, Math.max(0.05, Number(opacity) || 1));
    const key = `out:${Math.round(safeRadius)}:${Math.round(safeFeather)}:${Math.round(safeOpacity * 20)}`;
    const cached = eraserStampCache.get(key);
    if (cached) {
        return { canvas: cached, drawSize: cached._drawSize || cached.width };
    }

    const totalRadius = safeRadius + safeFeather;
    const desiredSize = Math.max(2, Math.ceil(totalRadius * 2));
    const renderSize = Math.min(desiredSize, 512);
    const renderScale = renderSize / desiredSize;
    const drawRadius = safeRadius * renderScale;
    const drawTotalRadius = totalRadius * renderScale;
    const stamp = document.createElement('canvas') as EraserStamp;
    stamp.width = renderSize;
    stamp.height = renderSize;
    stamp._drawSize = desiredSize;
    const sctx = stamp.getContext('2d');
    if (!sctx) return { canvas: stamp, drawSize: desiredSize };

    const cx = renderSize / 2;
    const cy = renderSize / 2;
    if (safeFeather > 0.25) {
        const hardStop = clamp01(drawRadius / Math.max(1, drawTotalRadius));
        const gradient = sctx.createRadialGradient(cx, cy, 0, cx, cy, drawTotalRadius);
        gradient.addColorStop(0, `rgba(0,0,0,${safeOpacity})`);
        gradient.addColorStop(Math.min(0.995, hardStop), `rgba(0,0,0,${safeOpacity})`);
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        sctx.fillStyle = gradient;
        sctx.beginPath();
        sctx.arc(cx, cy, drawTotalRadius, 0, Math.PI * 2);
        sctx.fill();
    } else {
        sctx.globalAlpha = safeOpacity;
        sctx.fillStyle = '#000000';
        sctx.beginPath();
        sctx.arc(cx, cy, drawRadius, 0, Math.PI * 2);
        sctx.fill();
    }

    eraserStampCache.set(key, stamp);
    if (eraserStampCache.size > 24) {
        const firstKey = eraserStampCache.keys().next().value;
        if (firstKey) eraserStampCache.delete(firstKey);
    }
    return { canvas: stamp, drawSize: desiredSize };
}

export function paintEditImageEraserDot(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    feather: number,
    opacity: number,
) {
    const { canvas, drawSize } = getEditImageEraserStamp(radius, feather, opacity);
    ctx.drawImage(canvas, x - drawSize / 2, y - drawSize / 2, drawSize, drawSize);
}
