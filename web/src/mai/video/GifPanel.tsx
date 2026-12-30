import { AdjustRow, SlidingSegmentedRow } from "./VideoControls";
import { VideoDock, useVideoJob, type VideoPanelProps } from "./VideoDock";
import { convertVideo } from "./convertVideo";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MediaAdjustPanelChrome } from "../components/UI/mediaAdjust/MediaAdjustPanelChrome";
import {
    MOVE_DEADZONE_PX,
    dragDeltaToTime,
    durationOf,
    fitDuration,
    formatTimecode as formatTrimTimecode,
    isRangeValid,
    readDurationFromEl,
    setEnd,
    setStart,
    snapTime,
    thumbCanvasSize,
    thumbCount,
    thumbTimestamps,
    toPercent,
    type TrimRange,
    type TrimState,
} from "./trimCore";
import { DEFAULT_OUTPUT_WIDTH, DEFAULT_SELECT_SECONDS, MIN_DURATION, UI_FPS_OPTIONS, UI_WIDTH_OPTIONS, canConvert, findFormat, frameCount, outputHeight, previewHint, type GifFormatValue } from "./gifCore";
import { tUi, useUiLanguage } from "../i18n/uiLanguage";

const FORMAT_OPTIONS = ["GIF", "WebP"] as const;
const FPS_LABELS = ["8fps", "10fps", "15fps"] as const;
const QUALITY_OPTIONS = ["流畅", "标准", "高清"] as const;
const WIDTH_LABELS = ["320", "480", "720"] as const;
const KEEP_OPTIONS = ["5秒", "15秒", "全部"] as const;

type DragMode = "start" | "end" | "move" | "scrub";

function near(a: number, b: number, eps = 0.08) {
    return Math.abs(a - b) <= eps;
}

function keepLabelOf(range: TrimRange, total: number): string {
    const dur = durationOf(range);
    if (total > 0 && near(dur, total, 0.05)) return "全部";
    if (near(dur, 5)) return "5秒";
    if (near(dur, 15)) return "15秒";
    return "";
}

function fpsFromLabel(label: string): number {
    if (label === "8fps") return UI_FPS_OPTIONS[0];
    if (label === "15fps") return UI_FPS_OPTIONS[2];
    return UI_FPS_OPTIONS[1];
}

function fpsLabelOf(fps: number): (typeof FPS_LABELS)[number] {
    if (fps <= 8) return "8fps";
    if (fps >= 15) return "15fps";
    return "10fps";
}

function colorsFromLabel(label: string): number {
    if (label === "高清") return 256;
    if (label === "流畅") return 64;
    return 128;
}

function qualityLabelOf(colors: number): (typeof QUALITY_OPTIONS)[number] {
    if (colors >= 256) return "高清";
    if (colors <= 64) return "流畅";
    return "标准";
}

function widthFromLabel(label: string): number {
    const n = Number(label);
    return UI_WIDTH_OPTIONS.includes(n as (typeof UI_WIDTH_OPTIONS)[number]) ? n : DEFAULT_OUTPUT_WIDTH;
}

function widthLabelOf(width: number): (typeof WIDTH_LABELS)[number] {
    if (width <= 320) return "320";
    if (width >= 720) return "720";
    return "480";
}

export function GifPanel(props: VideoPanelProps) {
    const { videoUrl, close: onClose } = props;
    const open = true;
    const { abortRef, showAppToast } = useVideoJob();
    useUiLanguage();
    const overlayRef = useRef<HTMLDivElement>(null);
    const previewRef = useRef<HTMLVideoElement>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    const thumbJobRef = useRef(0);
    const playRafRef = useRef(0);
    const rangeRef = useRef<TrimRange>({ start: 0, end: 0 });
    const playheadRef = useRef(0);
    const dragRef = useRef<{
        mode: DragMode;
        startX: number;
        originStart: number;
        originEnd: number;
        activated: boolean;
    } | null>(null);
    const [meta, setMeta] = useState({ width: 0, height: 0, duration: 0 });
    const [range, setRange] = useState<TrimRange>({ start: 0, end: 0 });
    const [playhead, setPlayhead] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [thumbs, setThumbs] = useState<string[]>([]);
    const [trackWidth, setTrackWidth] = useState(0);
    const [hoverPct, setHoverPct] = useState<number | null>(null);
    const [dragMode, setDragMode] = useState<DragMode | "">("");
    const [running, setRunning] = useState(false);
    const [progress, setProgress] = useState(0);
    const [progressText, setProgressText] = useState("");
    const [format, setFormat] = useState<GifFormatValue>("gif");
    const [fps, setFps] = useState(10);
    const [colors, setColors] = useState(128);
    const [outWidth, setOutWidth] = useState(DEFAULT_OUTPUT_WIDTH);

    const total = meta.duration;
    const minDuration = Math.min(MIN_DURATION, total || MIN_DURATION);
    const maxDuration = total > 0 ? total : 60;
    const state = useMemo<TrimState>(() => ({ ...range, total, minDuration, maxDuration }), [range, total, minDuration, maxDuration]);
    const selected = durationOf(range);
    const valid = total > 0 && isRangeValid(selected, minDuration, maxDuration);
    const startPct = toPercent(range.start, total);
    const endPct = toPercent(range.end, total);
    const playPct = toPercent(playhead, total);
    const outH = outputHeight(outWidth, meta.width, meta.height);
    const frames = frameCount(range.start, range.end, fps);
    const formatMeta = findFormat(format);
    const ready = canConvert(total, meta.width, range.start, range.end, outWidth);

    rangeRef.current = range;
    playheadRef.current = playhead;

    const previewVideo = () => previewRef.current;

    const pausePreview = () => {
        const video = previewVideo();
        video?.pause();
        setPlaying(false);
        if (playRafRef.current) {
            cancelAnimationFrame(playRafRef.current);
            playRafRef.current = 0;
        }
    };

    const seekHost = (time: number) => {
        const video = previewVideo();
        const next = Math.max(0, Math.min(time, Math.max(0, (total || video?.duration || 0) - 0.001)));
        setPlayhead(next);
        if (video && Number.isFinite(next)) video.currentTime = next;
    };

    const applyRange = (next: TrimRange) => {
        setRange({
            start: Math.max(0, next.start),
            end: Math.max(next.start, next.end),
        });
    };

    useEffect(() => {
        if (!open) return;
        setRange({ start: 0, end: 0 });
        setPlayhead(0);
        setPlaying(false);
        setThumbs([]);
        setRunning(false);
        setProgress(0);
        setProgressText("");
        setMeta({ width: 0, height: 0, duration: 0 });
        setFormat("gif");
        setFps(10);
        setColors(128);
        setOutWidth(DEFAULT_OUTPUT_WIDTH);
    }, [open, videoUrl]);

    useEffect(() => {
        if (!open) return;
        const host = overlayRef.current?.parentElement;
        host?.querySelectorAll("video").forEach((el) => {
            if (el !== previewRef.current) el.pause();
        });
    }, [open]);

    useLayoutEffect(() => {
        const track = trackRef.current;
        if (!track) return;
        const update = () => setTrackWidth(track.getBoundingClientRect().width);
        update();
        const ro = new ResizeObserver(update);
        ro.observe(track);
        return () => ro.disconnect();
    }, [open]);

    useEffect(() => {
        if (!open || !videoUrl || !(total > 0) || !(trackWidth > 0) || !meta.width || !meta.height) return;
        const job = ++thumbJobRef.current;
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.preload = "auto";
        video.crossOrigin = videoUrl.startsWith("http") ? "anonymous" : null;
        video.src = videoUrl;
        let cancelled = false;
        const run = async () => {
            try {
                await new Promise<void>((resolve, reject) => {
                    const timer = window.setTimeout(() => reject(new Error("timeout")), 8000);
                    video.onloadedmetadata = () => {
                        window.clearTimeout(timer);
                        resolve();
                    };
                    video.onerror = () => {
                        window.clearTimeout(timer);
                        reject(new Error("load error"));
                    };
                });
                if (cancelled || job !== thumbJobRef.current) return;
                const count = thumbCount(trackWidth, meta.width / meta.height);
                const size = thumbCanvasSize(meta.width, meta.height);
                const canvas = document.createElement("canvas");
                canvas.width = size.width;
                canvas.height = size.height;
                const ctx = canvas.getContext("2d");
                if (!ctx) return;
                const times = thumbTimestamps(count, total);
                for (let i = 0; i < times.length; i++) {
                    if (cancelled || job !== thumbJobRef.current) return;
                    await new Promise<void>((resolve, reject) => {
                        const timer = window.setTimeout(() => reject(new Error("seek timeout")), 3000);
                        video.onseeked = () => {
                            window.clearTimeout(timer);
                            resolve();
                        };
                        video.onerror = () => {
                            window.clearTimeout(timer);
                            reject(new Error("seek error"));
                        };
                        video.currentTime = times[i];
                    });
                    if (cancelled || job !== thumbJobRef.current) return;
                    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                    const url = canvas.toDataURL("image/jpeg", 0.6);
                    setThumbs((prev) => (i === 0 ? [url] : [...prev, url]));
                }
            } catch {
                if (job === thumbJobRef.current) setThumbs([]);
            } finally {
                video.removeAttribute("src");
                video.load();
                video.remove();
            }
        };
        void run();
        return () => {
            cancelled = true;
            thumbJobRef.current += 1;
        };
    }, [open, videoUrl, total, trackWidth, meta.width, meta.height]);

    const stopPlayLoop = () => {
        if (playRafRef.current) {
            cancelAnimationFrame(playRafRef.current);
            playRafRef.current = 0;
        }
    };

    const startPlayLoop = () => {
        stopPlayLoop();
        const tick = () => {
            const video = previewVideo();
            if (!video || video.paused) {
                setPlaying(false);
                playRafRef.current = 0;
                return;
            }
            const time = video.currentTime;
            const current = rangeRef.current;
            setPlayhead(time);
            if (time >= current.end - 0.01) {
                video.currentTime = current.start;
                setPlayhead(current.start);
            }
            playRafRef.current = requestAnimationFrame(tick);
        };
        playRafRef.current = requestAnimationFrame(tick);
    };

    const togglePlay = () => {
        const video = previewVideo();
        if (!video || running) return;
        if (!video.paused) {
            pausePreview();
            return;
        }
        const current = rangeRef.current;
        const head = playheadRef.current;
        const duration = readDurationFromEl(video) || total;
        if (duration > 0 && (head < current.start || head >= current.end - 0.01)) {
            video.currentTime = current.start;
            setPlayhead(current.start);
        }
        video.muted = true;
        video.playsInline = true;
        void video
            .play()
            .then(() => {
                setPlaying(true);
                startPlayLoop();
            })
            .catch(() => {
                video.muted = true;
                void video
                    .play()
                    .then(() => {
                        setPlaying(true);
                        startPlayLoop();
                    })
                    .catch(() => {
                        setPlaying(false);
                    });
            });
    };

    useEffect(() => () => stopPlayLoop(), []);

    const beginDrag = (mode: DragMode, event: React.PointerEvent) => {
        if (running || event.button !== 0 || !(total > 0)) return;
        event.preventDefault();
        event.stopPropagation();
        dragRef.current = {
            mode,
            startX: event.clientX,
            originStart: range.start,
            originEnd: range.end,
            activated: mode !== "move",
        };
        setDragMode(mode);
        if (mode !== "move") pausePreview();
        const onMove = (moveEvent: PointerEvent) => {
            const drag = dragRef.current;
            const track = trackRef.current;
            if (!drag || !track) return;
            const box = track.getBoundingClientRect();
            if (drag.mode === "move" && !drag.activated) {
                if (Math.abs(moveEvent.clientX - drag.startX) < MOVE_DEADZONE_PX) return;
                drag.activated = true;
                pausePreview();
            }
            if (drag.mode === "scrub" || drag.mode === "start" || drag.mode === "end") {
                let time = ((moveEvent.clientX - box.left) / box.width) * total;
                if (drag.mode !== "scrub") {
                    time = snapTime(time, box.width, total, [playhead, 0, total], moveEvent.altKey);
                }
                if (drag.mode === "scrub") seekHost(time);
                else if (drag.mode === "start") applyRange(setStart(time, { ...state, start: drag.originStart, end: drag.originEnd }));
                else applyRange(setEnd(time, { ...state, start: drag.originStart, end: drag.originEnd }));
                return;
            }
            const span = drag.originEnd - drag.originStart;
            const delta = dragDeltaToTime(moveEvent.clientX - drag.startX, box.width, total);
            const start = Math.max(0, Math.min(drag.originStart + delta, total - span));
            applyRange({ start, end: start + span });
        };
        const onUp = (upEvent: PointerEvent) => {
            const drag = dragRef.current;
            const track = trackRef.current;
            if (drag?.mode === "move" && !drag.activated && track) {
                const box = track.getBoundingClientRect();
                seekHost(((drag.startX - box.left) / box.width) * total);
            }
            dragRef.current = null;
            setDragMode("");
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            void upEvent;
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
    };

    const applyKeep = (label: string) => {
        if (!(total > 0)) return;
        if (label === "全部") {
            applyRange({ start: 0, end: total });
            return;
        }
        applyRange(fitDuration(label === "5秒" ? 5 : 15, state));
    };

    const startOrStop = async () => {
        if (running) {
            abortRef.current?.abort();
            return;
        }
        if (!videoUrl || !ready || !valid) {
            showAppToast("error", "请先框出有效区间");
            return;
        }
        pausePreview();
        const controller = new AbortController();
        abortRef.current = controller;
        setRunning(true);
        setProgress(0);
        setProgressText("准备中…");
        try {
            await convertVideo(props, { kind: "gif", ...rangeRef.current, fps, width: outWidth, colors, format }, controller.signal, (percent, text) => {
                setProgress((prev) => Math.max(prev, percent));
                setProgressText(text);
            });
            showAppToast("success", props.action + "完成，已添加到画布");
            onClose();
        } catch (err) {
            if (!controller.signal.aborted) showAppToast("error", err instanceof Error ? err.message : props.action + "失败");
        } finally {
            abortRef.current = null;
            setRunning(false);
        }
    };

    useEffect(() => {
        if (!open) return;
        const onKey = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
                if (event.key === "Escape") target.blur();
                return;
            }
            if (event.metaKey || event.ctrlKey || event.altKey) return;
            if (event.code === "Space") {
                event.preventDefault();
                event.stopPropagation();
                togglePlay();
                return;
            }
            if (event.code === "Escape" && !running) {
                event.preventDefault();
                event.stopPropagation();
                onClose();
                return;
            }
            if (event.code === "Enter" && !event.isComposing && ready && !running) {
                event.preventDefault();
                event.stopPropagation();
                void startOrStop();
            }
        };
        document.addEventListener("keydown", onKey, true);
        return () => document.removeEventListener("keydown", onKey, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, ready, running]);

    if (!open) return null;

    const hoverTime = hoverPct == null || !(total > 0) ? "" : formatTrimTimecode((hoverPct / 100) * total);
    const dragTime = dragMode === "start" ? formatTrimTimecode(range.start) : dragMode === "end" ? formatTrimTimecode(range.end) : "";

    return (
        <VideoDock
            panel={props}
            busy={running}
            overlay={
                <div
                    ref={overlayRef}
                    className="nodrag nowheel pointer-events-auto absolute inset-0 z-40 overflow-hidden rounded-2xl"
                    onPointerDown={(event) => event.stopPropagation()}
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                        event.stopPropagation();
                        if (!running) togglePlay();
                    }}
                >
                    <video
                        ref={previewRef}
                        src={videoUrl}
                        muted
                        playsInline
                        preload="auto"
                        crossOrigin={videoUrl.startsWith("http") ? "anonymous" : undefined}
                        className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                        onLoadedMetadata={(event) => {
                            const video = event.currentTarget;
                            const duration = readDurationFromEl(video);
                            setMeta({
                                width: video.videoWidth || 0,
                                height: video.videoHeight || 0,
                                duration,
                            });
                            setRange((prev) => (prev.end > 0.02 ? prev : { start: 0, end: Math.min(duration, DEFAULT_SELECT_SECONDS) }));
                        }}
                        onPlay={() => {
                            setPlaying(true);
                            startPlayLoop();
                        }}
                        onPause={() => {
                            setPlaying(false);
                            stopPlayLoop();
                        }}
                    />
                    <div className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] tabular-nums text-white/90">
                        <span>{formatTrimTimecode(playhead)}</span>
                        <span className="text-white/45">{formatMeta.short}</span>
                    </div>
                    {!playing && !running ? (
                        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/90 text-[#111] shadow-[0_8px_24px_rgba(0,0,0,0.35)]">
                                <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
                                    <path d="M8 5v14l11-7z" />
                                </svg>
                            </span>
                        </span>
                    ) : null}
                </div>
            }
        >
            <MediaAdjustPanelChrome
                title={tUi("动图导出")}
                testId="video-to-gif-panel"
                dataAttr="data-video-to-gif-panel"
                width={436}
                generatePlacement="footer"
                bodyClassName="px-4 pb-3"
                onClose={running ? undefined : onClose}
                onGenerate={() => void startOrStop()}
                generateTitle={running ? "停止转换" : `转换为 ${formatMeta.short}`}
                footer={
                    running ? (
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                            <div className="min-w-0 flex-1">
                                <div className="truncate text-[11px] text-white/45">{progressText || tUi("准备中…")}</div>
                                <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
                                    <div className="h-full rounded-full bg-white/80 transition-[width] duration-300" style={{ width: `${progress}%` }} />
                                </div>
                            </div>
                            <span className="tabular-nums text-[11px] text-white/55">{progress}%</span>
                        </div>
                    ) : (
                        <div className="truncate text-center text-[11px] tabular-nums text-white/30">{total > 0 ? previewHint(formatMeta, outWidth, outH || 0, frames, fps) : tUi("拖动入点 / 出点确定动图区间")}</div>
                    )
                }
            >
                <div className="flex flex-col gap-2">
                    <div className={`relative pt-1 ${running ? "pointer-events-none opacity-50" : ""}`}>
                        <div className="mb-1.5 flex items-center justify-between text-[10px] tabular-nums text-white/35">
                            <span>{formatTrimTimecode(range.start)}</span>
                            <span>{formatTrimTimecode(range.end)}</span>
                        </div>
                        <div
                            ref={trackRef}
                            className={`relative h-12 overflow-visible rounded-[10px] bg-black/35 ${dragMode ? "cursor-ew-resize" : "cursor-crosshair"}`}
                            onPointerDown={(event) => {
                                if ((event.target as HTMLElement).closest("[data-gif-handle], [data-gif-selection], [data-gif-playhead]")) {
                                    return;
                                }
                                beginDrag("scrub", event);
                            }}
                            onPointerMove={(event) => {
                                const box = trackRef.current?.getBoundingClientRect();
                                if (!box || dragMode) return;
                                setHoverPct(((event.clientX - box.left) / box.width) * 100);
                            }}
                            onPointerLeave={() => setHoverPct(null)}
                        >
                            <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[10px]">
                                <div className="flex h-full w-full">
                                    {thumbs.length ? (
                                        thumbs.map((src, index) => <img key={`${src}-${index}`} src={src} alt="" className="h-full min-w-0 flex-1 object-cover" />)
                                    ) : (
                                        <div className="h-full w-full bg-[repeating-linear-gradient(135deg,rgba(255,255,255,0.06)_0_12px,rgba(255,255,255,0.02)_12px_24px)]" />
                                    )}
                                </div>
                                <div className="absolute inset-y-0 left-0 bg-black/55" style={{ width: `${startPct}%` }} />
                                <div className="absolute inset-y-0 right-0 bg-black/55" style={{ width: `${100 - endPct}%` }} />
                            </div>
                            <div
                                data-gif-selection=""
                                className={`absolute inset-y-0 z-[2] ${dragMode === "move" ? "cursor-grabbing" : "cursor-grab"}`}
                                style={{
                                    left: `${startPct}%`,
                                    width: `${Math.max(0, endPct - startPct)}%`,
                                    boxShadow: valid ? "inset 0 2px #fff, inset 0 -2px #fff" : "inset 0 2px 0 rgba(248,113,113,0.85), inset 0 -2px 0 rgba(248,113,113,0.85)",
                                }}
                                onPointerDown={(event) => beginDrag("move", event)}
                            >
                                <div
                                    data-gif-handle="start"
                                    className="absolute bottom-0 top-0 z-10 flex w-3.5 -translate-x-1/2 items-center justify-center rounded-l-[7px] bg-white"
                                    style={{ left: 0 }}
                                    onPointerDown={(event) => beginDrag("start", event)}
                                >
                                    <span className="h-4 w-0.5 rounded-sm bg-black/35" />
                                </div>
                                <div data-gif-handle="end" className="absolute bottom-0 top-0 z-10 flex w-3.5 translate-x-1/2 items-center justify-center rounded-r-[7px] bg-white" style={{ right: 0 }} onPointerDown={(event) => beginDrag("end", event)}>
                                    <span className="h-4 w-0.5 rounded-sm bg-black/35" />
                                </div>
                            </div>
                            {hoverPct != null && !dragMode ? (
                                <div className="pointer-events-none absolute inset-y-0 z-[8] w-px bg-white/45" style={{ left: `${hoverPct}%` }}>
                                    <span className="absolute -top-5 left-1/2 -translate-x-1/2 rounded bg-black/85 px-1.5 py-0.5 text-[10px] tabular-nums text-white">{hoverTime}</span>
                                </div>
                            ) : null}
                            {dragTime ? (
                                <div className="pointer-events-none absolute -top-5 z-20 -translate-x-1/2 rounded bg-black/85 px-1.5 py-0.5 text-[10px] tabular-nums text-white" style={{ left: `${dragMode === "start" ? startPct : endPct}%` }}>
                                    {dragTime}
                                </div>
                            ) : null}
                            <div data-gif-playhead="" className="pointer-events-none absolute bottom-0 top-[-10px] z-20 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_4px_rgba(0,0,0,0.4)]" style={{ left: `${playPct}%` }}>
                                <div className="pointer-events-auto absolute -top-0.5 left-1/2 h-3 w-3 -translate-x-1/2 rounded-[3px] bg-white" style={{ cursor: "ew-resize" }} onPointerDown={(event) => beginDrag("scrub", event)} />
                            </div>
                        </div>
                    </div>
                    <AdjustRow label={tUi("格式")}>
                        <SlidingSegmentedRow options={FORMAT_OPTIONS} value={format === "webp" ? "WebP" : "GIF"} disabled={running} onChange={(label) => setFormat(label === "WebP" ? "webp" : "gif")} />
                    </AdjustRow>
                    <AdjustRow label={tUi("帧率")}>
                        <SlidingSegmentedRow options={FPS_LABELS} value={fpsLabelOf(fps)} disabled={running} onChange={(label) => setFps(fpsFromLabel(label))} />
                    </AdjustRow>
                    <AdjustRow label={tUi("画质")}>
                        <SlidingSegmentedRow options={QUALITY_OPTIONS} value={qualityLabelOf(colors)} disabled={running} onChange={(label) => setColors(colorsFromLabel(label))} />
                    </AdjustRow>
                    <AdjustRow label={tUi("宽度")}>
                        <SlidingSegmentedRow options={WIDTH_LABELS} value={widthLabelOf(outWidth)} disabled={running} onChange={(label) => setOutWidth(widthFromLabel(label))} />
                    </AdjustRow>
                    <AdjustRow label={tUi("选区")}>
                        <SlidingSegmentedRow options={KEEP_OPTIONS} value={keepLabelOf(range, total)} disabled={running || !(total > 0)} onChange={applyKeep} />
                    </AdjustRow>
                </div>
            </MediaAdjustPanelChrome>
        </VideoDock>
    );
}
