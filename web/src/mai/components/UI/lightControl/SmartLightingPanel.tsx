import React from 'react';
import { Plus, SunMedium, X } from 'lucide-react';
import type { LightingSettings } from './types';
import { LightSlider } from './LightSlider';
import { snapToStops } from './relightMapping';
import {
  addSceneLight,
  applyLayoutPreset,
  intensityToSlider,
  INTENSITY_STOPS,
  LIGHT_LAYOUT_PRESETS,
  LIGHT_PALETTE,
  LIGHT_ROLE_LABEL,
  lightsFromSettings,
  removeSceneLight,
  selectedLight,
  selectSceneLight,
  sliderToIntensity,
  updateSelectedLight,
} from './smartLighting';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';


interface SmartLightingPanelProps {
  settings: LightingSettings;
  onSettingsChange: (patch: Partial<LightingSettings>) => void;
  isDark?: boolean;
}

const pillClass = (active: boolean, isDark: boolean) =>
  `flex h-6 items-center justify-center overflow-hidden rounded-sm px-2 text-xs font-semibold outline-none transition-colors focus:outline-none ${
    active
      ? isDark
        ? 'bg-white/15 text-white'
        : 'bg-zinc-900 text-white'
      : isDark
        ? 'bg-white/[0.08] text-white/45 hover:bg-white/15'
        : 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-800'
  }`;

export const SmartLightingPanel: React.FC<SmartLightingPanelProps> = ({
  settings,
  onSettingsChange,
  isDark = true,
}) => {
    useUiLanguage();
  const lights = lightsFromSettings(settings);
  const selectedIndex = Math.max(0, Math.min(settings.selectedLightIndex ?? 0, lights.length - 1));
  const current = selectedLight(settings);
  const intensity = snapToStops(intensityToSlider(current.intensity), INTENSITY_STOPS, 6);
  const canRemove = lights.length > 1;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{tUi("布光预设")}</span>
        <div className="grid grid-cols-3 gap-1">
          {LIGHT_LAYOUT_PRESETS.map((preset) => (
            <button
              key={preset.name}
              type="button"
              className={pillClass(settings.layoutPreset === preset.name, isDark)}
              onClick={() => onSettingsChange(applyLayoutPreset(settings, preset.name))}
            >
              {tUi(preset.label)}
            </button>
          ))}
        </div>
      </div>

      <div className={`h-px ${isDark ? 'bg-white/10' : 'bg-black/10'}`} />

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">{tUi("灯光")}</span>
          <button
            type="button"
            aria-label={tUi("添加灯光")}
            className={pillClass(false, isDark)}
            style={{ width: 24, padding: 0 }}
            onClick={() => onSettingsChange(addSceneLight(settings))}
          >
            <Plus size={12} />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {lights.map((light, index) => (
            <div key={light.id} className="group relative">
              <button
                type="button"
                className={`w-full ${pillClass(index === selectedIndex, isDark)}`}
                onClick={() => onSettingsChange(selectSceneLight(settings, index))}
              >
                <span
                  className="mr-1 h-2 w-2 shrink-0 rounded-full"
                  style={{ background: light.color }}
                />
                {LIGHT_ROLE_LABEL[light.role]}
              </button>
              {canRemove && (
                <button
                  type="button"
                  aria-label={tUi("删除{0}", LIGHT_ROLE_LABEL[light.role])}
                  className={`absolute right-0.5 top-0.5 ${
                    isDark
                      ? 'text-white/0 group-hover:text-white/40 hover:!text-white/70'
                      : 'text-transparent group-hover:text-zinc-400 hover:!text-zinc-700'
                  }`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSettingsChange(removeSceneLight(settings, index));
                  }}
                >
                  <X size={9} />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{tUi("光质")}</span>
        <div className="grid grid-cols-2 gap-1">
          {([
            ['hard', '硬光'],
            ['soft', '柔光'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={pillClass(settings.hardness === value, isDark)}
              onClick={() => onSettingsChange({ hardness: value })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <LightSlider
        isDark={isDark}
        label={tUi("强度")}
        icon={<SunMedium size={14} />}
        value={intensity}
        stops={INTENSITY_STOPS}
        suffix=""
        onChange={(value) => onSettingsChange(updateSelectedLight(settings, {
          intensity: sliderToIntensity(value),
        }))}
      />

      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{tUi("颜色")}</span>
        <div className="grid grid-cols-6 gap-1">
          {LIGHT_PALETTE.map((swatch) => {
            const active = current.color.toUpperCase() === swatch.hex.toUpperCase();
            return (
              <button
                key={swatch.name}
                type="button"
                title={tUi(swatch.label)}
                aria-label={tUi(swatch.label)}
                className={`h-6 rounded-sm ${
                  active
                    ? isDark ? 'ring-1 ring-white/70' : 'ring-1 ring-zinc-900'
                    : 'opacity-55 hover:opacity-90'
                }`}
                style={{ background: swatch.hex }}
                onClick={() => onSettingsChange(updateSelectedLight(settings, { color: swatch.hex }))}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};
