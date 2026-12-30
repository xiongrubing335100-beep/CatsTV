import React from 'react';
import { CircleHelp, Sun, Thermometer } from 'lucide-react';
import type { LightingSettings } from './types';
import {
  azElToPosition,
  BRIGHTNESS_STOPS,
  isRimAvailable,
  MAIN_LIGHT_PRESETS,
  resolveLightingAngle,
  TEMPERATURE_STOPS,
  TEMPERATURE_TRACK_GRADIENT,
} from './relightMapping';
import { kelvinToHex } from './utils';
import { LightSlider } from './LightSlider';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';


interface LightParameterPanelProps {
  settings: LightingSettings;
  onSettingsChange: (patch: Partial<LightingSettings>) => void;
  isDark?: boolean;
}

export const LightParameterPanel: React.FC<LightParameterPanelProps> = ({
  settings,
  onSettingsChange,
  isDark = true,
}) => {
    useUiLanguage();
  const temperature = settings.colorTemperature ?? 5600;
  const angle = resolveLightingAngle(settings);
  const rimAvailable = isRimAvailable(angle.azimuthDeg, angle.elevationDeg);
  const rimOn = rimAvailable && settings.rimLight === true;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">{tUi("全局")}</span>
        <div className="flex flex-col gap-2">
          <LightSlider
            isDark={isDark}
            label={tUi("亮度")}
            icon={<Sun size={14} />}
            value={settings.brightness}
            stops={BRIGHTNESS_STOPS}
            suffix="%"
            onChange={(brightness) => onSettingsChange({ brightness })}
          />
          <LightSlider
            isDark={isDark}
            label={tUi("色温")}
            icon={<Thermometer size={14} />}
            value={temperature}
            stops={TEMPERATURE_STOPS}
            suffix="K"
            gradient={TEMPERATURE_TRACK_GRADIENT}
            onChange={(colorTemperature) => onSettingsChange({
              colorTemperature,
              color: kelvinToHex(colorTemperature),
            })}
          />
        </div>
      </div>

      <div className={`h-px ${isDark ? 'bg-white/10' : 'bg-black/10'}`} />

      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{tUi("主光源")}</span>
        <div className="grid grid-cols-3 gap-1">
          {MAIN_LIGHT_PRESETS.map((preset) => {
            const active = settings.direction === preset.direction;
            return (
              <button
                key={preset.key}
                type="button"
                className={`flex h-6 items-center justify-center overflow-hidden rounded-sm px-2 text-xs font-semibold outline-none transition-colors focus:outline-none ${
                  active
                    ? isDark
                      ? 'bg-white/15 text-white'
                      : 'bg-zinc-900 text-white'
                    : isDark
                      ? 'bg-white/[0.08] text-white/45 hover:bg-white/15'
                      : 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-800'
                }`}
                onClick={() => onSettingsChange({ direction: preset.direction, customPosition: undefined })}
              >
                {tUi(preset.label)}
              </button>
            );
          })}
        </div>
      </div>

      <div className={`h-px ${isDark ? 'bg-white/10' : 'bg-black/10'}`} />

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1">
          <span className={`text-sm font-bold ${
            rimAvailable
              ? isDark ? 'text-white' : 'text-zinc-900'
              : isDark ? 'text-white/30' : 'text-zinc-300'
          }`}>
            {tUi("轮廓光")}</span>
          <span className="group/rim relative inline-flex" title={tUi("轮廓光仅支持主光位于正位（前/左/右/顶/底）及 45° 标准光位，锁定为背部三点投射")}>
            <CircleHelp
              size={14}
              className={`cursor-help ${isDark ? 'text-white/30' : 'text-zinc-400'}`}
              aria-label={tUi("轮廓光仅支持主光位于正位（前/左/右/顶/底）及 45° 标准光位，锁定为背部三点投射")}
            />
            <span className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 hidden w-[220px] -translate-x-1/2 rounded-md bg-zinc-900 px-2 py-1.5 text-[11px] leading-4 text-white/80 shadow-lg ring-1 ring-white/10 group-hover/rim:block">
              {tUi("轮廓光仅支持主光位于正位（前/左/右/顶/底）及 45° 标准光位，锁定为背部三点投射")}</span>
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={rimOn}
          aria-disabled={!rimAvailable}
          aria-label={tUi("轮廓光")}
          disabled={!rimAvailable}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
            !rimAvailable
              ? 'cursor-not-allowed opacity-30'
              : rimOn
                ? 'bg-white'
                : 'bg-zinc-800'
          }`}
          onClick={() => {
            if (!rimAvailable) return;
            const next = !rimOn;
            onSettingsChange({
              rimLight: next,
              rimLightPosition: next ? azElToPosition(180, 0) : settings.rimLightPosition,
            });
          }}
        >
          <span
            className={`block h-4 w-4 rounded-full transition-transform ${
              rimOn ? 'translate-x-4 bg-zinc-800' : 'translate-x-0.5 bg-white/70'
            }`}
          />
        </button>
      </div>
    </div>
  );
};
