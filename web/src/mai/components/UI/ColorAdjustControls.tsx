import React, {
    useState,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
} from 'react';
import type { CurveChannel } from '../../utils/colorAdjustProcessor';
import {
    evaluateCurveSpline,
    nearestPointOnCurve,
    isDefaultCurve,
    sampleCurveSpline,
    type CurvePoint,
} from '../../utils/colorAdjustCurves';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';

import { type SliderDef } from './colorAdjustSettings';
export function HistogramStrip({
  rgb,
}: {
  rgb: { r: number[]; g: number[]; b: number[] } | null;
}) {
    useUiLanguage();
  const ref = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const draw = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w <= 0 || h <= 0) return;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!rgb) return;
      ctx.globalCompositeOperation = 'lighter';
      const paint = (hist: number[], color: string) => {
        if (!hist.length) return;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, h);
        const step = hist.length > 1 ? w / (hist.length - 1) : w;
        for (let i = 0; i < hist.length; i++) {
          const x = i * step;
          const y = h - Math.min(1, hist[i]) * (h - 2);
          ctx.lineTo(x, y);
        }
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fill();
      };
      paint(rgb.r, 'rgba(255,95,87,0.48)');
      paint(rgb.g, 'rgba(52,199,89,0.44)');
      paint(rgb.b, 'rgba(64,156,255,0.48)');
      ctx.globalCompositeOperation = 'source-over';
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [rgb]);

  return <canvas ref={ref} className="block h-11 w-full" />;
}

export function AdjustSlider({
  def,
  value,
  onChange,
  isDark,
  defaultValue = 0,
}: {
  def: SliderDef;
  value: number;
  onChange: (v: number) => void;
  isDark: boolean;
  defaultValue?: number;
}) {
    useUiLanguage();
  const bipolar = def.min < 0;
  const span = def.max - def.min;
  const pct = span === 0 ? 0 : ((value - def.min) / span) * 100;
  const isModified = value !== defaultValue;
  const fill = bipolar
    ? value >= 0
      ? { left: '50%', width: `${(value / def.max) * 50}%` }
      : { left: `${50 + (value / Math.abs(def.min)) * 50}%`, width: `${(-value / Math.abs(def.min)) * 50}%` }
    : { left: '0%', width: `${pct}%` };

  const handleReset = () => {
    if (value !== defaultValue) onChange(defaultValue);
  };

  return (
    <div className="group/slider flex items-center gap-2 py-[3px]">
      <span
        onDoubleClick={handleReset}
        title={tUi("双击复位")}
        className={`w-[3.5rem] shrink-0 cursor-default truncate text-[11px] transition-colors ${
          isModified
            ? isDark ? 'text-zinc-200 font-medium' : 'text-zinc-800 font-medium'
            : isDark ? 'text-zinc-400 group-hover/slider:text-zinc-300' : 'text-zinc-500 group-hover/slider:text-zinc-700'
        }`}
      >
        {tUi(def.label)}
      </span>
      <div className="relative h-4 min-w-0 flex-1" onDoubleClick={handleReset}>
        <div
          className={`pointer-events-none absolute left-0 right-0 top-1/2 h-[3.5px] -translate-y-1/2 rounded-full ${
            isDark ? 'bg-white/[0.14]' : 'bg-black/[0.14]'
          }`}
        />
        {def.gradient && (
          <div
            className="pointer-events-none absolute left-0 right-0 top-1/2 h-[3.5px] -translate-y-1/2 rounded-full opacity-80"
            style={{ background: def.gradient }}
          />
        )}
        {!def.gradient && (
          <div
            className={`pointer-events-none absolute top-1/2 h-[3.5px] -translate-y-1/2 rounded-full transition-colors ${
              isDark ? 'bg-white/80' : 'bg-zinc-800/80'
            }`}
            style={fill}
          />
        )}
        {bipolar && (
          <div
            className={`pointer-events-none absolute left-1/2 top-1/2 h-[7px] w-px -translate-x-1/2 -translate-y-1/2 rounded-full ${
              isDark ? 'bg-white/30' : 'bg-black/25'
            }`}
          />
        )}
        <input
          type="range"
          min={def.min}
          max={def.max}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          onDoubleClick={handleReset}
          className={`absolute inset-0 w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:duration-100 hover:[&::-webkit-slider-thumb]:scale-110 active:[&::-webkit-slider-thumb]:scale-115 ${
            isDark
              ? '[&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.5),0_0_0_0.5px_rgba(0,0,0,0.2)]'
              : '[&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.28),0_0_0_0.5px_rgba(0,0,0,0.16)]'
          }`}
        />
      </div>
      <span
        onDoubleClick={handleReset}
        className={`w-7 shrink-0 text-right text-[10.5px] tabular-nums transition-colors ${
          isModified
            ? isDark ? 'font-medium text-zinc-100' : 'font-medium text-zinc-900'
            : isDark ? 'text-zinc-400' : 'text-zinc-500'
        }`}
      >
        {value}
      </span>
    </div>
  );
}

export function CurvesEditor({
  channel,
  points,
  onChange,
  onChannelChange,
  onResetChannel,
  isDark,
  histogram,
}: {
  channel: CurveChannel;
  points: CurvePoint[];
  onChange: (pts: CurvePoint[]) => void;
  onChannelChange: (ch: CurveChannel) => void;
  onResetChannel: () => void;
  isDark: boolean;
  histogram: number[];
}) {
    useUiLanguage();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const sorted = useMemo(
    () => [...points].sort((a, b) => a[0] - b[0]),
    [points],
  );

  const isLinear = useMemo(() => isDefaultCurve(sorted), [sorted]);
  const histogramData = histogram.length === 256 ? histogram : [];

  const clientToNorm = useCallback((clientX: number, clientY: number): [number, number] => {
    const container = containerRef.current;
    if (!container) return [0, 0];
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return [0, 0];
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    return [x, y];
  }, []);

  const updatePoint = useCallback(
    (idx: number, nx: number, ny: number) => {
      const next = sorted.map((p) => [...p] as CurvePoint);
      const last = next.length - 1;
      if (idx === 0) {
        next[0] = [0, ny];
      } else if (idx === last) {
        next[last] = [1, ny];
      } else {
        const minX = next[idx - 1][0] + 0.01;
        const maxX = next[idx + 1][0] - 0.01;
        next[idx] = [Math.max(minX, Math.min(maxX, nx)), ny];
      }
      onChange(next);
    },
    [onChange, sorted],
  );

  // Canvas 绘制
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;

    // 清空画布
    ctx.fillStyle = isDark ? 'rgba(0,0,0,0.38)' : 'rgba(255,255,255,0.85)';
    ctx.fillRect(0, 0, w, h);

    // 网格线
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const pos = (i / 4) * w;
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, pos);
      ctx.lineTo(w, pos);
      ctx.stroke();
    }

    // 绘制直方图
    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.07)';
    const barW = w / histogramData.length;
    histogramData.forEach((val, i) => {
      const barH = val * h;
      ctx.fillRect(i * barW, h - barH, barW, barH);
    });

    // 对角线参考
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(w, 0);
    ctx.stroke();
    ctx.setLineDash([]);

    // 绘制曲线
    const curveColor =
      channel === 'r' ? '#ff5f57' : channel === 'g' ? '#34c759' : channel === 'b' ? '#409cff' : isDark ? '#ffffff' : '#18181b';
    if (sorted.length >= 2) {
      ctx.strokeStyle = curveColor;
      ctx.lineWidth = isLinear ? 1.5 : 2;
      ctx.globalAlpha = isLinear ? 0.55 : 0.95;
      ctx.beginPath();

      const samples = sampleCurveSpline(sorted, 100);
      samples.forEach((pt, i) => {
        const px = pt[0] * w;
        const py = (1 - pt[1]) * h;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // macOS 风格圆形控制点（端点内缩避免被画布边缘裁切）
    sorted.forEach((pt, idx) => {
      const r = dragIdx === idx ? 5.5 : 4;
      const pad = r + 1.5;
      const px = Math.max(pad, Math.min(w - pad, pt[0] * w));
      const py = Math.max(pad, Math.min(h - pad, (1 - pt[1]) * h));

      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = isDark ? '#ffffff' : '#18181b';
      ctx.fill();
      ctx.lineWidth = dragIdx === idx ? 2 : 1.25;
      ctx.strokeStyle = isDark ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.9)';
      ctx.stroke();
    });
  }, [sorted, dragIdx, isDark, isLinear, histogramData, channel]);

  // 拖动逻辑
  useEffect(() => {
    if (dragIdx === null) return;

    const onMove = (e: PointerEvent) => {
      const [nx, ny] = clientToNorm(e.clientX, e.clientY);
      updatePoint(dragIdx, nx, ny);
    };
    const onUp = () => setDragIdx(null);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);

    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [dragIdx, sorted, clientToNorm, updatePoint]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (dragIdx !== null || sorted.length >= 14) return;

    const [x, y] = clientToNorm(e.clientX, e.clientY);
    const nearest = nearestPointOnCurve(sorted, x, y);

    if (nearest.dist <= 0.06) {
      const newY = evaluateCurveSpline(sorted, x);
      onChange([...sorted, [x, newY] as CurvePoint].sort((a, b) => a[0] - b[0]));
    }
  };

  const handlePointDown = (pt: CurvePoint, idx: number) => {
    setDragIdx(idx);
  };

  const handlePointDoubleClick = (idx: number) => {
    if (idx === 0 || idx === sorted.length - 1) return;
    onChange(sorted.filter((_, i) => i !== idx));
  };

  return (
    <div className="flex w-full flex-col pt-1">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className={`flex flex-1 items-center rounded-[8px] p-0.5 ${isDark ? 'bg-white/[0.07]' : 'bg-black/[0.05]'}`}>
          {(['c', 'r', 'g', 'b'] as CurveChannel[]).map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => onChannelChange(ch)}
              className={`flex-1 rounded-[6px] py-0.5 text-[10px] font-semibold uppercase transition-all ${
                channel === ch
                  ? isDark
                    ? 'bg-white/[0.18] text-white shadow-[0_1px_2px_rgba(0,0,0,0.28)]'
                    : 'bg-white text-zinc-900 shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                  : isDark
                    ? 'text-zinc-400 hover:text-zinc-200'
                    : 'text-zinc-500 hover:text-zinc-800'
              }`}
            >
              {ch === 'c' ? 'RGB' : ch}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onResetChannel}
          className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] transition-colors ${
            isDark ? 'text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200' : 'text-zinc-500 hover:bg-black/[0.05] hover:text-zinc-800'
          }`}
        >
          {tUi("重置")}
        </button>
      </div>

      {/* Canvas 曲线编辑器 */}
      <div
        ref={containerRef}
        className={`relative aspect-square w-full overflow-hidden rounded-xl border cursor-crosshair ${
          isDark ? 'border-white/[0.08]' : 'border-black/[0.08]'
        }`}
      >
        <canvas
          ref={canvasRef}
          className="absolute inset-0 h-full w-full"
          onClick={handleCanvasClick}
        />

        {/* 控制点交互热区 */}
        {sorted.map((pt, idx) => (
          <div
            key={`pt-${idx}`}
            className="absolute w-6 h-6 -translate-x-1/2 -translate-y-1/2 cursor-grab active:cursor-grabbing"
            style={{
              left: `${pt[0] * 100}%`,
              top: `${(1 - pt[1]) * 100}%`,
              pointerEvents: 'auto',
            }}
            onPointerDown={() => handlePointDown(pt, idx)}
            onDoubleClick={() => handlePointDoubleClick(idx)}
          />
        ))}
      </div>

      <p className={`mt-2 text-center text-[10px] ${isDark ? 'text-zinc-400/90' : 'text-zinc-500'}`}>
        {tUi("点击曲线添加 · 拖动调整 · 双击删除")}</p>
    </div>
  );
}

