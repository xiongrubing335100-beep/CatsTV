import { sampleContainedRgb } from './colorAdjustSettings';
/**
 * 调色编辑全屏面板 — 与 LUT 同款圆弧窗口：毛玻璃底 + 圆角预览 + 右侧圆角栏
 */

import React, {
    useState,
    useCallback,
    useEffect,
    useMemo,
    useRef,
} from 'react';
import { createPortal } from 'react-dom';
import { useImageGradePreview } from '../../hooks/useImageGradePreview';
import { useCanvasContainerRect } from '../../hooks/useCanvasContainerRect';
import {
    X,
    RotateCcw,
    Loader2,
    ChevronRight,
    Eye,
    EyeOff,
    Pipette,
    Upload,
    Download,
} from 'lucide-react';
import type {
    CalibrationParams,
    ColorAdjustLutParams,
    ColorAdjustParams,
    ColorGradingParams,
    CurveChannel,
    HslMixerParams,
    LensBlurParams,
    OpticsParams,
} from '../../utils/colorAdjustProcessor';
import {
    DEFAULT_CALIBRATION,
    DEFAULT_COLOR_ADJUST_LUT,
    DEFAULT_COLOR_ADJUST_PARAMS,
    DEFAULT_COLOR_GRADE,
    DEFAULT_HSL_MIXER,
    DEFAULT_LENS_BLUR,
    DEFAULT_OPTICS,
    isColorAdjustDefault,
    whiteBalanceFromSample,
} from '../../utils/colorAdjustProcessor';
import { downloadColorAdjustXmp } from '../../utils/colorAdjustXmp';
import { useColorAdjustFileImport } from './colorAdjust/useColorAdjustFileImport';
import { DEFAULT_CURVE_POINTS, type CurvePoint } from '../../utils/colorAdjustCurves';
import {
    BUILTIN_COLOR_PRESETS,
    getBuiltinPresetById,
    paramsMatchBuiltinPreset,
    type BuiltinColorPreset,
} from '../../utils/colorAdjustBuiltinPresets';
import { ImageComparisonSlider } from './ImageComparisonSlider';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


import {
    type SectionId,
    SECTIONS,
    SECTION_KEYS,
    OPTICS_SLIDERS,
    BLUR_SLIDERS,
    CAL_SLIDERS,
    MIXER_SLIDERS,
    GRADE_ZONES,
    maskBypassed,
    initParams,
    sectionHasEdits,
} from './colorAdjustSettings';
import { HistogramStrip, AdjustSlider, CurvesEditor } from './ColorAdjustControls';
export interface ColorAdjustPanelProps {
  imageContent: string;
  isDark: boolean;
  /** 原图解析中（本地缓存 / OSS 原图） */
  imageLoading?: boolean;
  savedParams?: ColorAdjustParams;
  onClose: (draftParams?: ColorAdjustParams) => void;
  onApply: (params: ColorAdjustParams, resultDataUrl: string) => void | Promise<void>;
  onParamsChange?: (params: ColorAdjustParams) => void;
}

export const ColorAdjustPanel: React.FC<ColorAdjustPanelProps> = ({
  imageContent,
  isDark,
  imageLoading = false,
  savedParams = {},
  onClose,
  onApply,
  onParamsChange,
}) => {
    useUiLanguage();
  const [params, setParams] = useState<ColorAdjustParams>(() => initParams(savedParams));
  const [activePresetId, setActivePresetId] = useState<string>(() => paramsMatchBuiltinPreset(initParams(savedParams)) ?? 'custom');
  const [curveChannel, setCurveChannel] = useState<CurveChannel>('c');
  const [isProcessing, setIsProcessing] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [histogram, setHistogram] = useState<number[]>([]);
  const [rgbHist, setRgbHist] = useState<{ r: number[]; g: number[]; b: number[] } | null>(null);
  const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>({
    light: true,
    color: false,
    effect: false,
    curves: false,
    mixer: false,
    grade: false,
    detail: false,
    optics: false,
    lensBlur: false,
    calibration: false,
    lut: false,
  });
  const [bypassed, setBypassed] = useState<Partial<Record<SectionId, boolean>>>({});
  const [pickWb, setPickWb] = useState(false);
  const presetStripRef = useRef<HTMLDivElement>(null);
  const previewBoxRef = useRef<HTMLDivElement>(null);
  const xmpInputRef = useRef<HTMLInputElement>(null);
  const cubeInputRef = useRef<HTMLInputElement>(null);
  const effectiveParams = useMemo(() => maskBypassed(params, bypassed), [params, bypassed]);
  const { previewUrl, previewing } = useImageGradePreview(imageContent, effectiveParams);

  useEffect(() => {
    onParamsChange?.(effectiveParams);
  }, [effectiveParams, onParamsChange]);

  useEffect(() => {
    const el = presetStripRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (e.deltaY === 0 && e.deltaX === 0) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY + e.deltaX;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    setHistogram([]);
    setRgbHist(null);
    if (!imageContent) return;
    let cancelled = false;
    void import('../../utils/colorAdjustProcessor').then(async ({ loadImageToCanvas, computeRgbHistogram }) => {
      try {
        const { canvas, ctx } = await loadImageToCanvas(imageContent, 320);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        if (cancelled) return;
        const rgb = computeRgbHistogram(data);
        setRgbHist(rgb);
        setHistogram(rgb.y);
      } catch {
        /* 直方图失败不挡预览 */
      }
    });
    return () => {
      cancelled = true;
    };
  }, [imageContent]);


  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pickWb) {
        setPickWb(false);
        return;
      }
      onClose(params);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pickWb, onClose, params]);

  const applyBuiltinPreset = useCallback((preset: BuiltinColorPreset) => {
    setParams({
      ...DEFAULT_COLOR_ADJUST_PARAMS,
      ...preset.params,
      curves: undefined,
      colorGrade: undefined,
      hslMixer: undefined,
      optics: undefined,
      lensBlur: undefined,
      calibration: undefined,
      lut: undefined,
    });
    setActivePresetId(preset.id);
    setBypassed({});
  }, []);

  const applyQuickPreset = useCallback((id: string) => {
    const preset = getBuiltinPresetById(id);
    if (preset) applyBuiltinPreset(preset);
  }, [applyBuiltinPreset]);

  const handleSliderChange = useCallback((key: keyof ColorAdjustParams, value: number) => {
    setParams((prev) => ({ ...prev, [key]: value }));
    setActivePresetId('custom');
  }, []);

  const handleMixerChange = useCallback((key: keyof HslMixerParams, value: number) => {
    setParams((prev) => ({
      ...prev,
      hslMixer: { ...DEFAULT_HSL_MIXER, ...prev.hslMixer, [key]: value },
    }));
    setActivePresetId('custom');
  }, []);

  const handleGradeChange = useCallback((key: keyof ColorGradingParams, value: number) => {
    setParams((prev) => ({
      ...prev,
      colorGrade: { ...DEFAULT_COLOR_GRADE, ...prev.colorGrade, [key]: value },
    }));
    setActivePresetId('custom');
  }, []);

  const handleOpticsChange = useCallback((key: keyof OpticsParams, value: number) => {
    setParams((prev) => ({ ...prev, optics: { ...DEFAULT_OPTICS, ...prev.optics, [key]: value } }));
    setActivePresetId('custom');
  }, []);

  const handleBlurChange = useCallback((key: keyof LensBlurParams, value: number) => {
    setParams((prev) => ({ ...prev, lensBlur: { ...DEFAULT_LENS_BLUR, ...prev.lensBlur, [key]: value } }));
    setActivePresetId('custom');
  }, []);

  const handleCalChange = useCallback((key: keyof CalibrationParams, value: number) => {
    setParams((prev) => ({ ...prev, calibration: { ...DEFAULT_CALIBRATION, ...prev.calibration, [key]: value } }));
    setActivePresetId('custom');
  }, []);

  const handleLutPatch = useCallback((patch: ColorAdjustLutParams) => {
    setParams((prev) => ({ ...prev, lut: { ...DEFAULT_COLOR_ADJUST_LUT, ...prev.lut, ...patch } }));
    setActivePresetId('custom');
  }, []);

  const handleExportXmp = useCallback(() => {
    downloadColorAdjustXmp(effectiveParams);
  }, [effectiveParams]);

  const applyImportedXmp = useCallback((next: ColorAdjustParams) => {
    setParams(next);
    setActivePresetId(paramsMatchBuiltinPreset(next) ?? 'custom');
    setBypassed({});
  }, []);

  const applyImportedCube = useCallback((name: string, text: string) => {
    handleLutPatch({ presetId: 'custom', customName: name, cubeText: text, strength: params.lut?.strength ?? 100 });
  }, [handleLutPatch, params.lut?.strength]);

  const { handleImportXmp, handleUploadCube } = useColorAdjustFileImport({
    imageContent, applyXmp: applyImportedXmp, applyCube: applyImportedCube, onError: setApplyError,
  });

  const handlePickPreview = useCallback(async (e: React.MouseEvent<HTMLDivElement>) => {
    if (!pickWb || !previewBoxRef.current || !imageContent) return;
    e.stopPropagation();
    try {
      const rgb = await sampleContainedRgb(imageContent, previewBoxRef.current, e.clientX, e.clientY);
      if (!rgb) return;
      const wb = whiteBalanceFromSample(rgb.r, rgb.g, rgb.b);
      setParams((prev) => ({ ...prev, ...wb }));
      setActivePresetId('custom');
    } catch {
      /* 取样失败不挡操作 */
    } finally {
      setPickWb(false);
    }
  }, [imageContent, pickWb]);

  const handleReset = useCallback(() => {
    setParams({
      ...DEFAULT_COLOR_ADJUST_PARAMS,
      curves: undefined,
      colorGrade: undefined,
      hslMixer: undefined,
      optics: undefined,
      lensBlur: undefined,
      calibration: undefined,
      lut: undefined,
    });
    setActivePresetId('original');
    setBypassed({});
  }, []);

  const resetSection = useCallback((id: SectionId) => {
    setParams((prev) => {
      const next = { ...prev };
      SECTION_KEYS[id].forEach((k) => {
        next[k] = DEFAULT_COLOR_ADJUST_PARAMS[k];
      });
      if (id === 'curves') next.curves = undefined;
      if (id === 'mixer') next.hslMixer = undefined;
      if (id === 'grade') next.colorGrade = undefined;
      if (id === 'optics') next.optics = undefined;
      if (id === 'lensBlur') next.lensBlur = undefined;
      if (id === 'calibration') next.calibration = undefined;
      if (id === 'lut') next.lut = undefined;
      return next;
    });
    setActivePresetId('custom');
  }, []);

  const toggleSection = useCallback((id: SectionId) => {
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const toggleBypass = useCallback((id: SectionId) => {
    setBypassed((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleApply = useCallback(async () => {
    if (isColorAdjustDefault(effectiveParams)) {
      onClose(undefined);
      return;
    }
    setIsProcessing(true);
    setApplyError(null);
    try {
      const { applyColorAdjust } = await import('../../utils/colorAdjustProcessor');
      const result = await applyColorAdjust(imageContent, effectiveParams);
      await onApply(effectiveParams, result);
      onClose(undefined);
    } catch (err) {
      console.error('[ColorAdjustPanel] 应用调色失败:', err);
      setApplyError('调色应用失败，请重试');
    } finally {
      setIsProcessing(false);
    }
  }, [effectiveParams, imageContent, onApply, onClose]);

  const curvePoints =
    params.curves?.[curveChannel] ?? DEFAULT_CURVE_POINTS;

  const handleCurveChange = useCallback(
    (pts: CurvePoint[]) => {
      setParams((prev) => ({
        ...prev,
        curves: { ...prev.curves, [curveChannel]: pts },
      }));
      setActivePresetId('custom');
    },
    [curveChannel],
  );

  const handleResetCurve = useCallback(() => {
    setParams((prev) => {
      const nextCurves = { ...prev.curves };
      delete nextCurves[curveChannel];
      return { ...prev, curves: Object.keys(nextCurves).length ? nextCurves : undefined };
    });
    setActivePresetId('custom');
  }, [curveChannel]);

  const shellCls = isDark
    ? 'border-white/[0.09] bg-[#141416] text-zinc-100'
    : 'border-black/[0.08] bg-[#f2f2f4] text-zinc-900';

  const inspectorCls = isDark
    ? 'border-white/[0.08] bg-[#1e1e20] shadow-[0_12px_36px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.06)]'
    : 'border-black/[0.07] bg-white shadow-[0_4px_20px_rgba(0,0,0,0.06)]';

  const iconBtnCls = isDark
    ? 'text-zinc-400 hover:bg-white/[0.09] hover:text-zinc-100'
    : 'text-zinc-500 hover:bg-black/[0.06] hover:text-zinc-900';

  // 限定在画布区域内显示，而不是覆盖整个窗口
  const canvasRect = useCanvasContainerRect();
  const compactLayout = canvasRect ? canvasRect.width < 640 : false;

  const panel = (
    <div data-mai-ui="" data-canvas-keyboard-scope data-canvas-no-zoom data-canvas-wheel-scroll role="dialog" aria-modal="true" aria-label="调色编辑"
      className={`fixed z-[10050] flex select-none overflow-hidden ${canvasRect ? 'rounded-2xl' : 'inset-0'}`}
      style={canvasRect ?? undefined}
      data-color-adjust-panel
      onClick={() => onClose(params)}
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
          <div className="relative h-full min-h-0 min-w-0 flex-1 overflow-hidden p-4">
            {!imageContent ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-zinc-500">
                <Loader2 className="h-6 w-6 animate-spin opacity-70" />
                <span className="text-[12px]">{imageLoading ? tUi("正在加载原图…") : tUi("暂无可用图片")}</span>
              </div>
            ) : (
              <div ref={previewBoxRef} className="relative h-full w-full">
                {previewing && (
                  <div className="pointer-events-none absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/[0.12] bg-black/45 px-2.5 py-1 text-[10.5px] font-medium text-white/90 backdrop-blur-md">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {tUi("预览更新中")}
                  </div>
                )}
                <ImageComparisonSlider
                  originalImage={imageContent}
                  adjustedImage={previewUrl || imageContent}
                  blurBackground={false}
                  objectFit="contain"
                  showLabels
                  appearance="mac"
                />
                {pickWb && (
                  <div
                    className="absolute inset-0 z-30 cursor-crosshair"
                    onClick={(e) => void handlePickPreview(e)}
                  />
                )}
              </div>
            )}
          </div>

          <aside
            className={`flex min-h-0 shrink-0 flex-col overflow-hidden rounded-[16px] border ${inspectorCls} ${
              compactLayout ? 'mx-2.5 mb-2.5 h-[48%]' : 'm-2.5 ml-0 w-[min(100%,296px)]'
            }`}
          >
            {/* macOS 风格统一检查器顶栏 */}
            <div className="flex shrink-0 items-center justify-between px-3 py-2.5">
              <span className={`text-[13px] font-semibold tracking-tight ${isDark ? 'text-zinc-100' : 'text-zinc-900'}`}>
                {tUi("调色")}
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => xmpInputRef.current?.click()}
                  className={`rounded-md p-1.5 transition-colors ${iconBtnCls}`}
                  title={tUi("导入 XMP")}
                >
                  <Upload size={13} strokeWidth={1.9} />
                </button>
                <button
                  type="button"
                  onClick={handleExportXmp}
                  className={`rounded-md p-1.5 transition-colors ${iconBtnCls}`}
                  title={tUi("导出 XMP")}
                >
                  <Download size={13} strokeWidth={1.9} />
                </button>
                <input
                  ref={xmpInputRef}
                  type="file"
                  accept=".xmp,.xml,application/rdf+xml,text/xml"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImportXmp(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={handleReset}
                  className={`rounded-md p-1.5 transition-colors ${iconBtnCls}`}
                  title={tUi("全部复位")}
                >
                  <RotateCcw size={13} strokeWidth={1.9} />
                </button>
                <div className={`mx-1 h-3.5 w-px ${isDark ? 'bg-white/[0.12]' : 'bg-black/[0.1]'}`} aria-hidden />
                <button
                  type="button"
                  onClick={() => onClose(params)}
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

            {/* 圆角内凹直方图 */}
            <div className={`mx-2.5 mb-2 shrink-0 overflow-hidden rounded-xl border px-1.5 py-1.5 ${
              isDark ? 'border-white/[0.05] bg-black/25' : 'border-black/[0.05] bg-black/[0.035]'
            }`}>
              <HistogramStrip rgb={rgbHist} />
            </div>

            {/* macOS 分段快速预设（Auto / B&W / HDR） */}
            <div className="mx-2.5 mb-2 shrink-0">
              <div className={`flex items-center rounded-[10px] p-0.5 ${isDark ? 'bg-white/[0.07]' : 'bg-black/[0.05]'}`}>
                {[
                  { id: 'portrait', label: 'Auto' },
                  { id: 'bw', label: 'B&W' },
                  { id: 'hdr', label: 'HDR' },
                ].map((item) => {
                  const active = activePresetId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => applyQuickPreset(item.id)}
                      className={`flex-1 rounded-[8px] py-1 text-[11px] font-medium transition-all ${
                        active
                          ? isDark
                            ? 'bg-white/[0.18] text-white shadow-[0_1px_2px_rgba(0,0,0,0.3)]'
                            : 'bg-white text-zinc-900 shadow-[0_1px_3px_rgba(0,0,0,0.1)]'
                          : isDark
                            ? 'text-zinc-400 hover:text-zinc-200'
                            : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      {tUi(item.label)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 无滚动条轻量预设条 */}
            <div
              ref={presetStripRef}
              className="color-adjust-no-scrollbar mx-2.5 mb-2 shrink-0 overflow-x-auto"
              style={{
                maskImage: 'linear-gradient(90deg, #000 90%, transparent 100%)',
                WebkitMaskImage: 'linear-gradient(90deg, #000 90%, transparent 100%)',
              }}
            >
              <div className="flex w-max gap-1 pr-3">
                {BUILTIN_COLOR_PRESETS.map((preset) => {
                  const selected = activePresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyBuiltinPreset(preset)}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-medium transition-colors ${
                        selected
                          ? isDark
                            ? 'bg-white/[0.16] text-white'
                            : 'bg-zinc-900 text-white'
                          : isDark
                            ? 'bg-white/[0.045] text-zinc-400 hover:bg-white/[0.09] hover:text-zinc-200'
                            : 'bg-black/[0.04] text-zinc-600 hover:bg-black/[0.08] hover:text-zinc-900'
                      }`}
                    >
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: preset.dot }} />
                      {preset.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* macOS 内嵌分组折叠卡片 */}
            <div className="minimal-scrollbar min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-2.5 pb-2.5">
              {SECTIONS.map((section) => {
                const open = openSections[section.id];
                const off = Boolean(bypassed[section.id]);
                const edited = sectionHasEdits(section.id, params);
                const showActions = open || edited || off;
                return (
                  <div
                    key={section.id}
                    className={`group/sec rounded-xl border transition-colors ${
                      open
                        ? isDark
                          ? 'border-white/[0.06] bg-white/[0.045]'
                          : 'border-black/[0.05] bg-black/[0.025]'
                        : isDark
                          ? 'border-transparent hover:bg-white/[0.035]'
                          : 'border-transparent hover:bg-black/[0.025]'
                    }`}
                  >
                    <div className="flex items-center px-2">
                      <button
                        type="button"
                        onClick={() => toggleSection(section.id)}
                        className={`flex min-w-0 flex-1 items-center gap-1.5 py-2 text-left text-[12px] font-medium transition-colors ${
                          open
                            ? isDark ? 'text-zinc-100' : 'text-zinc-900'
                            : isDark ? 'text-zinc-300' : 'text-zinc-700'
                        }`}
                      >
                        <ChevronRight
                          size={12}
                          strokeWidth={2.2}
                          className={`shrink-0 opacity-60 transition-transform duration-150 ${open ? 'rotate-90' : ''}`}
                        />
                        <span className="truncate">{section.title}</span>
                        {edited && (
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full transition-opacity ${
                              off ? 'opacity-30' : 'opacity-85'
                            } ${isDark ? 'bg-white' : 'bg-zinc-800'}`}
                            aria-hidden
                          />
                        )}
                      </button>
                      <div className={`flex items-center gap-0.5 transition-opacity ${showActions ? 'opacity-100' : 'opacity-0 group-hover/sec:opacity-100'}`}>
                        <button
                          type="button"
                          title={tUi("复位此组")}
                          onClick={() => resetSection(section.id)}
                          className={`rounded-md p-1 transition-colors ${
                            isDark ? 'text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100' : 'text-zinc-500 hover:bg-black/[0.06] hover:text-zinc-800'
                          }`}
                        >
                          <RotateCcw size={11.5} />
                        </button>
                        <button
                          type="button"
                          title={off ? tUi("启用此组") : tUi("暂时关闭此组")}
                          onClick={() => toggleBypass(section.id)}
                          className={`rounded-md p-1 transition-colors ${
                            off
                              ? isDark ? 'text-zinc-200 bg-white/[0.1]' : 'text-zinc-800 bg-black/[0.08]'
                              : isDark ? 'text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100' : 'text-zinc-500 hover:bg-black/[0.06] hover:text-zinc-800'
                          }`}
                        >
                          {off ? <EyeOff size={12} /> : <Eye size={12} />}
                        </button>
                      </div>
                    </div>
                    {open && (
                      <div className={`px-2.5 pb-2.5 pt-0.5 ${off ? 'opacity-40' : ''}`}>
                        {section.sliders?.map((def) => (
                          <AdjustSlider
                            key={def.key}
                            def={def}
                            value={(params[def.key] as number) ?? 0}
                            onChange={(v) => handleSliderChange(def.key, v)}
                            isDark={isDark}
                          />
                        ))}
                        {section.id === 'color' && (
                          <button
                            type="button"
                            onClick={() => setPickWb((v) => !v)}
                            className={`mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-[9px] py-1.5 text-[11px] font-medium transition-colors ${
                              pickWb
                                ? isDark ? 'bg-white/[0.2] text-white' : 'bg-zinc-900 text-white'
                                : isDark
                                  ? 'bg-white/[0.07] text-zinc-300 hover:bg-white/[0.12]'
                                  : 'bg-black/[0.05] text-zinc-700 hover:bg-black/[0.09]'
                            }`}
                          >
                            <Pipette size={12.5} />
                            {pickWb ? tUi("点击画面取样白平衡") : tUi("白平衡吸管")}
                          </button>
                        )}
                        {section.id === 'curves' && (
                          <CurvesEditor
                            channel={curveChannel}
                            points={curvePoints}
                            onChange={handleCurveChange}
                            onChannelChange={setCurveChannel}
                            onResetChannel={handleResetCurve}
                            isDark={isDark}
                            histogram={histogram}
                          />
                        )}
                        {section.id === 'mixer' && (
                          <>
                            <div className={`mb-1.5 text-[10px] ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>
                              {tUi("按色相调整饱和度")}
                            </div>
                            {MIXER_SLIDERS.map((def) => (
                              <AdjustSlider
                                key={def.key}
                                def={{ key: 'saturation', label: def.label, min: -100, max: 100, gradient: def.gradient }}
                                value={(params.hslMixer?.[def.key] as number) ?? 0}
                                onChange={(v) => handleMixerChange(def.key, v)}
                                isDark={isDark}
                              />
                            ))}
                          </>
                        )}
                        {section.id === 'grade' && (
                          <>
                            {GRADE_ZONES.map((zone) => (
                              <div key={zone.title} className="mb-2">
                                <div className={`mb-1 flex items-center gap-1.5 text-[10.5px] font-medium ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                                  <span
                                    className="h-2 w-2 rounded-full ring-1 ring-white/20"
                                    style={{
                                      background: `hsl(${(((params.colorGrade?.[zone.hue] as number) ?? 0) / 100) * 360}, ${Math.abs((params.colorGrade?.[zone.sat] as number) ?? 0)}%, 55%)`,
                                    }}
                                  />
                                  {zone.title}
                                </div>
                                <AdjustSlider
                                  def={{ key: 'hue', label: '色相', min: -100, max: 100, gradient: 'linear-gradient(90deg,red,yellow,lime,cyan,blue,magenta,red)' }}
                                  value={(params.colorGrade?.[zone.hue] as number) ?? 0}
                                  onChange={(v) => handleGradeChange(zone.hue, v)}
                                  isDark={isDark}
                                />
                                <AdjustSlider
                                  def={{ key: 'saturation', label: '饱和', min: -100, max: 100 }}
                                  value={(params.colorGrade?.[zone.sat] as number) ?? 0}
                                  onChange={(v) => handleGradeChange(zone.sat, v)}
                                  isDark={isDark}
                                />
                                <AdjustSlider
                                  def={{ key: 'light', label: '明度', min: -100, max: 100 }}
                                  value={(params.colorGrade?.[zone.lum] as number) ?? 0}
                                  onChange={(v) => handleGradeChange(zone.lum, v)}
                                  isDark={isDark}
                                />
                              </div>
                            ))}
                            <AdjustSlider
                              def={{ key: 'contrast', label: '平衡', min: -100, max: 100 }}
                              value={params.colorGrade?.balance ?? 0}
                              onChange={(v) => handleGradeChange('balance', v)}
                              isDark={isDark}
                            />
                          </>
                        )}
                        {section.id === 'optics' &&
                          OPTICS_SLIDERS.map((def) => (
                            <AdjustSlider
                              key={def.key}
                              def={{ key: 'vignette', label: def.label, min: def.min, max: def.max }}
                              value={(params.optics?.[def.key] as number) ?? 0}
                              onChange={(v) => handleOpticsChange(def.key, v)}
                              isDark={isDark}
                            />
                          ))}
                        {section.id === 'lensBlur' &&
                          BLUR_SLIDERS.map((def) => (
                            <AdjustSlider
                              key={def.key}
                              def={{ key: 'clarity', label: def.label, min: def.min, max: def.max }}
                              value={(params.lensBlur?.[def.key] as number) ?? 0}
                              onChange={(v) => handleBlurChange(def.key, v)}
                              isDark={isDark}
                            />
                          ))}
                        {section.id === 'calibration' &&
                          CAL_SLIDERS.map((def) => (
                            <AdjustSlider
                              key={def.key}
                              def={{ key: 'tint', label: def.label, min: def.min, max: def.max }}
                              value={(params.calibration?.[def.key] as number) ?? 0}
                              onChange={(v) => handleCalChange(def.key, v)}
                              isDark={isDark}
                            />
                          ))}
                        {section.id === 'lut' && (
                          <>
                            <div className={`mb-2 text-[10px] leading-relaxed ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>
                              {tUi("叠在本次调色烘焙里；完整滤镜库仍用独立 LUT 面板")}
                            </div>
                            <button
                              type="button"
                              onClick={() => cubeInputRef.current?.click()}
                              className={`mb-2 flex w-full items-center justify-center gap-1.5 rounded-[9px] py-1.5 text-[11.5px] font-medium transition-colors ${
                                isDark
                                  ? 'bg-white/[0.07] text-zinc-200 hover:bg-white/[0.12]'
                                  : 'bg-black/[0.05] text-zinc-700 hover:bg-black/[0.09]'
                              }`}
                            >
                              <Upload size={13} />
                              {tUi("上传 .cube")}
                            </button>
                            <input
                              ref={cubeInputRef}
                              type="file"
                              accept=".cube,.CUBE"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) void handleUploadCube(f);
                                e.target.value = '';
                              }}
                            />
                            {params.lut?.customName && (
                              <div className={`mb-1.5 truncate text-[10.5px] ${isDark ? 'text-zinc-300' : 'text-zinc-600'}`}>
                                {params.lut.customName}
                              </div>
                            )}
                            <AdjustSlider
                              def={{ key: 'saturation', label: '强度', min: 0, max: 100 }}
                              value={params.lut?.strength ?? 100}
                              defaultValue={100}
                              onChange={(v) => handleLutPatch({ strength: v })}
                              isDark={isDark}
                            />
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* macOS 底部轻量操作栏 */}
            <div className={`flex shrink-0 flex-col gap-1.5 border-t px-2.5 py-2.5 ${isDark ? 'border-white/[0.06]' : 'border-black/[0.06]'}`}>
              {applyError && <p className="text-center text-[10.5px] text-rose-400">{applyError}</p>}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onClose(params)}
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
                  onClick={handleApply}
                  disabled={isProcessing}
                  className={`flex flex-1 items-center justify-center gap-1 rounded-[10px] py-1.5 text-[12px] font-medium transition-colors disabled:opacity-40 ${
                    isDark
                      ? 'bg-white text-zinc-900 hover:bg-zinc-100'
                      : 'bg-zinc-900 text-white hover:bg-black'
                  }`}
                >
                  {isProcessing ? tUi("应用中...") : tUi("确定")}
                </button>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(panel, document.body);
};
