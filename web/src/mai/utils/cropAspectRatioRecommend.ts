/**
 * 裁切区域标准比例推荐：将框选 W×H 对齐到生图模型支持的固定比例（8 倍数），减少拼回偏移。
 */

export interface CropRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface CropRatioRecommendation {
    ratioLabel: string;
    x: number;
    y: number;
    w: number;
    h: number;
    mode: "standard" | "minimal";
    /** 简短说明，用于 UI */
    summary: string;
}

export interface CropRatioRecommendResult {
    nearestRatio: string;
    currentRatioApprox: string;
    standard: CropRatioRecommendation;
    minimal: CropRatioRecommendation;
}

function gcd(a: number, b: number): number {
    let x = Math.abs(a);
    let y = Math.abs(b);
    while (y) {
        const t = y;
        y = x % y;
        x = t;
    }
    return x || 1;
}

export function alignTo8(v: number): number {
    return Math.max(8, Math.ceil(v / 8) * 8);
}

/** 拼回用的完整裁切元数据 */
export interface CropExportMeta {
    sourceWidth: number;
    sourceHeight: number;
    /** 用户框选核心区域（标准比例，与下游生图 ratio 一致） */
    cropX: number;
    cropY: number;
    cropWidth: number;
    cropHeight: number;
    /** 含上下文扩展后的实际导出区域 */
    x0: number;
    y0: number;
    outWidth: number;
    outHeight: number;
    contextPixels: number;
    targetRatio?: string;
}

/** 由核心选区 + 上下文计算导出矩形，并可选对齐到标准比例 */
export function buildCropExportMeta(params: {
    x: number;
    y: number;
    w: number;
    h: number;
    contextPixels: number;
    sourceWidth: number;
    sourceHeight: number;
    targetRatio?: string;
    /** 应用裁剪时是否强制对齐标准比例（默认 true） */
    snapToRatio?: boolean;
}): CropExportMeta {
    const { x, y, w, h, contextPixels, sourceWidth, sourceHeight, targetRatio, snapToRatio = true } = params;

    let cropX = Math.round(x);
    let cropY = Math.round(y);
    let cropWidth = alignTo8(w);
    let cropHeight = alignTo8(h);

    if (snapToRatio && targetRatio && targetRatio !== "Auto" && sourceWidth > 0 && sourceHeight > 0) {
        const snapped = computeCropRatioRecommendations(cropX, cropY, cropWidth, cropHeight, targetRatio, sourceWidth, sourceHeight);
        if (snapped) {
            cropX = snapped.standard.x;
            cropY = snapped.standard.y;
            cropWidth = snapped.standard.w;
            cropHeight = snapped.standard.h;
        }
    }

    const ctxPad = Math.max(0, Math.round(contextPixels));
    const x0 = Math.round(Math.max(0, cropX - ctxPad));
    const y0 = Math.round(Math.max(0, cropY - ctxPad));
    const x1 = Math.round(Math.min(sourceWidth, cropX + cropWidth + ctxPad));
    const y1 = Math.round(Math.min(sourceHeight, cropY + cropHeight + ctxPad));
    const outWidth = Math.max(1, x1 - x0);
    const outHeight = Math.max(1, y1 - y0);

    return {
        sourceWidth,
        sourceHeight,
        cropX,
        cropY,
        cropWidth,
        cropHeight,
        x0,
        y0,
        outWidth,
        outHeight,
        contextPixels: ctxPad,
        targetRatio,
    };
}

export function parseRatioLabel(ratio: string): { rw: number; rh: number } | null {
    const parts = String(ratio).trim().split(":");
    if (parts.length !== 2) return null;
    const rw = parseInt(parts[0], 10);
    const rh = parseInt(parts[1], 10);
    if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw <= 0 || rh <= 0) return null;
    return { rw, rh };
}

function ratioNumeric(rw: number, rh: number): number {
    return rw / rh;
}

/** 该比例下 W、H 均为 8 倍数且严格等于 rw:rh 的最小单元尺寸 */
export function baseSizeForRatio(rw: number, rh: number): { bw: number; bh: number } {
    const g = gcd(rw, rh);
    return { bw: (8 * rw) / g, bh: (8 * rh) / g };
}

export function findNearestRatioLabel(w: number, h: number, allowedRatios: string[], preferred?: string): string {
    if (preferred && preferred !== "Auto" && allowedRatios.includes(preferred)) {
        return preferred;
    }
    const current = w / Math.max(1, h);
    let best = allowedRatios.find((r) => r !== "Auto") || "1:1";
    let bestDiff = Infinity;
    for (const label of allowedRatios) {
        if (label === "Auto") continue;
        const p = parseRatioLabel(label);
        if (!p) continue;
        const diff = Math.abs(Math.log(current) - Math.log(ratioNumeric(p.rw, p.rh)));
        if (diff < bestDiff) {
            bestDiff = diff;
            best = label;
        }
    }
    return best;
}

function centerRect(cx: number, cy: number, nw: number, nh: number, sourceW: number, sourceH: number): CropRect {
    let nx = Math.round(cx - nw / 2);
    let ny = Math.round(cy - nh / 2);
    if (sourceW > 0) nx = Math.max(0, Math.min(nx, Math.max(0, sourceW - nw)));
    if (sourceH > 0) ny = Math.max(0, Math.min(ny, Math.max(0, sourceH - nh)));
    return { x: nx, y: ny, w: nw, h: nh };
}

function scaleCropToExactRatio(x: number, y: number, w: number, h: number, rw: number, rh: number, sourceW: number, sourceH: number, mode: "standard" | "minimal"): CropRect {
    const { bw, bh } = baseSizeForRatio(rw, rh);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const w0 = alignTo8(w);
    const h0 = alignTo8(h);

    const baseScale = Math.max(1, Math.round(Math.sqrt((w0 * h0) / (bw * bh))));
    let scaleLo = Math.max(1, baseScale - 4);
    let scaleHi = baseScale + 6;

    if (mode === "standard") {
        let scale = Math.max(Math.ceil(w0 / bw), Math.ceil(h0 / bh), 1);
        let nw = bw * scale;
        let nh = bh * scale;
        return centerRect(cx, cy, nw, nh, sourceW, sourceH);
    }

    let best: CropRect | null = null;
    let bestCost = Infinity;
    for (let scale = scaleLo; scale <= scaleHi; scale++) {
        const nw = bw * scale;
        const nh = bh * scale;
        const cost = Math.abs(nw - w0) + Math.abs(nh - h0);
        if (cost < bestCost) {
            bestCost = cost;
            best = centerRect(cx, cy, nw, nh, sourceW, sourceH);
        }
    }
    return best ?? centerRect(cx, cy, bw, bh, sourceW, sourceH);
}

export function computeCropRatioRecommendations(x: number, y: number, w: number, h: number, ratioLabel: string, sourceW: number, sourceH: number): CropRatioRecommendResult | null {
    const parsed = parseRatioLabel(ratioLabel);
    if (!parsed) return null;
    const { rw, rh } = parsed;

    const standardRect = scaleCropToExactRatio(x, y, w, h, rw, rh, sourceW, sourceH, "standard");
    const minimalRect = scaleCropToExactRatio(x, y, w, h, rw, rh, sourceW, sourceH, "minimal");

    const approx = (w / Math.max(1, h)).toFixed(2);

    return {
        nearestRatio: ratioLabel,
        currentRatioApprox: approx,
        standard: {
            ratioLabel,
            ...standardRect,
            mode: "standard",
            summary: `标准 ${ratioLabel}：${standardRect.w}×${standardRect.h}（严格比例 + 8 倍数）`,
        },
        minimal: {
            ratioLabel,
            ...minimalRect,
            mode: "minimal",
            summary: `微调 ${ratioLabel}：${minimalRect.w}×${minimalRect.h}（尽量贴近原框）`,
        },
    };
}

export function getLocalCropRecommendation(x: number, y: number, w: number, h: number, allowedRatios: string[], sourceW: number, sourceH: number, preferredRatio?: string): CropRatioRecommendResult | null {
    const finite = [x, y, w, h, sourceW, sourceH].every((n) => Number.isFinite(n) && n >= 0);
    if (!finite || w < 8 || h < 8) return null;

    const nearest = findNearestRatioLabel(w, h, allowedRatios, preferredRatio);
    return computeCropRatioRecommendations(x, y, w, h, nearest, sourceW, sourceH);
}
