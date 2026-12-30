import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, X } from 'lucide-react';
import { LightParameterPanel } from './lightControl/LightParameterPanel';
import { LightStage } from './lightControl/LightStage';
import { SmartLightingPanel } from './lightControl/SmartLightingPanel';
import {
  DEFAULT_LIGHTING_SETTINGS,
  generateLightingPrompt,
  normalizeLightingSettings,
} from './lightControl/utils';
import { isRimAvailable, resolveLightingAngle } from './lightControl/relightMapping';
import { applyLightingPatch } from './lightControl/smartLighting';
import type { LightingSettings, LightViewMode } from './lightControl/types';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


export type { LightingSettings, LightViewMode } from './lightControl/types';
export { generateLightingPrompt, getLightingPrompt } from './lightControl/utils';

interface LightControlPanelProps {
  onApply?: (prompt:string)=>void;
  settings: LightingSettings;
  onChange: (settings: LightingSettings) => void;
  isDark: boolean;
  onClose?: () => void;
  nodeId?: string;
  previewImageUrl?: string;
}

/**
 * 节点下方的紧凑重打光面板。
 *
 * 这里只负责组织交互；灯光球、参数区和提示词转换均拆在 lightControl 目录，
 * 避免继续把复杂 UI 与业务确认逻辑堆进节点或 App.tsx。
 */
export const LightControlPanel: React.FC<LightControlPanelProps> = ({
  settings,
  onChange,
  isDark,
  onClose, onApply,
  nodeId,
  previewImageUrl,
}) => {
    useUiLanguage();
  const normalizedFromProps = useMemo(() => normalizeLightingSettings(settings), [settings]);
  const [draftSettings, setDraftSettings] = useState(normalizedFromProps);
  const draftRef = useRef(draftSettings);
  const commitRafRef = useRef(0);
  const skipPropsSyncRef = useRef(false);
  const [viewMode, setViewMode] = useState<LightViewMode>('perspective');

  useEffect(() => {
    if (skipPropsSyncRef.current) {
      skipPropsSyncRef.current = false;
      return;
    }
    draftRef.current = normalizedFromProps;
    setDraftSettings(normalizedFromProps);
  }, [normalizedFromProps]);

  useEffect(() => () => {
    if (commitRafRef.current) cancelAnimationFrame(commitRafRef.current);
  }, []);

  const flushToParent = (next: LightingSettings) => {
    skipPropsSyncRef.current = true;
    onChange(next);
  };

  const updateSettings = (patch: Partial<LightingSettings>, immediate = false) => {
    // 编辑过程不抢先 isActive，避免下游缩略条在「应用」前就出现灯光芯片
    const next: LightingSettings = applyLightingPatch(draftRef.current, patch);
    const angle = resolveLightingAngle(next);
    const rimAvailable = isRimAvailable(angle.azimuthDeg, angle.elevationDeg);
    const smartRim = next.sceneLights?.some((light) => light.role === 'rim' || light.role === 'back');
    if (next.rimLight && !rimAvailable && !smartRim) next.rimLight = false;
    draftRef.current = next;
    setDraftSettings(next);

    if (immediate) {
      if (commitRafRef.current) {
        cancelAnimationFrame(commitRafRef.current);
        commitRafRef.current = 0;
      }
      flushToParent(next);
      return;
    }

    if (commitRafRef.current) return;
    commitRafRef.current = requestAnimationFrame(() => {
      commitRafRef.current = 0;
      flushToParent(draftRef.current);
    });
  };

  const handleReset = () => {
    const next = {
      ...DEFAULT_LIGHTING_SETTINGS,
      isActive: draftRef.current.isActive,
    };
    draftRef.current = next;
    setDraftSettings(next);
    if (commitRafRef.current) {
      cancelAnimationFrame(commitRafRef.current);
      commitRafRef.current = 0;
    }
    flushToParent(next);
    setViewMode('perspective');
  };

  const handleConfirm = () => {
    const committedSettings: LightingSettings = {
      ...draftRef.current,
      isActive: true,
    };
    flushToParent(committedSettings);
    if (onApply) { onApply(generateLightingPrompt(committedSettings)); return; }

    window.dispatchEvent(new CustomEvent('lightingConfirmed', {
      detail: {
        nodeId,
        settings: committedSettings,
        prompt: generateLightingPrompt(committedSettings),
        timestamp: Date.now(),
      },
    }));

    onClose?.();
  };

  /** 点 X 关闭：取消重打光，下游缩略条不再显示灯光 UI */
  const handleDismiss = () => {
    if (commitRafRef.current) {
      cancelAnimationFrame(commitRafRef.current);
      commitRafRef.current = 0;
    }
    const next: LightingSettings = {
      ...draftRef.current,
      isActive: false,
    };
    draftRef.current = next;
    setDraftSettings(next);
    flushToParent(next);
    window.dispatchEvent(
      new CustomEvent('inputImageLightingUpdated', {
        detail: {
          nodeId,
          lightingSettings: next,
          prompt: '',
          timestamp: Date.now(),
          dismissed: true,
        },
      }),
    );
    onClose?.();
  };

  return (
    <div
      className={`nodrag nowheel relative flex select-none gap-4 border p-2 ${
        isDark
          ? 'border-white/10 bg-[#1F1F1F] text-[#f5f5f5]'
          : 'border-black/10 bg-white text-zinc-900'
      }`}
      style={{
        width: 848,
        height: 338,
        borderRadius: 24,
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      data-testid="relight-panel"
    >
      <button
        type="button"
        aria-label={tUi("关闭重打光")}
        className={`absolute right-2 top-2 z-20 p-1 transition-colors ${
          isDark ? 'text-white/40 hover:text-white' : 'text-black/35 hover:text-black/75'
        }`}
        onClick={handleDismiss}
      >
        <X size={18} />
      </button>

      <LightStage
        settings={draftSettings}
        previewImageUrl={previewImageUrl}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        onSettingsChange={updateSettings}
        onReset={handleReset}
      />

      <div className="flex h-[322px] w-[246px] flex-col pt-1">
        <LightParameterPanel
          settings={draftSettings}
          isDark={isDark}
          onSettingsChange={(patch) => updateSettings(patch, true)}
        />

        <button
          type="button"
          aria-label={tUi("应用重打光")}
          title={tUi("应用并创建下游绘画节点")}
          data-testid="relight-apply"
          className={`mt-auto flex h-[30px] w-[30px] items-center justify-center self-end rounded-full transition-transform active:scale-95 ${
            isDark
              ? 'bg-[#ececef] text-[#262629] hover:bg-white'
              : 'bg-[#18181b] text-white hover:bg-black'
          }`}
          onClick={handleConfirm}
        >
          <ArrowUp size={16} strokeWidth={2.5} />
        </button>
      </div>

      <div
        className="h-[322px] w-[246px] overflow-y-auto pt-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <SmartLightingPanel
          settings={draftSettings}
          isDark={isDark}
          onSettingsChange={(patch) => updateSettings(patch, true)}
        />
      </div>
    </div>
  );
};
