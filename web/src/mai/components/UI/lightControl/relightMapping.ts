import type { LightDirection, LightingSettings, LightPosition3D } from './types';

/** 与 `LIGHT_SPHERE_RADIUS` 对齐；本文件不引用 utils，避免循环依赖。 */
export const RELIGHT_SPHERE_RADIUS = 82;

export type MainLightPreset =
  | 'left_90'
  | 'top_90'
  | 'right_90'
  | 'front_0'
  | 'bottom_90'
  | 'back_180';

export type RimPreset = 'back_0' | 'top_back_45' | 'low_back_45';

export interface RelightAngle {
  preset: MainLightPreset | null;
  azimuthDeg: number;
  elevationDeg: number;
}

export interface RelightPromptInput {
  preset: MainLightPreset | null;
  azimuthDeg: number;
  elevationDeg: number;
  brightnessPercent: number;
  temperatureK: number;
  rimEnabled: boolean;
  rimPreset: RimPreset;
  hardness?: 'soft' | 'hard';
  layoutPreset?: string;
  sceneLights?: Array<{
    role: string;
    azimuthDeg: number;
    elevationDeg: number;
    color: string;
    intensity: number;
  }>;
}

interface PresetDef {
  key: MainLightPreset;
  direction: Exclude<LightDirection, 'custom'>;
  label: string;
  azimuthDeg: number;
  elevationDeg: number;
}

/** qiaodomayi 六向主光（原包 Ut） */
export const MAIN_LIGHT_PRESETS: PresetDef[] = [
  { key: 'left_90', direction: 'left', label: '左侧', azimuthDeg: 270, elevationDeg: 0 },
  { key: 'top_90', direction: 'top', label: '顶部', azimuthDeg: 0, elevationDeg: 90 },
  { key: 'right_90', direction: 'right', label: '右侧', azimuthDeg: 90, elevationDeg: 0 },
  { key: 'front_0', direction: 'front', label: '前方', azimuthDeg: 0, elevationDeg: 0 },
  { key: 'bottom_90', direction: 'bottom', label: '底部', azimuthDeg: 0, elevationDeg: -90 },
  { key: 'back_180', direction: 'back', label: '后方', azimuthDeg: 180, elevationDeg: 0 },
];

export const RIM_PRESETS: Record<RimPreset, { azimuthDeg: number; elevationDeg: number }> = {
  back_0: { azimuthDeg: 180, elevationDeg: 0 },
  top_back_45: { azimuthDeg: 180, elevationDeg: 45 },
  low_back_45: { azimuthDeg: 180, elevationDeg: -45 },
};

/** 原包 Ve / ye：滑块只走这些档位 */
export const BRIGHTNESS_STOPS = [
  { value: 10, color: '#CCCCCC' },
  { value: 50, color: '#CCCCCC' },
  { value: 100, color: '#CCCCCC' },
] as const;

export const TEMPERATURE_STOPS = [
  { value: 2000, color: '#D7995D' },
  { value: 3000, color: '#D5AE55' },
  { value: 4000, color: '#F3DB90' },
  { value: 5600, color: '#F3F9FC' },
  { value: 7000, color: '#D4E6EE' },
  { value: 8000, color: '#C4E2F0' },
] as const;

export const TEMPERATURE_TRACK_GRADIENT =
  'linear-gradient(90deg, rgba(238,130,36,0.30) 0%, rgba(242,154,37,0.30) 20%, rgba(249,218,125,0.30) 41%, rgba(247,249,242,0.30) 63%, rgba(220,239,247,0.30) 81%, rgba(182,224,242,0.30) 99%)';

/** 原包 Bt：轮廓光可用的正位 / 45° 锚点 */
export const RIM_ANCHORS: Array<{ azimuthDeg: number; elevationDeg: number }> = [
  { azimuthDeg: 0, elevationDeg: 0 },
  { azimuthDeg: 270, elevationDeg: 0 },
  { azimuthDeg: 90, elevationDeg: 0 },
  { azimuthDeg: 0, elevationDeg: 90 },
  { azimuthDeg: 0, elevationDeg: -90 },
  { azimuthDeg: 0, elevationDeg: 45 },
  { azimuthDeg: 315, elevationDeg: 0 },
  { azimuthDeg: 45, elevationDeg: 0 },
  { azimuthDeg: 315, elevationDeg: 45 },
  { azimuthDeg: 45, elevationDeg: 45 },
];

export const SNAP_AZIMUTHS = [0, 45, 90, 135, 180, 225, 270, 315];
export const SNAP_ELEVATIONS = [-90, -45, 0, 45, 90];
export const RIM_AVAILABLE_TOLERANCE = 5;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const DEG = Math.PI / 180;

function wrapAzimuth(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function azimuthDelta(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

/** 画布 XYZ（Y 下为正）→ qiaodomayi 方位角 / 仰角 */
export function positionToAzEl(position: LightPosition3D): { azimuthDeg: number; elevationDeg: number } {
  const yUp = -position.y;
  const radius = Math.hypot(position.x, yUp, position.z) || 1;
  const elevationDeg = Math.asin(clamp(yUp / radius, -1, 1)) / DEG;
  return {
    azimuthDeg: wrapAzimuth(Math.atan2(position.x, position.z) / DEG),
    elevationDeg,
  };
}

/** qiaodomayi 方位角 / 仰角 → 画布 XYZ */
export function azElToPosition(
  azimuthDeg: number,
  elevationDeg: number,
  radius = RELIGHT_SPHERE_RADIUS,
): LightPosition3D {
  const elevation = elevationDeg * DEG;
  const azimuth = azimuthDeg * DEG;
  const cosElevation = Math.cos(elevation);
  return {
    x: radius * cosElevation * Math.sin(azimuth),
    y: -radius * Math.sin(elevation),
    z: radius * cosElevation * Math.cos(azimuth),
  };
}

export function brightnessToIntensity(percent: number): number {
  return percent <= 10 ? 0.35 : percent >= 100 ? 2.2 : percent / 50;
}

/** 胶囊光晕：暖 / 冷 / 中性三档 */
export function temperatureToColor(kelvin: number): string {
  return kelvin < 4000 ? '#D5C6AA' : kelvin >= 7000 ? '#9EC4F9' : '#A6A196';
}

/** 3D 光锥颜色：跟色温档位走 */
export function lightColorFromTemperature(kelvin: number): string {
  const exact = TEMPERATURE_STOPS.find((stop) => stop.value === kelvin);
  if (exact) return exact.color;
  let best: (typeof TEMPERATURE_STOPS)[number] = TEMPERATURE_STOPS[3];
  let bestDelta = Number.POSITIVE_INFINITY;
  TEMPERATURE_STOPS.forEach((stop) => {
    const delta = Math.abs(stop.value - kelvin);
    if (delta < bestDelta) {
      best = stop;
      bestDelta = delta;
    }
  });
  return best.color;
}

export function snapToStops(value: number, stops: ReadonlyArray<{ value: number }>, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  let best = fallback;
  let bestDelta = Number.POSITIVE_INFINITY;
  stops.forEach((stop) => {
    const delta = Math.abs(stop.value - value);
    if (delta < bestDelta) {
      best = stop.value;
      bestDelta = delta;
    }
  });
  return best;
}

export function snapAzimuth(azimuthDeg: number): number {
  const wrapped = wrapAzimuth(azimuthDeg);
  let best = 0;
  let bestDelta = Number.POSITIVE_INFINITY;
  SNAP_AZIMUTHS.forEach((stop) => {
    const delta = Math.min(Math.abs(wrapped - stop), 360 - Math.abs(wrapped - stop));
    if (delta < bestDelta) {
      best = stop;
      bestDelta = delta;
    }
  });
  return best;
}

export function snapElevation(elevationDeg: number): number {
  let best = 0;
  let bestDelta = Number.POSITIVE_INFINITY;
  SNAP_ELEVATIONS.forEach((stop) => {
    const delta = Math.abs(elevationDeg - stop);
    if (delta < bestDelta) {
      best = stop;
      bestDelta = delta;
    }
  });
  return best;
}

/** 轮廓光可用：主光落在 Bt 锚点，容差 5°（原包 pe / Q） */
export function isRimAvailable(
  azimuthDeg: number,
  elevationDeg: number,
  tolerance = RIM_AVAILABLE_TOLERANCE,
): boolean {
  return RIM_ANCHORS.some((anchor) => (
    azimuthDelta(azimuthDeg, anchor.azimuthDeg) <= tolerance
    && Math.abs(elevationDeg - anchor.elevationDeg) <= tolerance
  ));
}

export function angleToLightingPatch(azimuthDeg: number, elevationDeg: number): Partial<LightingSettings> {
  const preset = MAIN_LIGHT_PRESETS.find(
    (item) => item.azimuthDeg === azimuthDeg && item.elevationDeg === elevationDeg,
  );
  if (preset) return { direction: preset.direction, customPosition: undefined };
  return { direction: 'custom', customPosition: azElToPosition(azimuthDeg, elevationDeg) };
}

export function resolveLightingAngle(settings: LightingSettings): RelightAngle {
  if (settings.direction !== 'custom') {
    const preset = MAIN_LIGHT_PRESETS.find((item) => item.direction === settings.direction)
      ?? MAIN_LIGHT_PRESETS[3];
    return {
      preset: preset.key,
      azimuthDeg: preset.azimuthDeg,
      elevationDeg: preset.elevationDeg,
    };
  }
  const position = settings.customPosition ?? azElToPosition(0, 0);
  const { azimuthDeg, elevationDeg } = positionToAzEl(position);
  return { preset: null, azimuthDeg, elevationDeg };
}

export function nearestRimPresetFromAngle(azimuthDeg: number, elevationDeg: number): RimPreset {
  let best: RimPreset = 'back_0';
  let bestDistance = Number.POSITIVE_INFINITY;
  (Object.keys(RIM_PRESETS) as RimPreset[]).forEach((key) => {
    const preset = RIM_PRESETS[key];
    const distance = azimuthDelta(azimuthDeg, preset.azimuthDeg) + Math.abs(elevationDeg - preset.elevationDeg);
    if (distance < bestDistance) {
      best = key;
      bestDistance = distance;
    }
  });
  return best;
}

export function nearestRimPreset(position?: LightPosition3D): RimPreset {
  if (!position) return 'back_0';
  const { azimuthDeg, elevationDeg } = positionToAzEl(position);
  return nearestRimPresetFromAngle(azimuthDeg, elevationDeg);
}

export function toRelightInput(settings: LightingSettings): RelightPromptInput {
  const angle = resolveLightingAngle(settings);
  const temperature = snapToStops(Number(settings.colorTemperature ?? 5600), TEMPERATURE_STOPS, 5600);
  const brightness = snapToStops(Number(settings.brightness ?? 50), BRIGHTNESS_STOPS, 50);
  const rimEnabled = settings.rimLight === true;
  return {
    preset: angle.preset,
    azimuthDeg: Math.round(angle.azimuthDeg),
    elevationDeg: Math.round(angle.elevationDeg),
    brightnessPercent: Math.round(brightness),
    temperatureK: Math.round(temperature),
    rimEnabled,
    rimPreset: rimEnabled ? nearestRimPreset(settings.rimLightPosition) : 'back_0',
    hardness: settings.hardness ?? 'soft',
    layoutPreset: settings.layoutPreset,
    sceneLights: settings.sceneLights?.map((light) => ({
      role: light.role,
      azimuthDeg: Math.round(wrapAzimuth(light.rotationY)),
      elevationDeg: Math.round(light.rotationX),
      color: light.color,
      intensity: light.intensity,
    })),
  };
}
