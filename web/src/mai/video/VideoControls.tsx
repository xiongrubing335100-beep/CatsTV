import React, { useRef, useState } from "react";
import { tUi, useUiLanguage } from "../i18n/uiLanguage";
export function SlidingSegmentedRow({
    options,
    value,
    disabled,
    disabledOf,
    isDark,
    onChange,
}: {
    options: readonly string[];
    value: string;
    disabled?: boolean;
    isDark?: boolean;
    disabledOf?: (option: string) => boolean;
    onChange: (next: string) => void;
}) {
    useUiLanguage();
    const trackRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<{
        pointerId: number;
        startX: number;
        origin: number;
        left: number;
        segW: number;
        moved: boolean;
    } | null>(null);
    const [slide, setSlide] = useState<number | null>(null);
    const index = options.indexOf(value);
    const hasValue = index >= 0;
    const pos = slide ?? Math.max(0, index);
    const active = hasValue || slide != null ? Math.round(Math.min(options.length - 1, Math.max(0, pos))) : -1;
    const dragging = slide != null;
    const crop = isDark !== undefined;
    const light = isDark === false;

    const pick = (next: string) => {
        if (disabled || disabledOf?.(next)) return;
        onChange(next);
    };

    const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || event.pointerId !== drag.pointerId) return;
        const track = trackRef.current;
        const next = drag.moved ? Math.round(Math.min(options.length - 1, Math.max(0, drag.origin + (event.clientX - drag.startX) / drag.segW))) : Math.min(options.length - 1, Math.max(0, Math.floor((event.clientX - drag.left) / drag.segW)));
        dragRef.current = null;
        setSlide(null);
        pick(options[next]);
        track?.addEventListener(
            "click",
            (clickEvent) => {
                clickEvent.preventDefault();
                clickEvent.stopPropagation();
            },
            { capture: true, once: true },
        );
    };

    return (
        <div
            ref={trackRef}
            className={`relative flex min-w-0 flex-1 touch-none select-none items-center rounded-full ${light ? "bg-zinc-200/90" : "bg-black/40"} p-[3px] ${disabled ? "pointer-events-none opacity-50" : dragging ? "cursor-grabbing" : "cursor-grab"}`}
            onPointerDown={(event) => {
                if (disabled || !event.isPrimary || event.button !== 0 || dragRef.current) return;
                const track = event.currentTarget;
                // The dock scales independently of the canvas. Use painted button
                // bounds in the same viewport coordinates as PointerEvent.clientX.
                const buttons = track.querySelectorAll("button");
                const first = buttons[0]?.getBoundingClientRect();
                const last = buttons[buttons.length - 1]?.getBoundingClientRect();
                if (!first || !last || last.right <= first.left) return;
                dragRef.current = {
                    pointerId: event.pointerId,
                    startX: event.clientX,
                    origin: Math.max(0, index),
                    left: first.left,
                    segW: (last.right - first.left) / options.length,
                    moved: false,
                };
                track.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
                const drag = dragRef.current;
                if (!drag || event.pointerId !== drag.pointerId) return;
                const delta = event.clientX - drag.startX;
                if (!drag.moved && Math.abs(delta) < 5) return;
                drag.moved = true;
                setSlide(Math.min(options.length - 1, Math.max(0, drag.origin + delta / drag.segW)));
            }}
            onPointerUp={endDrag}
            onPointerCancel={(event) => {
                if (event.pointerId !== dragRef.current?.pointerId) return;
                dragRef.current = null;
                setSlide(null);
            }}
        >
            {active >= 0 ? (
                <div
                    className={`pointer-events-none absolute bottom-[3px] left-[3px] top-[3px] rounded-full ${light ? "bg-white" : "bg-white/90"} ${crop ? "" : "shadow-[0_1px_4px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.9)] backdrop-blur-[8px]"}`}
                    style={{
                        width: `calc((100% - 6px) / ${options.length})`,
                        transform: `translateX(${pos * 100}%)`,
                        transition: dragging ? "none" : "transform 320ms cubic-bezier(0.32, 0.72, 0, 1)",
                    }}
                />
            ) : null}
            {options.map((option, optionIndex) => {
                const optionDisabled = Boolean(disabledOf?.(option));
                return (
                    <button
                        key={option}
                        type="button"
                        disabled={optionDisabled}
                        className={`relative z-10 flex h-7 flex-1 items-center justify-center whitespace-nowrap rounded-full px-1 text-[11px] font-medium leading-none transition-colors duration-200 ${
                            optionIndex === active ? "text-zinc-900" : optionDisabled ? "text-white/20" : light ? "text-zinc-500 hover:text-zinc-800" : "text-white/50 hover:text-white/80"
                        }`}
                        onClick={() => pick(option)}
                    >
                        {option}
                    </button>
                );
            })}
        </div>
    );
}

export function AdjustRow({ label, children }: { label: string; children: React.ReactNode }) {
    useUiLanguage();
    return (
        <div className="flex items-center gap-3">
            <div className="w-[4.25rem] shrink-0 text-[11px] text-white/45">{label}</div>
            {children}
        </div>
    );
}
