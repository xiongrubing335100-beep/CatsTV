import { RoundedSelect } from '../UI/RoundedSelect';
/**
 * 裁剪框选层 - 在图片上自由框选裁剪区域
 * 支持矩形、圆形、钢笔（自由绘制），选区坐标以原图像素为单位，供 Inpaint Crop 节点使用
 */

import React, { useState, useCallback, useRef, useEffect } from 'react';
import { Square, Circle, Pen, Check, ChevronDown, RotateCcw } from 'lucide-react';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


export interface CropSelection {
  x: number;
  y: number;
  width: number;
  height: number;
  /** 选区形状，用于绘制时正确显示圆形/钢笔路径 */
  shape?: 'rect' | 'circle' | 'pen';
  /** 钢笔自由绘制的路径点（图像坐标），用于保存后正确显示 */
  penPath?: { x: number; y: number }[];
}

export type CropSelectShape = 'rect' | 'circle' | 'pen';

interface CropSelectOverlayProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** 可选：图片元素或显示区域元素，用于精确坐标换算；未提供时使用 containerRef */
  imageAreaRef?: React.RefObject<HTMLElement | null>;
  imgNaturalWidth: number;
  imgNaturalHeight: number;
  containerWidth: number;
  containerHeight: number;
  objectFit?: 'cover' | 'contain';
  selection: CropSelection | null;
  onSelectionChange: (sel: CropSelection) => void;
  isDark: boolean;
  disabled?: boolean;
  /** 画布视口：用于在缩放时正确换算坐标，修复缩放导致的绘制偏移 */
  view?: { x: number; y: number; zoom: number };
  canvasRef?: React.RefObject<HTMLDivElement | null>;
  /** 节点在世界坐标中的位置和尺寸 */
  nodeRect?: { x: number; y: number; width: number; height: number };
  /** 在下游创建「裁剪局部重绘」节点（需已有有效选区） */
  onConfirmDownstreamInpaintCrop?: () => void;
  /**
   * 改图局部：框选完成后锁定，避免每次点击都重新拖框；
   * 需点「重新框选」或清空选区后才可再画。
   */
  lockSelectionWhenComplete?: boolean;
  /** 为 true 时才展示推荐比例条（改图：框选完成后由父组件置 true） */
  showRatioRecommend?: boolean;
  /** 改图局部：在选区下方展示推荐比例条 */
  ratioRecommendBar?: {
    nearestRatio: string;
    currentRatio: string;
    ratioOptions: string[];
    onApplyRecommendedRatio: (ratio: string) => void;
    onRatioChange: (ratio: string) => void;
  } | null;
  /** false 时隐藏矩形/圆/钢笔工具条（改图局部仅矩形框选） */
  showShapeToolbar?: boolean;
  /** 由图片外部的工具栏控制选区形状 */
  activeShape?: CropSelectShape;
}

/** object-fit: cover 时，计算实际可见图片区域（视口坐标或节点本地坐标） */
function getCoverDisplayRect(
  containerRect: { left: number; top: number; width: number; height: number },
  iw: number,
  ih: number
): { left: number; top: number; width: number; height: number } {
  const cw = containerRect.width;
  const ch = containerRect.height;
  const ar = iw / ih;
  let dw: number, dh: number;
  if (cw / ch > ar) {
    dh = ch;
    dw = ch * ar;
  } else {
    dw = cw;
    dh = cw / ar;
  }
  return {
    left: containerRect.left + (cw - dw) / 2,
    top: containerRect.top + (ch - dh) / 2,
    width: dw,
    height: dh,
  };
}

/** object-fit: cover 时，在节点本地坐标系中计算可见图片区域 */
function getCoverDisplayRectLocal(
  nodeWidth: number,
  nodeHeight: number,
  iw: number,
  ih: number
): { left: number; top: number; width: number; height: number } {
  const ar = iw / ih;
  let dw: number, dh: number;
  if (nodeWidth / nodeHeight > ar) {
    dh = nodeHeight;
    dw = nodeHeight * ar;
  } else {
    dw = nodeWidth;
    dh = nodeWidth / ar;
  }
  return {
    left: (nodeWidth - dw) / 2,
    top: (nodeHeight - dh) / 2,
    width: dw,
    height: dh,
  };
}

export const CropSelectOverlay: React.FC<CropSelectOverlayProps> = ({
  containerRef,
  imageAreaRef,
  imgNaturalWidth,
  imgNaturalHeight,
  containerWidth,
  containerHeight,
  objectFit = 'cover',
  selection,
  onSelectionChange,
  isDark,
  disabled,
  view,
  canvasRef,
  nodeRect,
  onConfirmDownstreamInpaintCrop,
  lockSelectionWhenComplete = false,
  showRatioRecommend = false,
  ratioRecommendBar = null,
  showShapeToolbar = true,
  activeShape,
}) => {
    useUiLanguage();
  const [isDragging, setIsDragging] = useState(false);
  const [internalShape, setShape] = useState<CropSelectShape>('rect');
  const shape = activeShape ?? internalShape;
  const [forceRedraw, setForceRedraw] = useState(false);
  const [, forceTick] = useState(0);
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [penPoints, setPenPoints] = useState<{ x: number; y: number }[]>([]);
  const startImgRef = useRef<{ x: number; y: number } | null>(null);
  const currentRef = useRef<{ x: number; y: number } | null>(null);
  const penPointsImgRef = useRef<{ x: number; y: number }[]>([]);

  const overlayRef = useRef<HTMLDivElement>(null);
  const dragRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);

  const toImage = useCallback(
    (clientX: number, clientY: number) => {
      if (!imgNaturalWidth || !imgNaturalHeight) return { x: 0, y: 0 };
      // 优先用图片元素屏幕上的 cover 区域换算，避免 nodeRect 与实测容器尺寸不一致导致框选偏移
      const dragRect = dragRectRef.current;
      const el = imageAreaRef?.current ?? containerRef.current;
      const containerRect = dragRect
        ? {
            left: dragRect.left,
            top: dragRect.top,
            width: dragRect.width,
            height: dragRect.height,
          }
        : el?.getBoundingClientRect() ?? null;
      if (containerRect && containerRect.width > 0 && containerRect.height > 0) {
        const disp = getCoverDisplayRect(containerRect, imgNaturalWidth, imgNaturalHeight);
        if (disp.width <= 0 || disp.height <= 0) return { x: 0, y: 0 };
        const nx = (clientX - disp.left) / disp.width;
        const ny = (clientY - disp.top) / disp.height;
        return {
          x: Math.round(nx * imgNaturalWidth),
          y: Math.round(ny * imgNaturalHeight),
        };
      }
      if (view && canvasRef?.current && nodeRect) {
        const canvasRect = canvasRef.current.getBoundingClientRect();
        const worldX = (clientX - canvasRect.left - view.x) / view.zoom;
        const worldY = (clientY - canvasRect.top - view.y) / view.zoom;
        const localX = worldX - nodeRect.x;
        const localY = worldY - nodeRect.y;
        const disp = getCoverDisplayRectLocal(nodeRect.width, nodeRect.height, imgNaturalWidth, imgNaturalHeight);
        if (disp.width <= 0 || disp.height <= 0) return { x: 0, y: 0 };
        const nx = (localX - disp.left) / disp.width;
        const ny = (localY - disp.top) / disp.height;
        return {
          x: Math.round(nx * imgNaturalWidth),
          y: Math.round(ny * imgNaturalHeight),
        };
      }
      return { x: 0, y: 0 };
    },
    [containerRef, imageAreaRef, imgNaturalWidth, imgNaturalHeight, view, canvasRef, nodeRect]
  );

  const finishSelection = useCallback(
    (x0: number, y0: number, x1: number, y1: number, selShape: CropSelectShape, penPathPoints?: { x: number; y: number }[]) => {
      const x = Math.max(0, Math.min(x0, x1));
      const y = Math.max(0, Math.min(y0, y1));
      let w = Math.abs(x1 - x0);
      let h = Math.abs(y1 - y0);
      const maxX = imgNaturalWidth - 8;
      const maxY = imgNaturalHeight - 8;
      if (w >= 8 && h >= 8) {
        w = Math.max(8, Math.ceil(w / 8) * 8);
        h = Math.max(8, Math.ceil(h / 8) * 8);
        const cx = Math.min(x, imgNaturalWidth - w);
        const cy = Math.min(y, imgNaturalHeight - h);
        const finalX = Math.max(0, Math.min(cx, maxX - w + 8));
        const finalY = Math.max(0, Math.min(cy, maxY - h + 8));
        onSelectionChange({
          x: finalX,
          y: finalY,
          width: w,
          height: h,
          shape: selShape !== 'rect' ? selShape : undefined,
          penPath: penPathPoints && penPathPoints.length >= 2 ? penPathPoints : undefined,
        });
      }
    },
    [imgNaturalWidth, imgNaturalHeight, onSelectionChange]
  );

  const hasValidSelection =
    !!selection && selection.width >= 8 && selection.height >= 8;
  const selectionLocked =
    lockSelectionWhenComplete && hasValidSelection && !forceRedraw && !isDragging;

  useEffect(() => {
    if (!hasValidSelection) setForceRedraw(false);
  }, [hasValidSelection, selection?.x, selection?.y, selection?.width, selection?.height]);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (disabled || e.button !== 0) return;
      if (selectionLocked) return;
      e.preventDefault();
      e.stopPropagation();
      const el = imageAreaRef?.current ?? overlayRef.current ?? containerRef.current;
      if (el) {
        const r = el.getBoundingClientRect();
        dragRectRef.current = { left: r.left, top: r.top, width: r.width, height: r.height };
      }
      const img = toImage(e.clientX, e.clientY);
      startImgRef.current = img;
      const pt = { x: e.clientX, y: e.clientY };
      currentRef.current = pt;
      setStart(pt);
      if (shape === 'pen') {
        penPointsImgRef.current = [img];
        setPenPoints([img]);
      }
      setIsDragging(true);
    },
    [disabled, selectionLocked, toImage, shape]
  );

  const handleMouseMoveDoc = useCallback(
    (e: MouseEvent) => {
      const pt = { x: e.clientX, y: e.clientY };
      currentRef.current = pt;
      forceTick((t) => t + 1);
      if (shape === 'pen' && startImgRef.current) {
        const img = toImage(e.clientX, e.clientY);
        const last = penPointsImgRef.current[penPointsImgRef.current.length - 1];
        const dist = last ? Math.hypot(img.x - last.x, img.y - last.y) : 10;
        if (dist >= 2) {
          penPointsImgRef.current = [...penPointsImgRef.current, img];
          setPenPoints([...penPointsImgRef.current]);
        }
      }
    },
    [shape, toImage]
  );

  const handleMouseUpDoc = useCallback(() => {
    const cur = currentRef.current;
    if (!startImgRef.current || !cur) {
      dragRectRef.current = null;
      setIsDragging(false);
      setStart(null);
      setPenPoints([]);
      penPointsImgRef.current = [];
      currentRef.current = null;
      return;
    }
    const endImg = toImage(cur.x, cur.y);
    if (shape === 'pen') {
      const pts = penPointsImgRef.current;
      if (pts.length >= 2) {
        const xs = pts.map(p => p.x);
        const ys = pts.map(p => p.y);
        const x0 = Math.max(0, Math.min(...xs));
        const y0 = Math.max(0, Math.min(...ys));
        const x1 = Math.min(imgNaturalWidth, Math.max(...xs));
        const y1 = Math.min(imgNaturalHeight, Math.max(...ys));
        finishSelection(x0, y0, x1, y1, 'pen', pts);
      }
    } else if (shape === 'circle') {
      const x0 = Math.min(startImgRef.current.x, endImg.x);
      const y0 = Math.min(startImgRef.current.y, endImg.y);
      const x1 = Math.max(startImgRef.current.x, endImg.x);
      const y1 = Math.max(startImgRef.current.y, endImg.y);
      finishSelection(x0, y0, x1, y1, 'circle');
    } else {
      const x0 = Math.min(startImgRef.current.x, endImg.x);
      const y0 = Math.min(startImgRef.current.y, endImg.y);
      const x1 = Math.max(startImgRef.current.x, endImg.x);
      const y1 = Math.max(startImgRef.current.y, endImg.y);
      finishSelection(x0, y0, x1, y1, 'rect');
    }
    dragRectRef.current = null;
    setIsDragging(false);
    setStart(null);
    setPenPoints([]);
    penPointsImgRef.current = [];
    currentRef.current = null;
  }, [shape, toImage, imgNaturalWidth, imgNaturalHeight, finishSelection]);

  const isDraggingRef = useRef(false);
  isDraggingRef.current = isDragging;

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: MouseEvent) => {
      if (!isDraggingRef.current) return;
      handleMouseMoveDoc(e);
    };
    document.addEventListener('mousemove', onMove, { passive: true });
    document.addEventListener('mouseup', handleMouseUpDoc);
    return () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', handleMouseUpDoc);
    };
  }, [isDragging, handleMouseMoveDoc, handleMouseUpDoc]);

  const handleMouseLeave = useCallback(() => {
    if (isDragging) {
      handleMouseUpDoc();
    }
  }, [isDragging, handleMouseUpDoc]);

  const getDisplayContext = useCallback(() => {
    const cw =
      containerWidth > 0
        ? containerWidth
        : (imageAreaRef?.current ?? overlayRef.current ?? containerRef.current)?.getBoundingClientRect()
              .width ?? 0;
    const ch =
      containerHeight > 0
        ? containerHeight
        : (imageAreaRef?.current ?? overlayRef.current ?? containerRef.current)?.getBoundingClientRect()
              .height ?? 0;
    const disp = getCoverDisplayRectLocal(cw, ch, imgNaturalWidth, imgNaturalHeight);
    const scale = imgNaturalWidth > 0 ? disp.width / imgNaturalWidth : 1;
    return { scale, offsetX: disp.left, offsetY: disp.top, cw, ch, disp };
  }, [containerRef, imageAreaRef, containerWidth, containerHeight, imgNaturalWidth, imgNaturalHeight]);

  const toDisplay = useCallback(
    (ix: number, iy: number) => {
      const { scale, disp } = getDisplayContext();
      return {
        x: disp.left + (ix / imgNaturalWidth) * disp.width,
        y: disp.top + (iy / imgNaturalHeight) * disp.height,
        scale,
      };
    },
    [getDisplayContext, imgNaturalWidth, imgNaturalHeight]
  );

  let displayRect: { left: number; top: number; width: number; height: number } | null = null;
  let displayCircle: { cx: number; cy: number; r: number } | null = null;
  let displayPenPath: string | null = null;

  const cur = currentRef.current;
  if (isDragging && start && cur && startImgRef.current) {
    const endImg = toImage(cur.x, cur.y);
    const x0 = Math.min(startImgRef.current.x, endImg.x);
    const y0 = Math.min(startImgRef.current.y, endImg.y);
    const x1 = Math.max(startImgRef.current.x, endImg.x);
    const y1 = Math.max(startImgRef.current.y, endImg.y);

    if (shape === 'circle') {
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      const r = Math.min(Math.abs(x1 - x0), Math.abs(y1 - y0)) / 2;
      const d = toDisplay(cx, cy);
      displayCircle = { cx: d.x, cy: d.y, r: r * d.scale };
    } else if (shape === 'pen') {
      const pts = penPointsImgRef.current;
      const curImg = cur ? toImage(cur.x, cur.y) : null;
      const ptsWithCursor = curImg && pts.length >= 1 ? [...pts, curImg] : pts;
      if (ptsWithCursor.length >= 2) {
        const disp = ptsWithCursor.map(p => toDisplay(p.x, p.y));
        displayPenPath = disp.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
      }
    } else {
      const ctx = getDisplayContext();
      const d0 = toDisplay(x0, y0);
      const d1 = toDisplay(x1, y1);
      displayRect = {
        left: Math.max(0, d0.x),
        top: Math.max(0, d0.y),
        width: Math.min(ctx.cw, d1.x - d0.x),
        height: Math.min(ctx.ch, d1.y - d0.y),
      };
    }
  } else if (selection && selection.width >= 8 && selection.height >= 8 && !isDragging) {
    const selShape = selection.shape || 'rect';
    const penPath = selection.penPath;
    if (selShape === 'circle') {
      const cx = selection.x + selection.width / 2;
      const cy = selection.y + selection.height / 2;
      const r = Math.min(selection.width, selection.height) / 2;
      const d = toDisplay(cx, cy);
      displayCircle = { cx: d.x, cy: d.y, r: r * d.scale };
    } else if (selShape === 'pen' && penPath && penPath.length >= 2) {
      const disp = penPath.map(p => toDisplay(p.x, p.y));
      displayPenPath = disp.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
    } else {
      const d0 = toDisplay(selection.x, selection.y);
      const d1 = toDisplay(selection.x + selection.width, selection.y + selection.height);
      displayRect = {
        left: d0.x,
        top: d0.y,
        width: d1.x - d0.x,
        height: d1.y - d0.y,
      };
    }
  }

  const btnCls = (active: boolean) =>
    `p-1.5 rounded border ${active ? 'border-blue-500 bg-blue-500/20 text-blue-400' : isDark ? 'border-zinc-600 bg-zinc-800/80 text-zinc-400 hover:bg-zinc-700' : 'border-zinc-300 bg-white/80 text-zinc-500 hover:bg-zinc-100'}`;

  const canConfirmInpaintCrop =
    !!selection &&
    selection.width >= 8 &&
    selection.height >= 8 &&
    typeof onConfirmDownstreamInpaintCrop === 'function';

  const ratioBarStyle =
    displayRect && displayRect.width > 0 && displayRect.height > 0
      ? {
          left: displayRect.left + displayRect.width / 2,
          top: Math.min(
            (nodeRect?.height ?? containerHeight) - 8,
            displayRect.top + displayRect.height + 8
          ),
          transform: 'translate(-50%, 0)',
        }
      : null;

  return (
    <div
      ref={overlayRef}
      data-crop-select-overlay
      className={`absolute inset-0 z-20 select-none ${selectionLocked ? 'cursor-default' : 'cursor-crosshair'}`}
      onMouseDown={handleMouseDown}
      onMouseLeave={handleMouseLeave}
      style={{ pointerEvents: disabled ? 'none' : 'auto' }}
    >
      {!disabled && showShapeToolbar && (
        <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2">
          <div
            className={`flex items-center gap-1 px-2 py-1.5 rounded ${isDark ? 'bg-zinc-800/90 text-zinc-300' : 'bg-white/90 text-zinc-600'}`}
          >
            <button
              type="button"
              title={tUi("矩形选区")}
              className={btnCls(shape === 'rect')}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => setShape('rect')}
            >
              <Square size={14} strokeWidth={2.5} />
            </button>
            <button
              type="button"
              title={tUi("圆形选区")}
              className={btnCls(shape === 'circle')}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => setShape('circle')}
            >
              <Circle size={14} strokeWidth={2.5} />
            </button>
            <button
              type="button"
              title={tUi("钢笔自由绘制")}
              className={btnCls(shape === 'pen')}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => setShape('pen')}
            >
              <Pen size={14} strokeWidth={2.5} />
            </button>
          </div>
          <div className={`flex items-center gap-1.5 shrink-0 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>
            <span className="text-[10px]">
              {selectionLocked
                ? tUi("选区已锁定，可调整比例或重新框选")
                : shape === 'rect'
                  ? tUi("拖拽框选")
                  : shape === 'circle'
                    ? tUi("拖拽绘制圆形")
                    : tUi("拖拽自由绘制")}
            </span>
            {lockSelectionWhenComplete && selectionLocked && (
              <button
                type="button"
                title={tUi("清除当前选区并重新框选")}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setForceRedraw(true);
                }}
                className={`flex items-center gap-1 rounded border px-2 py-1 text-[10px] transition-colors ${
                  isDark
                    ? 'border-zinc-600 bg-zinc-800/90 text-zinc-300 hover:bg-zinc-700'
                    : 'border-zinc-300 bg-white/90 text-zinc-600 hover:bg-zinc-100'
                }`}
              >
                <RotateCcw size={12} />
                {tUi("重新框选")}</button>
            )}
            {onConfirmDownstreamInpaintCrop && (
              <button
                type="button"
                title={canConfirmInpaintCrop ? tUi("在下游创建裁剪局部重绘节点") : tUi("请先框选有效区域（≥8×8 像素）")}
                disabled={!canConfirmInpaintCrop}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  if (!canConfirmInpaintCrop) return;
                  onConfirmDownstreamInpaintCrop();
                }}
                className={`p-1.5 rounded border transition-colors ${
                  canConfirmInpaintCrop
                    ? isDark
                      ? 'border-emerald-600 bg-emerald-900/40 text-emerald-400 hover:bg-emerald-800/50'
                      : 'border-emerald-500 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    : isDark
                      ? 'border-zinc-700 bg-zinc-800/60 text-zinc-600 cursor-not-allowed'
                      : 'border-zinc-200 bg-zinc-100 text-zinc-400 cursor-not-allowed'
                }`}
              >
                <Check size={14} strokeWidth={2.5} />
              </button>
            )}
          </div>
        </div>
      )}
      {!disabled && lockSelectionWhenComplete && !showShapeToolbar && (
        <div className="absolute bottom-2 left-2 flex items-center gap-2">
          {!selectionLocked ? (
            <span className={`text-[10px] ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{tUi("拖拽框选局部区域")}</span>
          ) : null}
          {selectionLocked && (
            <button
              type="button"
              title={tUi("重新框选")}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setForceRedraw(true);
              }}
              className={`flex items-center gap-1 rounded border px-2 py-1 text-[10px] transition-colors ${
                isDark
                  ? 'border-zinc-600 bg-zinc-800/90 text-zinc-300 hover:bg-zinc-700'
                  : 'border-zinc-300 bg-white/90 text-zinc-600 hover:bg-zinc-100'
              }`}
            >
              <RotateCcw size={12} />
              {tUi("重新框选")}</button>
          )}
        </div>
      )}
      {showRatioRecommend && selectionLocked && ratioRecommendBar && ratioBarStyle && (
        <div
          data-crop-ratio-bar
          className={`absolute z-30 flex items-center gap-2 rounded-full border px-3 py-1.5 shadow-lg backdrop-blur-md ${
            isDark ? 'border-white/15 bg-[#1f1f1f]/95 text-zinc-200' : 'border-zinc-200 bg-white/95 text-zinc-800'
          }`}
          style={ratioBarStyle}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="text-[11px] font-medium whitespace-nowrap text-amber-400 hover:text-amber-300 transition-colors"
            onClick={() => ratioRecommendBar.onApplyRecommendedRatio(ratioRecommendBar.nearestRatio)}
          >
            {tUi("推荐比例 ")}{ratioRecommendBar.nearestRatio}
          </button>
          <div className={`flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] ${
            isDark ? 'border-white/15 bg-black/30' : 'border-zinc-200 bg-zinc-50'
          }`}>
            <span className={isDark ? 'text-zinc-500' : 'text-zinc-400'}>◇</span>
            <RoundedSelect isDark={isDark}
              value={ratioRecommendBar.currentRatio}
              onValueChange={(selectedValue) => ratioRecommendBar.onRatioChange(selectedValue)}
              className={`max-w-[88px] bg-transparent outline-none cursor-pointer ${
                isDark ? 'text-zinc-200' : 'text-zinc-800'
              }`}
              title={tUi("输出比例")}
            >
              <option value="自由">{tUi("自由")}</option>
              {ratioRecommendBar.ratioOptions.filter((r) => r !== '自由' && r !== 'Auto').map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </RoundedSelect>
            <ChevronDown size={12} className="opacity-60 pointer-events-none" />
          </div>
        </div>
      )}
      {displayRect && displayRect.width > 0 && displayRect.height > 0 && (
        <div
          className="absolute border-2 border-dashed pointer-events-none"
          style={{
            left: displayRect.left,
            top: displayRect.top,
            width: displayRect.width,
            height: displayRect.height,
            borderColor: 'rgb(59 130 246)',
            backgroundColor: 'rgba(59 130 246 / 0.15)',
          }}
        />
      )}
      {displayCircle && (
        <div
          className="absolute border-2 border-dashed pointer-events-none"
          style={{
            left: displayCircle.cx - displayCircle.r,
            top: displayCircle.cy - displayCircle.r,
            width: displayCircle.r * 2,
            height: displayCircle.r * 2,
            borderColor: 'rgb(59 130 246)',
            backgroundColor: 'rgba(59 130 246 / 0.15)',
            borderRadius: '50%',
          }}
        />
      )}
      {displayPenPath && (
        <svg className="absolute inset-0 w-full h-full pointer-events-none" style={{ overflow: 'visible' }}>
          <path
            d={displayPenPath}
            fill="none"
            stroke="rgb(59 130 246)"
            strokeWidth={2}
            strokeDasharray="4 2"
          />
        </svg>
      )}
    </div>
  );
};
