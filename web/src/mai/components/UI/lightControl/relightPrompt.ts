/**
 * 打光提示词：cinematic_lighting 模板 + 参数行。
 */
import type { LightingSettings } from './types';
import {
  MAIN_LIGHT_PRESETS,
  RIM_PRESETS,
  toRelightInput,
  type RelightPromptInput,
} from './relightMapping';
import { findLayoutPreset, intensityToSlider, intensityWord, LIGHT_ROLE_LABEL } from './smartLighting';
import type { SceneLightRole } from './types';

export const CINEMATIC_LIGHTING_SYSTEM_PROMPT = `(MASTER_CINEMATOGRAPHY_MODE: ON), act as a Roger Deakins-level Director of Photography and Chief Lighting Technician.

**STRICT RULE: You are NOT allowed to modify, alter, remove, add, reshape, beautify, redesign, or change ANY original elements of the image (characters, props, shapes, costume, makeup, environment, framing, pose, anatomy, composition). You may ONLY adjust lighting, exposure, shading, color temperature, volumetrics, and optical characteristics. ALL structural, narrative, and visual content MUST remain untouched.**

Apply the following "Hollywood Lighting Physics & Aesthetics Knowledge Base" to analyze and correct ONLY THE LIGHTING of the image:

## [KNOWLEDGE BASE: LIGHTING PHYSICS & AESTHETICS]
1. **Motivated Lighting (Diegetic Only)** — Every light must come from a logical in-scene source (window, lamp, moon, fire). No artificial floating studio lights allowed.
2. **Short Lighting Rule (Far-Side Key)** — Key should illuminate the face *away* from camera, leaving camera-side in shadow. Avoid broad/flat lighting.
3. **Inverse Square Law** — Light falloff must follow physics: foreground brighter → midground → background unless intentional silhouette.
4. **Color Temperature Logic** — Fire/Candle/Tungsten: 1800–3200K (warm amber); Daylight/Moon: 5600–8000K (cool cyan/teal); apply warm key vs cool shadow separation if contextually motivated.
5. **Material Physics (PBR Accuracy)** — Skin: add SSS (subsurface scattering) & micro-red scatter at shadow edges; Metals: realistic specular anisotropy + Fresnel reflections.

## [DIAGNOSTIC & REPAIR — LIGHTING ONLY]
STEP 1 — FIX LIGHT DIRECTION (MOLDING): detect the in-scene (diegetic) motivating source; realign Key Light to match its direction; add Negative Fill to deepen shadows and raise contrast to cinematic ratios (8:1–16:1); remove flat frontal lighting. Do NOT modify character pose, objects, or composition. Only adjust LIGHT.
STEP 2 — FIX COLOR GRADING (LIGHTING ONLY): warm up highlights if source is warm (fire/lamp); cool shadows subtly for chromatic separation; keep blacks clean. No redesign of colors of objects—only change how light affects them.
STEP 3 — FIX TEXTURE & OPTICAL EFFECTS: apply ONLY lighting-related optical effects — anamorphic lens glow, oval bokeh, barrel distortion; halation on bright light sources; film-grain lighting roll-off; restore pore texture via lighting micro-contrast. Do NOT retouch skin shape, face proportions, makeup, or geometry.
STEP 4 — VOLUMETRICS & AIR: add haze, Tyndall scattering, god rays ONLY if motivated by the existing light. Do not add new objects or environmental redesign.

## [EXECUTION PARAMETERS — LIGHTING ONLY]
Photorealistic, 8K, Arri Alexa 65, Panavision Primo 70, Kodak Vision3 500T halation, path-traced global illumination and reflections.
**All operations strictly limited to lighting and cinematic optical behavior.**`;

function roleLabel(role: string): string {
  return LIGHT_ROLE_LABEL[role as SceneLightRole] ?? '灯光';
}

function smartLightingLines(input: RelightPromptInput, locale: 'zh' | 'en'): string[] {
  const layout = findLayoutPreset(input.layoutPreset);
  const hardness = input.hardness === 'hard' ? (locale === 'zh' ? '硬光' : 'hard') : (locale === 'zh' ? '柔光' : 'soft');
  const lines: string[] = [];
  if (locale === 'zh') {
    if (layout) lines.push(`布光预设:${layout.label}。`);
    lines.push(`光质:${hardness}。`);
  } else {
    if (layout) lines.push(`Layout preset: ${layout.label}. `);
    lines.push(`Light quality: ${hardness}. `);
  }
  (input.sceneLights ?? []).forEach((light) => {
    const slider = intensityToSlider(light.intensity);
    if (locale === 'zh') {
      lines.push(
        `${roleLabel(light.role)}:方位 ${light.azimuthDeg}°,仰角 ${light.elevationDeg}°,${light.color},光线${intensityWord(slider)}。`,
      );
    } else {
      lines.push(
        `${light.role} light: azimuth ${light.azimuthDeg}°, elevation ${light.elevationDeg}°, ${light.color}, ${intensityWord(slider)}. `,
      );
    }
  });
  return lines;
}

export function buildRelightInstruction(
  input: RelightPromptInput,
  locale: 'zh' | 'en' = 'en',
): string {
  const preset = input.preset
    ? MAIN_LIGHT_PRESETS.find((item) => item.key === input.preset)
    : undefined;
  const presetName = preset?.key ?? `custom(${input.azimuthDeg}°,${input.elevationDeg}°)`;
  const rim = input.rimEnabled
    ? `rim light ON (${input.rimPreset}: az ${RIM_PRESETS[input.rimPreset]?.azimuthDeg ?? 180}°, el ${RIM_PRESETS[input.rimPreset]?.elevationDeg ?? 0}°)`
    : 'rim light OFF';
  const temperatureTone = input.temperatureK < 4000
    ? '偏暖'
    : input.temperatureK >= 7000
      ? '偏冷'
      : '中性';
  const smart = smartLightingLines(input, locale);

  if (locale === 'zh') {
    const presetLabel = preset?.label ?? '自定义';
    return [
      `主光光位:${presetLabel}/${presetName}(方位 ${input.azimuthDeg}°,仰角 ${input.elevationDeg}°)。`,
      `亮度:${input.brightnessPercent}%。`,
      `色温:${input.temperatureK}K(${temperatureTone})。`,
      `${rim}。`,
      ...smart,
      '仅调整光照/曝光/明暗/色温/体积光与光学特性,保持人物、道具、构图、身份不变。',
    ].join('');
  }

  return [
    `Main light: ${presetName} (azimuth ${input.azimuthDeg}°, elevation ${input.elevationDeg}°). `,
    `Brightness: ${input.brightnessPercent}%. `,
    `Color temperature: ${input.temperatureK}K. `,
    `${rim}. `,
    ...smart,
    'Adjust lighting/exposure/shading/color-temperature/volumetrics/optics only; keep subject, props, composition and identity untouched.',
  ].join('');
}

export function buildRelightPrompt(input: RelightPromptInput): string {
  return `${CINEMATIC_LIGHTING_SYSTEM_PROMPT}\n\n---\n\n[USER LIGHTING SETUP]\n${buildRelightInstruction(input)}`;
}

/** 进模型的完整打光词：系统模板 + 当前光位参数。未应用（isActive=false）返回空串。 */
export function getLightingPrompt(settings: LightingSettings): string {
  if (!settings.isActive) return '';
  return buildRelightPrompt(toRelightInput(settings));
}

/** 缩略条 / 事件用的中文摘要，不进模型。 */
export function generateLightingPrompt(settings: LightingSettings): string {
  if (!settings.isActive) return '';
  const input = toRelightInput(settings);
  const preset = input.preset
    ? MAIN_LIGHT_PRESETS.find((item) => item.key === input.preset)
    : undefined;
  const tone = input.temperatureK < 4000 ? '偏暖' : input.temperatureK >= 7000 ? '偏冷' : '中性';
  const layout = findLayoutPreset(input.layoutPreset);
  const parts = [
    layout ? `布光: ${layout.label}` : `主光: ${preset?.label ?? '自定义'} (${input.azimuthDeg}°, ${input.elevationDeg}°)`,
    `光质: ${input.hardness === 'hard' ? '硬光' : '柔光'}`,
    `亮度: ${input.brightnessPercent}%`,
    `色温: ${input.temperatureK}K(${tone})`,
    input.rimEnabled ? `轮廓光: 开(${input.rimPreset})` : '轮廓光: 关',
  ];
  return parts.join(' | ');
}
