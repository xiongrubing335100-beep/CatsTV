export type ExpandHandle =
    | 'top'
    | 'right'
    | 'bottom'
    | 'left'
    | 'top-left'
    | 'top-right'
    | 'bottom-left'
    | 'bottom-right';

export type ExpandAspectPreset = 'original' | '1:1' | '4:3' | '3:4' | '16:9' | '9:16' | '21:9' | 'custom';

/** 即梦图二：倍数只在「原比例」下可用，档位与 3 倍硬上限对齐 */
export const EXPAND_SCALE_PRESETS = [1.5, 2, 3] as const;
export type ExpandScalePreset = (typeof EXPAND_SCALE_PRESETS)[number];

/** 即梦图二顺序：原比例 → 超宽 → 方 → 竖 */
export const EXPAND_ASPECT_PRESETS: ReadonlyArray<{ value: ExpandAspectPreset; label: string }> = [
    { value: 'original', label: '原比例' },
    { value: '21:9', label: '21:9' },
    { value: '16:9', label: '16:9' },
    { value: '4:3', label: '4:3' },
    { value: '1:1', label: '1:1' },
    { value: '3:4', label: '3:4' },
    { value: '9:16', label: '9:16' },
];

export const EXPAND_RATIO_PILLS: ReadonlyArray<{ value: ExpandAspectPreset; label: string }> =
    EXPAND_ASPECT_PRESETS;

const ASPECT_BY_PRESET: Partial<Record<ExpandAspectPreset, number>> = {
    '1:1': 1,
    '4:3': 4 / 3,
    '3:4': 3 / 4,
    '16:9': 16 / 9,
    '9:16': 9 / 16,
    '21:9': 21 / 9,
};

export function clampExpandScale(value: number): number {
    return Math.max(1, Math.min(5, Math.round(value * 100) / 100));
}

export function clampExpandScalePreset(value: number): ExpandScalePreset {
    if (value >= 3) return 3;
    if (value >= 2) return 2;
    return 1.5;
}

export function isExpandScaleAvailable(preset: ExpandAspectPreset): boolean {
    return preset === 'original';
}

/**
 * 即梦 XQ：原比例按倍数四边对称扩；固定比例只补足形状，倍数不参与。
 * 固定比例永远 left===right、top===bottom（居中扩展）。
 */
export function getExpandPresetScales(
    baseWidth: number,
    baseHeight: number,
    preset: ExpandAspectPreset,
    scale: number = 1.5,
): { scaleW: number; scaleH: number } {
    const safeScale = clampExpandScale(scale);
    if (preset === 'original' || preset === 'custom') {
        return { scaleW: safeScale, scaleH: safeScale };
    }
    const aspect = ASPECT_BY_PRESET[preset];
    if (!aspect || baseWidth <= 0 || baseHeight <= 0) return { scaleW: safeScale, scaleH: safeScale };

    let width = baseWidth;
    let height = baseHeight;
    if (width / height < aspect) width = height * aspect;
    else height = width / aspect;

    return {
        scaleW: Math.round((width / baseWidth) * 100) / 100,
        scaleH: Math.round((height / baseHeight) * 100) / 100,
    };
}

/** 与原图同比例的固定档（如正方形上的 1:1）几何上四边为 0，按钮应隐藏 */
export function expandPresetHasExpansion(
    baseWidth: number,
    baseHeight: number,
    preset: ExpandAspectPreset,
    scale: number = 1.5,
): boolean {
    if (preset === 'custom') return true;
    const next = getExpandPresetScales(baseWidth, baseHeight, preset, scale);
    return next.scaleW > 1.001 || next.scaleH > 1.001;
}

export function listVisibleExpandRatioPills(
    baseWidth: number,
    baseHeight: number,
    scale: number = 1.5,
): ReadonlyArray<{ value: ExpandAspectPreset; label: string }> {
    return EXPAND_RATIO_PILLS.filter((item) =>
        expandPresetHasExpansion(baseWidth, baseHeight, item.value, scale),
    );
}

export function getExpandPresetLabel(preset: ExpandAspectPreset): string {
    if (preset === 'custom') return '自定义';
    if (preset === 'original') return '宽高比';
    return EXPAND_ASPECT_PRESETS.find((item) => item.value === preset)?.label || '宽高比';
}

export function getExpandRequestRatio(preset: ExpandAspectPreset): string {
    return preset === 'original' || preset === 'custom' ? 'Auto' : preset;
}
