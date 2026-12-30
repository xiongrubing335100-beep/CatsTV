export const SOURCE_CAP_SHORT = 1080;
export const DURATION_WARN_SEC = 30;

export type DepthPresetKey = "source" | "720" | "480";
export type DepthPreset = { key: DepthPresetKey; label: string; short?: number; recommended?: boolean };

export const DEPTH_PRESETS: readonly DepthPreset[] = [
    { key: "source", label: "跟随源视频", recommended: true },
    { key: "720", label: "720P", short: 720 },
    { key: "480", label: "480P", short: 480 },
] as const;

export function evenDim(v: number): number {
    return Math.max(2, Math.floor(v / 2) * 2);
}

export function fitDepthScale(width: number, height: number, preset: { short?: number }): { width: number; height: number } {
    const cap = preset.short || SOURCE_CAP_SHORT;
    const k = Math.min(cap / Math.min(width, height), 1);
    return { width: evenDim(width * k), height: evenDim(height * k) };
}

export function isDepthPresetDisabled(preset: DepthPreset, srcMinSide: number): boolean {
    if (preset.recommended) return false;
    if (!srcMinSide) return true;
    return (preset.short || 0) >= srcMinSide;
}

export function describeDepthPreset(preset: DepthPreset, width: number, height: number): string {
    if (!width || !height) return preset.recommended ? "≤1080P 自动适配" : "";
    if (isDepthPresetDisabled(preset, Math.min(width, height))) return "不适用";
    const size = fitDepthScale(width, height, preset);
    return `${size.width} × ${size.height}`;
}
