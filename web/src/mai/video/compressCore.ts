export const MAX_PIXELS = 2086876;
export const DEFAULT_PRESET = "fit";
export const DEFAULT_FPS_KEY = "keep";
export const FPS_TOLERANCE = 0.05;
export const MIN_PIXELS_FACTOR = 1.02;
export const OUTPUT_FILENAME = "compressed_video.mp4";

export type CompressPreset = {
    key: string;
    label: string;
    short?: number;
    minPixels?: number;
    recommended?: boolean;
};

export type FpsOption = {
    key: string;
    label: string;
    fps?: number;
};

export const PRESETS: CompressPreset[] = [
    { key: "fit", label: "智能适配", recommended: true },
    { key: "1080", label: "1080P", short: 1080 },
    { key: "720", label: "720P", short: 720 },
    { key: "540", label: "540P", short: 540, minPixels: 409600 },
    { key: "480", label: "480P", short: 480 },
    { key: "360", label: "360P", short: 360 },
];

export const FPS_OPTIONS: FpsOption[] = [
    { key: "keep", label: "原帧率" },
    { key: "30", fps: 30, label: "30fps" },
    { key: "24", fps: 24, label: "24fps" },
    { key: "15", fps: 15, label: "15fps" },
];

export const HD_PRESET_LABELS = ["智能适配", "1080P", "720P"] as const;
export const SD_PRESET_LABELS = ["540P", "480P", "360P"] as const;
export const FPS_LABELS = ["原帧率", "30fps", "24fps", "15fps"] as const;

export function even(v: number): number {
    return Math.max(2, Math.floor(v / 2) * 2);
}

export function fitWithinMaxPixels(w: number, h: number): { width: number; height: number } {
    if (w * h <= MAX_PIXELS) return { width: even(w), height: even(h) };
    const k = Math.sqrt(MAX_PIXELS / (w * h));
    return { width: even(w * k), height: even(h * k) };
}

export function resolvePreset(preset: CompressPreset | null | undefined, source: { width: number; height: number }): { width: number; height: number; pixels: number; percent: number } | null {
    const srcW = source.width;
    const srcH = source.height;
    if (!srcW || !srcH) return null;

    let w = srcW;
    let h = srcH;
    if (preset?.short) {
        let k = Math.min(preset.short / Math.min(srcW, srcH), 1);
        if (preset.minPixels) {
            const kMin = Math.sqrt(preset.minPixels / (srcW * srcH)) * MIN_PIXELS_FACTOR;
            k = Math.min(Math.max(k, kMin), 1);
        }
        w = srcW * k;
        h = srcH * k;
    }

    const fitted = fitWithinMaxPixels(w, h);
    const pixels = fitted.width * fitted.height;
    const percent = Math.max(1, Math.round((pixels / (srcW * srcH)) * 100));
    return { width: fitted.width, height: fitted.height, pixels, percent };
}

export function isPresetDisabled(preset: CompressPreset | undefined, sourceMinSide: number): boolean {
    if (!sourceMinSide) return true;
    return preset?.recommended ? false : (preset?.short ?? 0) >= sourceMinSide;
}

export function isFpsDisabled(option: FpsOption | undefined, sourceFps: number): boolean {
    if (!option?.fps || !sourceFps) return false;
    return option.fps >= sourceFps - FPS_TOLERANCE;
}

export function targetFps(fpsKey: string, sourceFps: number): number | null {
    const opt = FPS_OPTIONS.find((item) => item.key === fpsKey);
    if (!opt || !opt.fps || isFpsDisabled(opt, sourceFps)) return null;
    return opt.fps;
}

export function normalizeFps(rawFps: number): number {
    return Math.round(rawFps * 100) / 100;
}

export function formatPixels(pixels: number): string {
    return pixels ? `${(pixels / 1e4).toFixed(0)} 万像素` : "0 像素";
}

export function formatFps(fps: number): string {
    return Number.isInteger(fps) ? String(fps) : fps.toFixed(2);
}

export function exceedsLimit(sourcePixels: number): boolean {
    return sourcePixels > MAX_PIXELS;
}

export function presetByLabel(label: string): CompressPreset | undefined {
    return PRESETS.find((item) => item.label === label);
}

export function fpsKeyByLabel(label: string): string {
    return FPS_OPTIONS.find((item) => item.label === label)?.key || DEFAULT_FPS_KEY;
}

export function outputChip(source: { width: number; height: number }, plan: { width: number; height: number } | null): string {
    if (!plan || !source.width || !source.height) return "";
    const sourcePixels = source.width * source.height;
    if (exceedsLimit(sourcePixels) && plan.width * plan.height <= MAX_PIXELS) return "超出像素上限，将自动收缩";
    if (plan.width === even(source.width) && plan.height === even(source.height)) return "源视频已是该分辨率";
    return "已压缩至上限内";
}

export function deriveView(state: { source: { width: number; height: number }; sourceFps: number; presetKey: string; fpsKey: string }) {
    const { source, sourceFps, presetKey, fpsKey } = state;
    const sourcePixels = source.width * source.height;
    const sourceMinSide = source.width && source.height ? Math.min(source.width, source.height) : 0;
    const preset = PRESETS.find((item) => item.key === presetKey) || null;
    const presetDisabled = preset ? isPresetDisabled(preset, sourceMinSide) : true;
    const plan = preset && !presetDisabled ? resolvePreset(preset, source) : null;
    const fps = targetFps(fpsKey, sourceFps);
    return {
        sourcePixels,
        sourceMinSide,
        sourcePixelsLabel: formatPixels(sourcePixels),
        sourceFpsLabel: sourceFps ? `${formatFps(sourceFps)} fps` : "",
        exceedsLimit: exceedsLimit(sourcePixels),
        preset,
        presetDisabled,
        plan,
        fps,
        canConfirm: !!plan,
        chip: outputChip(source, plan),
    };
}
