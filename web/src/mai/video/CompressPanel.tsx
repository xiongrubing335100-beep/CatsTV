import { probeFpsFromVideo } from "./frameRate";
import { AdjustRow, SlidingSegmentedRow } from "./VideoControls";
import { VideoDock, useVideoJob, type VideoPanelProps } from "./VideoDock";
import { convertVideo } from "./convertVideo";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { MediaAdjustPanelChrome } from "../components/UI/mediaAdjust/MediaAdjustPanelChrome";
import { DEFAULT_FPS_KEY, DEFAULT_PRESET, FPS_LABELS, HD_PRESET_LABELS, SD_PRESET_LABELS, deriveView, formatFps, fpsKeyByLabel, isFpsDisabled, isPresetDisabled, presetByLabel } from "./compressCore";
import { tUi, useUiLanguage } from "../i18n/uiLanguage";

export function CompressPanel(props: VideoPanelProps) {
    const { videoUrl, close: onClose } = props;
    const open = true;
    const { abortRef, showAppToast } = useVideoJob();
    useUiLanguage();
    const previewRef = useRef<HTMLVideoElement>(null);
    const probingRef = useRef(false);
    const [playing, setPlaying] = useState(false);
    const [running, setRunning] = useState(false);
    const [progress, setProgress] = useState(0);
    const [progressText, setProgressText] = useState("");
    const [presetKey, setPresetKey] = useState(DEFAULT_PRESET);
    const [fpsKey, setFpsKey] = useState(DEFAULT_FPS_KEY);
    const [source, setSource] = useState({ width: 0, height: 0 });
    const [sourceFps, setSourceFps] = useState(0);

    const view = useMemo(() => deriveView({ source, sourceFps, presetKey, fpsKey }), [source, sourceFps, presetKey, fpsKey]);

    useEffect(() => {
        if (!open) {
            abortRef.current?.abort();
            abortRef.current = null;
            setRunning(false);
            setPlaying(false);
            setProgress(0);
            setProgressText("");
            setPresetKey(DEFAULT_PRESET);
            setFpsKey(DEFAULT_FPS_KEY);
            setSource({ width: 0, height: 0 });
            setSourceFps(0);
        }
    }, [open]);

    useEffect(() => {
        if (!open) return;
        const video = previewRef.current;
        if (!video) return;
        video.pause();
        setPlaying(false);
    }, [open, videoUrl]);

    useEffect(() => {
        if (!view.presetDisabled) return;
        setPresetKey(DEFAULT_PRESET);
    }, [view.presetDisabled, presetKey]);

    useEffect(() => {
        const opt = { key: fpsKey, fps: fpsKey === "keep" ? undefined : Number(fpsKey), label: "" };
        if (isFpsDisabled(opt, sourceFps)) setFpsKey(DEFAULT_FPS_KEY);
    }, [fpsKey, sourceFps]);

    const togglePlay = () => {
        const video = previewRef.current;
        if (!video || running) return;
        if (video.paused) void video.play();
        else video.pause();
    };

    const startOrStop = async () => {
        if (running) {
            abortRef.current?.abort();
            return;
        }
        if (!view.plan) {
            showAppToast("error", "请选择有效的压缩分辨率");
            return;
        }
        previewRef.current?.pause();
        const controller = new AbortController();
        abortRef.current = controller;
        setRunning(true);
        setProgress(0);
        setProgressText("正在准备...");
        try {
            await convertVideo(props, { kind: "compress", width: view.plan.width, height: view.plan.height, fps: view.fps }, controller.signal, (percent, text) => {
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

    if (!open) return null;

    const hdLabel = HD_PRESET_LABELS.includes(view.preset?.label as (typeof HD_PRESET_LABELS)[number]) ? (view.preset?.label as string) : "";
    const sdLabel = SD_PRESET_LABELS.includes(view.preset?.label as (typeof SD_PRESET_LABELS)[number]) ? (view.preset?.label as string) : "";
    const fpsLabel = FPS_LABELS.find((label) => fpsKeyByLabel(label) === fpsKey) || "原帧率";

    return (
        <VideoDock
            panel={props}
            busy={running}
            overlay={
                <div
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
                            setSource({
                                width: video.videoWidth || 0,
                                height: video.videoHeight || 0,
                            });
                            void (async () => {
                                probingRef.current = true;
                                try {
                                    await video.play();
                                    const fps = await probeFpsFromVideo(video);
                                    video.pause();
                                    if (fps) setSourceFps(fps);
                                } catch {
                                    video.pause();
                                } finally {
                                    probingRef.current = false;
                                    setPlaying(false);
                                }
                            })();
                        }}
                        onPlay={() => {
                            if (!probingRef.current) setPlaying(true);
                        }}
                        onPause={() => {
                            if (!probingRef.current) setPlaying(false);
                        }}
                    />
                    {source.width > 0 ? (
                        <div className="pointer-events-none absolute left-3 top-3 z-10 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] tabular-nums text-white/90">
                            {source.width}×{source.height}
                            {sourceFps ? ` · ${formatFps(sourceFps)} fps` : ""}
                        </div>
                    ) : null}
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
                title={tUi("视频压缩")}
                testId="video-compress-panel"
                dataAttr="data-video-compress-panel"
                width={436}
                generatePlacement="footer"
                bodyClassName="px-4 pb-3"
                onClose={running ? undefined : onClose}
                onGenerate={() => void startOrStop()}
                generateTitle={running ? "停止压缩" : "确认压缩"}
                footer={
                    running ? (
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                            <div className="min-w-0 flex-1">
                                <div className="truncate text-[11px] text-white/45">{progressText || tUi("正在准备...")}</div>
                                <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
                                    <div className="h-full rounded-full bg-white/80 transition-[width] duration-300" style={{ width: `${progress}%` }} />
                                </div>
                            </div>
                            <span className="tabular-nums text-[11px] text-white/55">{progress}%</span>
                        </div>
                    ) : (
                        <div className="min-w-0">
                            <div className="truncate text-[11px] tabular-nums text-white/55">{view.plan ? `${view.plan.width}×${view.plan.height} · ${view.plan.percent}%` : tUi("正在解析视频…")}</div>
                            {view.chip ? <div className={`mt-0.5 truncate text-[10px] ${view.exceedsLimit ? "text-[#ffb4a8]" : "text-[#7be3a0]"}`}>{view.chip}</div> : null}
                        </div>
                    )
                }
            >
                <div className={`flex flex-col gap-2 ${running ? "pointer-events-none opacity-60" : ""}`}>
                    <AdjustRow label={tUi("目标分辨率")}>
                        <SlidingSegmentedRow
                            options={HD_PRESET_LABELS}
                            value={hdLabel}
                            disabled={running || !source.width}
                            disabledOf={(label) => {
                                const preset = presetByLabel(label);
                                return preset ? isPresetDisabled(preset, view.sourceMinSide) : true;
                            }}
                            onChange={(label) => {
                                const preset = presetByLabel(label);
                                if (preset) setPresetKey(preset.key);
                            }}
                        />
                    </AdjustRow>
                    <AdjustRow label={tUi("标清档")}>
                        <SlidingSegmentedRow
                            options={SD_PRESET_LABELS}
                            value={sdLabel}
                            disabled={running || !source.width}
                            disabledOf={(label) => {
                                const preset = presetByLabel(label);
                                return preset ? isPresetDisabled(preset, view.sourceMinSide) : true;
                            }}
                            onChange={(label) => {
                                const preset = presetByLabel(label);
                                if (preset) setPresetKey(preset.key);
                            }}
                        />
                    </AdjustRow>
                    <AdjustRow label={tUi("目标帧率")}>
                        <SlidingSegmentedRow
                            options={FPS_LABELS}
                            value={fpsLabel}
                            disabled={running}
                            disabledOf={(label) => {
                                const key = fpsKeyByLabel(label);
                                const opt = { key, fps: key === "keep" ? undefined : Number(key), label };
                                return isFpsDisabled(opt, sourceFps);
                            }}
                            onChange={(label) => setFpsKey(fpsKeyByLabel(label))}
                        />
                    </AdjustRow>
                </div>
            </MediaAdjustPanelChrome>
        </VideoDock>
    );
}
