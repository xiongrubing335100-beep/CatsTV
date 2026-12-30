import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";

export interface AngleControlRowHandle {
  setVisualValue: (value: number, displayValue: string, syncInput?: boolean) => void;
}

interface AngleControlRowProps {
  label: string;
  value: number;
  displayValue: string;
  min: number;
  max: number;
  step?: number;
  zeroValue?: number;
  isDark: boolean;
  onChange: (value: number) => void;
  onDragStart?: () => void;
  onDragChange?: (value: number) => void;
  onDragEnd?: (value: number) => void;
}

const clampPercent = (value: number) => Math.max(0, Math.min(100, value));

function computeTrackGeometry(
  value: number,
  min: number,
  max: number,
  zeroValue: number,
) {
  const span = Math.max(1, max - min);
  const valuePercent = clampPercent(((value - min) / span) * 100);
  const zeroPercent = clampPercent(((zeroValue - min) / span) * 100);
  return {
    valuePercent,
    activeLeft: Math.min(valuePercent, zeroPercent),
    activeRight: Math.max(valuePercent, zeroPercent),
  };
}

/** qiaodomayi 风格的细轨滑杆；拖拽中直接更新合成层样式与数值文本，不触发父级重渲染。 */
export const AngleControlRow = memo(
  forwardRef<AngleControlRowHandle, AngleControlRowProps>(
    (
      {
        label,
        value,
        displayValue,
        min,
        max,
        step = 1,
        zeroValue = min,
        isDark,
        onChange,
        onDragStart,
        onDragChange,
        onDragEnd,
      },
      ref,
    ) => {
      const activeBarRef = useRef<HTMLSpanElement>(null);
      const thumbWrapRef = useRef<HTMLSpanElement>(null);
      const outputRef = useRef<HTMLOutputElement>(null);
      const inputRef = useRef<HTMLInputElement>(null);
      const draggingRef = useRef(false);
      const activePointerIdRef = useRef<number | null>(null);
      const lastValueRef = useRef(value);
      const cleanupWindowListenersRef = useRef<(() => void) | null>(null);

      const callbacksRef = useRef({ onChange, onDragStart, onDragChange, onDragEnd });
      callbacksRef.current = { onChange, onDragStart, onDragChange, onDragEnd };

      const applyVisual = useCallback(
        (nextValue: number, nextDisplay: string, syncInput = false) => {
          lastValueRef.current = nextValue;
          const geometry = computeTrackGeometry(nextValue, min, max, zeroValue);
          if (activeBarRef.current) {
            activeBarRef.current.style.clipPath = `inset(0 ${100 - geometry.activeRight}% 0 ${geometry.activeLeft}% round 9999px)`;
          }
          if (thumbWrapRef.current) {
            thumbWrapRef.current.style.transform = `translate3d(${geometry.valuePercent}%, 0, 0)`;
          }
          if (outputRef.current) {
            outputRef.current.textContent = nextDisplay;
          }
          if (syncInput && inputRef.current) {
            inputRef.current.value = String(nextValue);
          }
        },
        [max, min, zeroValue],
      );

      useImperativeHandle(
        ref,
        () => ({
          setVisualValue: applyVisual,
        }),
        [applyVisual],
      );

      useLayoutEffect(() => {
        if (draggingRef.current) return;
        applyVisual(value, displayValue, true);
      }, [applyVisual, displayValue, value]);

      const finishPointerDrag = useCallback((pointerId?: number) => {
        if (!draggingRef.current) return;
        if (
          pointerId !== undefined &&
          activePointerIdRef.current !== null &&
          pointerId !== activePointerIdRef.current
        ) {
          return;
        }
        draggingRef.current = false;
        activePointerIdRef.current = null;
        cleanupWindowListenersRef.current?.();
        cleanupWindowListenersRef.current = null;
        const inputVal = inputRef.current ? Number(inputRef.current.value) : NaN;
        const finalValue = Number.isFinite(inputVal) ? inputVal : lastValueRef.current;
        callbacksRef.current.onDragEnd?.(finalValue);
      }, []);

      useEffect(() => {
        return () => {
          cleanupWindowListenersRef.current?.();
          cleanupWindowListenersRef.current = null;
        };
      }, []);

      const handlePointerDown = (event: React.PointerEvent<HTMLInputElement>) => {
        event.stopPropagation();
        if (event.button !== 0) return;
        draggingRef.current = true;
        activePointerIdRef.current = event.pointerId;
        lastValueRef.current = value;
        callbacksRef.current.onDragStart?.();

        cleanupWindowListenersRef.current?.();
        const handleWindowPointerUp = (ev: PointerEvent) => {
          finishPointerDrag(ev.pointerId);
        };
        window.addEventListener("pointerup", handleWindowPointerUp, true);
        window.addEventListener("pointercancel", handleWindowPointerUp, true);
        cleanupWindowListenersRef.current = () => {
          window.removeEventListener("pointerup", handleWindowPointerUp, true);
          window.removeEventListener("pointercancel", handleWindowPointerUp, true);
        };
      };

      return (
        <label className="flex h-8 w-full items-center gap-3">
          <span
            className={`w-16 shrink-0 text-xs font-medium ${isDark ? "text-white/40" : "text-zinc-500"}`}
          >
            {label}
          </span>
          <span className="relative block h-5 min-w-0 flex-1">
            <span
              className={`absolute left-0 right-0 top-1/2 h-[1.5px] -translate-y-1/2 rounded-full ${
                isDark ? "bg-white/10" : "bg-black/12"
              }`}
              aria-hidden
            />
            <span
              ref={activeBarRef}
              className={`absolute left-0 right-0 top-1/2 h-[2px] -translate-y-1/2 rounded-full ${
                isDark ? "bg-white/90" : "bg-zinc-800"
              }`}
              aria-hidden
            />
            <span
              ref={thumbWrapRef}
              className="pointer-events-none absolute left-0 right-0 top-1/2 will-change-transform"
              aria-hidden
            >
              <span
                className={`absolute left-0 top-0 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_0_8px_rgba(255,255,255,0.3)] ${
                  isDark ? "bg-white" : "bg-zinc-900"
                }`}
              />
            </span>
            <input
              ref={inputRef}
              type="range"
              aria-label={label}
              min={min}
              max={max}
              step={step}
              defaultValue={value}
              onPointerDown={handlePointerDown}
              onPointerUp={(event) => finishPointerDrag(event.pointerId)}
              onPointerCancel={(event) => finishPointerDrag(event.pointerId)}
              onLostPointerCapture={() => finishPointerDrag()}
              onBlur={() => finishPointerDrag()}
              onChange={(event) => {
                const nextValue = Number(event.target.value);
                lastValueRef.current = nextValue;
                if (draggingRef.current && callbacksRef.current.onDragChange) {
                  callbacksRef.current.onDragChange(nextValue);
                  return;
                }
                callbacksRef.current.onChange(nextValue);
              }}
              className="angle-panel-range absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
            />
          </span>
          <output
            ref={outputRef}
            className={`w-12 shrink-0 text-right font-mono text-xs font-semibold tabular-nums ${
              isDark ? "text-white/75" : "text-zinc-700"
            }`}
          >
            {displayValue}
          </output>
        </label>
      );
    },
  ),
);

AngleControlRow.displayName = "AngleControlRow";
