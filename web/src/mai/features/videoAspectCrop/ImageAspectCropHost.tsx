import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, Link2, Unlink2 } from 'lucide-react';
import { App } from 'antd';
import { NodeToolDock, type DockTarget } from '../../NodeToolDock';
import type { CanvasNodeData } from '@/types/canvas';
import { MediaAdjustPanelChrome } from '../../components/UI/mediaAdjust/MediaAdjustPanelChrome';
import {
    COMMON_PRESET_LABELS,
    HANDLES,
    LANDSCAPE_PRESET_LABELS,
    PLATFORM_PRESET_GROUPS,
    PORTRAIT_PRESET_LABELS,
    RATIO_PRESETS,
    applyPlatformOption,
    computeImageCropPlan,
    containNormalized,
    fitCropBoxToRatio,
    optionToPreset,
    pixelSizeToNormalized,
    placeCropBoxAt,
    solveMove,
    solveResize,
    type AspectCropPreset,
    type CropHandle,
    type CropRect,
    type PlatformCropOption,
} from './cropGeometry';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


function SizeField({
    label,
    value,
    disabled,
    isDark = true,
    onCommit,
}: {
    label: string;
    value: number;
    disabled?: boolean;
    isDark?: boolean;
    onCommit: (next: number) => void;
}) {
    useUiLanguage();
    const [text, setText] = useState(String(value || ''));
    useEffect(() => {
        setText(value > 0 ? String(value) : '');
    }, [value]);
    const commit = () => {
        const next = Math.round(Number(text));
        if (!Number.isFinite(next) || next < 1) {
            setText(value > 0 ? String(value) : '');
            return;
        }
        onCommit(next);
    };
    return (
        <label className={`flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-xl px-3 ${
            isDark ? 'bg-black/40' : 'bg-zinc-100'
        }`}>
            <span className={`text-[11px] ${isDark ? 'text-white/35' : 'text-zinc-400'}`}>{label}</span>
            <input
                className={`w-full bg-transparent text-[18px] font-medium tabular-nums outline-none ${
                    isDark ? 'text-white' : 'text-zinc-900'
                }`}
                aria-label={label}
                value={text}
                inputMode="numeric"
                disabled={disabled}
                onChange={(event) => setText(event.target.value.replace(/[^\d]/g, ''))}
                onBlur={commit}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        event.currentTarget.blur();
                    }
                }}
            />
        </label>
    );
}

const PLATFORM_ONLY_GROUPS = PLATFORM_PRESET_GROUPS.filter((group) => group.name !== 'General');
const PLATFORM_LABEL_ROWS: readonly (readonly string[])[] = [
    ['Instagram', 'Facebook', 'TikTok'],
    ['YouTube', 'LinkedIn', 'Twitter'],
] as const;

function SlidingSegmentedRow({
    options,
    value,
    disabled,
    isDark = true,
    onChange,
}: {
    options: readonly string[];
    value: string;
    disabled?: boolean;
    isDark?: boolean;
    onChange: (next: string) => void;
}) {
    useUiLanguage();
    const trackRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<{
        pointerId: number;
        startX: number;
        origin: number;
        segW: number;
        moved: boolean;
    } | null>(null);
    const [slide, setSlide] = useState<number | null>(null);
    const index = options.indexOf(value);
    const hasValue = index >= 0;
    const pos = slide ?? Math.max(0, index);
    const active = hasValue || slide != null ? Math.round(Math.min(options.length - 1, Math.max(0, pos))) : -1;
    const dragging = slide != null;

    const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || event.pointerId !== drag.pointerId) return;
        const track = trackRef.current;
        const next = drag.moved
            ? Math.round(
                  Math.min(options.length - 1, Math.max(0, drag.origin + (event.clientX - drag.startX) / drag.segW)),
              )
            : Math.min(
                  options.length - 1,
                  Math.max(0, Math.floor((event.clientX - (track?.getBoundingClientRect().left ?? 0) - 3) / drag.segW)),
              );
        dragRef.current = null;
        setSlide(null);
        if (!disabled) onChange(options[next]);
        track?.addEventListener(
            'click',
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
            className={`relative flex min-w-0 flex-1 touch-none select-none items-center rounded-full p-[3px] ${
                isDark ? 'bg-black/40' : 'bg-zinc-200/90'
            } ${disabled ? 'pointer-events-none opacity-50' : dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
            onPointerDown={(event) => {
                if (disabled) return;
                const track = trackRef.current;
                if (!track) return;
                dragRef.current = {
                    pointerId: event.pointerId,
                    startX: event.clientX,
                    origin: Math.max(0, index),
                    segW: (track.clientWidth - 6) / options.length,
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
            onPointerCancel={endDrag}
        >
            {active >= 0 ? (
                <div
                    className={`pointer-events-none absolute bottom-[3px] left-[3px] top-[3px] rounded-full ${
                        isDark ? 'bg-white/90' : 'bg-white'
                    }`}
                    style={{
                        width: `calc((100% - 6px) / ${options.length})`,
                        transform: `translateX(${pos * 100}%)`,
                        transition: dragging ? 'none' : 'transform 320ms cubic-bezier(0.32, 0.72, 0, 1)',
                    }}
                />
            ) : null}
            {options.map((option, optionIndex) => (
                <button
                    key={option}
                    aria-pressed={optionIndex === active}
                    type="button"
                    className={`relative z-10 flex h-7 flex-1 items-center justify-center whitespace-nowrap rounded-full px-1 text-[11px] font-medium leading-none transition-colors duration-200 ${
                        optionIndex === active
                            ? 'text-zinc-900'
                            : isDark
                              ? 'text-white/50 hover:text-white/80'
                              : 'text-zinc-500 hover:text-zinc-800'
                    }`}
                    onClick={() => !disabled && onChange(option)}
                >
                    {option}
                </button>
            ))}
        </div>
    );
}

function AdjustRow({
    label,
    isDark = true,
    children,
}: {
    label: string;
    isDark?: boolean;
    children: React.ReactNode;
}) {
    useUiLanguage();
    return (
        <div className="flex items-center gap-3">
            <div className={`w-[4.25rem] shrink-0 text-[11px] ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>{label}</div>
            {children}
        </div>
    );
}

const HANDLE_CURSOR: Record<CropHandle, string> = {
    n: 'ns-resize',
    s: 'ns-resize',
    e: 'ew-resize',
    w: 'ew-resize',
    nw: 'nwse-resize',
    se: 'nwse-resize',
    ne: 'nesw-resize',
    sw: 'nesw-resize',
};

function handleStyle(handle: CropHandle): React.CSSProperties {
    const common: React.CSSProperties = {
        position: 'absolute',
        width: 12,
        height: 12,
        margin: -6,
        borderRadius: 999,
        background: '#fff',
        border: '2px solid rgba(0,0,0,0.55)',
        zIndex: 3,
        cursor: HANDLE_CURSOR[handle],
        touchAction: 'none',
    };
    if (handle.includes('n')) common.top = 0;
    if (handle.includes('s')) common.bottom = 0;
    if (handle.includes('w')) common.left = 0;
    if (handle.includes('e')) common.right = 0;
    if (handle === 'n' || handle === 's') common.left = '50%';
    if (handle === 'e' || handle === 'w') common.top = '50%';
    return common;
}

type ImageAspectProps = DockTarget & {
    image: HTMLImageElement;
    node: CanvasNodeData;
    onSave: (url:string) => Promise<void>;
    onClose: () => void;
    isDark: boolean;
};

export function ImageAspectCropHost({image, onSave, onClose, isDark, ...dock}: ImageAspectProps) {
    useUiLanguage();
    const {message} = App.useApp();
    const meta = { width:image.naturalWidth, height:image.naturalHeight };
    const stageRef = useRef<HTMLDivElement>(null);
    const abortRef = useRef<AbortController | null>(null);
    const startOrStopRef = useRef<() => void>(() => {});
    const dragRef = useRef<{
        mode: 'move' | 'resize';
        handle: string;
        startX: number;
        startY: number;
        initialRect: CropRect;
    } | null>(null);
    const [preset, setPreset] = useState<AspectCropPreset>(RATIO_PRESETS[0]);
    const [ratioLocked, setRatioLocked] = useState(false);
    const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
    const [platformGroup, setPlatformGroup] = useState<string | null>(null);
    const [mirror, setMirror] = useState(false);
    const [rect, setRect] = useState<CropRect>(() => fitCropBoxToRatio(RATIO_PRESETS[0], meta.width / meta.height));
    const [running, setRunning] = useState(false);
    const [progress, setProgress] = useState(0);
    const [progressText, setProgressText] = useState('');

    const videoRatio = meta.width && meta.height ? meta.width / meta.height : 16 / 9;
    const cropPixels = {
        width: meta.width ? Math.max(1, Math.round(rect.width * meta.width)) : 0,
        height: meta.height ? Math.max(1, Math.round(rect.height * meta.height)) : 0,
    };
    const lockedRatio = ratioLocked
        ? preset.ratio || (cropPixels.height ? cropPixels.width / cropPixels.height : null)
        : null;
    const quickCommon =
        !ratioLocked || preset.key === 'free'
            ? '自由'
            : preset.label === '1:1' || preset.label === '16:9'
              ? preset.label
              : '';
    const quickPortrait = preset.label === '9:16' || preset.label === '3:4' || preset.label === '2:3' ? preset.label : '';
    const quickLandscape = preset.label === '4:3' || preset.label === '21:9' ? preset.label : '';
    const activePlatform = PLATFORM_ONLY_GROUPS.find((group) => group.name === platformGroup);

    const plan = useMemo(() => computeImageCropPlan(rect, meta, mirror), [rect, meta.width, meta.height, mirror]);
    const stopDrag = useRef<() => void>(()=>{});
    useEffect(()=>()=>{stopDrag.current();abortRef.current?.abort()}, []);

    const applyOption = (option: PlatformCropOption) => {
        setSelectedOptionId(option.id);
        setRatioLocked(true);
        setPreset(optionToPreset(option));
        setPlatformGroup(option.group === 'General' ? null : option.group);
        setRect(applyPlatformOption(option, meta.width, meta.height));
    };

    const applyQuickLabel = (label: string) => {
        if (label === '自由') {
            setPlatformGroup(null);
            setSelectedOptionId(null);
            setRatioLocked(false);
            setPreset(RATIO_PRESETS[0]);
            setRect(fitCropBoxToRatio(RATIO_PRESETS[0], videoRatio));
            return;
        }
        if (label === '重置') {
            setRect(
                preset.ratio
                    ? containNormalized(preset.ratio, videoRatio)
                    : fitCropBoxToRatio(RATIO_PRESETS[0], videoRatio),
            );
            return;
        }
        const general = PLATFORM_PRESET_GROUPS[0].options.find((option) => option.label === label);
        if (general) {
            applyOption(general);
            return;
        }
        const wide = RATIO_PRESETS.find((item) => item.label === label);
        if (wide?.ratio) {
            setPlatformGroup(null);
            setSelectedOptionId(null);
            setRatioLocked(true);
            setPreset(wide);
            setRect(containNormalized(wide.ratio, videoRatio));
        }
    };

    const commitPixelSize = (nextW: number, nextH: number) => {
        if (!meta.width || !meta.height) return;
        let width = Math.max(1, nextW);
        let height = Math.max(1, nextH);
        const ratio = lockedRatio;
        if (ratio) height = Math.max(1, Math.round(width / ratio));
        const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        setRect(pixelSizeToNormalized(width, height, meta.width, meta.height, center));
        setSelectedOptionId(null);
        setPlatformGroup(null);
        setPreset({
            key: 'custom',
            label: '自定义',
            ratio: ratio || (height ? width / height : null),
            width: 0,
            height: 0,
        });
    };

    const toggleRatioLock = () => {
        if (ratioLocked) {
            setRatioLocked(false);
            setPreset({ ...preset, ratio: null });
            return;
        }
        const ratio = cropPixels.height ? cropPixels.width / cropPixels.height : 1;
        setRatioLocked(true);
        setPreset({
            key: preset.key === 'free' ? 'custom' : preset.key,
            label: preset.label === '自由' ? '自定义' : preset.label,
            ratio,
            width: preset.width,
            height: preset.height,
        });
    };

    const startDrag = (mode: 'move' | 'resize', handle: string, event: React.PointerEvent) => {
        if (running || event.button !== 0) return;
        stopDrag.current();
        event.preventDefault();
        event.stopPropagation();
        dragRef.current = {
            mode,
            handle,
            startX: event.clientX,
            startY: event.clientY,
            initialRect: { ...rect },
        };
        const locked = lockedRatio;
        const onMove = (moveEvent: PointerEvent) => {
            const drag = dragRef.current;
            const stage = stageRef.current;
            if (!drag || !stage) return;
            const box = stage.getBoundingClientRect();
            if (!box.width || !box.height) return;
            const dnX = (moveEvent.clientX - drag.startX) / box.width;
            const dnY = (moveEvent.clientY - drag.startY) / box.height;
            setRect(
                drag.mode === 'move'
                    ? solveMove(drag.initialRect, dnX, dnY)
                    : solveResize(drag.initialRect, drag.handle, dnX, dnY, locked, videoRatio),
            );
        };
        const onUp = () => {
            dragRef.current = null;
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        stopDrag.current = onUp;
    };

    const startOrStop = async () => {
        if (abortRef.current) {
            if (progress < 90) abortRef.current.abort();
            return;
        }
        const controller = new AbortController();
        abortRef.current = controller;
        setRunning(true);
        setProgress(48);
        setProgressText('正在裁剪图片...');
        try {
            const canvas = document.createElement('canvas');
            canvas.width = plan.outW;
            canvas.height = plan.outH;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('无法创建画布');
            if (mirror) ctx.setTransform(-1,0,0,1,plan.outW,0);
            ctx.drawImage(image, plan.cropX, plan.cropY, plan.cropW, plan.cropH, 0, 0, plan.outW, plan.outH);
            const blob = await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));
            if (controller.signal.aborted) return;
            if (!blob) throw new Error('裁剪导出失败');
            setProgress(94);
            setProgressText('正在保存...');
            const url=URL.createObjectURL(blob);
            try { await onSave(url); } finally { URL.revokeObjectURL(url); }
        } catch (err) {
            message.error(err instanceof Error ? err.message : '画幅裁切失败');
        } finally {
            abortRef.current = null;
            setRunning(false);
        }
    };

    startOrStopRef.current = () => {
        void startOrStop();
    };

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== 'Enter' || running) return;
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === 'BUTTON' || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
                return;
            }
            event.preventDefault();
            startOrStopRef.current();
        };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, [running]);

    const cropOverlay = (
        <>
            <div className={"mai-crop-caption absolute bottom-full flex items-center gap-1.5 px-1 pb-2 " +
                (isDark ? 'text-white' : 'text-zinc-900')}>
                <ImageIcon size={13} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{dock.node.title || '图片'}</span>
                <span className="shrink-0 text-[11px] tabular-nums opacity-80">{meta.width} × {meta.height}</span>
            </div>
            <div className="mai-crop-stage pointer-events-none absolute inset-0 z-40 overflow-hidden">
                <img draggable={false} alt="" src={image.src} className="absolute inset-0 size-full object-contain" style={{transform:mirror?'scaleX(-1)':undefined}}/>
                <div
                    ref={stageRef}
                    className={`absolute inset-0 overflow-hidden ${running ? 'pointer-events-none' : 'pointer-events-auto'}`}
                    onPointerDown={(event) => {
                        if (running || event.target !== event.currentTarget) return;
                        const box = event.currentTarget.getBoundingClientRect();
                        const next = placeCropBoxAt(
                            (event.clientX - box.left) / box.width,
                            (event.clientY - box.top) / box.height,
                            rect,
                        );
                        if (next) setRect(next);
                    }}
                >
                    <div
                        className="absolute"
                        data-mai-crop-box
                        style={{
                            left: `${rect.x * 100}%`,
                            top: `${rect.y * 100}%`,
                            width: `${rect.width * 100}%`,
                            height: `${rect.height * 100}%`,
                            border: '2px solid rgba(255,255,255,0.92)',
                            boxShadow: '0 0 0 9999px rgba(0,0,0,0.42)',
                            cursor: running ? 'default' : 'move',
                        }}
                        onPointerDown={(event) => startDrag('move', '', event)}
                    >
                        <div className="pointer-events-none absolute inset-0">
                            <div className="absolute bottom-0 top-0 w-px bg-white/35" style={{ left: '33.333%' }} />
                            <div className="absolute bottom-0 top-0 w-px bg-white/35" style={{ left: '66.666%' }} />
                            <div className="absolute left-0 right-0 h-px bg-white/35" style={{ top: '33.333%' }} />
                            <div className="absolute left-0 right-0 h-px bg-white/35" style={{ top: '66.666%' }} />
                            <div className="absolute bottom-0 top-0 w-px bg-white/55" style={{ left: '50%' }} />
                            <div className="absolute left-0 right-0 h-px bg-white/55" style={{ top: '50%' }} />
                            <div
                                className="absolute h-1.5 w-1.5 rounded-full bg-white/90"
                                style={{ left: '50%', top: '50%', margin: -3 }}
                            />
                        </div>
                        {(['n', 'e', 's', 'w'] as const).map((edge) => (
                            <div
                                key={edge}
                                className="absolute"
                                style={{
                                    zIndex: 2,
                                    cursor: HANDLE_CURSOR[edge],
                                    ...(edge === 'n' || edge === 's'
                                        ? { left: 12, right: 12, height: 14, [edge === 'n' ? 'top' : 'bottom']: -7 }
                                        : { top: 12, bottom: 12, width: 14, [edge === 'e' ? 'right' : 'left']: -7 }),
                                }}
                                onPointerDown={(event) => startDrag('resize', edge, event)}
                            />
                        ))}
                        {HANDLES.map((handle) => (
                            <div
                                key={handle}
                                data-crop-handle={handle}
                                style={handleStyle(handle)}
                                onPointerDown={(event) => startDrag('resize', handle, event)}
                            />
                        ))}
                    </div>
                </div>
            </div>
        </>
    );
    return (
        <NodeToolDock {...dock} replaceFrame title="画幅裁切" image={image} close={onClose} busy={running} overlay={cropOverlay}>
                <MediaAdjustPanelChrome
                    title={tUi("画幅裁切")}
                    testId="video-aspect-crop-panel"
                    dataAttr="data-image-aspect-crop-panel"
                    isDark={isDark}
                    width={436}
                    generatePlacement="footer"
                    bodyClassName="px-4 pb-3"
                    onClose={running ? undefined : onClose}
                    onGenerate={() => void startOrStop()}
                    generateTitle={running ? '停止裁剪' : '确认裁剪'}
                    footer={
                        running ? (
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                                <div className="min-w-0 flex-1">
                                    <div className={`truncate text-[11px] ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>
                                        {progressText || tUi("正在准备...")}
                                    </div>
                                    <div className={`mt-1 h-1 overflow-hidden rounded-full ${isDark ? 'bg-white/10' : 'bg-zinc-200'}`}>
                                        <div
                                            className={`h-full rounded-full transition-[width] duration-300 ${
                                                isDark ? 'bg-white/80' : 'bg-zinc-800'
                                            }`}
                                            style={{ width: `${progress}%` }}
                                        />
                                    </div>
                                </div>
                                <span className={`tabular-nums text-[11px] ${isDark ? 'text-white/55' : 'text-zinc-500'}`}>
                                    {progress}%
                                </span>
                            </div>
                        ) : (
                            <div className={`truncate text-center text-[11px] ${isDark ? 'text-white/30' : 'text-zinc-400'}`}>
                                {plan
                                    ? `${plan.cropW} × ${plan.cropH} → ${plan.outW} × ${plan.outH}`
                                    : tUi("拖拽画面框选区域，四角与四边可缩放")}
                            </div>
                        )
                    }
                >
                    <div className="flex flex-col gap-2">
                        <AdjustRow label={tUi("源图片")} isDark={isDark}>
                            <div className={`flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[11px] ${
                                isDark ? 'text-white/70' : 'text-zinc-600'
                            }`}>
                                <span className="tabular-nums">
                                    {meta.width ? `${meta.width} × ${meta.height}` : tUi("读取中…")}
                                </span>
                            </div>
                        </AdjustRow>
                        <div className="flex items-center gap-2">
                            <SizeField
                                label="W"
                                value={cropPixels.width}
                                disabled={running || !meta.width}
                                isDark={isDark}
                                onCommit={(width) => commitPixelSize(width, cropPixels.height)}
                            />
                            <button
                                type="button"
                                aria-label={ratioLocked ? tUi("解锁比例") : tUi("锁定比例")}
                                title={ratioLocked ? tUi("解锁比例") : tUi("锁定比例")}
                                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                                    isDark
                                        ? ratioLocked
                                            ? 'bg-white/15 text-white'
                                            : 'bg-black/40 text-white/40 hover:text-white/70'
                                        : ratioLocked
                                          ? 'bg-zinc-900 text-white'
                                          : 'bg-zinc-100 text-zinc-400 hover:text-zinc-700'
                                }`}
                                disabled={running}
                                onClick={toggleRatioLock}
                            >
                                {ratioLocked ? <Link2 size={15} /> : <Unlink2 size={15} />}
                            </button>
                            <SizeField
                                label="H"
                                value={cropPixels.height}
                                disabled={running || !meta.height}
                                isDark={isDark}
                                onCommit={(height) => {
                                    if (!meta.width || !meta.height) return;
                                    if (lockedRatio) {
                                        commitPixelSize(Math.max(1, Math.round(height * lockedRatio)), height);
                                        return;
                                    }
                                    commitPixelSize(cropPixels.width, height);
                                }}
                            />
                        </div>
                        <AdjustRow label={tUi("常用比例")} isDark={isDark}>
                            <SlidingSegmentedRow
                                options={COMMON_PRESET_LABELS}
                                value={quickCommon}
                                disabled={running}
                                isDark={isDark}
                                onChange={applyQuickLabel}
                            />
                        </AdjustRow>
                        <AdjustRow label={tUi("竖版")} isDark={isDark}>
                            <SlidingSegmentedRow
                                options={PORTRAIT_PRESET_LABELS}
                                value={quickPortrait}
                                disabled={running}
                                isDark={isDark}
                                onChange={applyQuickLabel}
                            />
                        </AdjustRow>
                        <AdjustRow label={tUi("横版")} isDark={isDark}>
                            <SlidingSegmentedRow
                                options={LANDSCAPE_PRESET_LABELS}
                                value={quickLandscape}
                                disabled={running}
                                isDark={isDark}
                                onChange={applyQuickLabel}
                            />
                        </AdjustRow>
                        <AdjustRow label={tUi("平台")} isDark={isDark}>
                            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                                {PLATFORM_LABEL_ROWS.map((row) => (
                                    <SlidingSegmentedRow
                                        key={row.join('-')}
                                        options={row}
                                        value={
                                            activePlatform && row.includes(activePlatform.label)
                                                ? activePlatform.label
                                                : ''
                                        }
                                        disabled={running || !meta.width}
                                        isDark={isDark}
                                        onChange={(label) => {
                                            const group = PLATFORM_ONLY_GROUPS.find((item) => item.label === label);
                                            const first = group?.options[0];
                                            if (first) applyOption(first);
                                        }}
                                    />
                                ))}
                            </div>
                        </AdjustRow>
                        {activePlatform && activePlatform.options.length > 1 ? (
                            <AdjustRow label={tUi("尺寸")} isDark={isDark}>
                                <SlidingSegmentedRow
                                    options={activePlatform.options.map((option) => option.label)}
                                    value={
                                        activePlatform.options.find((option) => option.id === selectedOptionId)?.label ||
                                        ''
                                    }
                                    disabled={running}
                                    isDark={isDark}
                                    onChange={(label) => {
                                        const next = activePlatform.options.find((option) => option.label === label);
                                        if (next) applyOption(next);
                                    }}
                                />
                            </AdjustRow>
                        ) : null}
                        <AdjustRow label={tUi("水平镜像")} isDark={isDark}>
                            <SlidingSegmentedRow
                                options={['关闭', '开启']}
                                value={mirror ? '开启' : '关闭'}
                                disabled={running}
                                isDark={isDark}
                                onChange={(label) => setMirror(label === '开启')}
                            />
                        </AdjustRow>
                    </div>
                </MediaAdjustPanelChrome>
        </NodeToolDock>
    );
}
