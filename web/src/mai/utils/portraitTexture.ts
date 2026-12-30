/** 人像质感调节：五组档位 + 提示词组装（对齐 portrait_texture_adjustment，按本画布图生图链路提交） */

export type PortraitTextureGroupKey =
    | 'subject_scene_fusion'
    | 'lighting_fusion'
    | 'skin_texture'
    | 'surface_texture'
    | 'sharpness';

export type PortraitTextureGroup = {
    key: PortraitTextureGroupKey;
    title: string;
    options: readonly string[];
    default: string;
    intents: Record<string, string>;
};

export type PortraitTextureSettings = {
    subject_scene_fusion: string;
    lighting_fusion: string;
    skin_texture: string;
    surface_texture: string;
    sharpness: string;
    note: string;
    isActive: boolean;
};

export const PORTRAIT_TEXTURE_NODE_NAME = '人像质感调节';

export const PORTRAIT_TEXTURE_GROUPS: readonly PortraitTextureGroup[] = [
    {
        key: 'subject_scene_fusion',
        title: '人景融合',
        options: ['轻度对齐', '自然融合', '深度融合'],
        default: '自然融合',
        intents: {
            轻度对齐: '人物与背景仅做轻度贴合，尽量保持原图空间关系和边缘，不做场景重绘',
            自然融合: '人物与场景自然贴合，边缘过渡干净，保持原图空间关系，避免重绘背景',
            深度融合: '人物更深地融入环境光与景深，仍不改变构图、身份与背景主体',
        },
    },
    {
        key: 'lighting_fusion',
        title: '光影融合',
        options: ['柔和补光', '自然匹配', '氛围强化'],
        default: '自然匹配',
        intents: {
            柔和补光: '对人物做柔和补光，提亮暗部但不改变场景主光方向',
            自然匹配: '人物受光与场景光方向、色温、对比自然统一',
            氛围强化: '强化人物与场景的光影氛围，保留原图光位逻辑，避免戏剧化改脸',
        },
    },
    {
        key: 'skin_texture',
        title: '皮肤',
        options: ['清透修饰', '自然肤质', '真实肌理'],
        default: '自然肤质',
        intents: {
            清透修饰: '皮肤清透修饰，去掉油光与明显瑕疵，保留基本肤质，禁止厚磨皮',
            自然肤质: '皮肤质感自然，保留毛孔与细微纹理，去除油光与明显瑕疵，不过度磨皮',
            真实肌理: '强化真实肌理与毛孔细节，避免塑料感、滤镜感和过度锐化',
        },
    },
    {
        key: 'surface_texture',
        title: '纹理',
        options: ['柔和纹理', '自然纹理', '颗粒质感'],
        default: '自然纹理',
        intents: {
            柔和纹理: '服装与表面纹理略作柔化，避免脏噪和压缩颗粒',
            自然纹理: '服装、发丝与材质保持自然真实细节，避免塑料感',
            颗粒质感: '保留轻微胶片颗粒与材质层次，但不脏、不糊',
        },
    },
    {
        key: 'sharpness',
        title: '锐度',
        options: ['柔焦', '标准清晰', '高清锐化'],
        default: '标准清晰',
        intents: {
            柔焦: '整体略柔，五官仍可辨，避免糊成一张',
            标准清晰: '五官立体、眼神光清晰，发丝边缘干净',
            高清锐化: '提升细节清晰度，避免过锐白边和数字锐化伪影',
        },
    },
];

export const DEFAULT_PORTRAIT_TEXTURE_SETTINGS: PortraitTextureSettings = {
    subject_scene_fusion: '自然融合',
    lighting_fusion: '自然匹配',
    skin_texture: '自然肤质',
    surface_texture: '自然纹理',
    sharpness: '标准清晰',
    note: '',
    isActive: false,
};

const IDENTITY_LOCK =
    '保持人物身份、年龄、脸型、五官、发型、服装与构图不变，不改变背景主体关系，不得出现文字与水印。';

function pickOption(group: PortraitTextureGroup, value: unknown): string {
    const raw = typeof value === 'string' ? value.trim() : '';
    return group.options.includes(raw) ? raw : group.default;
}

export function normalizePortraitTextureSettings(raw?: unknown): PortraitTextureSettings {
    const src =
        raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const next: PortraitTextureSettings = { ...DEFAULT_PORTRAIT_TEXTURE_SETTINGS };
    for (const group of PORTRAIT_TEXTURE_GROUPS) {
        next[group.key] = pickOption(group, src[group.key]);
    }
    next.note = typeof src.note === 'string' ? src.note : '';
    next.isActive = src.isActive === true;
    return next;
}

export function isPortraitTextureActive(raw?: unknown): boolean {
    return Boolean(raw && typeof raw === 'object' && (raw as { isActive?: unknown }).isActive === true);
}

export function buildPortraitTexturePrompt(raw?: unknown): string {
    const settings = normalizePortraitTextureSettings(raw);
    const note = settings.note.trim();
    const parts = ['对参考图人像进行质感优化。'];
    if (note) parts.push(`补充要求：${note}。`);
    for (const group of PORTRAIT_TEXTURE_GROUPS) {
        const label = settings[group.key];
        const intent = group.intents[label] || label;
        parts.push(`${group.title}采用${label}，${intent}。`);
    }
    parts.push(IDENTITY_LOCK);
    return parts.join('');
}
