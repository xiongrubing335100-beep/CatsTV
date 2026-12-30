import type { LightingSettings, LightPosition3D } from './types';
import { BRIGHTNESS_STOPS, snapToStops, TEMPERATURE_STOPS } from './relightMapping';

export { generateLightingPrompt, getLightingPrompt } from './relightPrompt';

export const LIGHT_SPHERE_RADIUS = 82;

export const DEFAULT_LIGHTING_SETTINGS: LightingSettings = {
  direction: 'front',
  hardness: 'soft',
  brightness: 50,
  color: '#fffdf8',
  colorTemperature: 5600,
  rimLight: true,
  rimLightPosition: { x: 0, y: 0, z: -LIGHT_SPHERE_RADIUS },
  isActive: false,
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function normalizeLightingSettings(settings: LightingSettings): LightingSettings {
  return {
    ...DEFAULT_LIGHTING_SETTINGS,
    ...settings,
    brightness: snapToStops(
      Number(settings.brightness ?? DEFAULT_LIGHTING_SETTINGS.brightness),
      BRIGHTNESS_STOPS,
      50,
    ),
    colorTemperature: snapToStops(
      Number(settings.colorTemperature ?? DEFAULT_LIGHTING_SETTINGS.colorTemperature),
      TEMPERATURE_STOPS,
      5600,
    ),
    rimLight: settings.rimLight ?? true,
    rimLightPosition: settings.rimLightPosition ?? DEFAULT_LIGHTING_SETTINGS.rimLightPosition,
    layoutPreset: settings.layoutPreset,
    sceneLights: settings.sceneLights,
    selectedLightIndex: settings.selectedLightIndex,
  };
}

export function getLightPosition(settings: LightingSettings): LightPosition3D {
  if (settings.direction === 'custom' && settings.customPosition) return settings.customPosition;

  switch (settings.direction) {
    case 'top': return { x: 0, y: -LIGHT_SPHERE_RADIUS, z: 0 };
    case 'bottom': return { x: 0, y: LIGHT_SPHERE_RADIUS, z: 0 };
    case 'left': return { x: -LIGHT_SPHERE_RADIUS, y: 0, z: 0 };
    case 'right': return { x: LIGHT_SPHERE_RADIUS, y: 0, z: 0 };
    case 'front': return { x: 0, y: 0, z: LIGHT_SPHERE_RADIUS };
    case 'back': return { x: 0, y: 0, z: -LIGHT_SPHERE_RADIUS };
    default: return { x: 0, y: 0, z: LIGHT_SPHERE_RADIUS };
  }
}

/** 把 2700K-8000K 转成稳定的 UI 灯光色，不依赖浏览器颜色 API。 */
export function kelvinToHex(kelvin: number): string {
  const temperature = clamp(kelvin, 1000, 40000) / 100;
  let red: number;
  let green: number;
  let blue: number;

  if (temperature <= 66) {
    red = 255;
    green = 99.4708025861 * Math.log(temperature) - 161.1195681661;
    blue = temperature <= 19 ? 0 : 138.5177312231 * Math.log(temperature - 10) - 305.0447927307;
  } else {
    red = 329.698727446 * Math.pow(temperature - 60, -0.1332047592);
    green = 288.1221695283 * Math.pow(temperature - 60, -0.0755148492);
    blue = 255;
  }

  const toHex = (value: number) => Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0');
  return `#${toHex(red)}${toHex(green)}${toHex(blue)}`;
}
