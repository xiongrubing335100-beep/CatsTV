export const LAYER_SPLIT_MAX_REGIONS = 16;
export const LAYER_SPLIT_PROMPT_MAX = 2000;
export type SplitBBox = [number, number, number, number];
export interface SplitRegion {
    refId: string;
    bbox: SplitBBox;
}

export function normalizeBox(
    rect: { left: number; top: number; width: number; height: number },
    imageScreenW: number,
    imageScreenH: number,
): SplitBBox {
    const clamp = (v: number) => Math.min(1000, Math.max(0, Math.round(v)));
    const x1 = clamp((rect.left / imageScreenW) * 1000);
    const y1 = clamp((rect.top / imageScreenH) * 1000);
    const x2 = clamp(((rect.left + rect.width) / imageScreenW) * 1000);
    const y2 = clamp(((rect.top + rect.height) / imageScreenH) * 1000);
    return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
}

/** 屏幕坐标 → 元素本地 CSS 像素（画布 CSS zoom 后 getBoundingClientRect 会放大） */
export function clientPointToLocal(
    clientX: number,
    clientY: number,
    rect: { left: number; top: number; width: number; height: number },
    localW: number,
    localH: number,
): { x: number; y: number } {
    const sx = rect.width > 0 ? localW / rect.width : 1;
    const sy = rect.height > 0 ? localH / rect.height : 1;
    return {
        x: (clientX - rect.left) * sx,
        y: (clientY - rect.top) * sy,
    };
}

export const bboxToRelative = (b: SplitBBox): SplitBBox =>
    b.map((v) => v / 1000) as SplitBBox;

const REF_TOKEN =
    /\[@(image|video|audio|region):([\w]+)(?::([^:\]]*))?(?::(https?:\/\/[^\]]+))?\]|\[@ref:(image|video|audio|region):([\w]+)(?::([^\]]*))?\]/g;

function bboxTag(r: SplitRegion): string {
    return `<bbox>${r.bbox.slice(0, 4).map((v) => Math.round(v)).join(' ')}</bbox>`;
}

export function convertRefTokens(rawPrompt: string, regions: SplitRegion[]): string {
    return rawPrompt
        .replace(REF_TOKEN, (...m) => {
            const type = m[1] ?? m[5];
            const refId = m[2] ?? m[6];
            if (type !== 'region') return '';
            const r = regions.find((x) => x.refId === refId);
            return r && r.bbox.length >= 4 ? bboxTag(r) : '';
        })
        .replace(/ {2,}/g, ' ')
        .trim();
}

export function stripRegionToken(prompt: string, refId: string): string {
    return prompt.replace(new RegExp(`\\[@region:${refId}(?::[^\\]]*)?\\]\\s?`, 'g'), '');
}

export function insertToken(text: string, token: string, caret?: number): string {
    if (caret === undefined) {
        return `${text}${text.length > 0 && !text.endsWith(' ') ? ' ' : ''}${token} `;
    }
    const head = text.slice(0, caret);
    const tail = text.slice(caret);
    const padL = head.length > 0 && !head.endsWith(' ') ? ' ' : '';
    const padR = tail.length > 0 && !tail.startsWith(' ') ? ' ' : '';
    return `${head}${padL}${token}${padR}${tail}`;
}

/** Fal layerize：空 prompt 表示自动拆主要元素；有框选则转成 bbox */
export function buildLayerSplitPrompt(rawPrompt: string, regions: SplitRegion[]): string {
    const converted = convertRefTokens(rawPrompt, regions);
    if (converted) return converted.slice(0, LAYER_SPLIT_PROMPT_MAX);
    if (!regions.length) return '';
    return regions.map(bboxTag).join(' ').slice(0, LAYER_SPLIT_PROMPT_MAX);
}

