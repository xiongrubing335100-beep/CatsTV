import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { LightingSettings, LightViewMode } from './types';
import {
  angleToLightingPatch,
  azElToPosition,
  lightColorFromTemperature,
  positionToAzEl,
  RIM_PRESETS,
  resolveLightingAngle,
  temperatureToColor,
} from './relightMapping';
import { RelightGizmo } from './RelightGizmo';
import { useRelightPreviewThumb } from './useRelightPreviewThumb';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';


interface LightStageProps {
  settings: LightingSettings;
  previewImageUrl?: string;
  viewMode: LightViewMode;
  onViewModeChange: (mode: LightViewMode) => void;
  onSettingsChange: (patch: Partial<LightingSettings>) => void;
  onReset: () => void;
}

export const LightStage: React.FC<LightStageProps> = ({
  settings,
  previewImageUrl,
  viewMode,
  onViewModeChange,
  onSettingsChange,
  onReset,
}) => {
    useUiLanguage();
  const [dragTarget, setDragTarget] = useState<'main' | 'rim'>('main');
  const rimOn = settings.rimLight === true;
  const glowColor = settings.sceneLights?.length
    ? settings.color
    : temperatureToColor(settings.colorTemperature ?? 5600);
  const lightColor = settings.sceneLights?.length
    ? settings.color
    : lightColorFromTemperature(settings.colorTemperature ?? 5600);
  const angle = resolveLightingAngle(settings);
  const rimAngle = settings.rimLightPosition
    ? positionToAzEl(settings.rimLightPosition)
    : RIM_PRESETS.back_0;
  const previewThumbUrl = useRelightPreviewThumb(previewImageUrl, 256);
  const labelIsRim = dragTarget === 'rim' && rimOn;

  return (
    <div
      className="relative h-[322px] w-[322px] shrink-0 overflow-hidden"
      style={{ background: '#2B2B2B', borderRadius: 16 }}
    >
      <div className="flex flex-col items-center pt-2">
        <div className="flex rounded-lg bg-white/5 p-0.5">
          {([
            ['perspective', '透视'],
            ['front', '正面'],
          ] as const).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              className={`rounded-md px-3 py-1 text-[11px] font-semibold uppercase tracking-wider transition-colors ${
                viewMode === mode
                  ? 'bg-white/10 text-white'
                  : 'text-white/40 hover:text-white/60'
              }`}
              onClick={() => onViewModeChange(mode)}
            >
              {label}
            </button>
          ))}
        </div>
        <RelightGizmo
          azimuthDeg={angle.azimuthDeg}
          elevationDeg={angle.elevationDeg}
          viewMode={viewMode}
          imageSrc={previewThumbUrl}
          lightColor={lightColor}
          brightnessPercent={settings.brightness}
          rimEnabled={rimOn}
          rimAzimuthDeg={rimAngle.azimuthDeg}
          rimElevationDeg={rimAngle.elevationDeg}
          onAngleChange={(azimuthDeg, elevationDeg) => {
            onSettingsChange(angleToLightingPatch(azimuthDeg, elevationDeg));
          }}
          onRimPresetChange={(preset) => {
            const next = RIM_PRESETS[preset];
            onSettingsChange({
              rimLight: true,
              rimLightPosition: azElToPosition(next.azimuthDeg, next.elevationDeg),
            });
          }}
          onDragTargetChange={setDragTarget}
        />
      </div>

      <button
        type="button"
        className="absolute bottom-3 right-3 flex items-center gap-1 text-[11px] font-medium text-white/30 transition-colors hover:text-white/60"
        onClick={onReset}
      >
        <RefreshCw size={12} />
        {tUi("重置")}</button>

      <div className="absolute bottom-0 left-1/2 -translate-x-1/2">
        <div
          className="relative flex h-[22px] items-center justify-center overflow-hidden"
          style={{
            background: '#212121',
            borderRadius: '12px 12px 0 0',
            outline: '1px solid rgba(255,255,255,0.10)',
            outlineOffset: -1,
            paddingLeft: 14,
            paddingRight: 14,
          }}
        >
          <span
            className="relative whitespace-nowrap uppercase"
            style={{
              color: labelIsRim ? '#989898' : '#B4B4B4',
              fontSize: 12,
              fontStyle: 'italic',
              fontWeight: 400,
              lineHeight: '16px',
              paddingTop: 2,
            }}
          >
            {labelIsRim ? tUi("轮廓光") : tUi("主光源")}
          </span>
          <div
            className="pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-full"
            style={{
              width: 89,
              height: 12,
              bottom: -5,
              background: glowColor,
              opacity: 0.33,
              filter: 'blur(3.1px)',
            }}
          />
        </div>
      </div>
    </div>
  );
};
