import React, { useEffect, useRef, useState } from 'react';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


export type SlidingSegmentedOption = string | { value: string; label: string };

export type SlidingSegmentedRowProps = {
    options: readonly SlidingSegmentedOption[];
    value: string;
    disabled?: boolean;
    isDark?: boolean;
    /** glass=人像质感白胶囊；gen=视频/绘画面板浅底选中 */
    tone?: 'glass' | 'gen';
    size?: 'sm' | 'md';
    ariaLabel?: string;
    className?: string;
    /** 滚轮步进切换；时长等多档时打开 */
    wheel?: boolean;
    onChange: (next: string) => void;
};

function optionValue(option: SlidingSegmentedOption): string {
    return typeof option === 'string' ? option : option.value;
}

function optionLabel(option: SlidingSegmentedOption): string {
    return typeof option === 'string' ? option : option.label;
}

/** 与动图导出一致：白胶囊可拖动滑动，点击也可切换 */
export function SlidingSegmentedRow({
    options,
    value,
    disabled,
    isDark = true,
    tone = 'glass',
    size = 'sm',
    ariaLabel,
    className = '',
    wheel = false,
    onChange,
}: SlidingSegmentedRowProps) {
    useUiLanguage();
    const items = options.map((option) => ({
        value: optionValue(option),
        label: optionLabel(option),
    }));
    const trackRef = useRef<HTMLDivElement>(null);
    const accRef = useRef(0);
    const dragRef = useRef<{
        pointerId: number;
        startX: number;
        left: number;
        segW: number;
        moved: boolean;
    } | null>(null);
    const [slide, setSlide] = useState<number | null>(null);
    const index = items.findIndex((item) => item.value === value);
    const hasValue = index >= 0;
    const pos = slide ?? Math.max(0, index);
    const active = hasValue || slide != null ? Math.round(Math.min(items.length - 1, Math.max(0, pos))) : -1;
    const dragging = slide != null;
    const gen = tone === 'gen';
    const compact =
        size === 'sm' || items.length >= 5 || items.some((item) => item.label.length >= 8);
    const indexRef = useRef(index);
    const itemsRef = useRef(items);
    const onChangeRef = useRef(onChange);
    const disabledRef = useRef(disabled);
    indexRef.current = index;
    itemsRef.current = items;
    onChangeRef.current = onChange;
    disabledRef.current = disabled;

    const commitIndex = (next: number) => {
        const list = itemsRef.current;
        const clamped = Math.min(list.length - 1, Math.max(0, next));
        if (!disabledRef.current && list[clamped]) onChangeRef.current(list[clamped].value);
    };

    useEffect(() => {
        const track = trackRef.current;
        if (!track || !wheel) return;
        const onWheel = (event: WheelEvent) => {
            const list = itemsRef.current;
            if (disabledRef.current || list.length < 2) return;
            let delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
            if (delta === 0) return;
            if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) delta *= 16;
            else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
                delta *= Math.max(track.clientHeight, 40);
            }
            event.preventDefault();
            event.stopPropagation();
            accRef.current += delta;
            const stepPx = list.length >= 8 ? 22 : 28;
            if (Math.abs(accRef.current) < stepPx) return;
            const step = accRef.current > 0 ? 1 : -1;
            accRef.current = 0;
            commitIndex(Math.max(0, indexRef.current) + step);
        };
        track.addEventListener('wheel', onWheel, { capture: true, passive: false });
        return () => track.removeEventListener('wheel', onWheel, true);
    }, [wheel]);

    const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || event.pointerId !== drag.pointerId) return;
        event.stopPropagation();
        dragRef.current = null;
        setSlide(null);
        commitIndex(Math.floor((event.clientX - drag.left) / drag.segW));
    };

    if (items.length === 0) return null;

    return (
        <div
            ref={trackRef}
            role="tablist"
            aria-label={ariaLabel}
            className={`relative flex min-w-0 w-full flex-1 touch-none select-none items-center ${
                gen ? 'rounded-[12px] p-1 qiaodoumayi-gen-quality-pills qiaodoumayi-gen-sliding-pills' : 'rounded-full p-[3px]'
            } ${wheel ? 'qiaodoumayi-gen-sliding-wheel' : ''} ${
                isDark ? (gen ? 'bg-black/35' : 'bg-black/40') : gen ? 'bg-zinc-100' : 'bg-zinc-200/90'
            } ${disabled ? 'pointer-events-none opacity-50' : dragging ? 'cursor-grabbing' : 'cursor-grab'} ${className}`}
            onPointerDown={(event) => {
                if (disabled || !event.isPrimary || event.button !== 0) return;
                event.stopPropagation();
                const track = event.currentTarget;
                const segment = track.querySelector('button')?.getBoundingClientRect();
                if (!segment?.width) return;
                dragRef.current = {
                    pointerId: event.pointerId,
                    startX: event.clientX,
                    left: segment.left,
                    segW: segment.width,
                    moved: false,
                };
                track.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
                const drag = dragRef.current;
                if (!drag || event.pointerId !== drag.pointerId) return;
                event.stopPropagation();
                const delta = event.clientX - drag.startX;
                if (!drag.moved && Math.abs(delta) < 5) return;
                drag.moved = true;
                const position = (event.clientX - drag.left) / drag.segW - 0.5;
                setSlide(Math.min(items.length - 1, Math.max(0, position)));
            }}
            onPointerUp={endDrag}
            onLostPointerCapture={(event) => {
                if (event.pointerId !== dragRef.current?.pointerId) return;
                dragRef.current = null;
                setSlide(null);
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
        >
            {active >= 0 ? (
                <div
                    className={`pointer-events-none absolute z-[1] ${
                        gen
                            ? 'qiaodoumayi-gen-sliding-thumb qiaodoumayi-gen-quality-pill bottom-1 left-1 top-1 rounded-[10px]'
                            : `bottom-[3px] left-[3px] top-[3px] rounded-full ${
                                  isDark ? 'bg-white/90' : 'bg-white'
                              }`
                    }`}
                    data-quality-pill-active={gen ? 'true' : undefined}
                    style={{
                        width: `calc((100% - ${gen ? 8 : 6}px) / ${items.length})`,
                        transform: `translateX(${pos * 100}%)`,
                        transition: dragging ? 'none' : 'transform 320ms cubic-bezier(0.32, 0.72, 0, 1)',
                        ...(gen
                            ? {
                                  background: isDark ? 'rgba(255, 255, 255, 0.12)' : '#fff',
                                  boxShadow: 'none',
                              }
                            : {}),
                    }}
                />
            ) : null}
            {items.map((item, optionIndex) => {
                const selected = optionIndex === active;
                return (
                    <button
                        key={item.value}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        disabled={disabled}
                        data-quality-pill-active={selected ? 'true' : undefined}
                        className={`relative z-10 flex min-w-0 flex-1 items-center justify-center rounded-[inherit] font-medium leading-none transition-colors duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 ${
                            gen
                                ? `${compact ? 'h-8 px-1 text-[11px]' : 'h-9 px-2 text-[12px]'} ${
                                      selected
                                          ? isDark
                                              ? 'text-white'
                                              : 'text-zinc-900'
                                          : isDark
                                            ? 'text-zinc-400 hover:text-zinc-200'
                                            : 'text-zinc-500 hover:text-zinc-800'
                                  }`
                                : `h-7 px-1 text-[11px] ${
                                      selected
                                          ? 'text-zinc-900'
                                          : isDark
                                            ? 'text-white/50 hover:text-white/80'
                                            : 'text-zinc-500 hover:text-zinc-700'
                                  }`
                        }`}
                        onClick={(event) => {
                            event.stopPropagation();
                            if (!disabled) onChange(item.value);
                        }}
                        onMouseDown={(event) => event.stopPropagation()}
                        title={tUi(item.label)}
                    >
                        <span className="min-w-0 truncate">{tUi(item.label)}</span>
                    </button>
                );
            })}
        </div>
    );
}

/** 视频 / 绘画参数弹层：滑动分段，沿用原 pills 配色 */
export function GenSlidingSegmentedRow({
    isDark,
    options,
    selected,
    onSelect,
    ariaLabel,
    className,
    wheel = false,
}: {
    isDark: boolean;
    options: Array<{ value: string; label: string }>;
    selected?: string;
    onSelect: (value: string) => void;
    ariaLabel?: string;
    className?: string;
    wheel?: boolean;
}) {
    if (options.length === 0) return null;
    const value = selected && options.some((option) => option.value === selected) ? selected : options[0].value;
    return (
        <SlidingSegmentedRow
            isDark={isDark}
            tone="gen"
            size="md"
            options={options}
            value={value}
            ariaLabel={ariaLabel}
            className={className}
            wheel={wheel}
            onChange={onSelect}
        />
    );
}
