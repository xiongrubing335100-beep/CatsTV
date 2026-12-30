/**
 * 画布多角度：面板仍用旋转 / 倾斜 / 缩放，发送与内置提示词按即梦 view_control
 * （yaw 0–360 顺时针、pitch −30–60）映射。ComfyUI-qwenmultiangle 的 0–360 标签仍给 RH 节点用。
 * @see https://github.com/jtydhr88/ComfyUI-qwenmultiangle/blob/master/nodes.py
 */

export const QWEN_MULTIANGLE_H_MIN = 0;
export const QWEN_MULTIANGLE_H_MAX = 360;
export const QWEN_MULTIANGLE_V_MIN = -30;
export const QWEN_MULTIANGLE_V_MAX = 60;
export const QWEN_MULTIANGLE_Z_MIN = 0;
export const QWEN_MULTIANGLE_Z_MAX = 10;

export const WAVESPEED_MULTIANGLE_ROTATION_MIN = -90;
export const WAVESPEED_MULTIANGLE_ROTATION_MAX = 90;
export const WAVESPEED_MULTIANGLE_TILT_MIN = -30;
export const WAVESPEED_MULTIANGLE_TILT_MAX = 60;
export const WAVESPEED_MULTIANGLE_DISTANCE_MIN = 0;
export const WAVESPEED_MULTIANGLE_DISTANCE_MAX = 2;

export interface WaveSpeedMultiAngleConfigLike {
    rotation: number;
    tilt: number;
    scale: number;
    isActive: boolean;
    viewMode?: 'subject' | 'camera';
    sceneMode?: 'character' | 'architecture';
    angleProtocol?: 'wavespeed-v1';
}

export interface WaveSpeedMultiAngleParams {
    horizontal_angle: number;
    vertical_angle: number;
    distance: 0 | 1 | 2;
}

/** 即梦九宫格预设：源码 8623 字面量，yaw 0=正视、顺时针；pitch 正俯负仰。 */
export const JIMENG_MULTI_ANGLE_PRESETS = Object.freeze([
    { key: 'top-left', yaw: 315, pitch: 30, zh: '左上', en: 'upper-left high angle' },
    { key: 'top', yaw: 0, pitch: 60, zh: '俯视', en: 'high-angle overhead view' },
    { key: 'top-right', yaw: 45, pitch: 30, zh: '右上', en: 'upper-right high angle' },
    { key: 'left', yaw: 270, pitch: 0, zh: '左视', en: 'left side view' },
    { key: 'front', yaw: 0, pitch: 0, zh: '正视', en: 'front view' },
    { key: 'right', yaw: 90, pitch: 0, zh: '右视', en: 'right side view' },
    { key: 'bottom-left', yaw: 315, pitch: -30, zh: '左下', en: 'lower-left low angle' },
    { key: 'bottom', yaw: 0, pitch: -30, zh: '仰视', en: 'low-angle view looking up' },
    { key: 'bottom-right', yaw: 45, pitch: -30, zh: '右下', en: 'lower-right low angle' },
] as const);

/** 即梦打开面板时的默认机位：三分之四侧俯视。 */
export const JIMENG_DEFAULT_POSE = Object.freeze({ yaw: 60, pitch: 35 });

/** 即梦正视位（与原图同视角）。 */
export const JIMENG_FRONT_VIEW = Object.freeze({ yaw: 0, pitch: 0 });

export interface JimengViewControl {
    yaw: number;
    pitch: number;
}

export type JimengMultiAnglePreset = (typeof JIMENG_MULTI_ANGLE_PRESETS)[number];

const clampNumber = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(max, value));

/** 旧版把 scale 当 0.5–2 的连续 zoom，且 0.65 被当作“广角”。迁移为专用模型的 0/1/2 景别。 */
export function legacyScaleToWaveSpeedDistance(scale: number): 0 | 1 | 2 {
    if (!Number.isFinite(scale)) return 1;
    if (scale <= 0.7) return 2;
    if (scale >= 1.45) return 0;
    return 1;
}

/** 将旧存档和面板临时值统一为 qiaodomayi 使用的 WaveSpeed 参数域。 */
export function normalizeWaveSpeedMultiAngleConfig<T extends WaveSpeedMultiAngleConfigLike>(
    config: T,
): T & { viewMode: 'subject' | 'camera'; angleProtocol: 'wavespeed-v1' } {
    const rawRotation = Number.isFinite(config.rotation) ? config.rotation : JIMENG_DEFAULT_POSE.yaw;
    const wrappedRotation = ((rawRotation % 360) + 360) % 360;
    const signedRotation = wrappedRotation > 180 ? wrappedRotation - 360 : wrappedRotation;
    const distance = config.angleProtocol === 'wavespeed-v1'
        ? Math.round(clampNumber(config.scale, WAVESPEED_MULTIANGLE_DISTANCE_MIN, WAVESPEED_MULTIANGLE_DISTANCE_MAX))
        : legacyScaleToWaveSpeedDistance(config.scale);

    return {
        ...config,
        rotation: Math.round(clampNumber(signedRotation, WAVESPEED_MULTIANGLE_ROTATION_MIN, WAVESPEED_MULTIANGLE_ROTATION_MAX)),
        tilt: Math.round(clampNumber(
            Number.isFinite(config.tilt) ? config.tilt : JIMENG_DEFAULT_POSE.pitch,
            WAVESPEED_MULTIANGLE_TILT_MIN,
            WAVESPEED_MULTIANGLE_TILT_MAX,
        )),
        scale: distance,
        viewMode: config.viewMode === 'camera' ? 'camera' : 'subject',
        angleProtocol: 'wavespeed-v1',
    };
}

/**
 * qiaodomayi / WaveSpeed：主体右转 = 相机绕左，所以主体模式水平角取反；
 * 摄像头模式按面板旋转原样发送。倾斜不镜像。
 */
export function toWaveSpeedMultiAngleParams(
    config: WaveSpeedMultiAngleConfigLike,
): WaveSpeedMultiAngleParams {
    const normalized = normalizeWaveSpeedMultiAngleConfig(config);
    const rotation = Math.round(normalized.rotation);
    return {
        horizontal_angle: normalized.viewMode === 'camera' ? rotation : -rotation,
        vertical_angle: Math.round(normalized.tilt),
        distance: normalized.scale as 0 | 1 | 2,
    };
}

export function normalizeJimengYaw(angle: number): number {
    return ((Math.round(angle) % 360) + 360) % 360;
}

/**
 * 面板旋转 / 倾斜 → 即梦 view_control。
 * 主体模式水平角取反后再归一到 [0, 360)；倾斜不镜像，范围与即梦 pitch 一致。
 */
export function toJimengViewControl(
    config: WaveSpeedMultiAngleConfigLike,
): JimengViewControl {
    const params = toWaveSpeedMultiAngleParams(config);
    return {
        yaw: normalizeJimengYaw(params.horizontal_angle),
        pitch: Math.round(clampNumber(
            params.vertical_angle,
            WAVESPEED_MULTIANGLE_TILT_MIN,
            WAVESPEED_MULTIANGLE_TILT_MAX,
        )),
    };
}

export function matchJimengPreset(
    yaw: number,
    pitch: number,
): JimengMultiAnglePreset | undefined {
    const y = normalizeJimengYaw(yaw);
    const p = Math.round(pitch);
    return JIMENG_MULTI_ANGLE_PRESETS.find((preset) => preset.yaw === y && preset.pitch === p);
}

export function jimengPitchToLabel(pitch: number): string {
    const v = clampNumber(Math.round(pitch), WAVESPEED_MULTIANGLE_TILT_MIN, WAVESPEED_MULTIANGLE_TILT_MAX);
    if (v < -15) return 'low-angle view looking up';
    if (v < 15) return 'eye-level view';
    if (v < 45) return 'elevated view looking down';
    return 'high-angle view looking down';
}

export function jimengYawToZh(yaw: number): string {
    const y = normalizeJimengYaw(yaw);
    if (y < 22.5 || y >= 337.5) return '正视';
    if (y < 67.5) return '右前';
    if (y < 112.5) return '右视';
    if (y < 157.5) return '右后';
    if (y < 202.5) return '背视';
    if (y < 247.5) return '左后';
    if (y < 292.5) return '左视';
    return '左前';
}

export function jimengPitchToZh(pitch: number): string {
    const v = clampNumber(Math.round(pitch), WAVESPEED_MULTIANGLE_TILT_MIN, WAVESPEED_MULTIANGLE_TILT_MAX);
    if (v <= -15) return '仰视';
    if (v < 15) return '平视';
    if (v < 45) return '略俯视';
    return '俯视';
}

export function waveSpeedHorizontalAngleToLabel(angle: number): string {
    const h = clampNumber(Math.round(angle), -90, 90);
    if (h <= -68) return 'left side view';
    if (h <= -23) return 'left three-quarter view';
    if (h < 23) return 'front view';
    if (h < 68) return 'right three-quarter view';
    return 'right side view';
}

export function waveSpeedVerticalAngleToLabel(angle: number): string {
    const v = clampNumber(Math.round(angle), -30, 60);
    if (v < -15) return 'low-angle view looking up';
    if (v < 15) return 'eye-level view';
    if (v < 45) return 'elevated view';
    return 'high-angle view looking down';
}

export function waveSpeedDistanceToLabel(distance: number): string {
    const d = Math.round(clampNumber(distance, 0, 2));
    return d === 0 ? 'close-up' : d === 1 ? 'medium shot' : 'wide shot';
}

/**
 * 换机位时防止主体被拎离支撑面。俯视越大，模型越容易浮空，约束也越强。
 */
export function buildWaveSpeedGroundingConstraint(verticalAngle: number): string {
    const tilt = clampNumber(Math.round(verticalAngle), WAVESPEED_MULTIANGLE_TILT_MIN, WAVESPEED_MULTIANGLE_TILT_MAX);
    const shared = [
        'orbit the camera around the same scene instead of isolating the subject',
        'keep the subject physically grounded on its original supporting surface (ground, table, rock, water, stand, or any rest plane in the reference)',
        'maintain rest contact, contact shadow, and gravity',
        'do not levitate, hover, or lift the subject into the air',
        'only the camera viewpoint changes; the subject world position stays the same',
    ];
    if (tilt >= 45) {
        shared.push(
            'high-angle grounding: from this overhead view the subject must still sit on the supporting plane with a visible contact patch, not floating above empty space',
        );
    } else if (tilt >= 20) {
        shared.push(
            'elevated grounding: keep the base of the subject touching the support as seen from above',
        );
    } else if (tilt <= -15) {
        shared.push(
            'low-angle grounding: the subject still rests on the original support; do not lift its base off the ground',
        );
    }
    return shared.join(', ');
}

/** 即梦水平环绕：0 正面，顺时针 45 右前 / 90 右视 / 270 左视 / 315 左前。 */
export function jimengYawToLabel(yaw: number): string {
    return horizontalAngleToLabel(normalizeJimengYaw(yaw));
}

/** 非专用模型的回退提示：数值走即梦 view_control，景别仍用面板缩放档。 */
export function buildWaveSpeedMultiAngleFallbackPrompt(
    config: WaveSpeedMultiAngleConfigLike,
): string {
    const view = toJimengViewControl(config);
    const params = toWaveSpeedMultiAngleParams(config);
    const preset = matchJimengPreset(view.yaw, view.pitch);
    const yawLabel = preset?.en ?? jimengYawToLabel(view.yaw);
    const pitchLabel = jimengPitchToLabel(view.pitch);
    const distanceLabel = waveSpeedDistanceToLabel(params.distance);
    const presetClause = preset
        ? `preset ${preset.key} (${preset.zh} / ${preset.en})`
        : `nearest orbit ${jimengYawToLabel(view.yaw)}`;
    return [
        'MULTI-ANGLE CAMERA CONTROL — follow these view_control values exactly',
        `view_control yaw ${view.yaw}° (${yawLabel})`,
        `view_control pitch ${view.pitch}° (${pitchLabel})`,
        presetClause,
        'yaw 0 is the original front view and increases clockwise: 45 front-right, 90 right, 270 left, 315 front-left',
        'pitch 0 is eye-level, positive looks down to 60, negative looks up to -30',
        `distance ${params.distance} (${distanceLabel})`,
        'rephotograph the same scene from this camera orbit and framing',
        buildWaveSpeedGroundingConstraint(view.pitch),
        'reconstruct newly visible and occluded surfaces of both the subject and its supporting surface consistently',
        'preserve identity, geometry, proportions, colors, materials, outfit, illustration style, lighting, and the original environment layout',
        'do not restage the subject onto a new empty background',
        'do not keep the original camera viewpoint, do not duplicate the subject, no contact sheet, no labels',
    ].join(', ');
}

/** 与 nodes.py 一致的水平方向文案 */
export function horizontalAngleToLabel(h: number): string {
    const hAngle = ((Math.round(h) % 360) + 360) % 360;
    if (hAngle < 22.5 || hAngle >= 337.5) return 'front view';
    if (hAngle < 67.5) return 'front-right quarter view';
    if (hAngle < 112.5) return 'right side view';
    if (hAngle < 157.5) return 'back-right quarter view';
    if (hAngle < 202.5) return 'back view';
    if (hAngle < 247.5) return 'back-left quarter view';
    if (hAngle < 292.5) return 'left side view';
    return 'front-left quarter view';
}

/** 与 nodes.py 一致的垂直方向文案 */
export function verticalAngleToLabel(v: number): string {
    const vertical_angle = Math.max(QWEN_MULTIANGLE_V_MIN, Math.min(QWEN_MULTIANGLE_V_MAX, Math.round(v)));
    if (vertical_angle < -15) return 'low-angle shot';
    if (vertical_angle < 15) return 'eye-level shot';
    if (vertical_angle < 45) return 'elevated shot';
    return 'high-angle shot';
}

/** 与 nodes.py 一致的景别文案 */
export function zoomToDistanceLabel(z: number): string {
    const zoom = Math.max(QWEN_MULTIANGLE_Z_MIN, Math.min(QWEN_MULTIANGLE_Z_MAX, z));
    if (zoom < 2) return 'wide shot';
    if (zoom < 6) return 'medium shot';
    return 'close-up';
}

/** 与节点输出的 prompt 片段一致（前导空格 + 三段英文） */
export function buildQwenMultianglePromptSnippet(h: number, v: number, z: number): string {
    return ` ${horizontalAngleToLabel(h)} ${verticalAngleToLabel(v)} ${zoomToDistanceLabel(z)}`;
}

/**
 * 画布多角度滑杆 scale（0.5–2.0）→ Qwen 节点 zoom 整数 0–10，用于与 zoomToDistanceLabel 一致。
 */
export function scaleToQwenZoom(scale: number): number {
    const s = Math.max(0.5, Math.min(2, scale));
    return Math.round(((s - 0.5) / 1.5) * 10);
}

/**
 * 数据化机位句：显式角度 + zoom 档位 + 与 ComfyUI-qwenmultiangle nodes.py 一致的三段英文标签。
 * horizontalDeg 应为提示词用方位（与 rotationForPrompt 之后一致）。
 */
export function buildMultiAngleDataDrivenPrompt(
    horizontalDeg: number,
    verticalDeg: number,
    scale: number
): string {
    const h = ((Math.round(horizontalDeg) % 360) + 360) % 360;
    const p = Math.round(verticalDeg);
    const z = scaleToQwenZoom(scale);
    const hTag = horizontalAngleToLabel(h);
    const vTag = verticalAngleToLabel(verticalDeg);
    const zTag = zoomToDistanceLabel(z);
    return `azimuth ${h}°, pitch ${p}°, zoom ${z}/10, ${hTag}, ${vTag}, ${zTag}`;
}

export const HORIZONTAL_PRESET_OPTIONS: Array<{ label: string; angle: number }> = [
    { label: 'front view', angle: 0 },
    { label: 'front-right quarter view', angle: 45 },
    { label: 'right side view', angle: 90 },
    { label: 'back-right quarter view', angle: 135 },
    { label: 'back view', angle: 180 },
    { label: 'back-left quarter view', angle: 225 },
    { label: 'left side view', angle: 270 },
    { label: 'front-left quarter view', angle: 315 },
];

export const VERTICAL_PRESET_OPTIONS: Array<{ label: string; angle: number }> = [
    { label: 'low-angle shot', angle: -22 },
    { label: 'eye-level shot', angle: 0 },
    { label: 'elevated shot', angle: 30 },
    { label: 'high-angle shot', angle: 52 },
];

export const ZOOM_PRESET_OPTIONS: Array<{ label: string; zoom: number }> = [
    { label: 'wide shot', zoom: 1 },
    { label: 'medium shot', zoom: 4 },
    { label: 'close-up', zoom: 8 },
];
