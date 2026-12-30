/** 情绪调节：情绪空间取点 + 提示词组装（轴以服务端为准：上激动 / 下平静 / 左亲近 / 右疏离） */

export const MOOD_ADJUST_NODE_NAME = '情绪调节';

export const MOOD_AXES = {
    excited: '激动',
    low: '平静',
    restrained: '亲近',
    expressive: '疏离',
    neutral: '中性',
} as const;

export type MoodPreset = {
    name: string;
    x: number;
    y: number;
};

/** 25 项情绪预设：名称 + 拨盘坐标，预览走本地笑脸，不拉外部模特图 */
export const MOOD_PRESETS: readonly MoodPreset[] = [
    { name: '欣然愉悦', x: -0.4, y: 0.7 },
    { name: '骤然错愕', x: -0.2, y: 0.85 },
    { name: '惊魂未定', x: -0.3, y: 0.9 },
    { name: '心跳骤停', x: -0.2, y: 1 },
    { name: '暴怒沉怒', x: 0.25, y: 0.8 },
    { name: '浅然莞尔', x: -0.5, y: 0.35 },
    { name: '难以置信', x: 0.1, y: 0.75 },
    { name: '受惊后退', x: -0.2, y: 0.85 },
    { name: '强忍悲戚', x: -0.3, y: -0.6 },
    { name: '隐忍愠怒', x: 0.3, y: 0.4 },
    { name: '含情凝望', x: -0.8, y: 0.2 },
    { name: '欲言又止', x: -0.6, y: 0 },
    { name: '淡然自若', x: -0.1, y: -0.15 },
    { name: '警觉审视', x: 0.55, y: 0.35 },
    { name: '眉宇凝霜', x: 0.6, y: 0.1 },
    { name: '满眼宠溺', x: -0.85, y: 0.3 },
    { name: '万般无奈', x: 0.1, y: -0.5 },
    { name: '触景伤情', x: -0.3, y: -0.55 },
    { name: '隐忍心伤', x: -0.2, y: -0.6 },
    { name: '冷眼漠然', x: 0.8, y: -0.2 },
    { name: '积郁憋闷', x: 0.2, y: -0.3 },
    { name: '默然垂泪', x: -0.2, y: -0.7 },
    { name: '疲惫失神', x: 0.25, y: -0.8 },
    { name: '哀悼压抑', x: -0.15, y: -0.75 },
    { name: '疏离冷淡', x: 0.9, y: -0.3 },
];

export const MOOD_PAD_STEPS = [-1, -0.5, 0, 0.5, 1] as const;

export type MoodBBox = {
    x: number;
    y: number;
    w: number;
    h: number;
};

export type MoodFace = {
    id: string;
    name: string;
    x: number;
    y: number;
    presetName: string;
    bbox?: MoodBBox;
};

export type MoodAdjustSettings = {
    faces: MoodFace[];
    selectedFaceId: string;
    analyzeModelId: string;
    analyzePlatformGroup: string;
    analyzeReasoningEffort: string;
    analyzeGeminiApiFormat: string;
    imageWidth: number;
    imageHeight: number;
    isActive: boolean;
};

const DEFAULT_PRESET = MOOD_PRESETS.find((item) => item.name === '淡然自若') ?? MOOD_PRESETS[12];

export function createMoodFace(
    index: number,
    point?: Pick<MoodFace, 'x' | 'y' | 'presetName' | 'bbox'>,
): MoodFace {
    return {
        id: `mood-face-${index}`,
        name: `角色${index}`,
        x: point?.x ?? DEFAULT_PRESET.x,
        y: point?.y ?? DEFAULT_PRESET.y,
        presetName: point?.presetName ?? DEFAULT_PRESET.name,
        ...(point?.bbox ? { bbox: point.bbox } : {}),
    };
}

export const DEFAULT_MOOD_ADJUST_SETTINGS: MoodAdjustSettings = {
    faces: [createMoodFace(1)],
    selectedFaceId: 'mood-face-1',
    analyzeModelId: '',
    analyzePlatformGroup: '',
    analyzeReasoningEffort: '',
    analyzeGeminiApiFormat: '',
    imageWidth: 0,
    imageHeight: 0,
    isActive: false,
};

function clampMood(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(-1, Math.min(1, value));
}

export function moodToExpression(x: number, y: number): string {
    const nx = clampMood(x);
    const ny = clampMood(y);
    const r = Math.hypot(nx, ny);
    if (r < 0.15) return MOOD_AXES.neutral;
    const vertical = Math.abs(ny) >= Math.abs(nx);
    const primary = vertical
        ? ny > 0
            ? MOOD_AXES.excited
            : MOOD_AXES.low
        : nx > 0
          ? MOOD_AXES.expressive
          : MOOD_AXES.restrained;
    const secondary = vertical
        ? nx > 0
            ? MOOD_AXES.expressive
            : nx < 0
              ? MOOD_AXES.restrained
              : null
        : ny > 0
          ? MOOD_AXES.excited
          : ny < 0
            ? MOOD_AXES.low
            : null;
    if (r < 0.45) return `偏${primary}`;
    if (r < 0.75 || !secondary) return primary;
    return `${primary}而${secondary}`;
}

export function nearestMoodPreset(x: number, y: number): MoodPreset | null {
    let best: MoodPreset | null = null;
    let bestDist = 0.18;
    for (const preset of MOOD_PRESETS) {
        const dist = Math.hypot(preset.x - x, preset.y - y);
        if (dist < bestDist) {
            best = preset;
            bestDist = dist;
        }
    }
    return best;
}

export function resolveMoodLabel(face: Pick<MoodFace, 'x' | 'y' | 'presetName'>): string {
    if (face.presetName.trim()) return face.presetName.trim();
    const preset = nearestMoodPreset(face.x, face.y);
    return preset?.name ?? moodToExpression(face.x, face.y);
}

export function pointFromPadEvent(clientX: number, clientY: number, rect: DOMRect): { x: number; y: number } {
    const x = clampMood(((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1);
    const y = clampMood(-(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1));
    return { x, y };
}

export function applyMoodPoint(x: number, y: number): Pick<MoodFace, 'x' | 'y' | 'presetName'> {
    const nx = clampMood(x);
    const ny = clampMood(y);
    return {
        x: nx,
        y: ny,
        presetName: nearestMoodPreset(nx, ny)?.name ?? '',
    };
}

function asBBox(raw: unknown): MoodBBox | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const src = raw as Record<string, unknown>;
    const x = Number(src.x);
    const y = Number(src.y);
    const w = Number(src.w ?? src.width);
    const h = Number(src.h ?? src.height);
    if (![x, y, w, h].every(Number.isFinite) || w < 1 || h < 1) return undefined;
    return { x, y, w, h };
}

function asFace(raw: unknown, index: number): MoodFace {
    const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const fallback = createMoodFace(index);
    const x = clampMood(typeof src.x === 'number' ? src.x : fallback.x);
    const y = clampMood(typeof src.y === 'number' ? src.y : fallback.y);
    const bbox = asBBox(src.bbox);
    return {
        id: typeof src.id === 'string' && src.id.trim() ? src.id : fallback.id,
        name: typeof src.name === 'string' && src.name.trim() ? src.name : fallback.name,
        x,
        y,
        presetName: typeof src.presetName === 'string' ? src.presetName : nearestMoodPreset(x, y)?.name ?? '',
        ...(bbox ? { bbox } : {}),
    };
}

export function normalizeMoodAdjustSettings(raw?: unknown): MoodAdjustSettings {
    const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const faces = Array.isArray(src.faces)
        ? src.faces.map((face, index) => asFace(face, index + 1))
        : [createMoodFace(1)];
    const selectedFaceId =
        typeof src.selectedFaceId === 'string' && faces.some((face) => face.id === src.selectedFaceId)
            ? src.selectedFaceId
            : faces[0]?.id ?? '';
    return {
        faces,
        selectedFaceId,
        analyzeModelId: typeof src.analyzeModelId === 'string' ? src.analyzeModelId : '',
        analyzePlatformGroup: typeof src.analyzePlatformGroup === 'string' ? src.analyzePlatformGroup : '',
        analyzeReasoningEffort: typeof src.analyzeReasoningEffort === 'string' ? src.analyzeReasoningEffort : '',
        analyzeGeminiApiFormat: typeof src.analyzeGeminiApiFormat === 'string' ? src.analyzeGeminiApiFormat : '',
        imageWidth: Number.isFinite(Number(src.imageWidth)) ? Math.max(0, Number(src.imageWidth)) : 0,
        imageHeight: Number.isFinite(Number(src.imageHeight)) ? Math.max(0, Number(src.imageHeight)) : 0,
        isActive: src.isActive === true,
    };
}

export function isMoodAdjustActive(raw?: unknown): boolean {
    return Boolean(raw && typeof raw === 'object' && (raw as { isActive?: unknown }).isActive === true);
}

export function mapObjectFitRect(
    fit: 'cover' | 'contain',
    containerW: number,
    containerH: number,
    imageW: number,
    imageH: number,
): { left: number; top: number; width: number; height: number } {
    const iw = Math.max(1, imageW);
    const ih = Math.max(1, imageH);
    const scale = (fit === 'cover' ? Math.max : Math.min)(containerW / iw, containerH / ih);
    const width = iw * scale;
    const height = ih * scale;
    return {
        left: (containerW - width) / 2,
        top: (containerH - height) / 2,
        width,
        height,
    };
}

export function pixelBBoxToDisplayRect(
    bbox: MoodBBox,
    imageW: number,
    imageH: number,
    containerW: number,
    containerH: number,
    fit: 'cover' | 'contain' = 'cover',
): { left: number; top: number; width: number; height: number } {
    const disp = mapObjectFitRect(fit, containerW, containerH, imageW, imageH);
    return {
        left: disp.left + (bbox.x / Math.max(1, imageW)) * disp.width,
        top: disp.top + (bbox.y / Math.max(1, imageH)) * disp.height,
        width: (bbox.w / Math.max(1, imageW)) * disp.width,
        height: (bbox.h / Math.max(1, imageH)) * disp.height,
    };
}

export function clientPointToImagePixel(
    clientX: number,
    clientY: number,
    container: DOMRect,
    imageW: number,
    imageH: number,
    fit: 'cover' | 'contain' = 'cover',
): { x: number; y: number } {
    const disp = mapObjectFitRect(fit, container.width, container.height, imageW, imageH);
    return {
        x: Math.max(0, Math.min(imageW, ((clientX - container.left - disp.left) / Math.max(1, disp.width)) * imageW)),
        y: Math.max(0, Math.min(imageH, ((clientY - container.top - disp.top) / Math.max(1, disp.height)) * imageH)),
    };
}

export function normalizePickBBox(a: { x: number; y: number }, b: { x: number; y: number }): MoodBBox {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

export function addMoodFaceFromBox(
    raw: unknown,
    bbox: MoodBBox,
    imageWidth: number,
    imageHeight: number,
): MoodAdjustSettings {
    const current = normalizeMoodAdjustSettings(raw);
    const onlyPlaceholder = current.faces.length === 1 && !current.faces[0].bbox;
    const face: MoodFace = onlyPlaceholder
        ? { ...current.faces[0], bbox }
        : { ...createMoodFace(current.faces.length + 1), bbox };
    const faces = onlyPlaceholder ? [face] : [...current.faces, face];
    return {
        ...current,
        faces,
        selectedFaceId: face.id,
        imageWidth: imageWidth || current.imageWidth,
        imageHeight: imageHeight || current.imageHeight,
    };
}

export function selectMoodFaceId(raw: unknown, faceId: string): MoodAdjustSettings {
    const current = normalizeMoodAdjustSettings(raw);
    if (!current.faces.some((face) => face.id === faceId)) return current;
    return { ...current, selectedFaceId: faceId };
}

export function selectedMoodFace(settings: MoodAdjustSettings): MoodFace | undefined {
    return settings.faces.find((face) => face.id === settings.selectedFaceId) ?? settings.faces[0];
}

export function formatMoodFaceCoords(bbox: MoodBBox): string {
    return `(${Math.round(bbox.x)},${Math.round(bbox.y)},${Math.round(bbox.w)}×${Math.round(bbox.h)})`;
}

export function relativeToPixelBBox(
    bbox: { x: number; y: number; w: number; h: number },
    width: number,
    height: number,
): MoodBBox {
    const iw = Math.max(1, width);
    const ih = Math.max(1, height);
    const x = Math.max(0, Math.min(iw - 1, bbox.x * iw));
    const y = Math.max(0, Math.min(ih - 1, bbox.y * ih));
    const w = Math.max(1, Math.min(iw - x, bbox.w * iw));
    const h = Math.max(1, Math.min(ih - y, bbox.h * ih));
    return { x, y, w, h };
}

export function buildMoodAdjustPrompt(raw?: unknown): string {
    const settings = normalizeMoodAdjustSettings(raw);
    const parts = settings.faces.map((face, index) => {
        const expression = resolveMoodLabel(face);
        if (face.bbox) {
            return `第${index + 1}个人脸参考图的坐标是${formatMoodFaceCoords(face.bbox)}设置成${expression}表情`;
        }
        return settings.faces.length === 1
            ? `设置成${expression}表情`
            : `第${index + 1}个角色设置成${expression}表情`;
    });
    return [
        '以参考图一（原图）为主参考图。',
        parts.join('；'),
        '。保持人物身份、年龄、脸型、五官、发型、服装与构图不变，不得出现文字与水印。',
    ].join('');
}
