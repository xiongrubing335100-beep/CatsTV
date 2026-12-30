/**
 * 画布内 LUT 调色面板 — 专业滤镜库 + 手动调色 + LUT 强度
 * 入口：图片输入节点 · 工具 · LUT调色
 */

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useCanvasContainerRect } from '../../hooks/useCanvasContainerRect';
import {
  X,
  RotateCcw,
  Sun,
  Palette,
  Sparkles,
  Loader2,
  Upload,
} from 'lucide-react';
import type { Lut3DData } from '../../utils/lut3dCore';
import { parseCubeBlob } from '../../utils/lutCubeParser';
import {
  LUT_PRESET_CATEGORIES,
  getPresetsForCategory,
  getPresetThumbnail,
  pushRecentLutPresetId,
  loadRecentLutPresetIds,
  loadFilmLutCatalog,
  ensureLutDataForPreset,
} from '../../utils/lutFilmCatalog';
import {
  type LutColorState,
  type LutManualParams,
  DEFAULT_LUT_MANUAL_PARAMS,
  mergeLutColorState,
  isLutColorDefault,
  applyLutColorGrading,
} from '../../utils/lutProcessor';
import { LutMultiViewportPreview } from './LutMultiViewportPreview';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


export interface LutColorPanelProps {
  imageUrls: string[];
  isDark: boolean;
  imageLoading?: boolean;
  savedState?: Partial<LutColorState>;
  onClose: (draft?: LutColorState) => void;
  onApply: (state: LutColorState, resultDataUrl: string) => void | Promise<void>;
  /** 视频：按整片烘焙，不把预览帧当成结果图 */
  onApplyVideo?: (state: LutColorState, customLut: Lut3DData | null) => void | Promise<void>;
}

type PanelMode = 'presets' | 'manual';
type ManualTab = 'light' | 'color' | 'effect';

interface SliderDef {
  key: keyof LutManualParams;
  label: string;
  min: number;
  max: number;
  gradient?: string;
}

const LIGHT_SLIDERS: SliderDef[] = [
  { key: 'exposure', label: '曝光', min: -100, max: 100 },
  { key: 'brightness', label: '亮度', min: -100, max: 100 },
  { key: 'contrast', label: '对比度', min: -100, max: 100 },
  { key: 'highlights', label: '高光', min: -100, max: 100 },
  { key: 'shadows', label: '阴影', min: -100, max: 100 },
];

const COLOR_SLIDERS: SliderDef[] = [
  { key: 'temperature', label: '色温', min: -100, max: 100, gradient: 'linear-gradient(90deg,#38bdf8,#fef08a)' },
  { key: 'tint', label: '色调', min: -100, max: 100, gradient: 'linear-gradient(90deg,#4ade80,#f472b6)' },
  { key: 'saturation', label: '饱和度', min: -100, max: 100 },
  { key: 'vibrance', label: '自然饱和度', min: -100, max: 100 },
];

const EFFECT_SLIDERS: SliderDef[] = [
  { key: 'vignette', label: '晕影', min: -100, max: 100 },
];

const MANUAL_TABS: { id: ManualTab; label: string; icon: React.ReactNode }[] = [
  { id: 'light', label: '光线', icon: <Sun size={12.5} strokeWidth={1.9} /> },
  { id: 'color', label: '色彩', icon: <Palette size={12.5} strokeWidth={1.9} /> },
  { id: 'effect', label: '效果', icon: <Sparkles size={12.5} strokeWidth={1.9} /> },
];

/** 分类 Tab 固定两行，避免横向拖动 */
const LUT_CATEGORY_ROWS = [
  LUT_PRESET_CATEGORIES.slice(0, 5),
  LUT_PRESET_CATEGORIES.slice(5),
];

function LutSlider({
  def,
  value,
  onChange,
  isDark,
}: {
  def: SliderDef;
  value: number;
  onChange: (v: number) => void;
  isDark: boolean;
}) {
    useUiLanguage();
  const bipolar = def.min < 0;
  const span = def.max - def.min;
  const pct = span === 0 ? 0 : ((value - def.min) / span) * 100;
  const isModified = value !== 0;
  const fill = bipolar
    ? value >= 0
      ? { left: '50%', width: `${(value / def.max) * 50}%` }
      : { left: `${50 + (value / Math.abs(def.min)) * 50}%`, width: `${(-value / Math.abs(def.min)) * 50}%` }
    : { left: '0%', width: `${pct}%` };

  const handleReset = () => {
    if (value !== 0) onChange(0);
  };

  return (
    <div className="group/slider flex items-center gap-2 py-[3px]">
      <span
        onDoubleClick={handleReset}
        title={tUi("双击复位")}
        className={`w-[3.5rem] shrink-0 cursor-default truncate text-[11px] transition-colors ${
          isModified
            ? isDark ? 'font-medium text-zinc-200' : 'font-medium text-zinc-800'
            : isDark ? 'text-zinc-400 group-hover/slider:text-zinc-300' : 'text-zinc-500 group-hover/slider:text-zinc-700'
        }`}
      >
        {tUi(def.label)}
      </span>
      <div className="relative h-4 min-w-0 flex-1" onDoubleClick={handleReset}>
        <div
          className={`pointer-events-none absolute left-0 right-0 top-1/2 h-[3.5px] -translate-y-1/2 rounded-full ${
            isDark ? 'bg-white/[0.14]' : 'bg-black/[0.14]'
          }`}
        />
        {def.gradient ? (
          <div
            className="pointer-events-none absolute left-0 right-0 top-1/2 h-[3.5px] -translate-y-1/2 rounded-full opacity-80"
            style={{ background: def.gradient }}
          />
        ) : (
          <div
            className={`pointer-events-none absolute top-1/2 h-[3.5px] -translate-y-1/2 rounded-full transition-colors ${
              isDark ? 'bg-white/80' : 'bg-zinc-800/80'
            }`}
            style={fill}
          />
        )}
        {bipolar && (
          <div
            className={`pointer-events-none absolute left-1/2 top-1/2 h-[7px] w-px -translate-x-1/2 -translate-y-1/2 rounded-full ${
              isDark ? 'bg-white/30' : 'bg-black/25'
            }`}
          />
        )}
        <input
          type="range"
          min={def.min}
          max={def.max}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          onDoubleClick={handleReset}
          className={`absolute inset-0 w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:duration-100 hover:[&::-webkit-slider-thumb]:scale-110 active:[&::-webkit-slider-thumb]:scale-115 ${
            isDark
              ? '[&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.5),0_0_0_0.5px_rgba(0,0,0,0.2)]'
              : '[&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.28),0_0_0_0.5px_rgba(0,0,0,0.16)]'
          }`}
        />
      </div>
      <span
        onDoubleClick={handleReset}
        className={`w-7 shrink-0 text-right text-[10.5px] tabular-nums transition-colors ${
          isModified
            ? isDark ? 'font-medium text-zinc-100' : 'font-medium text-zinc-900'
            : isDark ? 'text-zinc-400' : 'text-zinc-500'
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function IntensitySlider({
  value,
  onChange,
  isDark,
}: {
  value: number;
  onChange: (v: number) => void;
  isDark: boolean;
}) {
    useUiLanguage();
  const handleReset = () => {
    if (value !== 100) onChange(100);
  };
  return (
    <div className={`shrink-0 border-t px-3 py-2.5 ${isDark ? 'border-white/[0.06]' : 'border-black/[0.06]'}`}>
      <div className="mb-1 flex items-center justify-between">
        <span
          onDoubleClick={handleReset}
          title={tUi("双击复位")}
          className={`cursor-default text-[11px] font-medium ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}
        >
          {tUi("LUT 强度")}
        </span>
        <span
          onDoubleClick={handleReset}
          className={`text-[10.5px] font-medium tabular-nums ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}
        >
          {value}%
        </span>
      </div>
      <div className="relative h-4" onDoubleClick={handleReset}>
        <div
          className={`pointer-events-none absolute left-0 right-0 top-1/2 h-[3.5px] -translate-y-1/2 rounded-full ${isDark ? 'bg-white/[0.14]' : 'bg-black/[0.14]'}`}
          aria-hidden
        />
        <div
          className={`pointer-events-none absolute left-0 top-1/2 h-[3.5px] -translate-y-1/2 rounded-full ${isDark ? 'bg-white/80' : 'bg-zinc-800/80'}`}
          style={{ width: `${value}%` }}
          aria-hidden
        />
        <input
          type="range"
          min={0}
          max={100}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          onDoubleClick={handleReset}
          className={`absolute inset-0 w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:duration-100 hover:[&::-webkit-slider-thumb]:scale-110 ${
            isDark
              ? '[&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.5),0_0_0_0.5px_rgba(0,0,0,0.2)]'
              : '[&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.28),0_0_0_0.5px_rgba(0,0,0,0.16)]'
          }`}
        />
      </div>
    </div>
  );
}

export const LutColorPanel: React.FC<LutColorPanelProps> = ({
  imageUrls,
  isDark,
  imageLoading,
  savedState,
  onClose,
  onApply,
  onApplyVideo,
}) => {
    useUiLanguage();
  const [state, setState] = useState<LutColorState>(() => mergeLutColorState(savedState));
  const [panelMode, setPanelMode] = useState<PanelMode>('presets');
  const [activeCategory, setActiveCategory] = useState('recommended');
  const [manualTab, setManualTab] = useState<ManualTab>('light');
  const [recentIds, setRecentIds] = useState<string[]>(() => loadRecentLutPresetIds());
  const [customLut, setCustomLut] = useState<Lut3DData | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [catalogReady, setCatalogReady] = useState(false);
  const [catalogError, setCatalogError] = useState(false);
  const [catalogTick, setCatalogTick] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void loadFilmLutCatalog()
      .then(() => {
        if (!cancelled) {
          setCatalogReady(true);
          setCatalogTick((t) => t + 1);
        }
      })
      .catch(() => {
        if (!cancelled) setCatalogError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const visiblePresets = useMemo(
    () => (catalogReady ? getPresetsForCategory(activeCategory, recentIds) : []),
    [catalogReady, activeCategory, recentIds, catalogTick],
  );

  const selectPreset = useCallback((presetId: string) => {
    const id = presetId === 'none' ? null : presetId;
    setState((prev) => ({ ...prev, presetId: id }));
    if (id) {
      void ensureLutDataForPreset(id);
      const next = pushRecentLutPresetId(id);
      setRecentIds(next);
    }
  }, []);

  const handleManualChange = useCallback((key: keyof LutManualParams, value: number) => {
    setState((prev) => ({
      ...prev,
      manual: { ...prev.manual, [key]: value },
    }));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose(state);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, state]);

  const handleReset = useCallback(() => {
    setState(mergeLutColorState({}));
    setCustomLut(null);
    setPanelMode('presets');
  }, []);

  const handleUploadCube = useCallback(async (file: File) => {
    try {
      const lut = await parseCubeBlob(file);
      setCustomLut(lut);
      setState((prev) => ({
        ...prev,
        presetId: 'custom',
        customLutName: file.name,
        strength: prev.strength || 100,
      }));
    } catch (e) {
      console.error('[LutColorPanel] .cube 解析失败:', e);
      alert(tUi("无法解析该 .cube 文件，请确认格式正确"));
    }
  }, []);

  const handleApply = useCallback(async () => {
    if (isLutColorDefault(state)) {
      onClose(state);
      return;
    }
    setIsProcessing(true);
    try {
      if (onApplyVideo) {
        await onApplyVideo(state, customLut);
        return;
      }
      const primaryUrl = imageUrls[0];
      if (!primaryUrl) return;
      const result = await applyLutColorGrading(primaryUrl, state, customLut);
      await onApply(state, result);
    } catch (err) {
      console.error('[LutColorPanel] 应用 LUT 失败:', err);
    } finally {
      setIsProcessing(false);
    }
  }, [imageUrls, state, customLut, onApply, onApplyVideo, onClose]);

  const shellCls = isDark
    ? 'border-white/[0.09] bg-[#141416] text-zinc-100'
    : 'border-black/[0.08] bg-[#f2f2f4] text-zinc-900';

  const inspectorCls = isDark
    ? 'border-white/[0.08] bg-[#1e1e20] shadow-[0_12px_36px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.06)]'
    : 'border-black/[0.07] bg-white shadow-[0_4px_20px_rgba(0,0,0,0.06)]';

  const iconBtnCls = isDark
    ? 'text-zinc-400 hover:bg-white/[0.09] hover:text-zinc-100'
    : 'text-zinc-500 hover:bg-black/[0.06] hover:text-zinc-900';

  const hasLut = Boolean(state.presetId && state.presetId !== 'none');
  const canvasRect = useCanvasContainerRect();
  const compactLayout = canvasRect ? canvasRect.width < 640 : false;

  const panel = (
    <div data-mai-ui="" data-canvas-keyboard-scope data-canvas-no-zoom data-canvas-wheel-scroll role="dialog" aria-modal="true" aria-label="LUT 调色"
      className={`fixed z-[10050] flex select-none overflow-hidden ${canvasRect ? 'rounded-2xl' : 'inset-0'}`}
      style={canvasRect ?? undefined}
      data-lut-color-panel
      onClick={() => onClose(state)}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div
        className={`absolute inset-0 backdrop-blur-sm ${isDark ? 'bg-black/55' : 'bg-zinc-900/18'}`}
        aria-hidden
      />

      <div
        className={`relative z-10 m-3 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[20px] border shadow-[0_24px_64px_rgba(0,0,0,0.45)] ${shellCls}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`relative flex min-h-0 flex-1 ${compactLayout ? 'flex-col' : 'items-stretch'}`}>
          {/* 左侧单画面左右对比 */}
          <div className="relative h-full min-h-0 min-w-0 flex-1 overflow-hidden p-4">
            <LutMultiViewportPreview
              imageUrls={imageUrls}
              state={state}
              customLut={customLut}
              blurBackground={false}
              imageLoading={imageLoading}
              appearance="mac"
            />
          </div>

          {/* 右侧纯中性 macOS 风格检查器 */}
          <aside
            className={`flex min-h-0 shrink-0 flex-col overflow-hidden rounded-[16px] border ${inspectorCls} ${
              compactLayout ? 'mx-2.5 mb-2.5 h-[48%]' : 'm-2.5 ml-0 w-[min(100%,296px)]'
            }`}
          >
            {/* 统一检查器顶栏 */}
            <div className="flex shrink-0 items-center justify-between px-3 py-2.5">
              <span className={`text-[13px] font-semibold tracking-tight ${isDark ? 'text-zinc-100' : 'text-zinc-900'}`}>
                LUT
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={handleReset}
                  className={`rounded-md p-1.5 transition-colors ${iconBtnCls}`}
                  title={tUi("重置")}
                >
                  <RotateCcw size={13} strokeWidth={1.9} />
                </button>
                <div className={`mx-1 h-3.5 w-px ${isDark ? 'bg-white/[0.12]' : 'bg-black/[0.1]'}`} aria-hidden />
                <button
                  type="button"
                  onClick={() => onClose(state)}
                  title={tUi("关闭")}
                  aria-label={tUi("关闭")}
                  className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
                    isDark
                      ? 'bg-white/[0.08] text-zinc-300 hover:bg-white/[0.16] hover:text-white'
                      : 'bg-black/[0.06] text-zinc-600 hover:bg-black/[0.12] hover:text-zinc-900'
                  }`}
                >
                  <X size={13} strokeWidth={2.1} />
                </button>
              </div>
            </div>

            {/* macOS 分段模式切换（滤镜库 / 手动调色） */}
            <div className="mx-2.5 mb-2 shrink-0">
              <div className={`flex items-center rounded-[10px] p-0.5 ${isDark ? 'bg-white/[0.07]' : 'bg-black/[0.05]'}`}>
                <button
                  type="button"
                  onClick={() => setPanelMode('presets')}
                  className={`flex-1 rounded-[8px] py-1 text-[11px] font-medium transition-all ${
                    panelMode === 'presets'
                      ? isDark
                        ? 'bg-white/[0.18] text-white shadow-[0_1px_2px_rgba(0,0,0,0.3)]'
                        : 'bg-white text-zinc-900 shadow-[0_1px_3px_rgba(0,0,0,0.1)]'
                      : isDark
                        ? 'text-zinc-400 hover:text-zinc-200'
                        : 'text-zinc-500 hover:text-zinc-800'
                  }`}
                >
                  {tUi("滤镜库")}
                </button>
                <button
                  type="button"
                  onClick={() => setPanelMode('manual')}
                  className={`flex-1 rounded-[8px] py-1 text-[11px] font-medium transition-all ${
                    panelMode === 'manual'
                      ? isDark
                        ? 'bg-white/[0.18] text-white shadow-[0_1px_2px_rgba(0,0,0,0.3)]'
                        : 'bg-white text-zinc-900 shadow-[0_1px_3px_rgba(0,0,0,0.1)]'
                      : isDark
                        ? 'text-zinc-400 hover:text-zinc-200'
                        : 'text-zinc-500 hover:text-zinc-800'
                  }`}
                >
                  {tUi("手动调色")}
                </button>
              </div>
            </div>

            {/* 面板内容区 */}
            <div className="flex min-h-0 flex-1 flex-col">
              {panelMode === 'presets' ? (
                <>
                  {/* 上传 .cube */}
                  <div className="mx-2.5 mb-2 flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className={`flex flex-1 items-center justify-center gap-1.5 rounded-[9px] py-1.5 text-[11.5px] font-medium transition-colors ${
                        isDark
                          ? 'bg-white/[0.07] text-zinc-200 hover:bg-white/[0.12]'
                          : 'bg-black/[0.05] text-zinc-700 hover:bg-black/[0.09]'
                      }`}
                    >
                      <Upload size={13} />
                      {tUi("上传 .cube")}
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".cube,.CUBE"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadCube(f);
                        e.target.value = '';
                      }}
                    />
                    {state.customLutName && state.presetId === 'custom' && (
                      <span
                        className={`flex max-w-[7.5rem] items-center truncate rounded-[8px] px-2 py-1 text-[10px] ${
                          isDark ? 'bg-white/[0.08] text-zinc-200' : 'bg-black/[0.05] text-zinc-800'
                        }`}
                        title={state.customLutName}
                      >
                        {state.customLutName}
                      </span>
                    )}
                  </div>

                  {/* 分类 Tab — 固定两行轻量胶囊 */}
                  <div className={`mx-2.5 mb-2 shrink-0 flex flex-col gap-1 border-b pb-2 ${isDark ? 'border-white/[0.06]' : 'border-black/[0.06]'}`}>
                    {LUT_CATEGORY_ROWS.map((row, rowIdx) => (
                      <div key={`lut-cat-row-${rowIdx}`} className="flex flex-wrap gap-1">
                        {row.map((cat) => {
                          const active = activeCategory === cat.id;
                          return (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => setActiveCategory(cat.id)}
                              className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-medium transition-colors ${
                                active
                                  ? isDark
                                    ? 'bg-white/[0.16] text-white'
                                    : 'bg-zinc-900 text-white'
                                  : isDark
                                    ? 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                                    : 'bg-black/[0.04] text-zinc-600 hover:bg-black/[0.08] hover:text-zinc-900'
                              }`}
                            >
                              {tUi(cat.label)}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>

                  {/* 预设网格 3 列 */}
                  <div className="minimal-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-2.5">
                    {!catalogReady && !catalogError && (
                      <div className="flex flex-col items-center justify-center gap-2 py-12 text-zinc-500">
                        <Loader2 className="h-5 w-5 animate-spin opacity-70" />
                        <span className="text-[11.5px]">{tUi("加载滤镜库…")}</span>
                      </div>
                    )}
                    {catalogError && (
                      <div className="py-8 text-center text-[11.5px] text-rose-400">{tUi("滤镜库加载失败，请检查网络")}</div>
                    )}
                    <div className="grid grid-cols-3 gap-1.5">
                      {visiblePresets.map((preset) => {
                        const selected =
                          (state.presetId === preset.id) ||
                          (preset.id === 'none' && !state.presetId);
                        const thumb = preset.id === 'none'
                          ? null
                          : getPresetThumbnail(preset);
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => selectPreset(preset.id)}
                            className={`group flex min-w-0 flex-col overflow-hidden rounded-xl transition-all ${
                              selected
                                ? isDark
                                  ? 'bg-white/[0.1] ring-[1.5px] ring-white/80'
                                  : 'bg-black/[0.05] ring-[1.5px] ring-zinc-900'
                                : isDark
                                  ? 'bg-white/[0.03] hover:bg-white/[0.06]'
                                  : 'bg-black/[0.025] hover:bg-black/[0.05]'
                            }`}
                          >
                            <div
                              className={`relative aspect-square w-full overflow-hidden rounded-t-xl ${
                                isDark ? 'bg-white/[0.04]' : 'bg-black/[0.04]'
                              }`}
                            >
                              {thumb ? (
                                <img
                                  src={thumb}
                                  alt=""
                                  loading="lazy"
                                  decoding="async"
                                  className="h-full w-full object-cover"
                                  draggable={false}
                                />
                              ) : (
                                <div className={`flex h-full items-center justify-center text-[10px] ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>
                                  {tUi("无滤镜")}
                                </div>
                              )}
                            </div>
                            <span
                              className={`w-full truncate px-1.5 py-1 text-center text-[10px] font-medium ${
                                selected
                                  ? isDark ? 'text-white' : 'text-zinc-900'
                                  : isDark ? 'text-zinc-400' : 'text-zinc-600'
                              }`}
                            >
                              {preset.name}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* 手动调色分段 Tab */}
                  <div className="mx-2.5 mb-2 shrink-0">
                    <div className={`flex items-center rounded-[10px] p-0.5 ${isDark ? 'bg-white/[0.07]' : 'bg-black/[0.05]'}`}>
                      {MANUAL_TABS.map((tab) => {
                        const active = manualTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setManualTab(tab.id)}
                            className={`flex flex-1 items-center justify-center gap-1 rounded-[8px] py-1 text-[11px] font-medium transition-all ${
                              active
                                ? isDark
                                  ? 'bg-white/[0.18] text-white shadow-[0_1px_2px_rgba(0,0,0,0.3)]'
                                  : 'bg-white text-zinc-900 shadow-[0_1px_3px_rgba(0,0,0,0.1)]'
                                : isDark
                                  ? 'text-zinc-400 hover:text-zinc-200'
                                  : 'text-zinc-500 hover:text-zinc-800'
                            }`}
                          >
                            {tab.icon}
                            <span>{tUi(tab.label)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="minimal-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-2.5">
                    <div className={`rounded-xl border px-2.5 py-2 ${
                      isDark ? 'border-white/[0.06] bg-white/[0.04]' : 'border-black/[0.05] bg-black/[0.025]'
                    }`}>
                      {manualTab === 'light' &&
                        LIGHT_SLIDERS.map((def) => (
                          <LutSlider
                            key={def.key}
                            def={def}
                            value={state.manual[def.key] ?? DEFAULT_LUT_MANUAL_PARAMS[def.key]}
                            onChange={(v) => handleManualChange(def.key, v)}
                            isDark={isDark}
                          />
                        ))}
                      {manualTab === 'color' &&
                        COLOR_SLIDERS.map((def) => (
                          <LutSlider
                            key={def.key}
                            def={def}
                            value={state.manual[def.key] ?? DEFAULT_LUT_MANUAL_PARAMS[def.key]}
                            onChange={(v) => handleManualChange(def.key, v)}
                            isDark={isDark}
                          />
                        ))}
                      {manualTab === 'effect' &&
                        EFFECT_SLIDERS.map((def) => (
                          <LutSlider
                            key={def.key}
                            def={def}
                            value={state.manual[def.key] ?? DEFAULT_LUT_MANUAL_PARAMS[def.key]}
                            onChange={(v) => handleManualChange(def.key, v)}
                            isDark={isDark}
                          />
                        ))}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* LUT 强度（有 LUT 时显示） */}
            {hasLut && (
              <IntensitySlider
                value={state.strength}
                onChange={(v) => setState((prev) => ({ ...prev, strength: v }))}
                isDark={isDark}
              />
            )}

            {/* 底部轻量操作栏 */}
            <div className={`flex shrink-0 gap-2 border-t px-2.5 py-2.5 ${isDark ? 'border-white/[0.06]' : 'border-black/[0.06]'}`}>
              <button
                type="button"
                onClick={() => onClose(state)}
                className={`flex-1 rounded-[10px] py-1.5 text-[12px] font-medium transition-colors ${
                  isDark
                    ? 'bg-white/[0.08] text-zinc-200 hover:bg-white/[0.13]'
                    : 'bg-black/[0.05] text-zinc-700 hover:bg-black/[0.09]'
                }`}
              >
                {tUi("取消")}
              </button>
              <button
                type="button"
                onClick={() => void handleApply()}
                disabled={isProcessing}
                className={`flex flex-1 items-center justify-center rounded-[10px] py-1.5 text-[12px] font-medium transition-colors disabled:opacity-40 ${
                  isDark
                    ? 'bg-white text-zinc-900 hover:bg-zinc-100'
                    : 'bg-zinc-900 text-white hover:bg-black'
                }`}
              >
                {isProcessing ? tUi("应用中...") : tUi("确定")}
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(panel, document.body);
};
