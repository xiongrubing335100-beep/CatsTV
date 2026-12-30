/**
 * 画布内 360 全景浏览面板 — 等距圆柱贴图 + WebGL 环视（smart-canvas 逻辑）
 */

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCanvasContainerRect } from '../../hooks/useCanvasContainerRect';
import { X, Info, RotateCcw, ImageDown, Loader2 } from 'lucide-react';
import { usePanoramaViewer, type PanoramaViewState } from '../../hooks/usePanoramaViewer';
import {
  DEFAULT_PANORAMA_FOV,
  PANORAMA_RATIO_OPTIONS,
} from '../../utils/panorama/panoramaConstants';
import { isLikelyPanoramaImage } from '../../utils/panorama/panoramaDetection';
import {
  inputImageToolBtnPrimary,
  inputImageToolBtnSecondary,
} from '../../utils/inputImageToolButtonStyles';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';
import { ImageBlurBackground } from './ImageBlurBackground';


export interface PanoramaPanelProps {
  imageUrl: string;
  imageLoading?: boolean;
  isDark: boolean;
  imageName?: string;
  naturalW?: number;
  naturalH?: number;
  onClose: () => void;
  onExportFrame?: (dataUrl: string, w: number, h: number) => void | Promise<void>;
}

const INITIAL_VIEW: PanoramaViewState = {
  ratio: 'wide',
  customW: 16,
  customH: 9,
  fov: DEFAULT_PANORAMA_FOV,
  yaw: 0,
  pitch: 0,
};

export const PanoramaPanel: React.FC<PanoramaPanelProps> = memo(function PanoramaPanel({
  imageUrl,
  imageLoading = false,
  isDark,
  imageName,
  naturalW,
  naturalH,
  onClose,
  onExportFrame,
}) {
    useUiLanguage();
  const [view, setView] = useState<PanoramaViewState>(INITIAL_VIEW);
  const [exportBusy, setExportBusy] = useState(false);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const handleDragViewSync = useCallback((next: PanoramaViewState) => {
    setView(next);
  }, []);

  const {
    ready,
    loading,
    error,
    zoomLabel,
    fitAspectInBounds,
    capturePng,
    handlePointerDown,
  } = usePanoramaViewer(canvasRef, imageUrl, view, handleDragViewSync);

  const likelyPanorama = useMemo(
    () =>
      isLikelyPanoramaImage({
        name: imageName,
        naturalW,
        naturalH,
      }),
    [imageName, naturalW, naturalH],
  );

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const fitViewer = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const maxW = rect.width * 0.86;
    const maxH = rect.height * 0.86;
    const sized = fitAspectInBounds(maxW, maxH);
    setStageSize(sized);
  }, [fitAspectInBounds]);

  useEffect(() => {
    fitViewer();
    const ro = new ResizeObserver(() => fitViewer());
    if (viewportRef.current) ro.observe(viewportRef.current);
    return () => ro.disconnect();
  }, [fitViewer, view.ratio, view.customW, view.customH]);

  /** 滚轮须用非 passive 原生监听，否则 preventDefault 会刷控制台警告 */
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY < 0 ? 0.92 : 1 / 0.92;
      setView((prev) => ({
        ...prev,
        fov: Math.max(35, Math.min(100, prev.fov * factor)),
      }));
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, []);

  const handleReset = useCallback(() => {
    setView((prev) => ({
      ...prev,
      fov: DEFAULT_PANORAMA_FOV,
      yaw: 0,
      pitch: 0,
    }));
  }, []);

  const handleExport = useCallback(async () => {
    if (!onExportFrame || exportBusy) return;
    setExportBusy(true);
    try {
      const shot = capturePng();
      if (!shot) throw new Error('导出失败（可能为跨域纹理导致画布被污染）');
      await onExportFrame(shot.dataUrl, shot.w, shot.h);
    } catch (e) {
      console.error('[PanoramaPanel] 导出失败:', e);
    } finally {
      setExportBusy(false);
    }
  }, [exportBusy, onExportFrame, capturePng]);

  const shellCls = isDark
    ? 'border-white/[0.08] bg-[#1c1c1e] text-zinc-100'
    : 'border-zinc-200/80 bg-white/95 text-zinc-900';

  const btnCls = (active = false) =>
    `h-7 shrink-0 rounded-lg border px-2.5 text-[11px] font-medium transition-colors ${
      active ? inputImageToolBtnPrimary(isDark) : inputImageToolBtnSecondary(isDark)
    }`;

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !exportBusy) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [onClose, exportBusy]);

  const showLoading = !error && (imageLoading || loading || (!ready && !!imageUrl));
  const canvasRect = useCanvasContainerRect();

  const panel = (
    <div data-mai-ui="" data-canvas-keyboard-scope data-canvas-no-zoom data-canvas-wheel-scroll role="dialog" aria-modal="true" aria-label="360 全景"
      className={`fixed z-[10050] flex select-none flex-col overflow-hidden ${canvasRect ? 'rounded-2xl' : 'inset-0'}`}
      style={canvasRect ?? undefined}
      data-panorama-panel
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div
        className={`absolute inset-0 ${isDark ? 'bg-[#0b0b0c]/95' : 'bg-[#f4f4f5]/95'}`}
        style={{
          backgroundImage: `radial-gradient(${isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)'} 1px, transparent 1px)`,
          backgroundSize: '20px 20px',
        }}
        aria-hidden
      />

      <div className={`relative z-10 m-4 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border shadow-[0_8px_32px_rgba(0,0,0,0.35)] ${shellCls}`}>
        <ImageBlurBackground src={imageUrl} isDark={isDark} />
        {/* 关闭钮贴边，不占用标题栏 */}
          <button
            type="button"
            className={`absolute right-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-xl border transition-colors ${
              isDark
                ? 'border-white/10 bg-zinc-900/80 text-zinc-300 hover:bg-zinc-800'
                : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50'
            }`}
            onClick={onClose}
            aria-label={tUi("关闭")}
          >
            <X size={18} />
          </button>

        {/* 居中视窗：留边距，按所选比例适配（预览框） */}
        <div
          ref={viewportRef}
          className="relative flex min-h-0 min-w-0 w-full flex-1 items-center justify-center"
        >
          <div
            ref={stageRef}
            className="relative overflow-hidden rounded-2xl shadow-[0_18px_48px_rgba(0,0,0,0.45)] cursor-grab active:cursor-grabbing"
            title={tUi("拖拽环视 · 滚轮缩放视野")}
            style={
              stageSize.w > 0 && stageSize.h > 0
                ? { width: stageSize.w, height: stageSize.h }
                : undefined
            }
            onPointerDown={(e) => {
              if (e.button !== 0 || !ready) return;
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              handlePointerDown(e.clientX, e.clientY);
            }}
          >
            <canvas ref={canvasRef} className={`block h-full w-full rounded-2xl ${isDark ? 'bg-[#141416]' : 'bg-zinc-100'}`} />
            {showLoading ? (
              <div className={`absolute inset-0 flex items-center justify-center text-sm font-medium ${isDark ? 'bg-[#141416]/70 text-zinc-200' : 'bg-white/80 text-zinc-700'}`}>
                <Loader2 size={20} className="mr-2 animate-spin" />
                {tUi("加载全景图…")}</div>
            ) : null}
            {error ? (
              <div className={`absolute inset-0 flex items-center justify-center px-6 text-center text-sm ${isDark ? 'bg-[#141416]/80 text-red-300' : 'bg-white/90 text-red-600'}`}>
                {error}
              </div>
            ) : null}
          </div>
        </div>

        {/* 底栏工具 */}
        <div className="relative shrink-0 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {!likelyPanorama ? (
              <button
                type="button"
                className={`flex h-7 w-5 shrink-0 items-center justify-center ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}
                title={tUi("提示：当前图片宽高比不像标准 2:1 全景，仍可浏览但边缘可能无法无缝衔接。")}
                aria-label={tUi("提示：当前图片宽高比不像标准 2:1 全景，仍可浏览但边缘可能无法无缝衔接。")}
              >
                <Info size={14} />
              </button>
            ) : null}
            <span className={`mr-1 text-[10px] font-semibold ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>
              {tUi("视窗比例")}</span>
            {PANORAMA_RATIO_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={btnCls(view.ratio === opt.key)}
                onClick={() =>
                  setView((prev) => ({
                    ...prev,
                    ratio: opt.key,
                  }))
                }
              >
                {tUi(opt.label)}
              </button>
            ))}
            {view.ratio === 'custom' ? (
              <label
                className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 ${
                  isDark ? 'border-white/10 bg-white/5' : 'border-zinc-200 bg-white'
                }`}
              >
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={view.customW}
                  onChange={(e) =>
                    setView((prev) => ({
                      ...prev,
                      customW: Math.max(1, Math.min(999, Number(e.target.value) || 16)),
                    }))
                  }
                  className={`w-10 bg-transparent text-center text-[11px] outline-none ${
                    isDark ? 'text-zinc-200' : 'text-zinc-700'
                  }`}
                  aria-label={tUi("自定义宽")}
                />
                <span className={isDark ? 'text-zinc-600' : 'text-zinc-300'}>:</span>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={view.customH}
                  onChange={(e) =>
                    setView((prev) => ({
                      ...prev,
                      customH: Math.max(1, Math.min(999, Number(e.target.value) || 9)),
                    }))
                  }
                  className={`w-10 bg-transparent text-center text-[11px] outline-none ${
                    isDark ? 'text-zinc-200' : 'text-zinc-700'
                  }`}
                  aria-label={tUi("自定义高")}
                />
              </label>
            ) : null}

            <div className="ml-auto flex items-center gap-2">
              <span className={`mr-1 text-[11px] tabular-nums ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>
                {zoomLabel}
              </span>
              <button type="button" className={btnCls()} onClick={handleReset}>
                <span className="inline-flex items-center gap-1">
                  <RotateCcw size={13} />
                  {tUi("重置视角")}</span>
              </button>
              {onExportFrame ? (
                <button
                  type="button"
                  disabled={!ready || exportBusy}
                  className={`flex h-7 shrink-0 items-center rounded-xl border px-3 text-[11px] font-medium transition-colors disabled:opacity-40 ${inputImageToolBtnPrimary(isDark)}`}
                  onClick={() => void handleExport()}
                >
                  <span className="inline-flex items-center gap-1">
                    {exportBusy ? <Loader2 size={13} className="animate-spin" /> : <ImageDown size={13} />}
                    {tUi("导出画面")}</span>
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(panel, document.body);
});

export default PanoramaPanel;
