import { useEffect, useState } from "react";
import { normalizeFps } from "./compressCore";

export async function probeFpsFromVideo(video: HTMLVideoElement): Promise<number> {
    const request = video.requestVideoFrameCallback?.bind(video);
    if (!request) return 0;
    return new Promise((resolve) => {
        const times: number[] = [];
        let settled = false;
        let handle = 0;
        const finish = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            if (handle) video.cancelVideoFrameCallback?.(handle);
            if (times.length < 3) {
                resolve(0);
                return;
            }
            const dts: number[] = [];
            for (let i = 1; i < times.length; i++) {
                const d = times[i] - times[i - 1];
                if (d > 0.001) dts.push(d);
            }
            if (!dts.length) {
                resolve(0);
                return;
            }
            dts.sort((a, b) => a - b);
            resolve(normalizeFps(1 / dts[Math.floor(dts.length / 2)]));
        };
        const onFrame: VideoFrameRequestCallback = (_now, meta) => {
            if (settled) return;
            times.push(meta.mediaTime);
            if (times.length >= 12 || times[times.length - 1] - times[0] > 0.5) {
                finish();
                return;
            }
            handle = request(onFrame);
        };
        handle = request(onFrame);
        const timer = window.setTimeout(finish, 1200);
    });
}

/** Sample the silent, separate metadata element, never the user's preview/playhead. */
export function useSourceFps(media: HTMLVideoElement, enabled = true) {
    const [fps, setFps] = useState(0);
    useEffect(() => {
        if (!enabled || !("requestVideoFrameCallback" in media)) return;
        let disposed = false;
        const start = async () => {
            try {
                if (!media.paused) return;
                // Slow playback also allows high-rate videos to present all frames.
                media.playbackRate = 0.5;
                await media.play();
                if (disposed) return;
                const value = await probeFpsFromVideo(media);
                if (!disposed && value > 0) setFps(value);
            } catch {
                // Keep the editor functional when the browser denies muted playback.
            } finally {
                if (!disposed) media.pause();
            }
        };
        void start();
        return () => {
            disposed = true;
            media.pause();
            media.playbackRate = 1;
        };
    }, [media, enabled]);
    return fps;
}
