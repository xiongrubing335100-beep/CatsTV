import type { LightingSettings, SceneLight } from './types';
import { DEFAULT_LIGHTING_SETTINGS, normalizeLightingSettings } from './utils';
import { lightsFromSettings, neoToAzEl } from './smartLighting';

export interface RelightLightUniforms {
  lightDir: [number, number, number];
  lightColor: [number, number, number];
  key: number;
  fillDir: [number, number, number];
  fillColor: [number, number, number];
  fill: number;
  ambient: number;
  wrap: number;
  specular: number;
  shadowStrength: number;
  rim: number;
  rimColor: [number, number, number];
  rimDir: [number, number];
  rimOmni: number;
}

const DEG = Math.PI / 180;

/** 方位角 / 仰角 → 单位光向量。正 Z 是从镜头打向画面。 */
export function azElToLightDir(azimuthDeg: number, elevationDeg: number): [number, number, number] {
  const azimuth = azimuthDeg * DEG;
  const elevation = elevationDeg * DEG;
  const cosElevation = Math.cos(elevation);
  return [Math.sin(azimuth) * cosElevation, Math.sin(elevation), Math.cos(azimuth) * cosElevation];
}

function kelvinToUnitLinear(kelvin: number): [number, number, number] {
  const scaled = Math.max(1000, Math.min(40000, kelvin)) / 100;
  let red: number;
  let green: number;
  let blue: number;
  if (scaled <= 66) {
    red = 255;
    green = 99.4708025861 * Math.log(scaled) - 161.1195681661;
    blue = scaled <= 19 ? 0 : 138.5177312231 * Math.log(scaled - 10) - 305.0447927307;
  } else {
    red = 329.698727446 * (scaled - 60) ** -0.1332047592;
    green = 288.1221695283 * (scaled - 60) ** -0.0755148492;
    blue = 255;
  }
  const linear = [red, green, blue].map((channel) => {
    const value = Math.max(0, Math.min(255, channel)) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const peak = Math.max(linear[0], linear[1], linear[2], 1e-4);
  return [linear[0] / peak, linear[1] / peak, linear[2] / peak];
}

function hexToUnitLinear(hex: string): [number, number, number] {
  const body = hex.trim().replace('#', '');
  const expanded = body.length === 3
    ? body.split('').map((part) => part + part).join('')
    : body.padEnd(6, 'f').slice(0, 6);
  const channels = [0, 2, 4].map((offset) => {
    const value = Number.parseInt(expanded.slice(offset, offset + 2), 16);
    const channel = (Number.isFinite(value) ? value : 255) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const peak = Math.max(channels[0], channels[1], channels[2], 1e-4);
  return [channels[0] / peak, channels[1] / peak, channels[2] / peak];
}

function tint(hex: string, kelvin: number): [number, number, number] {
  const color = hexToUnitLinear(hex || '#ffffff');
  const temperature = kelvinToUnitLinear(kelvin);
  const mixed: [number, number, number] = [
    color[0] * temperature[0],
    color[1] * temperature[1],
    color[2] * temperature[2],
  ];
  const peak = Math.max(mixed[0], mixed[1], mixed[2], 1e-4);
  return [mixed[0] / peak, mixed[1] / peak, mixed[2] / peak];
}

function lightDirection(light: SceneLight): [number, number, number] {
  const angle = neoToAzEl(light.rotationX, light.rotationY);
  return azElToLightDir(angle.azimuthDeg, angle.elevationDeg);
}

function keyStrength(intensity: number): number {
  return 0.45 + Math.max(0, intensity) * 0.9;
}

/** 面板草稿 → 着色器灯光。亮度 50% 时主光强度与参考预览的 0.9 对齐。 */
export function resolveRelightLightUniforms(settings: LightingSettings): RelightLightUniforms {
  const normalized = normalizeLightingSettings(settings);
  const lights = lightsFromSettings(normalized);
  const key = lights.find((light) => light.role === 'key')
    ?? lights.find((light) => light.role === 'fill' || light.role === 'point');
  const fill = lights.find((light) => light !== key && (light.role === 'fill' || light.role === 'point'));
  const rim = lights.find((light) => light.role === 'rim' || light.role === 'back');
  const kelvin = normalized.colorTemperature ?? 5600;
  const hard = normalized.hardness === 'hard';
  const rimVector = rim ? lightDirection(rim) : azElToLightDir(180, 0);
  const rimPlanar = Math.hypot(rimVector[0], rimVector[1]);
  const ambientBoost = lights
    .filter((light) => light.role === 'ambient')
    .reduce((sum, light) => sum + light.intensity * 0.28, 0);

  return {
    lightDir: key ? lightDirection(key) : azElToLightDir(0, 0),
    lightColor: tint(key?.color || normalized.color || '#ffffff', kelvin),
    key: key ? keyStrength(key.intensity) : 0.2,
    fillDir: fill ? lightDirection(fill) : [0, 0, 1],
    fillColor: tint(fill?.color || '#f2f2f2', kelvin),
    fill: fill ? 0.2 + fill.intensity * 0.55 : 0,
    ambient: 0.32 + ambientBoost,
    wrap: hard ? 0.08 : 0.25,
    specular: hard ? 0.2 : 0.12,
    shadowStrength: hard ? 0.95 : 0.85,
    rim: rim ? Math.min(1.2, Math.max(0, rim.intensity)) : 0,
    rimColor: tint(rim?.color || '#cfe9ff', kelvin),
    rimDir: rimPlanar > 0.001 ? [rimVector[0] / rimPlanar, rimVector[1] / rimPlanar] : [0, 1],
    rimOmni: 1 - Math.min(1, rimPlanar * 1.4),
  };
}

/** 供预览 memo 判断灯光是否变化，避免拖动时整段节点树无意义重绘。 */
export function relightPreviewRevision(settings: LightingSettings): string {
  const position = settings.customPosition;
  const lights = (settings.sceneLights ?? [])
    .map((light) => `${light.role}:${light.rotationX}:${light.rotationY}:${light.color}:${light.intensity}`)
    .join(',');
  return [
    settings.direction,
    settings.brightness,
    settings.colorTemperature ?? '',
    settings.hardness,
    settings.rimLight ? 1 : 0,
    settings.color,
    settings.layoutPreset ?? '',
    position ? `${position.x.toFixed(1)},${position.y.toFixed(1)},${position.z.toFixed(1)}` : '',
    lights,
  ].join('|');
}

function sameChannels(left: number[], right: number[]): boolean {
  return left.every((value, index) => Math.abs(value - right[index]) < 1e-3);
}

/** 默认光位下实时预览会偏离原图，这时节点应继续显示原图。 */
export function relightPreviewMatchesOriginal(settings: LightingSettings): boolean {
  if (settings.layoutPreset) return false;
  const current = resolveRelightLightUniforms(settings);
  const original = resolveRelightLightUniforms(DEFAULT_LIGHTING_SETTINGS);
  return sameChannels(current.lightDir, original.lightDir)
    && sameChannels(current.lightColor, original.lightColor)
    && Math.abs(current.key - original.key) < 1e-3
    && Math.abs(current.fill - original.fill) < 1e-3
    && Math.abs(current.rim - original.rim) < 1e-3
    && sameChannels(current.rimDir, original.rimDir)
    && sameChannels(current.rimColor, original.rimColor)
    && current.wrap === original.wrap
    && current.shadowStrength === original.shadowStrength
    && Math.abs(current.ambient - original.ambient) < 1e-3;
}
