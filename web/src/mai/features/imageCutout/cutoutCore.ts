export type CutoutParamKey = 'defringePasses' | 'erodeRadius' | 'alphaCutoff' | 'alphaSolid';

export type CutoutSettings = {
    enabled: boolean;
    defringePasses: number;
    erodeRadius: number;
    alphaCutoff: number;
    alphaSolid: number;
};

export type CutoutPresetKey = 'general' | 'portrait' | 'product' | 'cartoon' | 'text';

export const CUTOUT_DEFAULTS: CutoutSettings = Object.freeze({
    enabled: true,
    defringePasses: 3,
    erodeRadius: 1,
    alphaCutoff: 12,
    alphaSolid: 250,
});

export const CUTOUT_PARAM_KEYS = Object.freeze([
    'defringePasses',
    'erodeRadius',
    'alphaCutoff',
    'alphaSolid',
] as const satisfies readonly CutoutParamKey[]);

export const CUTOUT_RANGES = Object.freeze({
    defringePasses: Object.freeze({ min: 0, max: 8, step: 1 }),
    erodeRadius: Object.freeze({ min: 0, max: 4, step: 1 }),
    alphaCutoff: Object.freeze({ min: 0, max: 60, step: 2 }),
    alphaSolid: Object.freeze({ min: 180, max: 255, step: 5 }),
});

export const CUTOUT_PRESETS = Object.freeze([
    Object.freeze({
        key: 'general',
        label: '通用',
        shortLabel: '通用',
        hint: '均衡参数，适合大多数图片',
        params: Object.freeze({ defringePasses: 3, erodeRadius: 1, alphaCutoff: 12, alphaSolid: 250 }),
    }),
    Object.freeze({
        key: 'portrait',
        label: '人像毛发',
        shortLabel: '人像',
        hint: '不收边保碎发，加强去色边洗掉发丝间的白色',
        params: Object.freeze({ defringePasses: 4, erodeRadius: 0, alphaCutoff: 6, alphaSolid: 245 }),
    }),
    Object.freeze({
        key: 'product',
        label: '商品硬边',
        shortLabel: '商品',
        hint: '收边和杂边清除都加强，轮廓干净利落',
        params: Object.freeze({ defringePasses: 3, erodeRadius: 2, alphaCutoff: 24, alphaSolid: 250 }),
    }),
    Object.freeze({
        key: 'cartoon',
        label: '卡通插画',
        shortLabel: '卡通',
        hint: '大色块经得起强去色边，边缘颜色更纯净',
        params: Object.freeze({ defringePasses: 5, erodeRadius: 1, alphaCutoff: 20, alphaSolid: 250 }),
    }),
    Object.freeze({
        key: 'text',
        label: '文字细线',
        shortLabel: '文字',
        hint: '最轻处理，细线条不会被收边吃掉',
        params: Object.freeze({ defringePasses: 1, erodeRadius: 0, alphaCutoff: 4, alphaSolid: 240 }),
    }),
] as const);

export const CUTOUT_PRESET_LABELS: readonly string[] = CUTOUT_PRESETS.map((preset) => preset.shortLabel);

export const CUTOUT_STORAGE_KEY = 'canvas_image_cutout_settings';

export function clampParam(value: unknown, key: CutoutParamKey): number {
    const range = CUTOUT_RANGES[key];
    const n = Number(value);
    if (!range || !Number.isFinite(n)) return CUTOUT_DEFAULTS[key];
    return Math.min(range.max, Math.max(range.min, Math.round(n)));
}

export function applyPreset(current: CutoutSettings, presetKey: string): CutoutSettings {
    const preset = CUTOUT_PRESETS.find((item) => item.key === presetKey || item.shortLabel === presetKey || item.label === presetKey);
    if (!preset) return { ...current };
    return { ...current, enabled: true, ...preset.params };
}

export function matchPreset(settings: CutoutSettings | null | undefined): CutoutPresetKey | null {
    if (!settings?.enabled) return null;
    const hit = CUTOUT_PRESETS.find((preset) => CUTOUT_PARAM_KEYS.every((key) => settings[key] === preset.params[key]));
    return hit ? hit.key : null;
}

export function presetHint(settings: CutoutSettings): string {
    const key = matchPreset(settings);
    const preset = CUTOUT_PRESETS.find((item) => item.key === key);
    return preset ? preset.hint : '自定义参数';
}

export function loadSettings(raw: unknown): CutoutSettings {
    const out: CutoutSettings = { ...CUTOUT_DEFAULTS };
    try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw || 'null') : raw;
        if (parsed && typeof parsed === 'object') {
            const rec = parsed as Record<string, unknown>;
            if (typeof rec.enabled === 'boolean') out.enabled = rec.enabled;
            for (const key of CUTOUT_PARAM_KEYS) {
                if (key in rec) out[key] = clampParam(rec[key], key);
            }
        }
    } catch {
        /* 回落默认 */
    }
    return out;
}

export function resetSettings(): CutoutSettings {
    return { ...CUTOUT_DEFAULTS };
}

export function getCutoutWorkerConfig(settings?: CutoutSettings): {
    edgeRefine: Omit<CutoutSettings, 'enabled'> | false;
} {
    const next = settings || CUTOUT_DEFAULTS;
    const params = {
        defringePasses: next.defringePasses,
        erodeRadius: next.erodeRadius,
        alphaCutoff: next.alphaCutoff,
        alphaSolid: next.alphaSolid,
    };
    return { edgeRefine: next.enabled ? params : false };
}

export function formatProgress(key: string, current: number, total: number): string {
    const pct = total > 0 ? Math.round((current / total) * 100) : 0;
    if (String(key).includes('fetch')) return `加载模型: ${pct}%`;
    if (key === 'compute:inference') return `AI推理: ${pct}%`;
    if (key === 'compute:decode') return `解码: ${pct}%`;
    if (key === 'compute:refine') return '优化边缘...';
    if (key === 'compute:mask') return `生成蒙版: ${pct}%`;
    if (key === 'compute:encode') return `导出结果: ${pct}%`;
    return `${key}: ${pct}%`;
}

const CUTOUT_SOURCE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/octet-stream']);

/** 桌面端下载回来的图片常常没有 MIME。抠图引擎只认 png/jpeg/webp，空类型会报 Invalid format。 */
export function imageMimeFromBytes(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (
        bytes.length >= 12 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) return 'image/webp';
    return null;
}

export async function ensureCutoutSourceBlob(blob: Blob): Promise<Blob> {
    const declared = (blob.type || '').split(';')[0].trim().toLowerCase();
    if (CUTOUT_SOURCE_TYPES.has(declared)) return blob;
    const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    return new Blob([blob], { type: imageMimeFromBytes(head) || 'application/octet-stream' });
}

export function progressPercent(stage: 'prepare' | 'fetch' | 'decode' | 'inference' | 'refine' | 'save', pct = 0): number {
    const clamped = Math.max(0, Math.min(100, pct));
    if (stage === 'prepare') return 4;
    if (stage === 'fetch') return 8 + Math.round(clamped * 0.22);
    if (stage === 'decode') return 32 + Math.round(clamped * 0.08);
    if (stage === 'inference') return 42 + Math.round(clamped * 0.38);
    if (stage === 'refine') return 86;
    return 94;
}

export function defringe(
    data: Uint8ClampedArray | Uint8Array,
    w: number,
    h: number,
    passes: number,
    alphaSolid: number,
): number {
    const n = w * h;
    const solid = new Uint8Array(n);
    for (let i = 0; i < n; i++) solid[i] = data[i * 4 + 3] >= alphaSolid ? 1 : 0;

    let executed = 0;
    for (let p = 0; p < passes; p++) {
        const changed: number[] = [];
        for (let i = 0; i < n; i++) {
            if (data[i * 4 + 3] === 0 || solid[i]) continue;
            const x = i % w;
            let sr = 0;
            let sg = 0;
            let sb = 0;
            let sa = 0;
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    if ((dx === 0 && dy === 0) || x + dx < 0 || x + dx >= w) continue;
                    const q = i + dy * w + dx;
                    if (q < 0 || q >= n || !solid[q]) continue;
                    const a = data[q * 4 + 3];
                    sr += data[q * 4] * a;
                    sg += data[q * 4 + 1] * a;
                    sb += data[q * 4 + 2] * a;
                    sa += a;
                }
            }
            if (sa > 0) {
                data[i * 4] = sr / sa;
                data[i * 4 + 1] = sg / sa;
                data[i * 4 + 2] = sb / sa;
                changed.push(i);
            }
        }
        if (!changed.length) break;
        for (const i of changed) solid[i] = 1;
        executed++;
    }
    return executed;
}

export function erodeAlpha(data: Uint8ClampedArray | Uint8Array, w: number, h: number, radius: number): number {
    const n = w * h;
    const src = new Uint8Array(n);
    const mid = new Uint8Array(n);
    for (let i = 0; i < n; i++) src[i] = data[i * 4 + 3];

    for (let p = 0; p < radius; p++) {
        for (let y = 0; y < h; y++) {
            const row = y * w;
            for (let x = 0; x < w; x++) {
                let v = src[row + x];
                if (x > 0 && src[row + x - 1] < v) v = src[row + x - 1];
                if (x < w - 1 && src[row + x + 1] < v) v = src[row + x + 1];
                mid[row + x] = v;
            }
        }
        for (let y = 0; y < h; y++) {
            const row = y * w;
            for (let x = 0; x < w; x++) {
                let v = mid[row + x];
                if (y > 0 && mid[row - w + x] < v) v = mid[row - w + x];
                if (y < h - 1 && mid[row + w + x] < v) v = mid[row + w + x];
                src[row + x] = v;
            }
        }
    }
    for (let i = 0; i < n; i++) data[i * 4 + 3] = src[i];
    return radius;
}

export function alphaCutoff(data: Uint8ClampedArray | Uint8Array, cutoff: number): number {
    if (cutoff <= 0) return 0;
    const slope = 255 / (255 - cutoff);
    let n = 0;
    for (let i = 3; i < data.length; i += 4) {
        const a = data[i];
        data[i] = a <= cutoff ? 0 : Math.min(255, (a - cutoff) * slope);
        n++;
    }
    return n;
}

export function refineEdges(
    data: Uint8ClampedArray | Uint8Array,
    w: number,
    h: number,
    config?: Partial<CutoutSettings>,
): { defringe: number; erode: number; cutoff: number } {
    const cfg = { ...CUTOUT_DEFAULTS, ...(config || {}) };
    const applied = { defringe: 0, erode: 0, cutoff: 0 };
    if (cfg.defringePasses > 0) applied.defringe = defringe(data, w, h, cfg.defringePasses, cfg.alphaSolid);
    if (cfg.erodeRadius > 0) applied.erode = erodeAlpha(data, w, h, cfg.erodeRadius);
    if (cfg.alphaCutoff > 0) applied.cutoff = alphaCutoff(data, cfg.alphaCutoff);
    return applied;
}
