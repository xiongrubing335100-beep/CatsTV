import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import type { CurveChannel, CurvePoint } from '../../utils/colorAdjustProcessor';
import { buildCurveLut } from '../../utils/colorAdjustProcessor';
import { comparePosFromClientX, nudgeComparePos } from '../../utils/imageCompareLogic';
import { ChevronsLeftRight } from 'lucide-react';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';
import { ImageBlurBackground } from './ImageBlurBackground';


export interface ImageComparisonSliderProps {
  originalImage: string;
  adjustedImage: string;
  adjustedFilter?: string;
  /** 曲线参数用于实时预览 */
  curves?: Partial<Record<CurveChannel, CurvePoint[]>>;
  /** 晕影 -100~100，仅作用于调整后侧 */
  vignette?: number;
  /** 预览区使用原图高斯模糊铺底 */
  blurBackground?: boolean;
  objectFit?: 'cover' | 'contain';
  initialPosition?: number;
  showLabels?: boolean;
  /** mac：简约圆角预览、细分割线与毛玻璃手柄/标签 */
  appearance?: 'default' | 'mac';
  className?: string;
}

function computeContainedSize(
  containerW: number,
  containerH: number,
  imageW: number,
  imageH: number,
): { width: number; height: number } {
  if (containerW <= 0 || containerH <= 0 || imageW <= 0 || imageH <= 0) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(containerW / imageW, containerH / imageH);
  return {
    width: Math.round(imageW * scale),
    height: Math.round(imageH * scale),
  };
}

function vignetteOverlayStyle(vignette: number): React.CSSProperties | undefined {
  if (!vignette) return undefined;
  const strength = Math.abs(vignette) / 100;
  const isDarken = vignette > 0;
  return {
    background: isDarken
      ? `radial-gradient(ellipse at center, transparent 25%, rgba(0,0,0,${0.35 + strength * 0.55}) 100%)`
      : `radial-gradient(ellipse at center, rgba(255,255,255,${0.12 + strength * 0.28}) 0%, transparent 65%)`,
    pointerEvents: 'none',
  };
}

/**
 * 原图（左）/ 调整后（右）对比滑块 — 效果仅作用于图片实际显示区域
 */
export const ImageComparisonSlider: React.FC<ImageComparisonSliderProps> = ({
  originalImage,
  adjustedImage,
  adjustedFilter,
  curves,
  vignette = 0,
  blurBackground = true,
  objectFit = 'contain',
  initialPosition = 50,
  showLabels = true,
  appearance = 'default',
  className = '',
}) => {
  const isMac = appearance === 'mac';
    useUiLanguage();
  const [sliderPosition, setSliderPosition] = useState(initialPosition);
  const [isDragging, setIsDragging] = useState(false);
  const outerRef = useRef<HTMLDivElement>(null);
  const imageBoxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [displaySize, setDisplaySize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  const syncDisplaySize = useCallback(() => {
    const outer = outerRef.current;
    if (!outer || !naturalSize) return;
    setDisplaySize(
      computeContainedSize(outer.clientWidth, outer.clientHeight, naturalSize.w, naturalSize.h),
    );
  }, [naturalSize]);

  useLayoutEffect(() => {
    syncDisplaySize();
    const outer = outerRef.current;
    if (!outer) return;
    const ro = new ResizeObserver(() => syncDisplaySize());
    ro.observe(outer);
    return () => ro.disconnect();
  }, [syncDisplaySize]);

  const onImageMeta = useCallback((e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
    }
  }, []);

  const sliderPosRef = useRef(sliderPosition);
  sliderPosRef.current = sliderPosition;

  const posFromClientX = useCallback((clientX: number): number => {
    const box = imageBoxRef.current;
    if (!box) return sliderPosRef.current;
    return comparePosFromClientX(clientX, box.getBoundingClientRect(), sliderPosRef.current)
      ?? sliderPosRef.current;
  }, []);

  const handleDragStart = (e: React.MouseEvent | React.TouchEvent) => {
    if ('button' in e && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    setSliderPosition(posFromClientX(clientX));
  };

  useEffect(() => {
    if (!isDragging) return;
    let frame = 0;
    let pendingPosition: number | undefined;
    const handleDragMove = (e: MouseEvent | TouchEvent) => {
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      if ('touches' in e && e.cancelable) e.preventDefault();
      pendingPosition = posFromClientX(clientX);
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (pendingPosition !== undefined) setSliderPosition(pendingPosition);
      });
    };
    const handleDragEnd = () => {
      if (frame) cancelAnimationFrame(frame);
      if (pendingPosition !== undefined) setSliderPosition(pendingPosition);
      setIsDragging(false);
    };
    window.addEventListener('mousemove', handleDragMove);
    window.addEventListener('mouseup', handleDragEnd, true);
    window.addEventListener('touchmove', handleDragMove, { passive: false });
    window.addEventListener('touchend', handleDragEnd, true);
    window.addEventListener('touchcancel', handleDragEnd, true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('mousemove', handleDragMove);
      window.removeEventListener('mouseup', handleDragEnd, true);
      window.removeEventListener('touchmove', handleDragMove);
      window.removeEventListener('touchend', handleDragEnd, true);
      window.removeEventListener('touchcancel', handleDragEnd, true);
    };
  }, [isDragging, posFromClientX]);

  const handleSliderKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1;
    let next: number | null = null;
    if (e.key === 'ArrowLeft') next = nudgeComparePos(sliderPosition, -step);
    else if (e.key === 'ArrowRight') next = nudgeComparePos(sliderPosition, step);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = 100;
    else return;
    e.preventDefault();
    e.stopPropagation();
    setSliderPosition(next);
  };

  // 处理曲线预览
  useEffect(() => {
    if (!curves || !Object.values(curves).some(v => v && v.length > 0)) return;
    if (!canvasRef.current || !adjustedImage || displaySize.width <= 0) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = displaySize.width;
    canvas.height = displaySize.height;

    const img = new Image();
    img.src = adjustedImage;
    img.onload = () => {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      // 获取像素数据
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      // 构建曲线 LUT
      const lutC = buildCurveLut(curves.c);
      const lutR = curves.c ? null : buildCurveLut(curves.r);
      const lutG = curves.c ? null : buildCurveLut(curves.g);
      const lutB = curves.c ? null : buildCurveLut(curves.b);

      // 应用曲线到像素
      if (lutC || lutR || lutG || lutB) {
        for (let i = 0; i < data.length; i += 4) {
          if (lutC) {
            data[i] = lutC[data[i]];
            data[i + 1] = lutC[data[i + 1]];
            data[i + 2] = lutC[data[i + 2]];
          } else {
            if (lutR) data[i] = lutR[data[i]];
            if (lutG) data[i + 1] = lutG[data[i + 1]];
            if (lutB) data[i + 2] = lutB[data[i + 2]];
          }
        }
        ctx.putImageData(imageData, 0, 0);
      }
    };
  }, [curves, adjustedImage, displaySize]);

  const imgStyle: React.CSSProperties = {
    objectFit,
    width: '100%',
    height: '100%',
    display: 'block',
  };

  const vignetteStyle = vignetteOverlayStyle(vignette);

  return (
    <div ref={outerRef} className={`relative h-full w-full select-none ${className}`}>
      {/* 高斯模糊铺底（全预览区，非图片框） */}
      {blurBackground && originalImage && (
        <ImageBlurBackground src={originalImage} />
      )}

      {/* 隐藏探针：读取原图自然尺寸 */}
      <img
        src={originalImage}
        alt=""
        className="pointer-events-none absolute h-0 w-0 opacity-0"
        onLoad={onImageMeta}
        draggable={false}
      />

      <div className="absolute inset-0 flex items-center justify-center">
        <div
          ref={imageBoxRef}
          className={`relative overflow-hidden ${
            isMac
              ? 'rounded-xl shadow-[0_18px_48px_rgba(0,0,0,0.45)] ring-1 ring-white/[0.08]'
              : 'shadow-[0_8px_40px_rgba(0,0,0,0.45)]'
          }`}
          style={{
            width: displaySize.width || undefined,
            height: displaySize.height || undefined,
            maxWidth: '100%',
            maxHeight: '100%',
            cursor: isDragging ? 'ew-resize' : 'default',
          }}
        >
          {/* 底层：原图（左侧可见） */}
          <div className="absolute inset-0">
            <img src={originalImage} alt={tUi("原图")} style={imgStyle} draggable={false} />
          </div>

          {/* 顶层：调整后（右侧可见，clip 从 sliderPosition 起） */}
          <div
            className="absolute inset-0"
            style={{ clipPath: `inset(0 0 0 ${sliderPosition}%)` }}
          >
            <img
              src={adjustedImage}
              alt={tUi("调整后")}
              style={{ ...imgStyle, filter: adjustedFilter }}
              draggable={false}
            />
            {/* 曲线 Canvas 处理层 */}
            {curves && Object.values(curves).some(v => v && v.length > 0) && (
              <canvas
                ref={canvasRef}
                className="absolute inset-0"
                style={{
                  width: displaySize.width,
                  height: displaySize.height,
                }}
              />
            )}
            {vignetteStyle && <div className="absolute inset-0" style={vignetteStyle} />}
          </div>

          {/* 分割线手柄：视觉层 + 32px 命中条（对齐对比节点） */}
          <div
            className="absolute bottom-0 top-0 z-10 pointer-events-none"
            style={{ left: `${sliderPosition}%` }}
          >
            {isMac ? (
              <>
                <div
                  className="absolute bottom-0 top-0 w-[1.5px] bg-white/85 shadow-[0_0_8px_rgba(0,0,0,0.4)]"
                  style={{ left: '-0.75px' }}
                />
                <div className="absolute left-1/2 top-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/60 bg-black/35 text-white/95 shadow-[0_4px_16px_rgba(0,0,0,0.35)] backdrop-blur-md">
                  <ChevronsLeftRight size={14} strokeWidth={1.9} />
                </div>
              </>
            ) : (
              <>
                <div
                  className="absolute bottom-0 top-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.55)]"
                  style={{ left: '-1px' }}
                />
                <div className="absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white/85 bg-black/40 shadow-xl backdrop-blur-sm transition-transform hover:scale-105">
                  <div className="flex items-center gap-0.5 text-[10px] font-bold text-white">
                    <span>&lt;</span>
                    <span>&gt;</span>
                  </div>
                </div>
              </>
            )}
          </div>
          <button
            type="button"
            role="slider"
            tabIndex={0}
            aria-label={tUi("对比分割位置")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(sliderPosition)}
            className="absolute bottom-0 top-0 z-20 w-8 -translate-x-1/2 cursor-ew-resize touch-none bg-transparent border-0 p-0"
            style={{ left: `${sliderPosition}%` }}
            onMouseDown={handleDragStart}
            onTouchStart={handleDragStart}
            onKeyDown={handleSliderKeyDown}
            onClick={(e) => e.stopPropagation()}
          />

          {showLabels && (
            <>
              <div
                className={`pointer-events-none absolute left-3 top-3 z-20 rounded-full text-white/90 transition-opacity ${
                  isMac
                    ? 'border border-white/[0.14] bg-black/35 px-2.5 py-0.5 text-[10.5px] font-medium backdrop-blur-md'
                    : 'bg-black/55 px-3 py-1 text-[11px] font-medium backdrop-blur-sm'
                }`}
                style={{ opacity: sliderPosition > 12 ? 1 : 0 }}
              >
                {tUi("原图")}</div>
              <div
                className={`pointer-events-none absolute right-3 top-3 z-20 rounded-full text-white/90 transition-opacity ${
                  isMac
                    ? 'border border-white/[0.14] bg-black/35 px-2.5 py-0.5 text-[10.5px] font-medium backdrop-blur-md'
                    : 'bg-black/55 px-3 py-1 text-[11px] font-medium backdrop-blur-sm'
                }`}
                style={{ opacity: sliderPosition < 88 ? 1 : 0 }}
              >
                {tUi("调整后")}</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
