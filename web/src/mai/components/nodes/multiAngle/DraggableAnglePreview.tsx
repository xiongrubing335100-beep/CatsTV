import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { RotateCcw } from "lucide-react";
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';

export interface DraggableAnglePreviewHandle {
  setVisualTransform: (
    rotation: number,
    tilt: number,
    scale: number,
    animate?: boolean,
  ) => void;
  setInstantMode: (instant: boolean) => void;
}

interface DraggableAnglePreviewProps {
  rotation: number;
  tilt: number;
  scale: number;
  viewMode?: "subject" | "camera";
  imageUrl?: string | null;
  isDark: boolean;
  onAngleChange: (rotation: number, tilt: number) => void;
  onAnglePreview?: (rotation: number, tilt: number) => void;
  onAngleCommit?: (rotation: number, tilt: number) => void;
  onDragStart?: () => void;
  onReset: () => void;
}

interface DragState {
  pointerId: number;
  x: number;
  y: number;
  rotation: number;
  tilt: number;
}

const CUBE_TRANSITION = "transform 320ms cubic-bezier(0.2, 1, 0.3, 1)";

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

function formatCubeTransform(rotation: number, tilt: number, scale: number) {
  // WaveSpeed distance：0 特写（主体更大）、1 中景、2 广角（主体更小）。
  const cubeScale = Number((1.6 - clamp(scale, 0, 2) * 0.4).toFixed(2));
  // qiaodomayi：scale → rotateX(-tilt) → rotateY(rotation)；发送水平角由 viewMode 取反。
  return `scale(${cubeScale}) rotateX(${-tilt}deg) rotateY(${rotation}deg)`;
}

function formatPerspective(scale: number) {
  return `${clamp(scale, 0, 2) >= 2 ? 600 : 1200}px`;
}

/** 与 qiaodomayi 一致的可拖拽透视预览；拖拽中通过 rAF 直写 GPU transform，松手后再提交业务状态。 */
export const DraggableAnglePreview = memo(
  forwardRef<DraggableAnglePreviewHandle, DraggableAnglePreviewProps>(
    (
      {
        rotation,
        tilt,
        scale,
        viewMode: _viewMode = "subject", // 只改请求水平角；立方体始终跟手，与 qiaodomayi 一致
        imageUrl,
        isDark,
        onAngleChange,
        onAnglePreview,
        onAngleCommit,
        onDragStart,
        onReset,
      },
      ref,
    ) => {
      useUiLanguage();
      const stageRef = useRef<HTMLDivElement>(null);
      const cubeRef = useRef<HTMLDivElement>(null);
      const dragRef = useRef<DragState | null>(null);
      const rafRef = useRef<number | null>(null);
      const instantRef = useRef(true);
      const liveRef = useRef({ rotation, tilt, scale });
      const callbacksRef = useRef({
        onAngleChange,
        onAnglePreview,
        onAngleCommit,
        onDragStart,
      });
      callbacksRef.current = {
        onAngleChange,
        onAnglePreview,
        onAngleCommit,
        onDragStart,
      };
      const [isDragging, setIsDragging] = useState(false);
      const darkFaceClass = isDark
        ? "border-white/[0.14] bg-[#1d1d1e]"
        : "border-black/15 bg-zinc-200";

      const applyTransform = useCallback(
        (
          nextRotation: number,
          nextTilt: number,
          nextScale: number,
          animate: boolean,
        ) => {
          liveRef.current = {
            rotation: nextRotation,
            tilt: nextTilt,
            scale: nextScale,
          };
          if (stageRef.current) {
            stageRef.current.style.perspective = formatPerspective(nextScale);
          }
          if (cubeRef.current) {
            cubeRef.current.style.transition = animate ? CUBE_TRANSITION : "none";
            cubeRef.current.style.transform = formatCubeTransform(
              nextRotation,
              nextTilt,
              nextScale,
            );
          }
        },
        [],
      );

      const clearActiveDrag = useCallback(() => {
        dragRef.current = null;
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        if (cubeRef.current) {
          cubeRef.current.style.willChange = "auto";
        }
        setIsDragging(false);
      }, []);

      useImperativeHandle(
        ref,
        () => ({
          setVisualTransform: (
            nextRotation: number,
            nextTilt: number,
            nextScale: number,
            animate = false,
          ) => {
            if (animate && dragRef.current) clearActiveDrag();
            instantRef.current = !animate;
            applyTransform(nextRotation, nextTilt, nextScale, animate);
          },
          setInstantMode: (instant: boolean) => {
            instantRef.current = instant;
            if (instant && cubeRef.current) {
              cubeRef.current.style.transition = "none";
            }
          },
        }),
        [applyTransform, clearActiveDrag],
      );

      useLayoutEffect(() => {
        if (dragRef.current) return;
        applyTransform(rotation, tilt, scale, !instantRef.current);
      }, [applyTransform, rotation, scale, tilt]);

      useEffect(() => {
        return () => {
          if (rafRef.current !== null) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
          }
        };
      }, []);

      const flushDragFrame = useCallback(() => {
        rafRef.current = null;
        const live = liveRef.current;
        if (cubeRef.current) {
          cubeRef.current.style.transform = formatCubeTransform(
            live.rotation,
            live.tilt,
            live.scale,
          );
        }
        callbacksRef.current.onAnglePreview?.(live.rotation, live.tilt);
      }, []);

      const finishDrag = useCallback(
        (target: HTMLDivElement | null, pointerId?: number) => {
          const drag = dragRef.current;
          if (!drag) return;
          if (pointerId !== undefined && drag.pointerId !== pointerId) return;
          dragRef.current = null;
          if (rafRef.current !== null) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
          }
          if (target && typeof target.hasPointerCapture === "function") {
            try {
              if (target.hasPointerCapture(drag.pointerId)) {
                target.releasePointerCapture(drag.pointerId);
              }
            } catch {
              // ignore lost capture errors
            }
          }
          const finalRotation = Math.round(clamp(liveRef.current.rotation, -90, 90));
          const finalTilt = Math.round(clamp(liveRef.current.tilt, -30, 60));
          instantRef.current = true;
          applyTransform(finalRotation, finalTilt, liveRef.current.scale, false);
          if (cubeRef.current) {
            cubeRef.current.style.willChange = "auto";
          }
          setIsDragging(false);
          if (callbacksRef.current.onAngleCommit) {
            callbacksRef.current.onAngleCommit(finalRotation, finalTilt);
          } else {
            callbacksRef.current.onAngleChange(finalRotation, finalTilt);
          }
        },
        [applyTransform],
      );

      const moveByKeyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
        const step = event.shiftKey ? 15 : 5;
        if (
          !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        instantRef.current = true;
        if (cubeRef.current) {
          cubeRef.current.style.transition = "none";
        }
        const commit = callbacksRef.current.onAngleCommit ?? callbacksRef.current.onAngleChange;
        if (event.key === "ArrowLeft")
          commit(clamp(liveRef.current.rotation - step, -90, 90), liveRef.current.tilt);
        if (event.key === "ArrowRight")
          commit(clamp(liveRef.current.rotation + step, -90, 90), liveRef.current.tilt);
        if (event.key === "ArrowUp")
          commit(liveRef.current.rotation, clamp(liveRef.current.tilt - step, -30, 60));
        if (event.key === "ArrowDown")
          commit(liveRef.current.rotation, clamp(liveRef.current.tilt + step, -30, 60));
      };

      return (
        <div
          className={`relative h-[240px] w-[240px] shrink-0 overflow-hidden rounded-2xl border ${
            isDark
              ? "border-white/5 bg-white/[0.025]"
              : "border-black/10 bg-zinc-100/80"
          }`}
        >
          <div
            ref={stageRef}
            role="application"
            aria-label={tUi("拖拽预览调整角度；方向键微调，Shift 加速")}
            tabIndex={0}
            className={`absolute inset-0 touch-none select-none [perspective-origin:50%_48%] outline-none focus-visible:ring-2 focus-visible:ring-inset ${
              isDark
                ? "text-white/80 focus-visible:ring-white/25"
                : "text-zinc-700 focus-visible:ring-black/20"
            } ${isDragging ? "cursor-grabbing" : "cursor-grab"}`}
            onKeyDown={moveByKeyboard}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.stopPropagation();
              try {
                event.currentTarget.setPointerCapture(event.pointerId);
              } catch {
                // ignore synthetic pointer events without active pointer id
              }
              const current = liveRef.current;
              dragRef.current = {
                pointerId: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                rotation: current.rotation,
                tilt: current.tilt,
              };
              instantRef.current = true;
              if (cubeRef.current) {
                cubeRef.current.style.transition = "none";
                cubeRef.current.style.willChange = "transform";
              }
              setIsDragging(true);
              callbacksRef.current.onDragStart?.();
            }}
            onPointerMove={(event) => {
              const drag = dragRef.current;
              if (!drag || drag.pointerId !== event.pointerId) return;
              const nextRotation = clamp(
                drag.rotation + (event.clientX - drag.x) * 0.5,
                -90,
                90,
              );
              const nextTilt = clamp(
                drag.tilt + (event.clientY - drag.y) * 0.45,
                -30,
                60,
              );
              liveRef.current = {
                rotation: nextRotation,
                tilt: nextTilt,
                scale: liveRef.current.scale,
              };
              if (rafRef.current === null) {
                rafRef.current = requestAnimationFrame(flushDragFrame);
              }
            }}
            onPointerUp={(event) => finishDrag(event.currentTarget, event.pointerId)}
            onPointerCancel={(event) => finishDrag(event.currentTarget, event.pointerId)}
            onLostPointerCapture={(event) => finishDrag(event.currentTarget, event.pointerId)}
          >
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              <div
                ref={cubeRef}
                className="relative h-[88px] w-[88px] [transform-style:preserve-3d]"
                aria-hidden
              >
                <div
                  className={`absolute h-full w-full overflow-hidden rounded-[10px] border [backface-visibility:hidden] ${
                    isDark
                      ? "border-white/30 bg-[#242424]"
                      : "border-black/20 bg-white"
                  }`}
                  style={{ transform: "rotateY(0deg) translateZ(44px)" }}
                >
                  {imageUrl ? (
                    <img
                      src={imageUrl}
                      alt=""
                      decoding="async"
                      draggable={false}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="h-full w-full bg-gradient-to-br from-zinc-500 to-zinc-800" />
                  )}
                </div>

                <div
                  className={`absolute h-full w-full rounded-[10px] border [backface-visibility:hidden] ${darkFaceClass}`}
                  style={{ transform: "rotateY(180deg) translateZ(44px)" }}
                >
                  <span className="flex h-full items-center justify-center text-[11px] font-semibold text-white/25">
                    BK
                  </span>
                </div>
                <div
                  className={`absolute h-full w-full rounded-[10px] border [backface-visibility:hidden] ${darkFaceClass}`}
                  style={{ transform: "rotateY(-90deg) translateZ(44px)" }}
                >
                  <span className="flex h-full items-center justify-center text-[11px] font-semibold text-white/25">
                    L
                  </span>
                </div>
                <div
                  className={`absolute h-full w-full rounded-[10px] border [backface-visibility:hidden] ${darkFaceClass}`}
                  style={{ transform: "rotateY(90deg) translateZ(44px)" }}
                >
                  <span className="flex h-full items-center justify-center text-[11px] font-semibold text-white/25">
                    R
                  </span>
                </div>
                <div
                  className={`absolute h-full w-full rounded-[10px] border [backface-visibility:hidden] ${darkFaceClass}`}
                  style={{ transform: "rotateX(90deg) translateZ(44px)" }}
                >
                  <span className="flex h-full items-center justify-center text-[11px] font-semibold text-white/25">
                    T
                  </span>
                </div>
                <div
                  className={`absolute h-full w-full rounded-[10px] border [backface-visibility:hidden] ${darkFaceClass}`}
                  style={{ transform: "rotateX(-90deg) translateZ(44px)" }}
                >
                  <span className="flex h-full items-center justify-center text-[11px] font-semibold text-white/25">
                    B
                  </span>
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              clearActiveDrag();
              instantRef.current = false;
              onReset();
            }}
            onPointerDown={(event) => event.stopPropagation()}
            className={`absolute bottom-3 left-3 z-10 flex items-center gap-1 text-[11px] font-medium transition-colors ${
              isDark
                ? "text-white/30 hover:bg-white/5 hover:text-white/70"
                : "text-black/35 hover:bg-black/5 hover:text-black/65"
            }`}
            title={tUi("重置角度与缩放")}
          >
            <RotateCcw className="h-3 w-3" />
            {tUi("重置")}</button>
        </div>
      );
    },
  ),
);

DraggableAnglePreview.displayName = "DraggableAnglePreview";
