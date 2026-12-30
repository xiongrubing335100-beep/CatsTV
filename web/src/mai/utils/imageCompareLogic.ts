/** 图片对比节点：分割位置与输入侧解析（纯函数，供组件与测试共用） */

export const COMPARE_POS_STEP = 0.1;
export const COMPARE_DEFAULT_POS = 50;

export function clampComparePos(n: number): number {
    if (!Number.isFinite(n)) return COMPARE_DEFAULT_POS;
    return Math.min(100, Math.max(0, n));
}

export function quantizeComparePos(n: number): number {
    return Math.round(clampComparePos(n) * 10) / 10;
}

export function readComparePos(settings?: { comparePos?: unknown } | null): number {
    const stored = settings?.comparePos;
    return typeof stored === 'number' ? clampComparePos(stored) : COMPARE_DEFAULT_POS;
}

/** 指针相对容器宽度 → 量化后的 0–100；无变化或容器折叠时返回 null */
export function comparePosFromClientX(
    clientX: number,
    rect: { left: number; width: number },
    currentPos: number,
): number | null {
    if (rect.width <= 0) return null;
    const x = Math.min(rect.width, Math.max(0, clientX - rect.left));
    const next = quantizeComparePos((x / rect.width) * 100);
    return Math.abs(next - currentPos) < COMPARE_POS_STEP ? null : next;
}

export function nudgeComparePos(base: number, delta: number): number {
    return quantizeComparePos(base + delta);
}

export function resolveCompareInputs(
    images: string[],
    swapped: boolean,
): { left?: string; right?: string; hasSecond: boolean; extraCount: number } {
    const first = images[0];
    const second = images[1];
    const hasSecond = Boolean(second);
    const extraCount = Math.max(0, images.length - 2);
    const left = swapped && hasSecond ? second : first;
    const right = hasSecond ? (swapped ? first : second) : first;
    return { left, right, hasSecond, extraCount };
}

/** 入边还在但解析 URL 暂时为空（OSS 换链 / blob 回收）时，不要当成「没连上」 */
export function countCompareIncoming(
    connections: ReadonlyArray<{ to?: string; inputType?: string | null }>,
    nodeId: string,
): number {
    return connections.filter(
        (connection) =>
            connection.to === nodeId &&
            (!connection.inputType || connection.inputType === 'default'),
    ).length;
}

export function shouldShowCompareEmptyPlaceholder(
    leftUrl: string | undefined,
    incomingCount: number,
): boolean {
    return incomingCount <= 0 && !String(leftUrl || '').trim();
}

export function shouldHoldCompareDisplay(
    leftUrl: string | undefined,
    incomingCount: number,
): boolean {
    return incomingCount > 0 && !String(leftUrl || '').trim();
}

export const COMPARE_MODES = ['slider', 'sideBySide', 'overlay', 'tap'] as const;
export type CompareMode = (typeof COMPARE_MODES)[number];

export function readCompareMode(settings?: { compareMode?: unknown } | null): CompareMode {
    const stored = settings?.compareMode;
    if (stored === 'difference') return 'tap';
    return COMPARE_MODES.includes(stored as CompareMode) ? (stored as CompareMode) : 'slider';
}

export function compareModeUsesSlider(mode: CompareMode): boolean {
    return mode === 'slider' || mode === 'overlay';
}

/** 把给定宽高比的舞台 contain 进容器，保证两图落在同一坐标盒 */
export function fitCompareStage(
    containerW: number,
    containerH: number,
    ratio: number,
): { width: number; height: number } {
    if (!(containerW > 0 && containerH > 0 && ratio > 0 && Number.isFinite(ratio))) {
        return { width: Math.max(0, containerW), height: Math.max(0, containerH) };
    }
    if (containerW / containerH > ratio) {
        return { width: containerH * ratio, height: containerH };
    }
    return { width: containerW, height: containerW / ratio };
}

/** 并排：两图各按自身宽高比、同一高度完整显示 */
export function fitSideBySideStage(
    containerW: number,
    containerH: number,
    ratio1: number,
    ratio2: number,
): { width: number; height: number; leftWidth: number; rightWidth: number } {
    const a = ratio1 > 0 && Number.isFinite(ratio1) ? ratio1 : 1;
    const b = ratio2 > 0 && Number.isFinite(ratio2) ? ratio2 : a;
    const fitted = fitCompareStage(containerW, containerH, a + b);
    return {
        width: fitted.width,
        height: fitted.height,
        leftWidth: fitted.height * a,
        rightWidth: fitted.height * b,
    };
}
