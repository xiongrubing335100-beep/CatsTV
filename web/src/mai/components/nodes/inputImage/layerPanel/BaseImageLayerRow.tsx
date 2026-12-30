import React from 'react';
import type { BaseLayerView } from './types';
import { tUi, useUiLanguage } from '../../../../i18n/uiLanguage';

export function BaseImageLayerRow({ base, isDark, useEditImageCanvasWorkspace, onOpacity }: {
  base: BaseLayerView; isDark: boolean; useEditImageCanvasWorkspace: boolean; onOpacity: (opacity: number) => void;
}) {
    useUiLanguage();
  return (
  <div
    className={`${useEditImageCanvasWorkspace ? "mt-1.5 rounded-xl p-1.5" : "mt-2 rounded-2xl p-2"} border ${
      isDark
        ? "border-white/15 bg-white/[0.03]"
        : "border-zinc-200 bg-zinc-50"
    }`}
  >
    <div className="flex items-center gap-2">
      <div className={`${useEditImageCanvasWorkspace ? "h-10 w-10 rounded-lg" : "h-12 w-12 rounded-md"} flex shrink-0 items-center justify-center overflow-hidden bg-black/10`}>
        <img
          src={base.src}
          alt={tUi("当前图层")}
          className="h-full w-full object-cover"
          style={{ opacity: base.opacity / 100 }}
          draggable={false}
        />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-medium">
          {base.name || tUi("当前图片图层")}
        </div>
        <div
          className={`mt-0.5 text-[10px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}
        >
          {base.width || 0} ×{" "}
          {base.height || 0}
        </div>
        <div className={`${useEditImageCanvasWorkspace ? "mt-1" : "mt-2"} flex items-center gap-2`}>
          <span
            className={`text-[10px] shrink-0 ${isDark ? "text-zinc-500" : "text-zinc-400"}`}
          >
            {tUi("透明度")}</span>
          <input
            aria-label={tUi("底图透明度")}
            type="range"
            min={0}
            max={100}
            value={base.opacity}
            onChange={(e) =>
              onOpacity(
                Number(e.target.value),
              )
            }
            onMouseDown={(e) => e.stopPropagation()}
            className={`h-1.5 min-w-0 flex-1 cursor-pointer accent-white ${isDark ? "" : "accent-zinc-800"}`}
            title={tUi("调整底图在画布上的透明度")}
          />
          <span
            className={`text-[10px] shrink-0 tabular-nums ${isDark ? "text-zinc-500" : "text-zinc-400"}`}
          >
            {base.opacity}%
          </span>
        </div>
      </div>
    </div>
  </div>
  );
}
