/**
 * Topaz Labs 视频放大（Fal 新拆分端点）。
 * 旧统一入口 fal-ai/topaz/upscale/video 已拆成 precision / generative / creative；
 * Nyx 降噪迁到 topaz/denoise/video。
 */

export const TOPAZ_VIDEO_PRECISION_API_PATH = "topaz/upscale/video/precision";
export const TOPAZ_VIDEO_GENERATIVE_API_PATH = "topaz/upscale/video/generative";
export const TOPAZ_VIDEO_CREATIVE_API_PATH = "topaz/upscale/video/creative";
export const TOPAZ_VIDEO_DENOISE_API_PATH = "topaz/denoise/video";

export type TopazVideoFamily = "precision" | "generative" | "creative" | "denoise";
export type TopazVideoLine = TopazVideoFamily;

export type TopazVideoModelOption = {
    api: string;
    label: string;
    family: TopazVideoFamily;
};

export const TOPAZ_VIDEO_CREATIVE_MODEL = "Astra 2";
export const TOPAZ_VIDEO_DEFAULT_PRECISION_MODEL = "Proteus";
export const TOPAZ_VIDEO_DEFAULT_GENERATIVE_MODEL = "Starlight Precise 2.6";

export const TOPAZ_VIDEO_MODEL_OPTIONS: TopazVideoModelOption[] = [
    { api: "Proteus", label: "普罗透斯（Proteus）", family: "precision" },
    { api: "Proteus Natural", label: "普罗透斯自然（Proteus Natural）", family: "precision" },
    { api: "Iris", label: "艾里斯人脸（Iris）", family: "precision" },
    { api: "Iris Low Quality", label: "艾里斯低质量（Iris Low Quality）", family: "precision" },
    { api: "Dione DV", label: "狄俄涅 DV（Dione DV）", family: "precision" },
    { api: "Dione TV", label: "狄俄涅 TV（Dione TV）", family: "precision" },
    { api: "Dione Robust", label: "狄俄涅 Robust（Dione Robust）", family: "precision" },
    { api: "Dione Dehalo", label: "狄俄涅去光晕（Dione Dehalo）", family: "precision" },
    { api: "Dione Robust Dehalo", label: "狄俄涅 Robust 去光晕（Dione Robust Dehalo）", family: "precision" },
    { api: "Artemis High Quality", label: "阿耳忒弥斯高质量（Artemis High Quality）", family: "precision" },
    { api: "Artemis Medium Quality", label: "阿耳忒弥斯中质量（Artemis Medium Quality）", family: "precision" },
    { api: "Artemis Low Quality", label: "阿耳忒弥斯低质量（Artemis Low Quality）", family: "precision" },
    { api: "Artemis Strong Halo", label: "阿耳忒弥斯强光晕（Artemis Strong Halo）", family: "precision" },
    { api: "Artemis Medium Halo", label: "阿耳忒弥斯中光晕（Artemis Medium Halo）", family: "precision" },
    { api: "Artemis Aliasing & Moire", label: "阿耳忒弥斯抗锯齿（Artemis Aliasing & Moire）", family: "precision" },
    { api: "Gaia HQ", label: "盖亚 HQ（Gaia HQ）", family: "precision" },
    { api: "Gaia CG", label: "盖亚 CG（Gaia CG）", family: "precision" },
    { api: "Gaia 2", label: "盖亚 2（Gaia 2）", family: "precision" },
    { api: "Rhea", label: "瑞亚（Rhea）", family: "precision" },
    { api: "Theia Fine Tune Detail", label: "忒伊亚细节（Theia Fine Tune Detail）", family: "precision" },
    { api: "Theia Fine Tune Fidelity", label: "忒伊亚保真（Theia Fine Tune Fidelity）", family: "precision" },
    { api: "Starlight Precise 2.6", label: "星光 Precise 2.6（Starlight Precise 2.6）", family: "generative" },
    { api: "Starlight HQ", label: "星光 HQ（Starlight HQ）", family: "generative" },
    { api: "Starlight Mini", label: "星光 Mini（Starlight Mini）", family: "generative" },
    { api: "Starlight Sharp", label: "星光 Sharp（Starlight Sharp）", family: "generative" },
    { api: "Starlight Fast 2", label: "星光 Fast 2（Starlight Fast 2）", family: "generative" },
    { api: TOPAZ_VIDEO_CREATIVE_MODEL, label: "阿斯特拉 2（Astra 2）", family: "creative" },
    { api: "Nyx", label: "尼克斯（Nyx）", family: "denoise" },
    { api: "Nyx Fast", label: "尼克斯 Fast（Nyx Fast）", family: "denoise" },
    { api: "Nyx XL", label: "尼克斯 XL（Nyx XL）", family: "denoise" },
    { api: "Nyx HF", label: "尼克斯 HF（Nyx HF）", family: "denoise" },
];

export const TOPAZ_VIDEO_MODEL_GROUPS: Array<{ id: TopazVideoFamily; label: string; hint: string }> = [
    { id: "precision", label: "精度", hint: "忠实原片，适合实拍 / CG 清洁放大" },
    { id: "generative", label: "生成", hint: "Starlight 重建缺失细节，适合压缩 / AI 片源" },
    { id: "creative", label: "创意", hint: "Astra 2 重塑纹理，电影感冲击力" },
    { id: "denoise", label: "降噪", hint: "Nyx 降噪，不走放大端点" },
];

export const TOPAZ_VIDEO_LINE_OPTIONS = TOPAZ_VIDEO_MODEL_GROUPS;

export const TOPAZ_VIDEO_CREATIVITY_DEFAULT = 0.5;
export const TOPAZ_VIDEO_SHARP_DEFAULT = 0.5;
export const TOPAZ_VIDEO_SOFTNESS_MIN = 1;
export const TOPAZ_VIDEO_SOFTNESS_MAX = 5;

const VIDEO_MODEL_SET = new Set(TOPAZ_VIDEO_MODEL_OPTIONS.map((item) => item.api));
const VIDEO_FAMILY_BY_MODEL = new Map(TOPAZ_VIDEO_MODEL_OPTIONS.map((item) => [item.api, item.family]));

/** 旧统一视频接口里的枚举名 → 新拆分端点枚举 */
const LEGACY_VIDEO_MODEL_MAP: Record<string, string> = {
    "Artemis HQ": "Artemis High Quality",
    "Artemis MQ": "Artemis Medium Quality",
    "Artemis LQ": "Artemis Low Quality",
    "Starlight Precise 1": TOPAZ_VIDEO_DEFAULT_GENERATIVE_MODEL,
    "Starlight Precise 2": TOPAZ_VIDEO_DEFAULT_GENERATIVE_MODEL,
    "Starlight Precise 2.5": TOPAZ_VIDEO_DEFAULT_GENERATIVE_MODEL,
    "Starlight Fast 1": "Starlight Fast 2",
};

function clamp01(value: unknown): number | null {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return Math.max(0, Math.min(1, n));
}

function clampUpscaleFactor(value: unknown): number {
    const n = Number(value);
    if (!Number.isFinite(n)) return 2;
    return Math.min(4, Math.max(1, n));
}

export function resolveTopazVideoModel(value: unknown): string {
    const raw = String(value || "").trim();
    if (VIDEO_MODEL_SET.has(raw)) return raw;
    return LEGACY_VIDEO_MODEL_MAP[raw] || TOPAZ_VIDEO_DEFAULT_PRECISION_MODEL;
}

export const resolveTopazVideoModelApi = resolveTopazVideoModel;

export function getTopazVideoFamily(model: unknown): TopazVideoFamily {
    return VIDEO_FAMILY_BY_MODEL.get(resolveTopazVideoModel(model)) || "precision";
}

export function resolveTopazVideoApiPath(model: unknown): string {
    switch (getTopazVideoFamily(model)) {
        case "generative":
            return TOPAZ_VIDEO_GENERATIVE_API_PATH;
        case "creative":
            return TOPAZ_VIDEO_CREATIVE_API_PATH;
        case "denoise":
            return TOPAZ_VIDEO_DENOISE_API_PATH;
        default:
            return TOPAZ_VIDEO_PRECISION_API_PATH;
    }
}

export function getTopazVideoApiPath(line: TopazVideoLine): string {
    switch (line) {
        case "generative":
            return TOPAZ_VIDEO_GENERATIVE_API_PATH;
        case "creative":
            return TOPAZ_VIDEO_CREATIVE_API_PATH;
        case "denoise":
            return TOPAZ_VIDEO_DENOISE_API_PATH;
        default:
            return TOPAZ_VIDEO_PRECISION_API_PATH;
    }
}

export function getTopazVideoModelsForLine(line: TopazVideoLine): TopazVideoModelOption[] {
    return TOPAZ_VIDEO_MODEL_OPTIONS.filter((item) => item.family === line);
}

export function getDefaultTopazVideoModelForLine(line: TopazVideoLine): string {
    if (line === "generative") return TOPAZ_VIDEO_DEFAULT_GENERATIVE_MODEL;
    if (line === "creative") return TOPAZ_VIDEO_CREATIVE_MODEL;
    if (line === "denoise") return "Nyx";
    return TOPAZ_VIDEO_DEFAULT_PRECISION_MODEL;
}

export function resolveTopazVideoLine(rawLine: string | undefined | null, modelApi: string): TopazVideoFamily {
    if (rawLine === "precision" || rawLine === "generative" || rawLine === "creative" || rawLine === "denoise") {
        return rawLine;
    }
    return getTopazVideoFamily(modelApi);
}

export function findTopazVideoModelOption(modelApi: string): TopazVideoModelOption | undefined {
    return TOPAZ_VIDEO_MODEL_OPTIONS.find((item) => item.api === modelApi);
}

export function clampTopazAstraCreativity(value: unknown): number {
    const n = Number(value);
    if (!Number.isFinite(n)) return TOPAZ_VIDEO_CREATIVITY_DEFAULT;
    return Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
}

export function clampTopazAstraUnit(value: unknown, fallback: number | null = null): number | null {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
}

export function clampTopazStarlightSoftness(value: unknown): number | null {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return Math.round(Math.min(TOPAZ_VIDEO_SOFTNESS_MAX, Math.max(TOPAZ_VIDEO_SOFTNESS_MIN, n)) * 10) / 10;
}

export const normalizeTopazVideoCreativity = clampTopazAstraCreativity;
export function normalizeTopazVideoSharp(value: unknown): number {
    return clampTopazAstraUnit(value, TOPAZ_VIDEO_SHARP_DEFAULT) ?? TOPAZ_VIDEO_SHARP_DEFAULT;
}
export function normalizeTopazVideoRealism(value: unknown): number | null {
    return clampTopazAstraUnit(value);
}
export const normalizeTopazVideoSoftness = clampTopazStarlightSoftness;

export function buildTopazVideoUpscaleInput(options: {
    videoUrl: string;
    model?: unknown;
    upscaleFactor?: unknown;
    targetFps?: unknown;
    astraCreativity?: unknown;
    astraPrompt?: unknown;
    astraRealism?: unknown;
    astraSharp?: unknown;
    softness?: unknown;
    compression?: unknown;
    noise?: unknown;
    halo?: unknown;
    grain?: unknown;
    recoverDetail?: unknown;
}): Record<string, unknown> {
    const model = resolveTopazVideoModel(options.model);
    const family = getTopazVideoFamily(model);
    const body: Record<string, unknown> = {
        video_url: options.videoUrl,
        upscale_factor: clampUpscaleFactor(options.upscaleFactor),
        H264_output: true,
    };

    const fps = Number(options.targetFps);
    if (Number.isFinite(fps)) {
        body.target_fps = Math.max(16, Math.min(60, Math.round(fps)));
    }

    if (family === "creative") {
        body.creativity = clampTopazAstraCreativity(options.astraCreativity);
        const prompt = String(options.astraPrompt || "").trim();
        if (prompt) body.prompt = prompt;
        const realism = clampTopazAstraUnit(options.astraRealism);
        if (realism !== null) body.realism = realism;
        const sharp = clampTopazAstraUnit(options.astraSharp);
        if (sharp !== null) body.sharp = sharp;
        return body;
    }

    body.model = model;

    if (family === "denoise") {
        const noise = clamp01(options.noise);
        if (noise !== null) body.noise = noise;
        return body;
    }

    if (family === "generative") {
        if (model === TOPAZ_VIDEO_DEFAULT_GENERATIVE_MODEL) {
            const softness = clampTopazStarlightSoftness(options.softness);
            if (softness !== null) body.softness = softness;
        }
        return body;
    }

    const compression = clamp01(options.compression);
    const noise = clamp01(options.noise);
    const halo = clamp01(options.halo);
    const grain = clamp01(options.grain);
    const recoverDetail = clamp01(options.recoverDetail);
    if (compression !== null) body.compression = compression;
    if (noise !== null) body.noise = noise;
    if (halo !== null) body.halo = halo;
    if (grain !== null) body.grain = Math.min(0.1, grain);
    if (recoverDetail !== null) body.recover_detail = recoverDetail;
    return body;
}
