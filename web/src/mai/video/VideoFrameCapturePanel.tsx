import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, Pause, Play, X } from "lucide-react";
import { extractFrameFromVideo, extractFrameBlobFromVideo } from "./extractFrames";
import { tUi } from "../i18n/uiLanguage";
import { VideoDock, useVideoJob, type VideoPanelProps } from "./VideoDock";
import "./VideoFrameCapturePanel.css";
type Capture = { id: number; time: number; blob: Blob; url: string };
const clock = (seconds: number) => {
    const value = Math.max(0, Math.floor(seconds || 0));
    return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
};

export function VideoFrameCapturePanel(props: VideoPanelProps) {
    const { node, videoUrl, close: onClose } = props;
    const { abortRef } = useVideoJob();
    const anchorRef = useRef<HTMLDivElement>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const sourceRef = useRef("");
    const active = useRef(false);
    const busyRef = useRef(false);
    const capturesRef = useRef<Capture[]>([]);
    const nextId = useRef(0);
    const [captures, setCaptures] = useState<Capture[]>([]);
    const [strip, setStrip] = useState<string[]>([]);
    const [time, setTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [ready, setReady] = useState(false);
    const [busy, setBusy] = useState<"capture" | "save" | null>(null);
    const [error, setError] = useState("");
    const [preview, setPreview] = useState<Capture | null>(null);

    useEffect(() => {
        active.current = true;
        let disposed = false;
        let frame = 0;
        let detach = () => {};
        const timeout = window.setTimeout(() => {
            if (!videoRef.current || !Number.isFinite(videoRef.current.duration) || videoRef.current.duration <= 0) {
                setError(tUi("视频加载失败，请关闭后重试"));
            }
        }, 15000);
        const attach = () => {
            if (disposed) return;
            const video = anchorRef.current?.querySelector("video");
            if (!video) {
                frame = requestAnimationFrame(attach);
                return;
            }
            videoRef.current = video;
            video.pause();
            const sync = () => {
                setTime(Number.isFinite(video.currentTime) ? video.currentTime : 0);
                setDuration(Number.isFinite(video.duration) ? video.duration : 0);
                setPlaying(!video.paused && !video.ended);
            };
            const events = ["timeupdate", "loadedmetadata", "durationchange", "seeked", "play", "pause", "ended"];
            const failed = () => setError(tUi("源视频已不可用"));
            video.addEventListener("error", failed);
            events.forEach((event) => video.addEventListener(event, sync));
            sync();
            detach = () => {
                video.pause();
                events.forEach((event) => video.removeEventListener(event, sync));
                video.removeEventListener("error", failed);
            };
        };
        attach();
        sourceRef.current = videoUrl;
        setReady(true);
        return () => {
            disposed = true;
            active.current = false;
            cancelAnimationFrame(frame);
            window.clearTimeout(timeout);
            detach();
            capturesRef.current.forEach((capture) => URL.revokeObjectURL(capture.url));
        };
    }, [videoUrl]);

    useEffect(() => {
        if (!ready || duration <= 0) return;
        let cancelled = false;
        setStrip([]);
        // 胶片只生成 8 张小图，逐张解码，避免长视频一次挂载大量解码器。
        void (async () => {
            for (let i = 0; i < 8 && !cancelled; i += 1) {
                try {
                    const url = await extractFrameFromVideo(sourceRef.current, (i / 8) * duration, { preserveOriginal: false, maxSide: 160, quality: 0.65 });
                    if (!cancelled) setStrip((previous) => [...previous, url]);
                } catch {
                    break;
                } // 胶片失败不影响播放与原尺寸截帧。
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [ready, duration]);

    const seek = (value: number) => {
        const video = videoRef.current;
        if (!video || busyRef.current) return;
        video.pause();
        video.currentTime = Math.max(0, Math.min(value, Math.max(0, duration - 0.001)));
        setTime(video.currentTime);
    };

    const capture = async () => {
        const video = videoRef.current;
        if (!ready || !video || duration <= 0 || busyRef.current) return;
        busyRef.current = true;
        setBusy("capture");
        setError("");
        video.pause();
        const capturedTime = video.currentTime;
        try {
            const blob = await extractFrameBlobFromVideo(sourceRef.current, capturedTime, { preserveOriginal: true, quality: 0.95 });
            if (!active.current) return;
            const item = { id: nextId.current++, time: capturedTime, blob, url: URL.createObjectURL(blob) };
            capturesRef.current = [...capturesRef.current, item];
            setCaptures(capturesRef.current);
        } catch (reason) {
            if (active.current) setError(reason instanceof Error ? reason.message : tUi("截取失败，请重试"));
        } finally {
            busyRef.current = false;
            if (active.current) setBusy(null);
        }
    };

    const remove = (item: Capture) => {
        if (busyRef.current) return;
        capturesRef.current = capturesRef.current.filter((capture) => capture.id !== item.id);
        setCaptures(capturesRef.current);
        setPreview(null);
        URL.revokeObjectURL(item.url);
    };

    const confirm = async () => {
        if (busyRef.current || !capturesRef.current.length) return;
        busyRef.current = true;
        setBusy("save");
        setError("");
        videoRef.current?.pause();
        try {
            const controller = new AbortController();
            abortRef.current = controller;
            await props.save(
                node,
                capturesRef.current.map((item, index) => ({
                    file: new File([item.blob], `frame-${index + 1}.jpg`, { type: item.blob.type }),
                    timeMs: Math.round(item.time * 1000),
                    kind: "image",
                    name: `截帧 ${index + 1} · ${item.time.toFixed(2)}s`,
                })),
                controller.signal,
            );
            if (active.current) onClose();
        } catch (reason) {
            if (active.current) setError(reason instanceof Error ? reason.message : tUi("保存截帧失败，请重试"));
        } finally {
            busyRef.current = false;
            if (active.current) setBusy(null);
        }
    };

    return (
        <VideoDock
            panel={props}
            busy={!!busy}
            overlay={
                <div ref={anchorRef} className="absolute inset-0 overflow-hidden rounded-2xl">
                    <video src={videoUrl} className="size-full object-contain" playsInline muted preload="auto" />
                </div>
            }
        >
            <div className="node-dropdown-menu video-frame-capture is-dark" data-video-frame-capture-panel="">
                <section
                    aria-label={tUi("自定义抽帧")}
                    onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === "Escape" && !busyRef.current) onClose();
                    }}
                >
                    <div className="vfc-track">
                        <div className="vfc-filmstrip" aria-hidden="true">
                            {Array.from({ length: 8 }, (_, index) => (
                                <div key={index}>{strip[index] && <img src={strip[index]} alt="" draggable={false} />}</div>
                            ))}
                        </div>
                        <span className="vfc-playhead" style={{ left: `${duration > 0 ? Math.min(100, (time / duration) * 100) : 0}%` }} />
                        <input
                            type="range"
                            aria-label={tUi("视频时间轴")}
                            aria-valuetext={`${time.toFixed(2)} / ${duration.toFixed(2)}`}
                            min={0}
                            max={duration || 1}
                            step={0.01}
                            value={time}
                            disabled={!ready || duration <= 0 || !!busy}
                            onChange={(event) => seek(Number(event.target.value))}
                        />
                    </div>
                    <div className="vfc-controls">
                        <div className="vfc-playback">
                            <button
                                type="button"
                                aria-label={playing ? tUi("暂停") : tUi("播放")}
                                disabled={!ready || duration <= 0 || !!busy}
                                onClick={() => {
                                    const video = videoRef.current;
                                    if (!video) return;
                                    if (!video.paused) video.pause();
                                    else void video.play().catch(() => setError(tUi("视频播放失败，请重试")));
                                }}
                            >
                                {playing ? <Pause size={14} /> : <Play size={14} />}
                            </button>
                            <output>
                                {clock(time)} / {clock(duration)}
                            </output>
                        </div>
                        <div className="vfc-selection">
                            {captures.length > 0 && (
                                <div
                                    className="vfc-rail"
                                    onWheel={(event) => {
                                        event.currentTarget.scrollLeft += event.deltaY;
                                    }}
                                >
                                    {captures.map((item, index) => (
                                        <div key={item.id} className="vfc-thumb" onMouseEnter={() => setPreview(item)} onMouseLeave={() => setPreview(null)}>
                                            <button type="button" aria-label={`${tUi("截帧")} ${index + 1}, ${item.time.toFixed(2)}s`} disabled={!!busy} onFocus={() => setPreview(item)} onBlur={() => setPreview(null)} onClick={() => seek(item.time)}>
                                                <img src={item.url} alt="" draggable={false} />
                                                <span>#{index + 1}</span>
                                            </button>
                                            <button type="button" className="vfc-remove" aria-label={`${tUi("删除截帧")} ${index + 1}`} disabled={!!busy} onClick={() => remove(item)}>
                                                <X size={10} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                            <button type="button" className={`vfc-capture ${captures.length ? "is-compact" : ""}`} aria-label={tUi("截取帧")} title={tUi("截取帧")} disabled={!ready || duration <= 0 || !!busy} onClick={() => void capture()}>
                                {busy === "capture" ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />}
                                <span>{tUi("截取帧")}</span>
                            </button>
                        </div>
                        <button type="button" className="vfc-confirm" disabled={!captures.length || !!busy} title={!captures.length ? tUi("请至少截取 1 帧") : undefined} onClick={() => void confirm()}>
                            {busy === "save" ? <Loader2 size={14} className="animate-spin" /> : tUi("确认")}
                        </button>
                        <button type="button" className="vfc-close" aria-label={tUi("取消抽帧")} disabled={!!busy} onClick={onClose}>
                            <X size={14} />
                        </button>
                    </div>
                    {error && (
                        <p className="vfc-error" role="alert">
                            {error}
                        </p>
                    )}
                    {preview && (
                        <div className="vfc-preview">
                            <img src={preview.url} alt={`${tUi("截帧预览")} ${preview.time.toFixed(2)}s`} />
                        </div>
                    )}
                </section>
            </div>
        </VideoDock>
    );
}
