import { listAtelierModels, readAtelierGeneration, submitAtelierGeneration, type AtelierReference } from "@/services/tool-generation/bridge";
import { modelOptionName, resolveModelChannel, useConfigStore } from "@/stores/use-config-store";
import { anyShotBreakdownDim, buildShotBreakdownSystemPrompt, DEFAULT_SHOT_BREAKDOWN_DIMS, fmtShotTimecode, parseShotBreakdownResult, type ShotBreakdownDims } from "./utils/shotBreakdown";

function catalog() {
    const config = useConfigStore.getState().config;
    return listAtelierModels("text")
        .flatMap((item) => {
            const refs = item.id.startsWith("tool-local:") ? undefined : resolveModelChannel(config, item.id).modelProfiles?.find((p) => p.model === modelOptionName(item.id))?.capabilityConfig?.text?.references;
            const video = Boolean(refs?.maxVideos);
            if (!video && item.supportsImageReference === false) return [];
            return [{ id: item.id, label: item.label, video, maxVideoBytes: refs?.maxVideoBytes, maxImages: item.maxImages ?? refs?.maxImages ?? 1, preferred: item.preferred }];
        })
        .sort((a, b) => Number(b.preferred) - Number(a.preferred));
}

export function models() {
    return catalog().map(({ id, label }) => ({ id, label }));
}

function waitMedia(video: HTMLVideoElement, event: "loadedmetadata" | "seeked", signal: AbortSignal) {
    signal.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
        const cleanup = () => {
            clearTimeout(timeout);
            signal.removeEventListener("abort", cancel);
            video.removeEventListener(event, ready);
            video.removeEventListener("error", fail);
        };
        const ready = () => {
            cleanup();
            resolve();
        };
        const cancel = () => {
            cleanup();
            reject(signal.reason);
        };
        const fail = () => {
            cleanup();
            reject(new Error("读取视频失败，请检查视频地址及编码。"));
        };
        const timeout = setTimeout(fail, 20000);
        signal.addEventListener("abort", cancel);
        video.addEventListener(event, ready);
        video.addEventListener("error", fail);
    });
}

// Contact sheets keep both the time labels and sequence intact for channels with a one-image limit.
async function frameSheets(video: HTMLVideoElement, limit: number, signal: AbortSignal, progress: (s: string) => void) {
    const capacity = Math.max(1, Math.min(10, limit));
    const total = Math.min(Math.max(6, Math.ceil(video.duration * 3)), capacity * 12);
    const count = Math.min(capacity, Math.ceil(total / 6));
    const perSheet = Math.ceil(total / count);
    const portrait = video.videoWidth < video.videoHeight;
    const columns = perSheet > 6 ? (portrait ? 4 : 3) : portrait ? 3 : 2;
    const scale = 480 / Math.max(video.videoWidth, video.videoHeight);
    const w = Math.max(155, Math.round(video.videoWidth * scale));
    const h = Math.round(video.videoHeight * scale) + 30;
    const canvas = document.createElement("canvas");
    canvas.width = columns * w;
    canvas.height = Math.ceil(perSheet / columns) * h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("当前环境无法读取视频画面");
    const images: AtelierReference[] = [];
    for (let i = 0; i < total; i++) {
        const index = i % perSheet;
        if (!index) {
            ctx.fillStyle = "#111";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        const at = ((i + 0.5) * video.duration) / total;
        const seek = waitMedia(video, "seeked", signal);
        video.currentTime = at;
        await seek;
        signal.throwIfAborted();
        const x = (index % columns) * w;
        const y = Math.floor(index / columns) * h;
        const width = Math.round(video.videoWidth * scale);
        ctx.drawImage(video, x + (w - width) / 2, y, width, h - 30);
        ctx.fillStyle = "#fff";
        ctx.font = "18px monospace";
        ctx.fillText(fmtShotTimecode(at), x + 5, y + h - 8);
        progress(`抽取时间码关键帧 ${i + 1}/${total}`);
        if (index + 1 === perSheet || i + 1 === total) {
            const file = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("抽帧失败"))), "image/jpeg", 0.89));
            images.push({ file, name: `frames-${images.length + 1}.jpg`, width: canvas.width, height: canvas.height });
        }
    }
    return images;
}

// Upload a file, never a signed loopback playback URL.
async function videoFile(url: string, signal: AbortSignal, limit: number) {
    const response = await fetch(url, { signal, credentials: "omit" });
    if (!response.ok) throw Error("无法读取视频内容");
    const tooLarge = "视频超过分析大小限制，请先裁剪时长或压缩。";
    if (Number(response.headers.get("content-length")) > limit) {
        await response.body?.cancel();
        throw Error(tooLarge);
    }
    const file = await response.blob();
    if (file.size > limit) throw Error(tooLarge);
    return file;
}

// Vision-only models cannot hear a movie. Report measured levels instead of hallucinated instruments.
async function measureAudio(url: string, duration: number, signal: AbortSignal) {
    if (duration > 300) return "";
    try {
        const blob = await videoFile(url, signal, 96 * 1024 * 1024);
        const audio = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await blob.arrayBuffer());
        const step = Math.max(0.25, audio.duration / 120);
        const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
        const levels: number[] = [];
        const size = Math.ceil(step * audio.sampleRate);
        for (let start = 0; start < audio.length; start += size) {
            const end = Math.min(audio.length, start + size);
            let power = 0;
            for (const samples of channels) for (let i = start; i < end; i++) power += samples[i] ** 2;
            levels.push(Math.round(10 * Math.log10(Math.max(1e-9, power / ((end - start) * channels.length)))));
        }
        return `每 ${(size / audio.sampleRate).toFixed(3)} 秒的平均响度 RMS (dBFS)：${levels.join(",")}。只能描述音量起伏、静音和瞬态，禁止猜测乐器、曲风、对白或音效来源。`;
    } catch {
        signal.throwIfAborted();
        return "";
    }
}

type AnalysisOptions = { dims?: ShotBreakdownDims; customInstruction?: string; videoName?: string; projectId?: string };

export async function analyze(videoUrl: string, model: string, mode: "shot" | "video", signal: AbortSignal, progress: (s: string) => void, options: AnalysisOptions = {}) {
    signal.throwIfAborted();
    const selected = catalog().find((item) => item.id === model);
    if (!selected) throw new Error("请选择已连接的看图或视频理解模型。");
    const dims = { ...(options.dims ?? DEFAULT_SHOT_BREAKDOWN_DIMS) };
    if (!anyShotBreakdownDim(dims)) throw new Error("请选择分析维度。");
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.crossOrigin = "anonymous";
    let images: AtelierReference[] | undefined;
    let videos: AtelierReference[] | undefined;
    let durationSec: number;
    let source: string;
    try {
        const ready = waitMedia(video, "loadedmetadata", signal);
        video.src = videoUrl;
        await ready;
        durationSec = video.duration;
        if (!Number.isFinite(durationSec) || durationSec <= 0 || !video.videoWidth || !video.videoHeight) throw Error("视频长度或尺寸无效。");
        if (selected.video) {
            source = "分析随附的原始视频。";
            const file = await videoFile(videoUrl, signal, selected.maxVideoBytes || 200 * 1024 * 1024);
            videos = [{ file, name: options.videoName || "reference.mp4", durationMs: Math.round(durationSec * 1000), width: video.videoWidth, height: video.videoHeight }];
        } else {
            const audio = dims.musicRef ? await measureAudio(videoUrl, durationSec, signal) : "";
            if (!audio) dims.musicRef = false;
            if (!anyShotBreakdownDim(dims)) throw new Error("无法提取音轨，请选择支持原生视频的模型或勾选分镜、动态。");
            images = await frameSheets(video, selected.maxImages, signal, progress);
            source = "图片为按时间顺序抽样的关键帧，逐张从左到右逐行读取下方时间码。忽略空白格，不把拼图布局、时间码写入描述。镜头边界结合相邻帧估算。" + (audio || "没有可用音轨，勿推断声音。");
        }
    } finally {
        video.removeAttribute("src");
        video.load();
    }
    signal.throwIfAborted();
    const instruction = [source, `原片时长 ${durationSec.toFixed(3)} 秒，镜头时间范围从 0 开始，不得超出片长。`, mode === "video" ? "按场景提取镜头，promptEn 描述适合 Midjourney 生成的代表静帧，promptZh 为即梦视频提示词。" : "", options.customInstruction]
        .filter(Boolean)
        .join("\n");
    const toolId = mode === "video" ? "video-analyze" : "shot-breakdown";
    const scope = { signal, toolId, report: progress, projectId: options.projectId };
    progress(`正在提交至 ${selected.label}`);
    const task = await submitAtelierGeneration({ toolId, mode: "text", model, prompt: buildShotBreakdownSystemPrompt(dims, instruction), images, videos }, scope);
    progress(`${selected.label} 正在分析镜头…`);
    const { text } = await readAtelierGeneration(task.id, scope);
    signal.throwIfAborted();
    const result = parseShotBreakdownResult(text || "", { videoName: options.videoName || "视频", durationSec, dims, model });
    if ((dims.storyboard && !result.storyboard.length) || (dims.cameraMoves && !result.cameraMoves.length) || (dims.musicRef && !dims.storyboard && !dims.cameraMoves && !result.musicRef)) {
        throw new Error("模型未返回所选维度的有效拉片结果。");
    }
    result.meta.durationSec = durationSec;
    for (const shot of [...result.storyboard, ...result.cameraMoves]) {
        const time = shot.shotTime;
        time.startSec = Math.max(0, time.startSec);
        time.endSec = Math.min(durationSec, time.endSec);
        if (!(time.startSec < time.endSec)) throw Error(`第 ${shot.shotNo} 镜时间码超出视频范围，请检查模型结果。`);
        time.tcStart = fmtShotTimecode(time.startSec);
        time.tcEnd = fmtShotTimecode(time.endSec);
        if ("keyframeAtSec" in shot) shot.keyframeAtSec = Math.max(time.startSec, Math.min(shot.keyframeAtSec, time.endSec - 0.001));
    }
    return result;
}
