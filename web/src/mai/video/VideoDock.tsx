import { useEffect, useRef, type ReactNode } from "react";
import { Video } from "lucide-react";
import { App } from "antd";
import { NodeToolDock, type DockTarget } from "../NodeToolDock";
import type { CanvasNodeData } from "@/types/canvas";
import type { CanvasUpscaleSettings } from "@/lib/canvas/canvas-upscale";
import type { SaveVideoResults, VideoEditor } from "./videoActions";

export type VideoToolProps = DockTarget & {
    node: CanvasNodeData;
    projectId: string;
    action: VideoEditor;
    close: () => void;
    nativeDepth: (node: CanvasNodeData) => void;
    upscale: (node: CanvasNodeData, settings: CanvasUpscaleSettings) => Promise<void>;
    save: SaveVideoResults;
    createImageDraft: (node:CanvasNodeData,prompt:string)=>Promise<void>;
    previousAnalysis?: import("../utils/shotBreakdown").ShotBreakdownResult;
    askAboutResult: ()=>void;
};
export type VideoPanelProps = VideoToolProps & { media: HTMLVideoElement; videoUrl: string };
export function useVideoJob() {
    const abortRef = useRef<AbortController | null>(null);
    const { message } = App.useApp();
    useEffect(
        () => () => {
            abortRef.current?.abort();
        },
        [],
    );
    return {
        abortRef,
        showAppToast: (type: "error" | "success" | "info" | "warning", text: string) => {
            if (abortRef.current?.signal.aborted && type === "success") return;
            void message[type](text);
        },
    };
}

export function VideoDock({ panel, children, overlay, busy, side, preview, toolbar }: { panel: VideoPanelProps; children: ReactNode; overlay?: ReactNode; busy?: boolean; side?: boolean; preview?: boolean; toolbar?: boolean }) {
    if(panel.action==="视频拆解" || panel.action==="逐帧拉片") return <>{children}</>;
    const { media, videoUrl, node, action, containerRef, viewportRef, changeViewport, close } = panel;
    return (
        <NodeToolDock
            node={node}
            image={media}
            replaceFrame
            title={action}
            close={close}
            busy={busy}
            containerRef={containerRef}
            viewportRef={viewportRef}
            changeViewport={changeViewport}
            side={side}
            toolbar={toolbar}
            overlay={
                <>
                    <div className="mai-crop-caption absolute bottom-full mb-2 flex items-center justify-between gap-3 text-[13px] font-medium text-white">
                        <span className="flex min-w-0 items-center gap-2">
                            <Video className="shrink-0" size={16} />
                            <span className="truncate">{node.title || "视频"}</span>
                        </span>
                        <span className="shrink-0 text-[12px] tabular-nums text-white/80">
                            {media.videoWidth} × {media.videoHeight}
                        </span>
                    </div>
                    <div className="mai-crop-stage pointer-events-auto relative bg-black">
                        {(preview || !overlay) && <video className="absolute inset-0 size-full rounded-2xl object-contain" src={videoUrl} controls={!overlay} muted playsInline preload="auto" />}
                        {overlay}
                    </div>
                </>
            }
        >
            {children}
        </NodeToolDock>
    );
}
