import { useEffect, useRef, useState } from 'react';
import GradePreviewWorker from '../workers/imageGradePreviewWorker?worker&inline';
import { applyColorAdjust, isColorAdjustDefault, resolveEmbeddedLut, type ColorAdjustParams } from '../utils/colorAdjustProcessor';
import { applyLutColorGrading, isLutColorDefault, resolveLutData, type LutColorState } from '../utils/lutProcessor';
import type { Lut3DData } from '../utils/lut3dCore';
import type { GradePreviewRequest } from '../workers/imageGradePreviewWorker';

/** 只在面板打开期间持有 Worker；防抖、丢弃过期结果并回收预览 URL。 */
export function useImageGradePreview(imageSrc: string, params: ColorAdjustParams, lutState?: LutColorState, customLut?: Lut3DData | null) {
  const workerRef = useRef<Worker | null>(null);
  const generation = useRef(0);
  const urlRef = useRef('');
  const [result, setResult] = useState({ source: '', url: '' });
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    if (!imageSrc) return;
    try { workerRef.current = new GradePreviewWorker(); } catch { /* 不支持 Worker 时使用有尺寸上限的兼容路径。 */ }
    return () => {
      generation.current++;
      workerRef.current?.terminate();
      workerRef.current = null;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = '';
    };
  }, [imageSrc]);

  useEffect(() => {
    const id = ++generation.current;
    const isDefault = lutState ? isLutColorDefault(lutState) : isColorAdjustDefault(params);
    const commit = (url: string) => {
      if (id !== generation.current) return;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = url.startsWith('blob:') && url !== imageSrc ? url : '';
      setResult({ source: imageSrc, url });
      setProcessing(false);
    };
    if (!imageSrc || isDefault) { commit(imageSrc); return; }
    let cancelled = false;
    const fallback = async () => {
      try {
        const url = lutState
          ? await applyLutColorGrading(imageSrc, lutState, customLut, 768)
          : await applyColorAdjust(imageSrc, params, 768);
        commit(url);
      } catch { commit(imageSrc); }
    };
    const timer = window.setTimeout(async () => {
      setProcessing(true);
      const worker = workerRef.current;
      if (!worker) { await fallback(); return; }
      worker.onmessage = ({ data }: MessageEvent<{ id: number; blob?: Blob; error?: string }>) => {
        if (cancelled || data.id !== generation.current) return;
        if (data.blob) commit(URL.createObjectURL(data.blob));
        else {
          worker.terminate();
          if (workerRef.current === worker) workerRef.current = null;
          void fallback();
        }
      };
      worker.onerror = () => {
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        if (!cancelled) void fallback();
      };
      try {
        const lut = lutState ? await resolveLutData(lutState, customLut) : null;
        const embeddedLut = await resolveEmbeddedLut(params.lut);
        if (cancelled) return;
        worker.postMessage({ id, imageSrc, params, lut, embeddedLut, strength: lutState?.strength } satisfies GradePreviewRequest);
      } catch { if (!cancelled) void fallback(); }
    }, 120);
    return () => { cancelled = true; generation.current++; window.clearTimeout(timer); };
  }, [imageSrc, params, lutState, customLut]);

  return { previewUrl: result.source === imageSrc ? result.url : imageSrc, previewing: processing };
}
