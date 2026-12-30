import React, { useMemo } from 'react';
import { ChevronDown, ChevronUp, Image as ImageIcon, Layers2, Redo2, Undo2 } from 'lucide-react';
import { editImagePanelShellClass } from '../utils/inputImageEditImageHelpers';
import { BaseImageLayerRow } from './BaseImageLayerRow';
import { EditImageLayerRow } from './EditImageLayerRow';
import { useLayerPanelDrag } from './useLayerPanelDrag';
import type { BaseLayerView, Layer } from './types';
import { tUi, useUiLanguage } from '../../../../i18n/uiLanguage';


type Props = {
  isDark: boolean; useEditImageCanvasWorkspace: boolean; editImageLayersPanelOpen: boolean;
  setEditImageLayersPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  layers: Layer[]; selectedId?: string; base: BaseLayerView;
  editLayersCanUndo: boolean; editLayersCanRedo: boolean; isMergingEditLayers: boolean;
  onSelect: (id: string) => void; onOpacity: (id: string, opacity: number) => void;
  onBaseOpacity: (opacity: number) => void; onReorder: (dragId: string, targetId: string) => void;
  onUpload: () => void; onMerge: () => void; onUndo: () => void; onRedo: () => void;
  beginOpacityGesture?: (id: string) => void; endOpacityGesture?: () => void; historyError?: string | null;
};
export function EditImageLayersPanel({ isDark, useEditImageCanvasWorkspace, editImageLayersPanelOpen,
  setEditImageLayersPanelOpen, layers, selectedId, base, editLayersCanUndo, editLayersCanRedo,
  isMergingEditLayers, onSelect, onOpacity, onBaseOpacity, onReorder, onUpload, onMerge, onUndo, onRedo,
  beginOpacityGesture, endOpacityGesture, historyError }: Props) {
    useUiLanguage();
  const displayLayers = useMemo(() => [...layers].reverse(), [layers]);
  const drag = useLayerPanelDrag(editImageLayersPanelOpen, onReorder);
  return <>
  {useEditImageCanvasWorkspace &&
  !editImageLayersPanelOpen ? (
    <button
      type="button"
      className={`flex h-11 w-11 items-center justify-center rounded-2xl border transition-colors ${
        isDark
          ? "border-zinc-800 bg-[#1f1f1f] text-zinc-200 hover:bg-white/10"
          : "border-[rgba(0,0,0,0.18)] bg-white text-zinc-700 hover:bg-zinc-100"
      }`}
      title={tUi("展开图层")}
      aria-label={tUi("展开图层")}
      onClick={() => setEditImageLayersPanelOpen(true)}
    >
      <Layers2 size={18} />
    </button>
  ) : (
    <div className={editImagePanelShellClass(isDark)}>
    <div
      className={`flex h-11 items-center justify-between border-b px-2.5 ${
        isDark ? "border-white/[0.08]" : "border-zinc-200"
      }`}
    >
      <button
        type="button"
        className="flex items-center gap-2 text-[13px] font-semibold"
        onClick={() => setEditImageLayersPanelOpen((v) => !v)}
      >
        <ImageIcon size={15} />
        {tUi("图层")}{editImageLayersPanelOpen ? (
          <ChevronUp size={14} />
        ) : (
          <ChevronDown size={14} />
        )}
      </button>
      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={!editLayersCanUndo}
          className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
            editLayersCanUndo
              ? isDark
                ? "hover:bg-white/10 text-zinc-200"
                : "hover:bg-zinc-100 text-zinc-700"
              : "opacity-30 cursor-not-allowed"
          }`}
          title={tUi("上一步")}
          onClick={onUndo}
        >
          <Undo2 size={14} />
        </button>
        <button
          type="button"
          disabled={!editLayersCanRedo}
          className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
            editLayersCanRedo
              ? isDark
                ? "hover:bg-white/10 text-zinc-200"
                : "hover:bg-zinc-100 text-zinc-700"
              : "opacity-30 cursor-not-allowed"
          }`}
          title={tUi("下一步")}
          onClick={onRedo}
        >
          <Redo2 size={14} />
        </button>
        <button
          type="button"
          disabled={
            !layers.length || isMergingEditLayers
          }
          className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
            layers.length && !isMergingEditLayers
              ? isDark
                ? "hover:bg-white/10 text-zinc-200"
                : "hover:bg-zinc-100 text-zinc-700"
              : "opacity-30 cursor-not-allowed"
          }`}
          title={tUi("合并所有图层为新图层")}
          onClick={onMerge}
        >
          <Layers2 size={14} />
        </button>
      </div>
    </div>
    {historyError && <p role="status" className="px-3 py-2 text-xs text-amber-500">{historyError}</p>}
    {editImageLayersPanelOpen && (
      <div className={useEditImageCanvasWorkspace ? "p-2" : "p-3"}>
        <button
          type="button"
          className={`flex w-full items-center justify-center border text-xs transition-colors ${
            useEditImageCanvasWorkspace
              ? "mb-2 h-8 rounded-xl border-dashed"
              : "mb-3 h-9 rounded-lg"
          } ${
            isDark
              ? "border-white/15 bg-white/[0.03] text-zinc-200 hover:bg-white/10"
              : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100"
          }`}
          onClick={onUpload}
        >
          {tUi("+ 上传新图层")}</button>
        {displayLayers.map((layer) => (
          <EditImageLayerRow key={layer.id} layer={layer} isDark={isDark} useEditImageCanvasWorkspace={useEditImageCanvasWorkspace}
            selectedId={selectedId} drag={drag} onSelect={onSelect} onOpacity={onOpacity}
            beginOpacityGesture={beginOpacityGesture} endOpacityGesture={endOpacityGesture} />
        ))}
        <BaseImageLayerRow base={base} isDark={isDark} useEditImageCanvasWorkspace={useEditImageCanvasWorkspace} onOpacity={onBaseOpacity} />
        {!useEditImageCanvasWorkspace ? (
          <div
            className={`mt-2 text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}
          >
            {tUi("上方为叠在上层的图层；最下方为底图。长按并拖动缩略图可调整顺序；支持撤销/重做。点「移动」后在图片区域内按住拖动即可移动当前图层。")}</div>
        ) : null}
      </div>
    )}
    </div>
  )}
  </>;
}
