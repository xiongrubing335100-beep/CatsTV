import React, { useRef, type ReactNode } from 'react';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';


export interface LightSliderStop {
  value: number;
  color: string;
}

interface LightSliderProps {
  label: string;
  icon: ReactNode;
  value: number;
  stops: readonly LightSliderStop[];
  suffix: string;
  onChange: (value: number) => void;
  gradient?: string;
  isDark?: boolean;
}

const TRACK_WIDTH = 132;
const VALUE_DRAG_PX = 20;

const clampIndex = (index: number, max: number) => Math.min(max, Math.max(0, index));

export const LightSlider: React.FC<LightSliderProps> = ({
  label,
  icon,
  value,
  stops,
  suffix,
  onChange,
  gradient,
  isDark = true,
}) => {
    useUiLanguage();
  const trackRef = useRef<HTMLDivElement>(null);
  const trackPointerRef = useRef<number | null>(null);
  const valueDragRef = useRef<{ pointerId: number; x: number; index: number } | null>(null);
  const activeIndex = Math.max(0, stops.findIndex((stop) => stop.value === value));
  const hasGradient = Boolean(gradient);

  const setFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return;
    const ratio = Math.max(0, Math.min(clientX - rect.left, rect.width)) / rect.width;
    const index = clampIndex(Math.round(ratio * (stops.length - 1)), stops.length - 1);
    onChange(stops[index].value);
  };

  return (
    <div>
      <span className={`mb-0.5 block text-sm font-semibold ${isDark ? 'text-white/[0.48]' : 'text-zinc-500'}`}>
        {label}
      </span>
      <div className="flex items-center justify-between">
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={stops[0].value}
          aria-valuemax={stops[stops.length - 1].value}
          aria-valuenow={value}
          className="relative cursor-pointer touch-none select-none outline-none"
          style={{ width: TRACK_WIDTH, height: 22 }}
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            trackPointerRef.current = event.pointerId;
            event.currentTarget.setPointerCapture(event.pointerId);
            setFromClientX(event.clientX);
          }}
          onPointerMove={(event) => {
            if (trackPointerRef.current !== event.pointerId) return;
            setFromClientX(event.clientX);
          }}
          onPointerUp={(event) => {
            if (trackPointerRef.current === event.pointerId) trackPointerRef.current = null;
          }}
          onPointerCancel={(event) => {
            if (trackPointerRef.current === event.pointerId) trackPointerRef.current = null;
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const next = clampIndex(activeIndex + (event.key === 'ArrowRight' ? 1 : -1), stops.length - 1);
            onChange(stops[next].value);
          }}
        >
          <div
            className="pointer-events-none absolute left-0 overflow-hidden"
            style={{
              top: 6,
              width: TRACK_WIDTH,
              height: 10,
              padding: 2,
              borderRadius: hasGradient ? 16 : 18,
              background: hasGradient ? 'rgba(173, 176, 178, 0.10)' : 'rgba(255, 255, 255, 0.09)',
              backdropFilter: 'blur(19px)',
            }}
          >
            {hasGradient && (
              <div className="absolute inset-[2px] rounded-[14px]" style={{ background: gradient }} />
            )}
            <div className="relative flex h-full w-full">
              {stops.map((stop, index) => (
                <div
                  key={stop.value}
                  className="flex-1 rounded-lg transition-colors duration-200"
                  style={{ background: index === activeIndex ? stop.color : 'transparent' }}
                />
              ))}
            </div>
          </div>
          {stops.map((stop, index) => {
            const segment = TRACK_WIDTH / stops.length;
            return (
              <div
                key={`dot-${stop.value}`}
                className="pointer-events-none absolute rounded-full transition-opacity duration-200"
                style={{
                  top: 18,
                  left: segment * index + segment / 2 - 1,
                  width: 2,
                  height: 2,
                  background: stop.color,
                  opacity: index === activeIndex ? 0.7 : 0.2,
                }}
              />
            );
          })}
        </div>

        <div
          role="spinbutton"
          tabIndex={0}
          aria-label={tUi("{0}数值", label)}
          aria-valuenow={value}
          className={`flex shrink-0 cursor-ew-resize touch-none select-none items-center rounded-full ${
            isDark ? 'bg-white/[0.08]' : 'bg-zinc-100'
          }`}
          style={{ width: 84, height: 24 }}
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            valueDragRef.current = { pointerId: event.pointerId, x: event.clientX, index: activeIndex };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const drag = valueDragRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            const next = clampIndex(
              drag.index + Math.round((event.clientX - drag.x) / VALUE_DRAG_PX),
              stops.length - 1,
            );
            if (stops[next].value !== value) onChange(stops[next].value);
          }}
          onPointerUp={(event) => {
            if (valueDragRef.current?.pointerId === event.pointerId) valueDragRef.current = null;
          }}
          onPointerCancel={(event) => {
            if (valueDragRef.current?.pointerId === event.pointerId) valueDragRef.current = null;
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const next = clampIndex(activeIndex + (event.key === 'ArrowRight' ? 1 : -1), stops.length - 1);
            onChange(stops[next].value);
          }}
        >
          <div className="pointer-events-none flex flex-1 items-center justify-between py-0 pl-3 pr-2">
            <span className={`flex h-[14px] w-[14px] shrink-0 items-center justify-center ${isDark ? 'text-white' : 'text-zinc-900'}`}>{icon}</span>
            <span className={`text-sm font-medium leading-5 ${isDark ? 'text-white' : 'text-zinc-900'}`}>{value}</span>
            <span className={`text-sm font-semibold leading-5 ${isDark ? 'text-white/[0.34]' : 'text-zinc-400'}`}>{suffix}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
