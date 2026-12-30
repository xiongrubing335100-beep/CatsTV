export const MIN_DURATION = 0.1;
export const MAX_FRAMES = 300;
export const MIN_OUTPUT_WIDTH = 80;
export const MAX_OUTPUT_WIDTH = 1280;
export const OUTPUT_WIDTH_STEP = 10;
export const DEFAULT_SELECT_SECONDS = 5;
export const DEFAULT_OUTPUT_WIDTH = 480;
export const MIN_CONVERT_WIDTH = 80;

export type GifFormatValue = "gif" | "webp";

export type GifFormat = {
    value: GifFormatValue;
    label: string;
    short: string;
    ext: "gif" | "webp";
    mime: "image/gif" | "image/webp";
};

export const FORMATS: readonly GifFormat[] = [
    { value: "gif", label: "GIF（.gif）", short: "GIF", ext: "gif", mime: "image/gif" },
    { value: "webp", label: "WebP（.webp · 体积更小）", short: "WebP", ext: "webp", mime: "image/webp" },
];

export const FPS_OPTIONS = [
    { value: 8, label: "8 fps（小体积）" },
    { value: 10, label: "10 fps（推荐）" },
    { value: 12, label: "12 fps" },
    { value: 15, label: "15 fps（流畅）" },
    { value: 20, label: "20 fps（高）" },
] as const;

export const QUALITY_OPTIONS = [
    { value: 256, label: "高清（256色）" },
    { value: 128, label: "标准（128色）" },
    { value: 64, label: "流畅（64色）" },
] as const;

export const UI_FPS_OPTIONS = [8, 10, 15] as const;
export const UI_WIDTH_OPTIONS = [320, 480, 720] as const;

export function qualityForColors(colors: number): number {
    return colors >= 256 ? 0.92 : colors >= 128 ? 0.8 : 0.65;
}

export function clamp(v: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, v));
}

export function formatTimecode(seconds: number): string {
    if (Number.isNaN(seconds)) return "0:00.0";
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    const d = Math.floor((seconds % 1) * 10);
    return `${m}:${String(s).padStart(2, "0")}.${d}`;
}

export function frameCount(start: number, end: number, fps: number): number {
    const n = Math.floor((end - start) * fps);
    return Math.min(MAX_FRAMES, Math.max(1, n || 0));
}

export function outputHeight(outWidth: number, videoW: number, videoH: number): number {
    if (!videoH || !videoW) return 0;
    return Math.round((outWidth * videoH) / videoW);
}

export function outputWidth(widthInput: number): number {
    return Math.round(widthInput || 0);
}

export function canConvert(duration: number, width: number, start: number, end: number, outWidth: number): boolean {
    return duration > 0 && width > 0 && end > start && outWidth >= MIN_CONVERT_WIDTH;
}

export function frameDelayMs(fps: number): number {
    return Math.round(1000 / fps);
}

export function frameTimestamps(start: number, fps: number, count: number, srcDuration: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
        const t = start + i / fps;
        out.push(Math.min(t, (srcDuration || 0) - 0.001));
    }
    return out;
}

export function resultLabel(format: Pick<GifFormat, "short">, width: number, height: number, frames: number, fps: number, byteSize: number): string {
    const kb = byteSize / 1024;
    const size = kb > 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${kb.toFixed(0)} KB`;
    return `${format.short} · ${width}×${height} · ${frames} 帧 · ${fps}fps · ${size}`;
}

export function outputFileName(format: Pick<GifFormat, "ext">, now = Date.now()): string {
    return `动图_${now}.${format.ext}`;
}

export function waitCanPlayThrough(videoEl: HTMLVideoElement, timeoutMs = 5000): Promise<void> {
    return new Promise((resolve, reject) => {
        const finish = () => {
            window.clearTimeout(timer);
            videoEl.oncanplaythrough = null;
            videoEl.onerror = null;
            resolve();
        };
        const timer = window.setTimeout(finish, timeoutMs);
        videoEl.oncanplaythrough = finish;
        videoEl.onerror = () => {
            window.clearTimeout(timer);
            reject(new Error("视频加载失败"));
        };
        videoEl.addEventListener("canplaythrough", () => window.clearTimeout(timer), { once: true });
        videoEl.load();
    });
}

export function seekAndWaitFrame(videoEl: HTMLVideoElement, time: number, timeoutMs = 1500): Promise<void> {
    return new Promise((resolve) => {
        const doubleRaf = () => requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        const timer = window.setTimeout(doubleRaf, timeoutMs);
        videoEl.onseeked = () => {
            window.clearTimeout(timer);
            if (videoEl.readyState >= 2) {
                doubleRaf();
            } else {
                videoEl.addEventListener("canplay", doubleRaf, { once: true });
            }
        };
        videoEl.currentTime = time;
    });
}

export function canvasToWebpBytes(canvas: { toBlob: HTMLCanvasElement["toBlob"] }, quality: number): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
        canvas.toBlob(
            async (blob) => {
                if (!blob || blob.type !== "image/webp") {
                    reject(new Error("当前浏览器不支持 WebP 编码"));
                    return;
                }
                resolve(new Uint8Array(await blob.arrayBuffer()));
            },
            "image/webp",
            quality,
        );
    });
}

export function u16le(v: number): number[] {
    return [v & 0xff, (v >>> 8) & 0xff];
}

export function u24le(v: number): number[] {
    return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff];
}

export function u32le(v: number): number[] {
    return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
}

export function fourCC(s: string): number[] {
    return [s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3)];
}

export function concatBytes(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
    let total = 0;
    for (const chunk of chunks) total += chunk.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const chunk of chunks) {
        out.set(chunk, off);
        off += chunk.length;
    }
    return out;
}

export function riffChunk(id: string, payload: number[] | Uint8Array): number[] {
    const bytes = Array.from(payload);
    const n = [...fourCC(id), ...u32le(bytes.length), ...bytes];
    if (bytes.length & 1) n.push(0);
    return n;
}

export function parseWebpSegments(webpBytes: Uint8Array): {
    segments: Uint8Array[];
    total: number;
    hasAlpha: boolean;
} {
    let t = 12;
    const segments: Uint8Array[] = [];
    let total = 0;
    let hasAlpha = false;

    while (t + 8 <= webpBytes.length) {
        const id = String.fromCharCode(webpBytes[t], webpBytes[t + 1], webpBytes[t + 2], webpBytes[t + 3]);
        const size = webpBytes[t + 4] | (webpBytes[t + 5] << 8) | (webpBytes[t + 6] << 16) | (webpBytes[t + 7] << 24);
        const end = t + 8 + size + (size & 1);
        if (id === "ALPH" || id === "VP8 " || id === "VP8L") {
            const seg = webpBytes.subarray(t, Math.min(end, webpBytes.length));
            segments.push(seg);
            total += seg.length;
            if (id === "ALPH" || id === "VP8L") hasAlpha = true;
        }
        t = end;
    }
    return { segments, total, hasAlpha };
}

export function assembleAnimatedWebp(frames: Uint8Array[], width: number, height: number, delayMs: number, loopCount = 0): Uint8Array<ArrayBuffer> {
    const anmfChunks: Uint8Array[] = [];
    let hasAlphaAny = false;

    for (const frame of frames) {
        const { segments, total, hasAlpha } = parseWebpSegments(frame);
        if (hasAlpha) hasAlphaAny = true;
        const frameHeader = [...u24le(0), ...u24le(0), ...u24le(width - 1), ...u24le(height - 1), ...u24le(delayMs), 0];
        const payloadSize = frameHeader.length + total;
        anmfChunks.push(new Uint8Array([...fourCC("ANMF"), ...u32le(payloadSize), ...frameHeader]));
        for (const seg of segments) anmfChunks.push(seg);
        if (payloadSize & 1) anmfChunks.push(new Uint8Array([0]));
    }

    const vp8x = riffChunk("VP8X", [2 | (hasAlphaAny ? 16 : 0), 0, 0, 0, ...u24le(width - 1), ...u24le(height - 1)]);
    const anim = riffChunk("ANIM", [0, 0, 0, 0, ...u16le(loopCount)]);
    let fileSize = 4 + vp8x.length + anim.length;
    for (const chunk of anmfChunks) fileSize += chunk.length;
    const head = [...fourCC("RIFF"), ...u32le(fileSize), ...fourCC("WEBP"), ...vp8x, ...anim];
    return concatBytes([new Uint8Array(head), ...anmfChunks]);
}

export function findFormat(value: string): GifFormat {
    return FORMATS.find((item) => item.value === value) || FORMATS[0];
}

export function fpsLabel(value: number): string {
    return FPS_OPTIONS.find((item) => item.value === value)?.label || `${value} fps`;
}

export function qualityLabel(value: number): string {
    return QUALITY_OPTIONS.find((item) => item.value === value)?.label || `${value}色`;
}

export function estimateSize(frames: number, width: number, height: number, colors: number): number {
    const pixels = width * height;
    const perPixel = colors >= 256 ? 0.09 : colors >= 128 ? 0.07 : 0.05;
    return Math.round(pixels * perPixel * frames);
}

export function selectionDuration(start: number, end: number): number {
    return Math.max(0, end - start);
}

export function previewHint(format: Pick<GifFormat, "short">, width: number, height: number, frames: number, fps: number): string {
    const truncated = frames >= MAX_FRAMES ? "（已截断）" : "";
    return `${format.short} · ${width}×${height} · 约 ${frames} 帧 · ${fps}fps${truncated}`;
}
