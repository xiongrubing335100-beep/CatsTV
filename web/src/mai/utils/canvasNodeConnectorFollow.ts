/** 节点「+」邻近跟随：屏幕范围命中，再换算内层位移。 */

export type ConnectorHitRect = {
    left: number;
    top: number;
    width: number;
    height: number;
    zoom: number;
};

export type ProximityRange = number | { left?: number; right?: number; top?: number; bottom?: number };

export interface Range4 {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

/** 1:1 对应 qiaodomayi NAe：外侧 40 / 内侧 24 / 上下 40 */
export const HANDLE_PROXIMITY: Record<'left' | 'right', Range4> = {
    right: { left: 24, right: 40, top: 40, bottom: 40 },
    left: { left: 40, right: 24, top: 40, bottom: 40 },
};

export const FOLLOW_SPRING = 'transform 0.25s cubic-bezier(0.34, 1.8, 0.64, 1)';
export const RETURN_SPRING = 'transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1)';
export const HARD_FOLLOW_AFTER_MS = 250;

/** 缩到这档以下，「+」按屏幕像素定尺寸（热区 56px、按钮 32px），不再随画布变小。 */
export const CANVAS_CONNECTOR_SCREEN_LOCK_ZOOM = 0.7;

/** 端口不能沿用标题的 5 倍封顶：15% 等远景仍保留 40px 命中区。 */
export function getCanvasConnectorScale(zoom: number): number {
    return Number.isFinite(zoom) && zoom > 0 ? Math.max(1, 1 / zoom) : 1;
}

export function normalizeRange(size: ProximityRange = 8, fallback = 8): Range4 {
    if (typeof size === 'number') return { left: size, right: size, top: size, bottom: size };
    return {
        left: size.left ?? fallback,
        right: size.right ?? fallback,
        top: size.top ?? fallback,
        bottom: size.bottom ?? fallback,
    };
}

export function readConnectorHitRect(el: HTMLElement, zoom: number): ConnectorHitRect {
    const r = el.getBoundingClientRect();
    // 包含远景端口自身的反向缩放，也适配 React view 尚未提交的实时视口。
    const effectiveZoom = el.offsetWidth > 0 ? r.width / el.offsetWidth : zoom;
    return { left: r.left, top: r.top, width: r.width, height: r.height, zoom: effectiveZoom };
}

export function toFlowOffset(
    clientX: number,
    clientY: number,
    center: { x: number; y: number },
    zoom: number,
): { x: number; y: number } {
    const z = zoom > 0 ? zoom : 1;
    return { x: (clientX - center.x) / z, y: (clientY - center.y) / z };
}

export function isOutOfFollowRange(offset: { x: number; y: number }, range: Range4): boolean {
    return (
        offset.x < -range.left ||
        offset.x > range.right ||
        offset.y < -range.top ||
        offset.y > range.bottom
    );
}

export function connectorFollowOffsetFromClient(
    clientX: number,
    clientY: number,
    rect: ConnectorHitRect,
    range: ProximityRange = HANDLE_PROXIMITY.right,
): { x: number; y: number } | null {
    const z = rect.zoom > 0 ? rect.zoom : 1;
    const screenOffset = toFlowOffset(
        clientX,
        clientY,
        { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        1,
    );
    return isOutOfFollowRange(screenOffset, normalizeRange(range))
        ? null : { x: screenOffset.x / z, y: screenOffset.y / z };
}

/** 吸附位移写在内层 translate3d，不进 CSS 变量，才能走合成层。 */
export function writeConnectorMagnetTransform(
    el: HTMLElement | null | undefined,
    x: number,
    y: number,
    transition?: string,
): void {
    if (!el) return;
    if (transition !== undefined) {
        el.style.transition = transition;
    }
    // 归位后释放 3D 合成层；带回弹过渡也可直接插值到 CSS 的 transform: none。
    if (x === 0 && y === 0) {
        el.style.transform = '';
        return;
    }
    el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}
