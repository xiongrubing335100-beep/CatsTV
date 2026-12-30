export const MIN_RATIO = 0.08;
export const DEFAULT_BOX = 0.8;
export const MAX_OUTPUT = 1920;
export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;

export type CropHandle = (typeof HANDLES)[number];

export type CropRect = {
    x: number;
    y: number;
    width: number;
    height: number;
};

export type AspectCropPreset = {
    key: string;
    label: string;
    ratio: number | null;
    width: number;
    height: number;
};

export const RATIO_PRESETS: readonly AspectCropPreset[] = [
    { key: 'free', label: '自由', ratio: null, width: 0, height: 0 },
    { key: '1:1', label: '1:1', ratio: 1, width: 1080, height: 1080 },
    { key: '4:3', label: '4:3', ratio: 4 / 3, width: 1440, height: 1080 },
    { key: '3:4', label: '3:4', ratio: 3 / 4, width: 1080, height: 1440 },
    { key: '16:9', label: '16:9', ratio: 16 / 9, width: 1920, height: 1080 },
    { key: '9:16', label: '9:16', ratio: 9 / 16, width: 1080, height: 1920 },
    { key: '21:9', label: '21:9', ratio: 21 / 9, width: 2520, height: 1080 },
    { key: '2:3', label: '2:3', ratio: 2 / 3, width: 1080, height: 1620 },
];

export const COMMON_PRESET_LABELS = ['自由', '1:1', '16:9'] as const;
export const PORTRAIT_PRESET_LABELS = ['9:16', '3:4', '2:3'] as const;
export const LANDSCAPE_PRESET_LABELS = ['4:3', '21:9', '重置'] as const;

export type PlatformCropOption = {
    id: string;
    group: string;
    label: string;
    description?: string;
    icon: readonly [number, number];
    ratio: number;
    width: number;
    height: number;
};

export type PlatformCropGroup = {
    name: string;
    label: string;
    options: readonly PlatformCropOption[];
};

function ratioOption(group: string, label: string, w: number, h: number): PlatformCropOption {
    return {
        id: `${group}-${label}`,
        group,
        label,
        icon: [w, h],
        ratio: w / h,
        width: 0,
        height: 0,
    };
}

function resolutionOption(group: string, label: string, width: number, height: number): PlatformCropOption {
    return {
        id: `${group}-${label}-${width}x${height}`,
        group,
        label,
        description: `${width}×${height}`,
        icon: [width, height],
        ratio: width / height,
        width,
        height,
    };
}

export const PLATFORM_PRESET_GROUPS: readonly PlatformCropGroup[] = [
    {
        name: 'General',
        label: '通用',
        options: [
            ratioOption('General', '1:1', 1, 1),
            ratioOption('General', '3:4', 3, 4),
            ratioOption('General', '2:3', 2, 3),
            ratioOption('General', '9:16', 9, 16),
            ratioOption('General', '4:3', 4, 3),
            ratioOption('General', '3:2', 3, 2),
            ratioOption('General', '16:9', 16, 9),
        ],
    },
    {
        name: 'Instagram',
        label: 'Instagram',
        options: [
            resolutionOption('Instagram', '正方形', 1080, 1080),
            resolutionOption('Instagram', '快拍', 1080, 1920),
            resolutionOption('Instagram', '竖版', 1080, 1350),
            resolutionOption('Instagram', '横版', 1080, 566),
            resolutionOption('Instagram', '头像', 320, 320),
        ],
    },
    {
        name: 'Facebook',
        label: 'Facebook',
        options: [
            resolutionOption('Facebook', '快拍', 1080, 1920),
            resolutionOption('Facebook', '帖子', 1200, 630),
            resolutionOption('Facebook', '头像', 170, 170),
        ],
    },
    {
        name: 'TikTok',
        label: 'TikTok',
        options: [resolutionOption('TikTok', '视频', 1080, 1920)],
    },
    {
        name: 'YouTube',
        label: 'YouTube',
        options: [resolutionOption('YouTube', '缩略图', 1280, 720)],
    },
    {
        name: 'LinkedIn',
        label: 'LinkedIn',
        options: [
            resolutionOption('LinkedIn', '帖子', 1200, 627),
            resolutionOption('LinkedIn', '头像', 400, 400),
        ],
    },
    {
        name: 'Twitter',
        label: 'Twitter',
        options: [
            resolutionOption('Twitter', '封面', 1500, 500),
            resolutionOption('Twitter', '横版', 1024, 512),
            resolutionOption('Twitter', '头像', 400, 400),
        ],
    },
];

export function optionToPreset(option: PlatformCropOption): AspectCropPreset {
    return {
        key: option.id,
        label: option.label,
        ratio: option.ratio,
        width: option.width,
        height: option.height,
    };
}

/** 在画面内按比例取最大居中框。 */
export function containNormalized(targetRatio: number, imageRatio: number): CropRect {
    const t = targetRatio / (imageRatio || 1);
    if (t >= 1) {
        const height = 1 / t;
        return { x: 0, y: (1 - height) / 2, width: 1, height };
    }
    return { x: (1 - t) / 2, y: 0, width: t, height: 1 };
}

export function pixelSizeToNormalized(
    pixelW: number,
    pixelH: number,
    imageW: number,
    imageH: number,
    center?: { x: number; y: number },
): CropRect {
    if (!imageW || !imageH || pixelW < 1 || pixelH < 1) {
        return { x: 0.1, y: 0.1, width: DEFAULT_BOX, height: DEFAULT_BOX };
    }
    if (pixelW > imageW || pixelH > imageH) {
        return containNormalized(pixelW / pixelH, imageW / imageH);
    }
    const nw = clamp(pixelW / imageW, MIN_RATIO, 1);
    const nh = clamp(pixelH / imageH, MIN_RATIO, 1);
    const cx = center?.x ?? 0.5;
    const cy = center?.y ?? 0.5;
    return {
        x: clamp(cx - nw / 2, 0, 1 - nw),
        y: clamp(cy - nh / 2, 0, 1 - nh),
        width: nw,
        height: nh,
    };
}

export function applyPlatformOption(
    option: PlatformCropOption,
    imageW: number,
    imageH: number,
): CropRect {
    if (option.width > 0 && option.height > 0) {
        return pixelSizeToNormalized(option.width, option.height, imageW, imageH);
    }
    return containNormalized(option.ratio, imageW / (imageH || 1));
}

export type CropPlan = {
    cropX: number;
    cropY: number;
    cropW: number;
    cropH: number;
    outW: number;
    outH: number;
    stretch: boolean;
};

export function clamp(v: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, v));
}

export function even(v: number): number {
    return Math.max(2, Math.floor(v / 2) * 2);
}

export function presetByLabel(label: string): AspectCropPreset {
    return RATIO_PRESETS.find((item) => item.label === label) || RATIO_PRESETS[0];
}

export function fitCropBoxToRatio(preset: Pick<AspectCropPreset, 'ratio'> | null | undefined, videoRatio: number): CropRect {
    const ratio = preset?.ratio;
    if (!ratio) {
        return { x: 0.1, y: 0.1, width: DEFAULT_BOX, height: DEFAULT_BOX };
    }
    const t = ratio / (videoRatio || 16 / 9);
    let w = DEFAULT_BOX;
    let h = w / t;
    if (h > DEFAULT_BOX) {
        h = DEFAULT_BOX;
        w = h * t;
    }
    return { x: (1 - w) / 2, y: (1 - h) / 2, width: w, height: h };
}

export function placeCropBoxAt(nx: number, ny: number, rect: CropRect): CropRect | null {
    const inside =
        nx >= rect.x && nx <= rect.x + rect.width && ny >= rect.y && ny <= rect.y + rect.height;
    if (inside) return null;
    const w = Math.min(DEFAULT_BOX, rect.width);
    const h = Math.min(DEFAULT_BOX, rect.height);
    return {
        x: clamp(nx - w / 2, 0, 1 - w),
        y: clamp(ny - h / 2, 0, 1 - h),
        width: w,
        height: h,
    };
}

export function solveMove(startRect: CropRect, dnX: number, dnY: number): CropRect {
    return {
        ...startRect,
        x: clamp(startRect.x + dnX, 0, 1 - startRect.width),
        y: clamp(startRect.y + dnY, 0, 1 - startRect.height),
    };
}

export function solveResize(
    rect: CropRect,
    handle: string,
    dnX: number,
    dnY: number,
    presetRatio: number | null,
    videoRatio: number,
): CropRect {
    const MIN = MIN_RATIO;
    const aspect = presetRatio ? presetRatio / (videoRatio || 1) : null;
    let left = rect.x;
    let top = rect.y;
    let right = rect.x + rect.width;
    let bottom = rect.y + rect.height;

    if (!aspect) {
        if (handle.includes('w')) left += dnX;
        if (handle.includes('e')) right += dnX;
        if (handle.includes('n')) top += dnY;
        if (handle.includes('s')) bottom += dnY;
        if (right - left < MIN) {
            if (handle.includes('w')) left = right - MIN;
            else right = left + MIN;
        }
        if (bottom - top < MIN) {
            if (handle.includes('n')) top = bottom - MIN;
            else bottom = top + MIN;
        }
        left = clamp(left, 0, 1 - MIN);
        top = clamp(top, 0, 1 - MIN);
        right = clamp(right, left + MIN, 1);
        bottom = clamp(bottom, top + MIN, 1);
        return { x: left, y: top, width: right - left, height: bottom - top };
    }

    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const west = handle.includes('w');
    const east = handle.includes('e');
    const north = handle.includes('n');
    const south = handle.includes('s');

    if ((west || east) && (north || south)) {
        const anchorX = west ? rect.x + rect.width : rect.x;
        const anchorY = north ? rect.y + rect.height : rect.y;
        const candW = west ? rect.x + dnX : rect.x + rect.width + dnX;
        const candH = north ? rect.y + dnY : rect.y + rect.height + dnY;
        const wFromX = Math.max(MIN, Math.abs(candW - anchorX));
        const hFromY = Math.max(MIN, Math.abs(candH - anchorY));
        const byW = { width: wFromX, height: wFromX / aspect };
        const byH = { width: hFromY * aspect, height: hFromY };
        const next = byW.height <= hFromY ? byW : byH;
        if (west) {
            left = anchorX - next.width;
            right = anchorX;
        } else {
            left = anchorX;
            right = anchorX + next.width;
        }
        if (north) {
            top = anchorY - next.height;
            bottom = anchorY;
        } else {
            top = anchorY;
            bottom = anchorY + next.height;
        }
    } else if (west || east) {
        if (west) left = rect.x + dnX;
        if (east) right = rect.x + rect.width + dnX;
        let w = Math.max(MIN, right - left);
        let h = w / aspect;
        if (h < MIN) {
            h = MIN;
            w = h * aspect;
        }
        top = cy - h / 2;
        bottom = cy + h / 2;
        if (west) left = right - w;
        if (east) right = left + w;
    } else if (north || south) {
        if (north) top = rect.y + dnY;
        if (south) bottom = rect.y + rect.height + dnY;
        let h = Math.max(MIN, bottom - top);
        let w = h * aspect;
        if (w < MIN) {
            w = MIN;
            h = w / aspect;
        }
        left = cx - w / 2;
        right = cx + w / 2;
        if (north) top = bottom - h;
        if (south) bottom = top + h;
    }

    let w = right - left;
    let h = bottom - top;
    const maxW = Math.min(1, west ? rect.x + rect.width : 1 - rect.x);
    const maxH = Math.min(1, north ? rect.y + rect.height : 1 - rect.y);
    const limit = Math.max(MIN, Math.min(maxW, maxH * aspect));
    w = Math.min(Math.max(MIN, w), limit);
    h = w / aspect;

    if ((west || east) && (north || south)) {
        const anchorX = west ? rect.x + rect.width : rect.x;
        const anchorY = north ? rect.y + rect.height : rect.y;
        if (west) {
            left = anchorX - w;
            right = anchorX;
        } else {
            left = anchorX;
            right = anchorX + w;
        }
        if (north) {
            top = anchorY - h;
            bottom = anchorY;
        } else {
            top = anchorY;
            bottom = anchorY + h;
        }
    } else {
        const ncx = clamp((left + right) / 2, w / 2, 1 - w / 2);
        const ncy = clamp((top + bottom) / 2, h / 2, 1 - h / 2);
        left = ncx - w / 2;
        right = ncx + w / 2;
        top = ncy - h / 2;
        bottom = ncy + h / 2;
    }

    left = clamp(left, 0, 1 - w);
    top = clamp(top, 0, 1 - h);
    return { x: left, y: top, width: w, height: h };
}

export function computeCropPlan(
    rect: CropRect,
    meta: { width: number; height: number },
    preset: Pick<AspectCropPreset, 'ratio' | 'width' | 'height'> | null | undefined,
    mirror: boolean,
): CropPlan {
    const W = meta.width;
    const H = meta.height;
    if (!W || !H) throw new Error('视频信息无效，无法执行裁剪');

    let cropW = even(Math.round(rect.width * W));
    let cropH = even(Math.round(rect.height * H));
    let cropX = Math.round(rect.x * W);
    if (mirror) cropX = W - cropX - cropW;
    cropX = clamp(cropX, 0, Math.max(0, W - cropW));
    const cropY = clamp(Math.round(rect.y * H), 0, Math.max(0, H - cropH));

    const ratio = preset?.ratio || null;
    let outW = ratio ? Math.round(preset?.width || cropW) : cropW;
    let outH = ratio ? Math.round(preset?.height || cropH) : cropH;
    const k = Math.min(1, MAX_OUTPUT / Math.max(outW, outH));
    outW = even(Math.floor((outW * k) / 2) * 2);
    outH = even(Math.floor((outH * k) / 2) * 2);

    return { cropX, cropY, cropW, cropH, outW, outH, stretch: outW !== cropW || outH !== cropH };
}

/** 图片输出按裁切像素，不拉伸、不限制到视频 1920 长边。 */
export function computeImageCropPlan(
    rect: CropRect,
    meta: { width: number; height: number },
    mirror: boolean,
): CropPlan {
    const W = meta.width;
    const H = meta.height;
    if (!W || !H) throw new Error('图片信息无效，无法执行裁剪');

    let cropW = Math.max(1, Math.round(rect.width * W));
    let cropH = Math.max(1, Math.round(rect.height * H));
    let cropX = Math.round(rect.x * W);
    if (mirror) cropX = W - cropX - cropW;
    cropX = clamp(cropX, 0, Math.max(0, W - cropW));
    const cropY = clamp(Math.round(rect.y * H), 0, Math.max(0, H - cropH));
    cropW = Math.min(cropW, W - cropX);
    cropH = Math.min(cropH, H - cropY);
    return { cropX, cropY, cropW, cropH, outW: cropW, outH: cropH, stretch: false };
}

export function containBox(containerW: number, containerH: number, mediaW: number, mediaH: number) {
    if (!containerW || !containerH || !mediaW || !mediaH) {
        return { left: 0, top: 0, width: containerW, height: containerH };
    }
    const containerRatio = containerW / containerH;
    const mediaRatio = mediaW / mediaH;
    if (containerRatio > mediaRatio) {
        const height = containerH;
        const width = height * mediaRatio;
        return { left: (containerW - width) / 2, top: 0, width, height };
    }
    const width = containerW;
    const height = width / mediaRatio;
    return { left: 0, top: (containerH - height) / 2, width, height };
}
