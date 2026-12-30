/**
 * 框选裁剪全屏编辑器：与标注工具同款 portal 壳，在大图上框选裁剪区域
 */

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, Circle, Pen, Square, X } from 'lucide-react';
import {
  CropSelectOverlay,
  type CropSelection,
  type CropSelectShape,
} from '../nodes/CropSelectOverlay';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


export type CropSelectFullscreenEditorProps = {
  imageUrl: string;
  imageName?: string;
  selection: CropSelection | null;
  onSelectionChange: (sel: CropSelection) => void;
  onClose: () => void;
  /** 有有效选区时：创建下游裁剪局部重绘节点 */
  onConfirmDownstreamInpaintCrop?: () => void;
  isDark?: boolean;
};

export const CropSelectFullscreenEditor: React.FC<CropSelectFullscreenEditorProps> = ({
  imageUrl,
  imageName = '图片',
  selection,
  onSelectionChange,
  onClose,
  onConfirmDownstreamInpaintCrop,
  isDark = true,
}) => {
    useUiLanguage();
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [displaySize, setDisplaySize] = useState({ width: 0, height: 0 });
  const [shape, setShape] = useState<CropSelectShape>('rect');

  const safeImageUrl = String(imageUrl || '').trim();
  const canConfirm =
    !!selection &&
    selection.width >= 8 &&
    selection.height >= 8 &&
    typeof onConfirmDownstreamInpaintCrop === 'function';

  const measureDisplay = useCallback(() => {
    const el = imageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (width > 0 && height > 0) {
      setDisplaySize({ width, height });
    }
  }, []);

  useLayoutEffect(() => {
    measureDisplay();
    const el = imageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => measureDisplay());
    ro.observe(el);
    window.addEventListener('resize', measureDisplay);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measureDisplay);
    };
  }, [measureDisplay, safeImageUrl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const handleConfirm = useCallback(() => {
    if (!canConfirm) return;
    // 确认路径由父组件关闭模式并保留选区；onClose 仅用于放弃退出并清空
    onConfirmDownstreamInpaintCrop?.();
  }, [canConfirm, onConfirmDownstreamInpaintCrop]);

  if (!safeImageUrl) return null;

  return createPortal(
    <div data-mai-ui="" data-canvas-keyboard-scope data-canvas-no-zoom data-canvas-wheel-scroll role="dialog" aria-modal="true" aria-label="框选裁剪区域"
      className={`fixed inset-0 z-[10050] overflow-hidden backdrop-blur-[1px] ${
        isDark ? 'bg-black/55' : 'bg-zinc-300/45'
      }`}
      data-crop-select-fullscreen-editor
      onContextMenu={(event) => event.preventDefault()}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-16 pb-10 pt-28">
        <div className="pointer-events-auto relative max-h-full max-w-full">
          <div
            className={`absolute bottom-full left-1/2 z-20 mb-4 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-1 rounded-full border p-2 ${
              isDark
                ? 'border-white/10 bg-[#262626]/95 text-zinc-100 backdrop-blur-xl'
                : 'border-black/10 bg-white text-zinc-800'
            }`}
          >
            <button
              type="button"
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
                isDark
                  ? 'text-zinc-400 hover:bg-white/10 hover:text-white'
                  : 'text-zinc-400 hover:bg-zinc-200 hover:text-zinc-900'
              }`}
              aria-label={tUi("退出框选")}
              title={tUi("退出框选")}
              onClick={onClose}
            >
              <X size={18} />
            </button>
            <div className={`mx-1 h-6 w-px ${isDark ? 'bg-white/10' : 'bg-black/10'}`} />
            <span className={`hidden px-2 text-xs font-medium whitespace-nowrap sm:inline ${isDark ? 'text-zinc-200' : 'text-zinc-700'}`}>
              {tUi(shape === 'circle' ? "拖拽绘制圆形" : shape === 'pen' ? "拖拽自由绘制" : "框选裁剪区域")}</span>
            <div className="flex shrink-0 items-center gap-1">
              {([
                { value: 'rect', label: '矩形选区', Icon: Square },
                { value: 'circle', label: '圆形选区', Icon: Circle },
                { value: 'pen', label: '钢笔自由绘制', Icon: Pen },
              ] as const).map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                    shape === value
                      ? 'bg-blue-500/20 text-blue-400'
                      : isDark
                        ? 'text-zinc-400 hover:bg-white/10 hover:text-white'
                        : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900'
                  }`}
                  title={tUi(label)}
                  aria-label={tUi(label)}
                  aria-pressed={shape === value}
                  onClick={() => setShape(value)}
                >
                  <Icon size={16} strokeWidth={2.5} />
                </button>
              ))}
            </div>
            <div className={`mx-1 h-6 w-px ${isDark ? 'bg-white/10' : 'bg-black/10'}`} />
            <button
              type="button"
              className={`ml-1 flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                isDark
                  ? 'bg-white text-zinc-900 hover:bg-zinc-200'
                  : 'bg-[#18181b] text-white hover:bg-black'
              }`}
              disabled={!canConfirm}
              title={
                canConfirm
                  ? tUi("确认并创建下游裁剪局部重绘节点")
                  : tUi("请先框选有效区域（≥8×8 像素）")
              }
              onClick={handleConfirm}
            >
              <Check size={14} strokeWidth={2.5} />
              {tUi("确认")}</button>
          </div>

          <div
            ref={stageRef}
            className={`relative inline-block max-h-[72vh] max-w-[78vw] overflow-hidden rounded-[30px] border border-cyan-500/45 ${
              isDark ? 'bg-zinc-900' : 'bg-white'
            }`}
          >
            <img
              ref={imageRef}
              src={safeImageUrl}
              alt={imageName}
              draggable={false}
              crossOrigin={safeImageUrl.startsWith('http') ? 'anonymous' : undefined}
              className="block max-h-[72vh] max-w-[78vw] select-none object-contain"
              onLoad={(event) => {
                const image = event.currentTarget;
                setNaturalSize({
                  width: Math.max(1, image.naturalWidth),
                  height: Math.max(1, image.naturalHeight),
                });
                requestAnimationFrame(measureDisplay);
              }}
            />
            {naturalSize.width > 0 &&
              naturalSize.height > 0 &&
              displaySize.width > 0 &&
              displaySize.height > 0 && (
                <CropSelectOverlay
                  containerRef={stageRef}
                  imageAreaRef={imageRef}
                  imgNaturalWidth={naturalSize.width}
                  imgNaturalHeight={naturalSize.height}
                  containerWidth={displaySize.width}
                  containerHeight={displaySize.height}
                  objectFit="cover"
                  selection={selection}
                  onSelectionChange={onSelectionChange}
                  isDark={isDark}
                  activeShape={shape}
                  showShapeToolbar={false}
                />
              )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default CropSelectFullscreenEditor;
