/** 人像精修参数树。界面、默认值、脏值判断都从这里推导。 */

export type SliderKind = 'amount' | 'shape';

export type RetouchSlider = {
    kind: 'slider';
    key: string;
    label: string;
    min: number;
    max: number;
    default: number;
    ends?: [string, string];
    requires?: string;
};

export type Swatch = { label: string; color: string };

export type RetouchTint = {
    kind: 'tint';
    key: string;
    colorKey: string;
    label: string;
    swatches: Swatch[];
    strength: number;
    default: number;
    requires?: string;
};

export type RetouchChoice = {
    kind: 'choice';
    key: string;
    label: string;
    options: { value: number; label: string }[];
    default: number;
};

export type RetouchControl = RetouchSlider | RetouchTint | RetouchChoice;

export type MakeupPreset = {
    id: string;
    label: string;
    values: Record<string, [string, number]>;
};

export type RetouchGroup = {
    id: string;
    label: string;
    controls: RetouchControl[];
    presets?: MakeupPreset[];
};

export type RetouchSection = {
    id: 'face' | 'makeup' | 'body';
    label: string;
    needs: 'face' | 'body';
    groups: RetouchGroup[];
};

export type RetouchParams = Record<string, number | string>;

const amount = (key: string, label: string, extra: Partial<RetouchSlider> = {}): RetouchSlider => ({
    kind: 'slider', key, label, min: 0, max: 100, default: 0, ...extra,
});

const shape = (key: string, label: string, extra: Partial<RetouchSlider> = {}): RetouchSlider => ({
    kind: 'slider', key, label, min: -100, max: 100, default: 0, ...extra,
});

const tint = (key: string, label: string, swatches: Swatch[], strength = 60): RetouchTint => ({
    kind: 'tint', key, colorKey: `${key}Color`, label, swatches, strength, default: 0,
});

const chip = (label: string, color: string): Swatch => ({ label, color });

export const LIP = {
    bean: '#b5646a', red: '#c22a35', peach: '#e8806f', rose: '#c2456b',
    maple: '#a8432f', plum: '#8a2f4c', nude: '#d99a8f',
};
export const BLUSH = {
    peach: '#f29b86', pink: '#f4a3b5', apricot: '#eeaa80', rose: '#e58099', brick: '#d17a66',
};
export const SHADOW = {
    earth: '#8a5a44', peach: '#d98f78', rose: '#b5607a', smoke: '#5a5560', gold: '#a67c45', plum: '#7a4a6e',
};
export const BROW = { black: '#2b2523', dark: '#4a3528', light: '#6f5038', ash: '#5e554e' };

export const PRESET_KEYS = ['lipstick', 'blush', 'eyeshadow', 'browTint'] as const;

export const MAKEUP_PRESETS: MakeupPreset[] = [
    { id: 'none', label: '无', values: {} },
    { id: 'clear', label: '清透', values: { lipstick: [LIP.nude, 35], blush: [BLUSH.pink, 25] } },
    { id: 'daily', label: '日常', values: { lipstick: [LIP.bean, 50], blush: [BLUSH.peach, 35], eyeshadow: [SHADOW.earth, 30], browTint: [BROW.dark, 30] } },
    { id: 'lively', label: '元气', values: { lipstick: [LIP.peach, 60], blush: [BLUSH.peach, 55], eyeshadow: [SHADOW.peach, 35] } },
    { id: 'rose', label: '玫瑰', values: { lipstick: [LIP.rose, 60], blush: [BLUSH.rose, 40], eyeshadow: [SHADOW.rose, 40] } },
    { id: 'retro', label: '复古', values: { lipstick: [LIP.red, 75], blush: [BLUSH.brick, 25], eyeshadow: [SHADOW.gold, 35], browTint: [BROW.black, 45] } },
    { id: 'smoky', label: '烟熏', values: { lipstick: [LIP.plum, 55], blush: [BLUSH.rose, 20], eyeshadow: [SHADOW.smoke, 70], browTint: [BROW.black, 50] } },
];

const eyeGate = { requires: 'eyeLightStyle' };

export const RETOUCH_SECTIONS: RetouchSection[] = [
    {
        id: 'face', label: '脸部精修', needs: 'face',
        groups: [
            {
                id: 'skin', label: '皮肤',
                controls: [
                    amount('smooth', '质感磨皮'),
                    amount('texture', '皮肤纹理'),
                    amount('glow', '皮肤透亮'),
                    amount('rosy', '皮肤红润'),
                    amount('whiten', '皮肤美白'),
                ],
            },
            {
                id: 'eyes', label: '眼睛',
                controls: [
                    amount('eyeBag', '祛黑眼圈'),
                    amount('eyeBright', '亮眼'),
                    shape('eyeSize', '眼睛大小'),
                    shape('eyeWidth', '眼宽'),
                    shape('eyeHeight', '眼高'),
                    shape('eyeDistance', '眼距'),
                    shape('eyeTilt', '眼睛倾斜'),
                    shape('eyeLift', '眼睛上下'),
                ],
            },
            {
                id: 'brows', label: '眉毛',
                controls: [
                    shape('browHeight', '眉毛上下'),
                    shape('browDistance', '眉毛间距'),
                    shape('browThick', '眉毛粗细'),
                    shape('browTilt', '眉毛倾斜'),
                    amount('browDeepen', '眉毛增强'),
                ],
            },
            {
                id: 'nose', label: '鼻子',
                controls: [
                    shape('noseSize', '鼻子大小'),
                    shape('noseWing', '鼻翼'),
                    shape('noseBridge', '鼻梁'),
                    shape('noseRoot', '山根'),
                    shape('noseTip', '鼻尖'),
                    shape('noseLength', '鼻子长短'),
                ],
            },
            {
                id: 'lips', label: '嘴唇',
                controls: [
                    shape('mouthSize', '嘴巴大小'),
                    shape('mouthWidth', '嘴巴宽度'),
                    shape('mouthLift', '嘴巴上下'),
                    shape('smile', '嘴角调整'),
                    shape('upperLip', '丰上唇'),
                    shape('lowerLip', '丰下唇'),
                    amount('lipColor', '唇色增强'),
                    amount('teeth', '牙齿美白'),
                ],
            },
            {
                id: 'contour', label: '脸型',
                controls: [
                    amount('faceSlim', '小脸'),
                    amount('vFace', 'V 脸'),
                    shape('faceWidth', '脸部宽度'),
                    shape('forehead', '额头'),
                    shape('chin', '下巴高度'),
                    shape('cheekbone', '颧骨'),
                    shape('jaw', '下颌'),
                    shape('temple', '太阳穴'),
                    shape('midFace', '中庭'),
                    shape('lowerFace', '下庭'),
                    shape('philtrum', '人中'),
                ],
            },
        ],
    },
    {
        id: 'makeup', label: '妆容', needs: 'face',
        groups: [
            {
                id: 'makeup', label: '彩妆', presets: MAKEUP_PRESETS,
                controls: [
                    tint('lipstick', '口红', [
                        chip('豆沙', LIP.bean), chip('正红', LIP.red), chip('蜜桃', LIP.peach),
                        chip('玫瑰', LIP.rose), chip('枫叶', LIP.maple), chip('梅子', LIP.plum), chip('裸粉', LIP.nude),
                    ]),
                    tint('blush', '腮红', [
                        chip('蜜桃', BLUSH.peach), chip('粉嫩', BLUSH.pink), chip('杏色', BLUSH.apricot),
                        chip('玫瑰', BLUSH.rose), chip('砖红', BLUSH.brick),
                    ], 40),
                    tint('eyeshadow', '眼影', [
                        chip('大地', SHADOW.earth), chip('蜜桃', SHADOW.peach), chip('玫瑰', SHADOW.rose),
                        chip('烟灰', SHADOW.smoke), chip('金棕', SHADOW.gold), chip('梅紫', SHADOW.plum),
                    ], 45),
                    tint('browTint', '眉色', [
                        chip('自然黑', BROW.black), chip('深棕', BROW.dark), chip('浅棕', BROW.light), chip('灰棕', BROW.ash),
                    ], 50),
                    tint('irisTint', '美瞳', [
                        chip('棕', '#7a4a2a'), chip('灰', '#8a9199'), chip('蓝', '#4a78b0'),
                        chip('绿', '#5f8f6a'), chip('紫', '#7f63a8'), chip('琥珀', '#b07a2e'),
                    ]),
                ],
            },
            {
                id: 'eyeLight', label: '眼神光',
                controls: [
                    { kind: 'choice', key: 'eyeLightStyle', label: '样式', default: 0, options: [
                        { value: 0, label: '无' }, { value: 1, label: '圆点' }, { value: 2, label: '窗光' },
                        { value: 3, label: '环形' }, { value: 4, label: '星芒' }, { value: 5, label: '双点' },
                    ] },
                    amount('eyeLightAmount', '强度', { default: 70, ...eyeGate }),
                    amount('eyeLightSize', '大小', { default: 40, ...eyeGate }),
                    shape('eyeLightX', '水平位置', { default: 25, ...eyeGate }),
                    shape('eyeLightY', '垂直位置', { default: 30, ...eyeGate }),
                    shape('eyeLightRotate', '旋转', eyeGate),
                ],
            },
        ],
    },
    {
        id: 'body', label: '身材塑形', needs: 'body',
        groups: [
            {
                id: 'upper', label: '上身',
                controls: [
                    shape('bodySlim', '身形胖瘦', { ends: ['胖', '瘦'] }),
                    shape('waist', '腰部粗细', { ends: ['粗', '细'] }),
                    shape('hip', '胯部宽窄', { ends: ['宽', '窄'] }),
                    shape('chest', '胸部大小', { ends: ['小', '大'] }),
                    shape('shoulderWidth', '肩膀宽度', { ends: ['窄', '宽'] }),
                    shape('squareShoulder', '肩型', { ends: ['溜肩', '直角肩'] }),
                    shape('armSlim', '手臂粗细', { ends: ['粗', '细'] }),
                    shape('headSmall', '头部大小', { ends: ['大', '小'] }),
                ],
            },
            {
                id: 'lower', label: '下身',
                controls: [
                    shape('legSlim', '腿部粗细', { ends: ['粗', '细'] }),
                    shape('legLength', '腿长', { ends: ['短', '长'] }),
                    shape('heighten', '身高', { ends: ['矮', '高'] }),
                ],
            },
        ],
    },
];

export const RETOUCH_CONTROLS: RetouchControl[] = RETOUCH_SECTIONS.flatMap((section) => section.groups.flatMap((group) => group.controls));

export const MAX_FACES = 4;

export function createDefaultParams(): RetouchParams {
    const params: RetouchParams = {};
    for (const control of RETOUCH_CONTROLS) {
        params[control.key] = control.default;
        if (control.kind === 'tint') params[control.colorKey] = control.swatches[0].color;
    }
    return params;
}

export function isControlActive(control: RetouchControl, params: RetouchParams): boolean {
    if (control.kind !== 'choice' && control.requires && !Number(params[control.requires])) return false;
    return (params[control.key] ?? control.default) !== control.default;
}

export function hasRetouchChanges(params: RetouchParams): boolean {
    return RETOUCH_CONTROLS.some((control) => isControlActive(control, params));
}

export function applyMakeupPreset(params: RetouchParams, preset: MakeupPreset): RetouchParams {
    const next = { ...params };
    for (const key of PRESET_KEYS) {
        const hit = preset.values[key];
        next[key] = hit ? hit[1] : 0;
        if (hit) next[`${key}Color`] = hit[0];
    }
    return next;
}

export function isMakeupPresetActive(params: RetouchParams, preset: MakeupPreset): boolean {
    return PRESET_KEYS.every((key) => {
        const hit = preset.values[key];
        return hit ? params[key] === hit[1] && params[`${key}Color`] === hit[0] : Number(params[key]) === 0;
    });
}

export function hexToRgb(hex: string): [number, number, number] {
    const match = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!match) return [1, 1, 1];
    const n = parseInt(match[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export type GpuParams = Record<string, number | [number, number, number]>;

/** 滑杆数值收成 GPU 用的 -1..1 / 0..1。 */
export function normalizeParams(raw: RetouchParams): GpuParams {
    const out: GpuParams = {};
    for (const control of RETOUCH_CONTROLS) {
        const value = Number(raw[control.key]);
        if (control.kind === 'choice') {
            out[control.key] = Number.isFinite(value) ? value : 0;
            continue;
        }
        const lo = control.kind === 'tint' ? 0 : control.min;
        const hi = control.kind === 'tint' ? 100 : control.max;
        const clamped = Math.min(hi, Math.max(lo, Number.isFinite(value) ? value : control.default));
        out[control.key] = clamped / 100;
        if (control.kind === 'tint') out[control.colorKey] = hexToRgb(String(raw[control.colorKey] || ''));
    }
    return out;
}

export function sliderReadout(control: RetouchSlider, value: number): string {
    if (!control.ends) return String(value);
    if (value === 0) return '0';
    const word = value < 0 ? control.ends[0] : control.ends[1];
    return `${word} ${Math.abs(value)}`;
}
