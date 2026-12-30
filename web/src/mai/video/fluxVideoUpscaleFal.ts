/**
 * FLUX 超分（Fal）：blackforestlabs/flux-video-upscale
 * FLUX 3 驱动，精确 / 创意两种 mode 对应文档 creativity=0|1。
 */

export const FLUX_VIDEO_UPSCALE_MODEL_ID = "flux-video-upscale";
export const FLUX_VIDEO_UPSCALE_API_PATH = "blackforestlabs/flux-video-upscale";
export const FLUX_VIDEO_UPSCALE_API_MODEL = "blackforestlabs/flux-video-upscale";

export const FLUX_VIDEO_UPSCALE_MODEL_OPTIONS = [{ api: "FLUX 3", label: "FLUX 3" }] as const;

export type FluxVideoUpscaleModelApi = (typeof FLUX_VIDEO_UPSCALE_MODEL_OPTIONS)[number]["api"];

export const FLUX_VIDEO_UPSCALE_RESOLUTIONS = ["1080P", "2K", "4K"] as const;
export type FluxVideoUpscaleResolution = (typeof FLUX_VIDEO_UPSCALE_RESOLUTIONS)[number];

/** 文档 CreativityEnum：0 忠实原片，1 创意增强细节 */
export const FLUX_VIDEO_UPSCALE_CREATIVITY_OPTIONS = [
    { value: 0 as const, label: "精确" },
    { value: 1 as const, label: "创意增强" },
];

export const FLUX_VIDEO_UPSCALE_SAFETY_MIN = 0;
export const FLUX_VIDEO_UPSCALE_SAFETY_MAX = 4;
export const FLUX_VIDEO_UPSCALE_SAFETY_DEFAULT = 2;
export const FLUX_VIDEO_UPSCALE_FACTOR_MIN = 1.5;
export const FLUX_VIDEO_UPSCALE_FACTOR_MAX = 3;

/** 输出长边像素：1080p / QHD 2K / UHD 4K */
export const FLUX_VIDEO_UPSCALE_TARGET_LONG_EDGE: Record<FluxVideoUpscaleResolution, number> = {
    "1080P": 1920,
    "2K": 2560,
    "4K": 3840,
};

const FALLBACK_FACTOR: Record<FluxVideoUpscaleResolution, number> = {
    "1080P": 1.5,
    "2K": 2,
    "4K": 3,
};

export function isFluxVideoUpscaleModel(modelId: string | undefined | null): boolean {
    return String(modelId || "").trim() === FLUX_VIDEO_UPSCALE_MODEL_ID;
}

export function normalizeFluxVideoUpscaleResolution(res: string | undefined | null): FluxVideoUpscaleResolution {
    const raw = String(res || "1080P")
        .trim()
        .toUpperCase();
    if (raw === "2K") return "2K";
    if (raw === "4K") return "4K";
    return "1080P";
}

export function normalizeFluxVideoUpscaleCreativity(value: unknown): 0 | 1 {
    return Number(value) === 0 ? 0 : 1;
}

export function normalizeFluxVideoUpscaleSafetyTolerance(value: unknown): number {
    const n = Number(value);
    if (!Number.isFinite(n)) return FLUX_VIDEO_UPSCALE_SAFETY_DEFAULT;
    return Math.max(FLUX_VIDEO_UPSCALE_SAFETY_MIN, Math.min(FLUX_VIDEO_UPSCALE_SAFETY_MAX, Math.round(n)));
}

export function clampFluxVideoUpscaleFactor(factor: number): number {
    const clamped = Math.min(FLUX_VIDEO_UPSCALE_FACTOR_MAX, Math.max(FLUX_VIDEO_UPSCALE_FACTOR_MIN, factor));
    return Math.round(clamped * 100) / 100;
}

/**
 * 将 1080P / 2K / 4K 映射为 API upscale_factor（1.5–3，保持源比例）。
 * 有片源尺寸时按长边对齐目标分辨率；否则用档位默认倍率。
 */
export function mapFluxVideoUpscaleFactor(resolution: string | undefined | null, sourceWidth?: number | null, sourceHeight?: number | null): number {
    const res = normalizeFluxVideoUpscaleResolution(resolution);
    const w = Number(sourceWidth);
    const h = Number(sourceHeight);
    const longEdge = Math.max(w, h);
    if (!(longEdge > 0)) return FALLBACK_FACTOR[res];
    const target = FLUX_VIDEO_UPSCALE_TARGET_LONG_EDGE[res];
    return clampFluxVideoUpscaleFactor(target / longEdge);
}

export function buildFluxVideoUpscaleInput(options: { videoUrl: string; upscaleFactor: number; creativity: 0 | 1; prompt?: string; safetyTolerance?: number }): Record<string, unknown> {
    const body: Record<string, unknown> = {
        video_url: options.videoUrl,
        upscale_factor: clampFluxVideoUpscaleFactor(options.upscaleFactor),
        creativity: options.creativity,
        safety_tolerance: normalizeFluxVideoUpscaleSafetyTolerance(options.safetyTolerance),
    };
    const prompt = String(options.prompt || "").trim();
    if (prompt) body.prompt = prompt;
    return body;
}
