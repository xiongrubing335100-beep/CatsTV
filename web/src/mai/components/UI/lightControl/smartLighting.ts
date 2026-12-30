import type { LightingSettings, SceneLight, SceneLightRole } from './types';
import {
  angleToLightingPatch,
  azElToPosition,
  positionToAzEl,
  resolveLightingAngle,
} from './relightMapping';

export const LIGHT_ROLE_LABEL: Record<SceneLightRole, string> = {
  key: '主光',
  fill: '补光',
  rim: '轮廓光',
  back: '背光',
  ambient: '灯光',
  point: '灯光',
};

export const LIGHT_PALETTE = [
  { name: 'warm_candle', label: '烛光暖黄', hex: '#FFB347' },
  { name: 'warm_tungsten', label: '钨丝灯', hex: '#FFC58A' },
  { name: 'warm_sunset', label: '夕阳橙', hex: '#FF9F43' },
  { name: 'warm_golden', label: '金色', hex: '#FFD700' },
  { name: 'warm_fire', label: '火焰橙红', hex: '#FF6B35' },
  { name: 'warm_amber', label: '琥珀色', hex: '#FFBF00' },
  { name: 'neutral_daylight', label: '标准日光', hex: '#FFFFFF' },
  { name: 'neutral_soft', label: '柔和白光', hex: '#F2F2F2' },
  { name: 'cool_moon', label: '月光蓝', hex: '#CFE9FF' },
  { name: 'cool_overcast', label: '阴天冷光', hex: '#DDE6F2' },
  { name: 'cool_blue', label: '冷蓝光', hex: '#A7C7E7' },
  { name: 'cool_ice', label: '冰蓝', hex: '#B0E0E6' },
  { name: 'cool_midnight', label: '午夜蓝', hex: '#191970' },
  { name: 'neon_pink', label: '霓虹粉', hex: '#FF4FD8' },
  { name: 'neon_purple', label: '霓虹紫', hex: '#8B5CF6' },
  { name: 'cyber_blue', label: '赛博蓝', hex: '#00E5FF' },
  { name: 'neon_green', label: '霓虹绿', hex: '#39FF14' },
  { name: 'neon_orange', label: '霓虹橙', hex: '#FF6600' },
] as const;

const COLOR_HEX: Record<string, string> = {
  ...Object.fromEntries(LIGHT_PALETTE.map((item) => [item.name, item.hex])),
  black: '#000000',
};

const POSITION_MAP: Record<string, { rotationX: number; rotationY: number }> = {
  front: { rotationX: 0, rotationY: 0 },
  front_left: { rotationX: 0, rotationY: -45 },
  front_right: { rotationX: 0, rotationY: 45 },
  front_left_high: { rotationX: 45, rotationY: -45 },
  front_right_low: { rotationX: -20, rotationY: 45 },
  front_top: { rotationX: 45, rotationY: 0 },
  left: { rotationX: 0, rotationY: -90 },
  right: { rotationX: 0, rotationY: 90 },
  back: { rotationX: 0, rotationY: 180 },
  top: { rotationX: 90, rotationY: 0 },
  top_side: { rotationX: 60, rotationY: -45 },
  bottom: { rotationX: -90, rotationY: 0 },
  side: { rotationX: 0, rotationY: -90 },
  side_low: { rotationX: -20, rotationY: -90 },
  center_low: { rotationX: -45, rotationY: 0 },
  all: { rotationX: 0, rotationY: 0 },
};

export const LIGHT_LAYOUT_PRESETS = [
  { name: 'three_point', label: '三点布光', lights: [
    { role: 'key', position: 'front_left', intensity: 1, color: 'neutral_daylight' },
    { role: 'fill', position: 'front_right', intensity: 0.5, color: 'neutral_soft' },
    { role: 'rim', position: 'back', intensity: 0.8, color: 'cool_moon' },
  ] },
  { name: 'rembrandt', label: '伦勃朗布光', lights: [
    { role: 'key', position: 'front_left_high', intensity: 1, color: 'warm_tungsten' },
    { role: 'fill', position: 'front_right', intensity: 0.2, color: 'neutral_soft' },
  ] },
  { name: 'split', label: '分割光', lights: [
    { role: 'key', position: 'left', intensity: 1, color: 'neutral_daylight' },
  ] },
  { name: 'top_drama', label: '顶光戏剧', lights: [
    { role: 'key', position: 'top', intensity: 1.2, color: 'cool_overcast' },
  ] },
  { name: 'anime_soft', label: '动漫柔光', lights: [
    { role: 'key', position: 'front', intensity: 0.8, color: 'neutral_soft' },
    { role: 'fill', position: 'top', intensity: 0.4, color: 'neutral_soft' },
  ] },
  { name: 'cyberpunk', label: '赛博朋克', lights: [
    { role: 'key', position: 'left', intensity: 0.9, color: 'neon_pink' },
    { role: 'rim', position: 'right', intensity: 1, color: 'cyber_blue' },
  ] },
  { name: 'natural_light', label: '自然光', lights: [
    { role: 'key', position: 'front_top', intensity: 0.9, color: 'neutral_daylight' },
    { role: 'ambient', position: 'all', intensity: 0.3, color: 'neutral_soft' },
  ] },
  { name: 'golden_hour', label: '黄金时刻', lights: [
    { role: 'key', position: 'side_low', intensity: 1.2, color: 'warm_golden' },
    { role: 'fill', position: 'front', intensity: 0.2, color: 'warm_tungsten' },
  ] },
  { name: 'blue_hour', label: '蓝调时刻', lights: [
    { role: 'key', position: 'top', intensity: 0.7, color: 'cool_blue' },
    { role: 'ambient', position: 'all', intensity: 0.4, color: 'cool_blue' },
  ] },
  { name: 'high_key', label: '高调光', lights: [
    { role: 'key', position: 'front_left', intensity: 1, color: 'neutral_daylight' },
    { role: 'fill', position: 'front_right', intensity: 0.8, color: 'neutral_soft' },
    { role: 'ambient', position: 'top', intensity: 0.5, color: 'neutral_daylight' },
  ] },
  { name: 'low_key', label: '低调光', lights: [
    { role: 'key', position: 'side', intensity: 1, color: 'neutral_daylight' },
    { role: 'fill', position: 'front', intensity: 0.1, color: 'neutral_soft' },
  ] },
  { name: 'rim_light', label: '轮廓光', lights: [
    { role: 'rim', position: 'back', intensity: 1, color: 'neutral_daylight' },
    { role: 'fill', position: 'front', intensity: 0.1, color: 'neutral_soft' },
  ] },
  { name: 'silhouette', label: '剪影', lights: [
    { role: 'rim', position: 'back', intensity: 1, color: 'neutral_daylight' },
  ] },
  { name: 'neon', label: '霓虹灯', lights: [
    { role: 'key', position: 'left', intensity: 1, color: 'neon_purple' },
    { role: 'fill', position: 'right', intensity: 0.8, color: 'neon_pink' },
  ] },
  { name: 'practical', label: '实景光', lights: [
    { role: 'point', position: 'center_low', intensity: 0.8, color: 'warm_candle' },
  ] },
  { name: 'chiaroscuro', label: '明暗对比', lights: [
    { role: 'key', position: 'top_side', intensity: 1, color: 'warm_tungsten' },
    { role: 'ambient', position: 'all', intensity: 0.05, color: 'black' },
  ] },
  { name: 'campfire', label: '篝火光', lights: [
    { role: 'key', position: 'center_low', intensity: 1, color: 'warm_fire' },
    { role: 'fill', position: 'front_top', intensity: 0.3, color: 'warm_amber' },
    { role: 'rim', position: 'back', intensity: 0.2, color: 'warm_sunset' },
  ] },
  { name: 'moonlight_mystery', label: '月夜神秘', lights: [
    { role: 'key', position: 'top', intensity: 0.6, color: 'cool_midnight' },
    { role: 'rim', position: 'back', intensity: 0.8, color: 'cool_ice' },
    { role: 'fill', position: 'front', intensity: 0.1, color: 'cool_moon' },
  ] },
] as const;

const INTENSITY_MAX = 1.2;
const MAX_LIGHTS = 4;
let lightSeq = 0;

const wrapAzimuth = (deg: number) => ((deg % 360) + 360) % 360;

export function intensityToSlider(intensity: number): number {
  return Math.round(((intensity ?? 1) * 10) / INTENSITY_MAX);
}

export function sliderToIntensity(pos: number): number {
  return (Number(pos) || 0) * INTENSITY_MAX / 10;
}

export function intensityWord(slider: number): string {
  if (slider >= 8) return '明亮';
  if (slider >= 5) return '适中';
  if (slider >= 3) return '柔和';
  return '微弱';
}

export const INTENSITY_STOPS = [
  { value: 2, color: '#CCCCCC' },
  { value: 4, color: '#CCCCCC' },
  { value: 6, color: '#CCCCCC' },
  { value: 8, color: '#CCCCCC' },
  { value: 10, color: '#CCCCCC' },
] as const;

export function neoToAzEl(rotationX: number, rotationY: number) {
  return {
    azimuthDeg: wrapAzimuth(rotationY),
    elevationDeg: Math.max(-90, Math.min(90, rotationX)),
  };
}

function azElToNeo(azimuthDeg: number, elevationDeg: number) {
  let rotationY = wrapAzimuth(azimuthDeg);
  if (rotationY > 180) rotationY -= 360;
  return { rotationX: elevationDeg, rotationY };
}

function nextId(): string {
  lightSeq += 1;
  return `L${lightSeq}`;
}

function makeLight(src: Partial<SceneLight> & { role?: SceneLightRole }): SceneLight {
  return {
    id: src.id ?? nextId(),
    role: src.role ?? 'fill',
    rotationX: src.rotationX ?? 0,
    rotationY: src.rotationY ?? 0,
    color: src.color ?? '#FFFFFF',
    intensity: src.intensity ?? 0.5,
  };
}

function intensityToBrightness(intensity: number): number {
  if (intensity >= 0.9) return 100;
  if (intensity >= 0.4) return 50;
  return 10;
}

function brightnessToIntensity(percent: number): number {
  if (percent >= 100) return 1;
  if (percent >= 50) return 0.5;
  return 0.2;
}

function lightsFromPreset(preset: (typeof LIGHT_LAYOUT_PRESETS)[number]): SceneLight[] {
  return preset.lights.map((item) => {
    const pos = POSITION_MAP[item.position] ?? { rotationX: 0, rotationY: 0 };
    return makeLight({
      role: item.role,
      rotationX: pos.rotationX,
      rotationY: pos.rotationY,
      color: COLOR_HEX[item.color] ?? '#FFFFFF',
      intensity: item.intensity,
    });
  });
}

export function lightsFromSettings(settings: LightingSettings): SceneLight[] {
  if (settings.sceneLights?.length) return settings.sceneLights;
  const angle = resolveLightingAngle(settings);
  const keyNeo = azElToNeo(angle.azimuthDeg, angle.elevationDeg);
  const lights = [
    makeLight({
      role: 'key',
      ...keyNeo,
      color: settings.color || '#FFFFFF',
      intensity: brightnessToIntensity(settings.brightness),
    }),
  ];
  if (settings.rimLight) {
    const rim = settings.rimLightPosition
      ? positionToAzEl(settings.rimLightPosition)
      : { azimuthDeg: 180, elevationDeg: 0 };
    lights.push(makeLight({
      role: 'rim',
      ...azElToNeo(rim.azimuthDeg, rim.elevationDeg),
      color: '#CFE9FF',
      intensity: 0.8,
    }));
  }
  return lights;
}

function syncLegacyFromLights(settings: LightingSettings, lights: SceneLight[]): LightingSettings {
  const key = lights.find((item) => item.role === 'key') ?? lights[0];
  const rim = lights.find((item) => item.role === 'rim' || item.role === 'back');
  const angle = key ? neoToAzEl(key.rotationX, key.rotationY) : resolveLightingAngle(settings);
  const rimAngle = rim ? neoToAzEl(rim.rotationX, rim.rotationY) : null;
  return {
    ...settings,
    sceneLights: lights,
    ...angleToLightingPatch(angle.azimuthDeg, angle.elevationDeg),
    color: key?.color ?? settings.color,
    brightness: key ? intensityToBrightness(key.intensity) : settings.brightness,
    rimLight: !!rim,
    rimLightPosition: rimAngle
      ? azElToPosition(rimAngle.azimuthDeg, rimAngle.elevationDeg)
      : settings.rimLightPosition,
  };
}

export function applyLayoutPreset(settings: LightingSettings, name: string): LightingSettings {
  const preset = LIGHT_LAYOUT_PRESETS.find((item) => item.name === name);
  if (!preset) return settings;
  const lights = lightsFromPreset(preset);
  return {
    ...syncLegacyFromLights(settings, lights),
    layoutPreset: name,
    selectedLightIndex: 0,
  };
}

export function selectSceneLight(settings: LightingSettings, index: number): LightingSettings {
  const lights = lightsFromSettings(settings);
  const nextIndex = Math.max(0, Math.min(index, lights.length - 1));
  const selected = lights[nextIndex];
  return {
    ...settings,
    sceneLights: lights,
    selectedLightIndex: nextIndex,
    color: selected?.color ?? settings.color,
  };
}

export function addSceneLight(settings: LightingSettings): LightingSettings {
  const lights = [...lightsFromSettings(settings)];
  if (lights.length >= MAX_LIGHTS) return { ...settings, sceneLights: lights };
  lights.push(makeLight({
    role: 'fill',
    rotationX: 0,
    rotationY: 45 + lights.length * 90,
    color: '#FFFFFF',
    intensity: 0.5,
  }));
  return {
    ...settings,
    layoutPreset: undefined,
    sceneLights: lights,
    selectedLightIndex: lights.length - 1,
    color: '#FFFFFF',
  };
}

export function removeSceneLight(settings: LightingSettings, index: number): LightingSettings {
  const lights = [...lightsFromSettings(settings)];
  if (lights.length <= 1) return { ...settings, sceneLights: lights };
  lights.splice(index, 1);
  const selectedLightIndex = Math.max(0, Math.min(settings.selectedLightIndex ?? 0, lights.length - 1));
  return {
    ...syncLegacyFromLights(settings, lights),
    layoutPreset: undefined,
    selectedLightIndex,
  };
}

export function updateSelectedLight(
  settings: LightingSettings,
  patch: Partial<Pick<SceneLight, 'color' | 'intensity'>>,
): LightingSettings {
  const lights = [...lightsFromSettings(settings)];
  const index = Math.max(0, Math.min(settings.selectedLightIndex ?? 0, lights.length - 1));
  lights[index] = { ...lights[index], ...patch };
  return {
    ...syncLegacyFromLights(settings, lights),
    layoutPreset: undefined,
    selectedLightIndex: index,
  };
}

const LEGACY_KEYS: Array<keyof LightingSettings> = [
  'direction',
  'customPosition',
  'brightness',
  'color',
  'colorTemperature',
  'rimLight',
  'rimLightPosition',
];

export function applyLightingPatch(
  prev: LightingSettings,
  patch: Partial<LightingSettings>,
): LightingSettings {
  const next: LightingSettings = { ...prev, ...patch };
  const touchedLegacy = LEGACY_KEYS.some((key) => key in patch);
  const touchedSmart = 'sceneLights' in patch || 'layoutPreset' in patch || 'selectedLightIndex' in patch;
  if (!touchedLegacy || touchedSmart || !next.sceneLights?.length) return next;

  next.layoutPreset = undefined;
  const lights = [...next.sceneLights];
  if (patch.direction !== undefined || patch.customPosition !== undefined) {
    const angle = resolveLightingAngle(next);
    const neo = azElToNeo(angle.azimuthDeg, angle.elevationDeg);
    const keyIndex = lights.findIndex((item) => item.role === 'key');
    if (keyIndex >= 0) lights[keyIndex] = { ...lights[keyIndex], ...neo };
  }
  if (patch.color) {
    const index = Math.max(0, Math.min(next.selectedLightIndex ?? 0, lights.length - 1));
    lights[index] = { ...lights[index], color: patch.color };
  }
  if (patch.brightness !== undefined) {
    const keyIndex = lights.findIndex((item) => item.role === 'key');
    if (keyIndex >= 0) {
      lights[keyIndex] = { ...lights[keyIndex], intensity: brightnessToIntensity(patch.brightness) };
    }
  }
  if (patch.rimLight === false) {
    next.sceneLights = lights.filter((item) => item.role !== 'rim' && item.role !== 'back');
    return next;
  }
  if (patch.rimLight === true || patch.rimLightPosition) {
    const rimAngle = next.rimLightPosition
      ? positionToAzEl(next.rimLightPosition)
      : { azimuthDeg: 180, elevationDeg: 0 };
    const neo = azElToNeo(rimAngle.azimuthDeg, rimAngle.elevationDeg);
    const rimIndex = lights.findIndex((item) => item.role === 'rim' || item.role === 'back');
    if (rimIndex >= 0) lights[rimIndex] = { ...lights[rimIndex], ...neo };
    else lights.push(makeLight({ role: 'rim', ...neo, color: '#CFE9FF', intensity: 0.8 }));
  }
  next.sceneLights = lights;
  return next;
}

export function selectedLight(settings: LightingSettings): SceneLight {
  const lights = lightsFromSettings(settings);
  return lights[Math.max(0, Math.min(settings.selectedLightIndex ?? 0, lights.length - 1))] ?? lights[0];
}

export function findLayoutPreset(name?: string) {
  return LIGHT_LAYOUT_PRESETS.find((item) => item.name === name);
}
