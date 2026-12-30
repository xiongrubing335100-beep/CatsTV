/**
 * LUT 调色预览 — 单画面左右对比，完整显示不裁切
 */

import React, { useMemo } from 'react';
import { Loader2 } from 'lucide-react';
import type { LutColorState } from '../../utils/lutProcessor';
import { manualToColorAdjust } from '../../utils/lutProcessor';
import { useImageGradePreview } from '../../hooks/useImageGradePreview';
import type { Lut3DData } from '../../utils/lut3dCore';
import { ImageComparisonSlider } from './ImageComparisonSlider';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


export interface LutMultiViewportPreviewProps {
  imageUrls: string[];
  state: LutColorState;
  customLut?: Lut3DData | null;
  imageLoading?: boolean;
  blurBackground?: boolean;
  appearance?: 'default' | 'mac';
}

export const LutMultiViewportPreview: React.FC<LutMultiViewportPreviewProps> = ({
  imageUrls,
  state,
  customLut,
  imageLoading,
  blurBackground = true,
  appearance = 'default',
}) => {
    useUiLanguage();
  const urls = useMemo(() => imageUrls.filter(Boolean).slice(0, 1), [imageUrls.join('\0')]);
  const manualParams = useMemo(() => manualToColorAdjust(state.manual), [state.manual]);
  const { previewUrl, previewing } = useImageGradePreview(urls[0] || '', manualParams, state, customLut);
  const showUpdatingBadge = previewing;

  if (!urls.length) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-zinc-400">
        <Loader2 className="h-8 w-8 animate-spin opacity-70" />
        <span className="text-sm">{imageLoading ? tUi("正在加载原图…") : tUi("暂无可用图片")}</span>
      </div>
    );
  }

  const original = urls[0];
  const adjusted = previewUrl || original;
  return (
    <div className="relative h-full w-full">
      {showUpdatingBadge && (
        <div
          className={
            appearance === 'mac'
              ? 'pointer-events-none absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/[0.12] bg-black/45 px-2.5 py-1 text-[10.5px] font-medium text-white/90 backdrop-blur-md'
              : 'pointer-events-none absolute right-4 top-4 z-20 flex items-center gap-1.5 rounded-lg bg-black/50 px-2 py-1 text-[11px] text-zinc-300'
          }
        >
          <Loader2 className="h-3 w-3 animate-spin" />
          {tUi("预览更新中")}
        </div>
      )}
      <ImageComparisonSlider
        originalImage={original}
        adjustedImage={adjusted}
        blurBackground={blurBackground}
        objectFit="contain"
        showLabels
        appearance={appearance}
      />
    </div>
  );
};
