export type ExtractFrameOptions = {
    preserveOriginal?: boolean;
    maxSide?: number;
    quality?: number;
};
export function extractFrameFromVideo(videoUrl: string, timeSeconds: number, opts?: ExtractFrameOptions): Promise<string> {
    const preserveOriginal = opts?.preserveOriginal ?? true;
    const maxSide = opts?.maxSide ?? 1080; // preserveOriginal=false 时才会生效
    const quality = opts?.quality ?? 0.95;

    const attempt = (useCrossOrigin: boolean) =>
        new Promise<string>((resolve, reject) => {
            let settled = false;
            const video = document.createElement("video");
            video.muted = true;
            video.playsInline = true;
            if (useCrossOrigin && videoUrl.startsWith("http")) {
                video.crossOrigin = "anonymous";
            }
            video.preload = "auto";

            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                video.removeAttribute("src");
                video.load();
                video.remove();
                reject(new Error(`Extract frame timeout at ${timeSeconds}s`));
            }, 15000);

            const cleanup = () => {
                clearTimeout(timer);
                video.removeAttribute("src");
                try {
                    video.load();
                } catch {
                    /* ignore */
                }
                video.remove();
            };

            const doSeek = () => {
                const duration = Number.isFinite(video.duration) ? video.duration : 0;
                const hasDuration = duration > 0;
                const safeTime = hasDuration ? Math.max(0.001, Math.min(timeSeconds, duration - 0.001)) : Math.max(0.001, timeSeconds);
                // 确保 currentTime 发生变动以触发 onseeked
                if (Math.abs(video.currentTime - safeTime) < 0.0005) {
                    video.currentTime = Math.max(0, safeTime - 0.01);
                }
                video.currentTime = safeTime;
            };

            video.onloadedmetadata = doSeek;
            video.onloadeddata = () => {
                if (video.currentTime === 0 && timeSeconds > 0) doSeek();
            };

            video.onseeked = () => {
                if (settled) return;
                settled = true;
                try {
                    const canvas = document.createElement("canvas");
                    const srcW = video.videoWidth || 1;
                    const srcH = video.videoHeight || 1;

                    if (preserveOriginal) {
                        canvas.width = srcW;
                        canvas.height = srcH;
                    } else {
                        const srcMax = Math.max(srcW, srcH);
                        const scale = Math.min(1, maxSide / srcMax);
                        canvas.width = Math.max(1, Math.round(srcW * scale));
                        canvas.height = Math.max(1, Math.round(srcH * scale));
                    }
                    const ctx = canvas.getContext("2d");
                    if (!ctx) {
                        cleanup();
                        reject(new Error("Canvas context failed"));
                        return;
                    }
                    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                    const dataUrl = canvas.toDataURL("image/jpeg", quality);
                    canvas.width = 0;
                    canvas.height = 0;
                    cleanup();
                    resolve(dataUrl);
                } catch (err) {
                    cleanup();
                    reject(err);
                }
            };

            video.onerror = () => {
                if (settled) return;
                settled = true;
                const errMsg = video.error?.message || "Video element error";
                cleanup();
                reject(new Error(errMsg));
            };

            video.src = videoUrl;
        });

    return attempt(true).catch((err) => {
        // 如果跨域匿名请求失败，尝试不带 crossOrigin 重试
        if (videoUrl.startsWith("http")) {
            return attempt(false);
        }
        throw err;
    });
}

/** 抽帧为 JPEG Blob（避免 data URL 字符串长期占堆；用完可直接落盘） */
export function extractFrameBlobFromVideo(videoUrl: string, timeSeconds: number, opts?: ExtractFrameOptions): Promise<Blob> {
    const preserveOriginal = opts?.preserveOriginal ?? true;
    const maxSide = opts?.maxSide ?? 1080;
    const quality = opts?.quality ?? 0.92;
    return new Promise((resolve, reject) => {
        const video = document.createElement("video");
        let settled = false;
        let capturing = false;
        const cleanup = () => {
            clearTimeout(timer);
            video.onloadedmetadata = video.onloadeddata = video.onseeked = video.onerror = null;
            video.removeAttribute("src");
            video.load();
            video.remove();
        };
        const fail = (error: unknown) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(error);
        };
        const timer = setTimeout(() => fail(new Error("视频截帧超时，请重试")), 15000);
        video.muted = true;
        video.playsInline = true;
        video.crossOrigin = videoUrl.startsWith("http") ? "anonymous" : null;
        video.preload = "auto";
        video.onloadedmetadata = () => {
            const duration = Number.isFinite(video.duration) ? video.duration : 0;
            const hasDuration = duration > 0;
            const safeTime = hasDuration ? Math.max(0, Math.min(timeSeconds, duration - 0.001)) : Math.max(0, timeSeconds);
            video.currentTime = safeTime;
        };
        const capture = () => {
            if (settled || capturing || video.seeking || video.readyState < 2) return;
            capturing = true;
            const canvas = document.createElement("canvas");
            try {
                const srcW = video.videoWidth;
                const srcH = video.videoHeight;
                if (!srcW || !srcH) throw new Error("视频画面尚未加载");
                if (preserveOriginal) {
                    canvas.width = srcW;
                    canvas.height = srcH;
                } else {
                    const srcMax = Math.max(srcW, srcH);
                    const scale = Math.min(1, maxSide / srcMax);
                    canvas.width = Math.max(1, Math.round(srcW * scale));
                    canvas.height = Math.max(1, Math.round(srcH * scale));
                }
                const ctx = canvas.getContext("2d");
                if (!ctx) {
                    throw new Error("Canvas context failed");
                }
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                canvas.toBlob(
                    (blob) => {
                        canvas.width = 0;
                        canvas.height = 0;
                        if (settled) return;
                        if (!blob || !blob.size) {
                            fail(new Error("抽帧 Blob 为空"));
                            return;
                        }
                        settled = true;
                        cleanup();
                        resolve(blob);
                    },
                    "image/jpeg",
                    quality,
                );
            } catch (error) {
                canvas.width = 0;
                canvas.height = 0;
                fail(error);
            }
        };
        video.onseeked = capture;
        // 0 秒首帧可能没有 seeked；loadeddata 也可交付已解码的首帧。
        video.onloadeddata = () => {
            if (timeSeconds <= 0) capture();
        };
        video.onerror = () => {
            fail(new Error(video.error?.message || "Video element error"));
        };
        video.src = videoUrl;
    });
}
