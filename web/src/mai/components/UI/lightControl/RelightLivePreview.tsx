import { useEffect, useRef, useState } from 'react';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';
import { buildHeuristicGeometry, RELIGHT_GEOM_LONG_EDGE } from './relightLiveGeometry';
import { RelightLiveRenderer } from './relightLiveRenderer';
import { relightPreviewRevision, resolveRelightLightUniforms } from './relightLiveParams';
import { loadRelightBitmap } from './relightPreviewSource';
import type { LightingSettings } from './types';

type ObjectFit = 'contain' | 'cover' | 'fill';

interface RelightLivePreviewProps {
  imageUrl: string;
  settings: LightingSettings;
  /** 跟节点预览图的 object-fit 对齐，打光结果盖在同一块可见区域上。 */
  objectFit?: ObjectFit;
}

interface FittedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function fitRect(hostW: number, hostH: number, imageW: number, imageH: number, fit: ObjectFit): FittedBox {
  if (hostW < 2 || hostH < 2) return { x: 0, y: 0, w: 0, h: 0 };
  if (fit === 'fill' || imageW < 1 || imageH < 1) {
    return { x: 0, y: 0, w: Math.round(hostW), h: Math.round(hostH) };
  }
  const scale = fit === 'cover'
    ? Math.max(hostW / imageW, hostH / imageH)
    : Math.min(hostW / imageW, hostH / imageH);
  const w = Math.round(imageW * scale);
  const h = Math.round(imageH * scale);
  return {
    x: Math.round((hostW - w) / 2),
    y: Math.round((hostH - h) / 2),
    w,
    h,
  };
}

function pixelSize(box: FittedBox): { width: number; height: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let width = Math.max(1, Math.round(box.w * dpr));
  let height = Math.max(1, Math.round(box.h * dpr));
  const longEdge = Math.max(width, height);
  if (longEdge > 1280) {
    const scale = 1280 / longEdge;
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }
  return { width, height };
}

function rasterize(bitmap: ImageBitmap): ImageData {
  const scale = Math.min(1, RELIGHT_GEOM_LONG_EDGE / Math.max(bitmap.width, bitmap.height, 1));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('relight: 2d');
  context.drawImage(bitmap, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

/**
 * 重打光打开时盖在节点预览图上。拖动光位、亮度、色温时本地重绘，不发请求。
 */
export function RelightLivePreview({
  imageUrl,
  settings,
  objectFit = 'contain',
}: RelightLivePreviewProps) {
  useUiLanguage();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<RelightLiveRenderer | null>(null);
  const settingsRef = useRef(settings);
  const naturalRef = useRef({ w: 1, h: 1 });
  const readyRef = useRef(false);
  settingsRef.current = settings;
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [box, setBox] = useState<FittedBox>({ x: 0, y: 0, w: 0, h: 0 });
  const revision = relightPreviewRevision(settings);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    let renderer: RelightLiveRenderer;
    try {
      renderer = new RelightLiveRenderer(canvas);
    } catch (error) {
      console.warn('[relight] 预览不可用', error);
      setPhase('error');
      return undefined;
    }
    rendererRef.current = renderer;
    return () => {
      renderer.dispose();
      if (rendererRef.current === renderer) rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const measure = () => {
      const rect = host.getBoundingClientRect();
      const next = fitRect(rect.width, rect.height, naturalRef.current.w, naturalRef.current.h, objectFit);
      setBox((prev) => (
        prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h ? prev : next
      ));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [objectFit, phase]);

  useEffect(() => {
    let cancelled = false;
    readyRef.current = false;
    setPhase('loading');
    void loadRelightBitmap(imageUrl)
      .then((bitmap) => {
        if (cancelled) {
          bitmap.close();
          return;
        }
        const frame = rasterize(bitmap);
        const geometry = buildHeuristicGeometry(frame.data, frame.width, frame.height);
        naturalRef.current = { w: bitmap.width || 1, h: bitmap.height || 1 };
        rendererRef.current?.setSource(bitmap, geometry);
        bitmap.close();
        if (cancelled) return;
        readyRef.current = true;
        const host = hostRef.current;
        if (host) {
          const rect = host.getBoundingClientRect();
          setBox(fitRect(rect.width, rect.height, naturalRef.current.w, naturalRef.current.h, objectFit));
        }
        setPhase('ready');
      })
      .catch((error) => {
        if (cancelled) return;
        console.warn('[relight] 预览图读取失败', error);
        setPhase('error');
      });
    return () => {
      cancelled = true;
    };
  }, [imageUrl, objectFit]);

  useEffect(() => {
    if (phase !== 'ready' || box.w < 2 || box.h < 2) return undefined;
    const draw = (quality: 'interactive' | 'final') => {
      const renderer = rendererRef.current;
      if (!renderer || !readyRef.current) return;
      const size = pixelSize(box);
      try {
        renderer.render(size.width, size.height, resolveRelightLightUniforms(settingsRef.current), quality);
      } catch (error) {
        console.warn('[relight] 预览绘制失败', error);
        setPhase('error');
      }
    };
    draw('interactive');
    const timer = window.setTimeout(() => draw('final'), 140);
    return () => window.clearTimeout(timer);
  }, [phase, box, revision]);

  return (
    <div
      ref={hostRef}
      className="pointer-events-none absolute inset-0 overflow-hidden"
      data-relight-live-preview=""
      aria-hidden
      style={phase === 'error' ? { display: 'none' } : undefined}
    >
      <canvas
        ref={canvasRef}
        className="absolute"
        style={{
          left: box.x,
          top: box.y,
          width: box.w,
          height: box.h,
          opacity: phase === 'ready' ? 1 : 0,
        }}
      />
      {phase === 'loading' ? (
        <div className="absolute left-2 top-2 rounded-md bg-black/55 px-2 py-1 text-[11px] text-white/80">
          {tUi('正在分析立体结构…')}
        </div>
      ) : null}
    </div>
  );
}
