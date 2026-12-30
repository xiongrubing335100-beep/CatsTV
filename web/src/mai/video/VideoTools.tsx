import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { acquireCanvasVideoSource } from "@/services/canvas-video-source";
import { resolveVideoFramePresetTimeMs } from "@/lib/canvas/canvas-video-frame";
import type { VideoPanelProps, VideoToolProps } from "./VideoDock";
import { extractFrameBlobFromVideo } from "./extractFrames";
import { RangePanel } from "./RangePanel";
import { GifPanel } from "./GifPanel";
import { CompressPanel } from "./CompressPanel";
import { AspectPanel } from "./AspectPanel";
import { VideoFrameCapturePanel } from "./VideoFrameCapturePanel";
import "../image-tools.css";
import "./video-tools.css";

const ShotPanel = lazy(() => import("../components/nodes/ShotBreakdownNodeInline"));
const AnalyzePanel = lazy(() => import("./AnalyzePanel"));
const DepthPanel = lazy(() => import("./DepthPanel"));
const ColorPanel = lazy(() => import("./ColorPanel"));
const InterpolationPanel = lazy(() => import("./InterpolationPanel"));
const HdPanel = lazy(() => import("./HdPanel"));

function Pending({ text, error, close }: { text?: string; error?: string; close: () => void }) {
    useEffect(() => {
        const key = (event: KeyboardEvent) => {
            if (event.key === "Escape") close();
        };
        document.addEventListener("keydown", key);
        return () => document.removeEventListener("keydown", key);
    }, [close]);
    return (
        <div data-mai-ui="" role={error ? "alert" : "status"} className="fixed bottom-8 left-1/2 z-[10050] flex -translate-x-1/2 items-center gap-3 rounded-full bg-[#202022] px-4 py-2 text-xs text-white shadow-lg">
            {error || text || "正在打开视频…"}
            <button aria-label="关闭工具" onClick={close}>
                ✕
            </button>
        </div>
    );
}

function FirstAndLast({ media, node, videoUrl, save, close }: VideoPanelProps) {
    const [error, setError] = useState("");
    const actions = useRef({ save, close });
    actions.current = { save, close };
    useEffect(() => {
        const controller = new AbortController();
        void (async () => {
            const times = [0, resolveVideoFramePresetTimeMs("last", media.duration * 1000, 0)];
            const captures = [];
            for (const [index, timeMs] of times.entries()) {
                controller.signal.throwIfAborted();
                const blob = await extractFrameBlobFromVideo(videoUrl, timeMs / 1000);
                captures.push({ kind: "image" as const, file: new File([blob], `frame-${index}.jpg`, { type: blob.type }), timeMs, name: index ? "尾帧" : "首帧" });
            }
            controller.signal.throwIfAborted();
            await actions.current.save(node, captures, controller.signal);
            if (!controller.signal.aborted) actions.current.close();
        })().catch((reason) => {
            if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "提取首尾帧失败");
        });
        return () => controller.abort();
    }, [media, node, videoUrl]);
    return <Pending text="正在提取首尾帧…" error={error} close={close} />;
}

function Editor(props: VideoPanelProps) {
    switch (props.action) {
        case "逐帧拉片": return <ShotPanel {...props}/>;
        case "视频拆解": return <AnalyzePanel {...props}/>;
        case "自定义抽帧":
            return <VideoFrameCapturePanel {...props} />;
        case "提取首尾帧":
            return <FirstAndLast {...props} />;
        case "画幅裁切":
            return <AspectPanel {...props} />;
        case "时长裁切":
        case "时序倒置":
        case "音视频分离":
            return <RangePanel {...props} />;
        case "视频压缩":
            return <CompressPanel {...props} />;
        case "动图导出":
            return <GifPanel {...props} />;
        case "深度提取":
            return <DepthPanel {...props} />;
        case "LUT 调色":
            return <ColorPanel {...props} />;
        case "高清放大":
            return <HdPanel {...props} />;
        case "即梦 CLI 补帧":
            return <InterpolationPanel {...props} />;
    }
}

export default function VideoTools(props: VideoToolProps) {
    const { node, action, close } = props;
    const [media, setMedia] = useState<HTMLVideoElement>();
    const [error, setError] = useState("");
    useEffect(() => {
        const controller = new AbortController();
        const video = document.createElement("video");
        const player = document.querySelector<HTMLVideoElement>(`.node-element[data-node-id="${CSS.escape(node.id)}"] video`);
        if (action !== "视频拆解" && action !== "逐帧拉片") player?.pause();
        let release: (() => void) | undefined;
        video.muted = true;
        video.playsInline = true;
        video.preload = "metadata";
        video.onloadedmetadata = () => {
            if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || !video.duration) setError("无法读取视频尺寸或时长");
            else setMedia(video);
        };
        video.onerror = () => setError("无法解码视频，请检查源文件");
        void acquireCanvasVideoSource(node.metadata?.storageKey, node.metadata?.content, controller.signal)
            .then((source) => {
                if (controller.signal.aborted) return source.release();
                release = source.release;
                if (source.url.startsWith("http")) video.crossOrigin = "anonymous";
                video.src = source.url;
            })
            .catch((reason) => {
                if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "源视频不可用");
            });
        return () => {
            controller.abort();
            video.onerror = video.onloadedmetadata = null;
            video.removeAttribute("src");
            video.load();
            release?.();
        };
    }, [node.id,node.metadata?.storageKey,node.metadata?.content,action]);
    if(action === "逐帧拉片" || action === "视频拆解") return (
        <div data-mai-ui="" data-mai-video-tool={action} data-canvas-keyboard-scope data-canvas-no-zoom data-canvas-wheel-scroll
            className="size-full text-left leading-normal [&_button:enabled]:cursor-pointer"
            onWheel={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}
            onPointerDown={e=>{if((e.target as HTMLElement).closest("button,input,textarea,select,video,.nodrag"))e.stopPropagation()}}
            onMouseDown={e=>{if((e.target as HTMLElement).closest("button,input,textarea,select,video,.nodrag"))e.stopPropagation()}}
            onKeyDown={e=>e.stopPropagation()}>
            <Suspense fallback={null}>{media ? <Editor {...props} media={media} videoUrl={media.src}/> : <div className="p-3 text-xs">{error||"读取视频中…"}</div>}</Suspense>
        </div>);
    const pending = <Pending close={close} error={error} />;
    return createPortal(
        <div
            data-mai-video-tool={action}
            data-canvas-keyboard-scope
            data-canvas-no-zoom
            data-canvas-wheel-scroll
            onKeyDown={(e) => {
                if (e.key !== "Escape") e.stopPropagation();
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
        >
            <Suspense fallback={pending}>{media ? <Editor {...props} media={media} videoUrl={media.src} /> : pending}</Suspense>
        </div>,
        document.body,
    );
}
