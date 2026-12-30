import { withFFmpegLease } from "@/lib/canvas/canvas-ffmpeg-session";
import { loadModelBytes } from "../features/faceRetouch/modelCache";
import { beginDepthJob, endDepthJob, estimateDepthPixels, isDepthSessionReady } from "../features/videoDepth/depthWorkerClient";
import { fitDepthScale, type DepthPreset } from "./depthPresets";
import { outputFile, type Progress } from "./convertVideo";

const base = "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/";
const files = { webgpu: "model_fp16.onnx", wasm: "model_quantized.onnx" } as const;

async function cachedBackend() {
    for (const backend of ["webgpu", "wasm"] as const) {
        if (await globalThis.caches?.match(base + files[backend]).catch(() => undefined)) return backend;
    }
}

export async function hasDepthModel() {
    return isDepthSessionReady() || Boolean(await cachedBackend());
}

async function preferredBackend() {
    const gpu = (
        navigator as Navigator & {
            gpu?: { requestAdapter(): Promise<{ features: { has: (name: string) => boolean } } | null> };
        }
    ).gpu;
    const adapter = await gpu?.requestAdapter().catch(() => null);
    return adapter?.features.has("shader-f16") ? "webgpu" : "wasm";
}

async function videoDepthModel(signal: AbortSignal) {
    if (isDepthSessionReady()) return;
    // Reuse a local model before considering a download, including an image
    // depth session. Neither the source nor any of its frames leave this device.
    const backend = (await cachedBackend()) ?? (await preferredBackend());
    const load = async (choice: keyof typeof files) => {
        signal.throwIfAborted();
        const name = files[choice];
        const bytes = await loadModelBytes(name, base + name, signal);
        return { backend: choice, bytes };
    };
    try {
        return await load(backend);
    } catch (error) {
        if (backend !== "webgpu" || signal.aborted) throw error;
        return load("wasm");
    }
}

function seek(video: HTMLVideoElement, time: number, signal: AbortSignal) {
    signal.throwIfAborted();
    if (video.readyState >= 2 && !video.seeking && Math.abs(time - video.currentTime) < 0.0001) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
        const finish = () => {
            cleanup();
            resolve();
        };
        const fail = () => {
            cleanup();
            reject(signal.reason || new Error("源视频解码失败，请检查视频文件"));
        };
        const timeout = window.setTimeout(fail, 15000);
        function cleanup() {
            clearTimeout(timeout);
            video.removeEventListener("seeked", finish);
            video.removeEventListener("error", fail);
            signal.removeEventListener("abort", fail);
        }
        video.addEventListener("seeked", finish);
        video.addEventListener("error", fail);
        signal.addEventListener("abort", fail);
        video.currentTime = time;
    });
}

function newContext() {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("无法初始化视频处理画布");
    return ctx;
}

export async function convertDepth(video: HTMLVideoElement, preset: DepthPreset, invert: boolean, smooth: boolean, signal: AbortSignal, update: Progress, setBackend: (name: string) => void, preview: HTMLCanvasElement | null) {
    const { width, height } = fitDepthScale(video.videoWidth, video.videoHeight, preset);
    const fps = 24,
        count = Math.max(1, Math.round(video.duration * fps));
    const input = newContext(),
        output = newContext();
    input.canvas.width = video.videoWidth;
    input.canvas.height = video.videoHeight;
    update(2, "正在读取深度模型…");
    const model = await videoDepthModel(signal);
    signal.throwIfAborted();
    update(12, "正在初始化推理引擎…");
    const session = await beginDepthJob({ smooth, invert }, undefined, model);
    setBackend(session.backend);
    try {
        // Encode on a fixed time base. A slow inference frame must not slow the
        // resulting clip. Keep only compressed grayscale frames in the worker.
        return await withFFmpegLease(
            async ({ ffmpeg, filePrefix }) => {
                const result = filePrefix + "depth.mp4";
                const paths = [result];
                try {
                    for (let i = 0; i < count; i++) {
                        await seek(video, i / fps, signal);
                        signal.throwIfAborted();
                        input.drawImage(video, 0, 0);
                        const frame = await estimateDepthPixels(input.getImageData(0, 0, video.videoWidth, video.videoHeight));
                        signal.throwIfAborted();
                        output.canvas.width = frame.width;
                        output.canvas.height = frame.height;
                        output.putImageData(new ImageData(frame.rgba, frame.width, frame.height), 0, 0);
                        if (preview) {
                            preview.width = frame.width;
                            preview.height = frame.height;
                            preview.getContext("2d")?.drawImage(output.canvas, 0, 0);
                        }
                        const blob = await new Promise<Blob>((resolve, reject) => output.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("深度帧处理失败"))), "image/png"));
                        const framePath = `${filePrefix}${i}.png`;
                        paths.push(framePath);
                        await ffmpeg.writeFile(framePath, new Uint8Array(await blob.arrayBuffer()));
                        update(18 + Math.round((70 * (i + 1)) / count), `深度推理 ${i + 1}/${count} 帧`);
                    }
                    update(89, "正在生成深度视频…");
                    const status = await ffmpeg.exec([
                        "-y",
                        "-framerate",
                        String(fps),
                        "-i",
                        filePrefix + "%d.png",
                        "-vf",
                        `scale=${width}:${height}:flags=bicubic,setsar=1`,
                        "-c:v",
                        "libx264",
                        "-crf",
                        "14",
                        "-preset",
                        "veryfast",
                        "-pix_fmt",
                        "yuv420p",
                        "-movflags",
                        "+faststart",
                        result,
                    ]);
                    if (status !== 0) throw new Error("深度视频编码失败");
                    return await outputFile(ffmpeg, result, "video/mp4");
                } finally {
                    if (!signal.aborted) await Promise.all(paths.map((name) => ffmpeg.deleteFile(name).catch(() => undefined)));
                }
            },
            { signal },
        );
    } finally {
        await endDepthJob();
    }
}
