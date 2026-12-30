import React from 'react';
import { EditImageLayerThumb } from '../inputImageEditImagePrimitives';
import type { Layer } from './types';
import type { useLayerPanelDrag } from './useLayerPanelDrag';
import { useOpacityGesture } from './useOpacityGesture';
import { tUi, useUiLanguage } from '../../../../i18n/uiLanguage';


type Props = { layer: Layer; isDark: boolean; useEditImageCanvasWorkspace: boolean; selectedId?: string;
  drag: ReturnType<typeof useLayerPanelDrag>; onSelect: (id: string) => void; onOpacity: (id: string, opacity: number) => void;
  beginOpacityGesture?: (id: string) => void; endOpacityGesture?: () => void };
export function EditImageLayerRow({ layer, isDark, useEditImageCanvasWorkspace, selectedId, drag, onSelect, onOpacity, beginOpacityGesture, endOpacityGesture }: Props) {
    useUiLanguage();
  const gestureEvents = useOpacityGesture(layer.id, beginOpacityGesture, endOpacityGesture);
  return (
  <div
    role="button"
    tabIndex={0}
    onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onSelect(layer.id); } }}
    className={`cursor-pointer border transition-all ${
      useEditImageCanvasWorkspace
        ? "mt-1.5 rounded-xl p-1.5"
        : "mt-2 rounded-2xl p-2"
    } ${
      selectedId === layer.id
        ? isDark
          ? "border-white/55 bg-white/[0.09] shadow-[0_8px_24px_rgba(0,0,0,.18)]"
          : "border-blue-400 bg-blue-50"
        : drag.overId === layer.id
          ? isDark
            ? "border-sky-400/60 bg-sky-500/10"
            : "border-sky-400 bg-sky-50"
          : drag.dragId && drag.dragId !== layer.id
            ? isDark
              ? "border-white/10 bg-white/[0.02] opacity-70"
              : "border-zinc-100 bg-zinc-50/80 opacity-70"
            : isDark
              ? "border-white/15 bg-white/[0.03] hover:bg-white/[0.06]"
              : "border-zinc-200 bg-zinc-50 hover:bg-zinc-100"
    } ${drag.dragId === layer.id ? "ring-1 ring-sky-400/60" : ""}`}
    onClick={() => onSelect(layer.id)}
    {...drag.rowEvents(layer.id)}
    data-edit-layer-id={layer.id}
  >
    <div className="flex items-center gap-2">
      <div
        className={`${useEditImageCanvasWorkspace ? "h-10 w-10 rounded-lg" : "h-12 w-12 rounded-md"} flex shrink-0 cursor-grab items-center justify-center overflow-hidden bg-black/10 active:cursor-grabbing`}
        draggable
        title={tUi("长按并拖动缩略图调整图层顺序")}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(layer.id);
        }}
        {...drag.thumbEvents(layer.id)}
      >
        <EditImageLayerThumb
          contentRef={layer.content}
          isDark={isDark}
        />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-medium">
          {layer.name}
        </div>
        <div
          className={`mt-0.5 text-[10px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}
        >
          {layer.resultWidth && layer.resultHeight
            ? `${layer.resultWidth} × ${layer.resultHeight}`
            : `${Math.round(layer.bounds.width)} × ${Math.round(layer.bounds.height)}`}
        </div>
        <div className={`${useEditImageCanvasWorkspace ? "mt-1" : "mt-2"} flex items-center gap-2`}>
          <span
            className={`text-[10px] shrink-0 ${isDark ? "text-zinc-500" : "text-zinc-400"}`}
          >
            {tUi("透明度")}</span>
          <input
            {...gestureEvents}
            aria-label={tUi("{0}透明度", layer.name)}
            type="range"
            min={0}
            max={100}
            value={layer.opacity}
            onChange={(e) => onOpacity(layer.id, Number(e.target.value))}
            onMouseDown={(e) => e.stopPropagation()}
            onDragStart={(e) => e.preventDefault()}
            className={`h-1.5 min-w-0 flex-1 cursor-pointer accent-white ${isDark ? "" : "accent-zinc-800"}`}
          />
          <span
            className={`text-[10px] shrink-0 tabular-nums ${isDark ? "text-zinc-500" : "text-zinc-400"}`}
          >
            {layer.opacity}%
          </span>
        </div>
      </div>
    </div>
  </div>
  );
}
