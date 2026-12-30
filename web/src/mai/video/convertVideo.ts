import { withFFmpegLease, type FFmpegInstance } from "@/lib/canvas/canvas-ffmpeg-session";
import { videoFrameFetchCredentials } from "@/lib/canvas/canvas-video-frame";
import type { VideoPanelProps } from "./VideoDock";
import type { VideoResult } from "./videoActions";
import { planVideoEdit, type VideoEdit } from "./videoFilters";
export type { AudioMode } from "./videoFilters";
export type Progress = (percent: number, text: string) => void;

export async function readVideo(url: string, signal: AbortSignal) {
    const response = await fetch(url, { signal, credentials: videoFrameFetchCredentials(url) });
    if (!response.ok) throw new Error(`无法读取源视频（${response.status}）`);
    const data = new Uint8Array(await response.arrayBuffer());
    if (!data.length) throw new Error("视频文件为空");
    return data;
}
export async function outputFile(ffmpeg: FFmpegInstance, path: string, type: string) {
    const data = await ffmpeg.readFile(path);
    if (typeof data === "string" || !data.length) throw new Error("未生成有效文件");
    return new File([data as Uint8Array<ArrayBuffer>], path, { type });
}

async function sourceAudioCodec(ffmpeg: FFmpegInstance, input: string, report: string, signal: AbortSignal) {
    try {
        await ffmpeg.ffprobe(["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name", "-of", "default=noprint_wrappers=1:nokey=1", "-o", report, input]);
        const output = await ffmpeg.readFile(report, "utf8");
        return typeof output === "string" ? output.trim() : "";
    } catch {
        signal.throwIfAborted();
        // Older media bundles lack ffprobe. They can still encode AAC directly.
        return "";
    }
}

const mime = { gif: "image/gif", webp: "image/webp", wav: "audio/wav", mp3: "audio/mpeg", mp4: "video/mp4" };
export async function convertVideo({ videoUrl, save, node, action }: VideoPanelProps, edit: VideoEdit, signal: AbortSignal, update: Progress) {
    update(1, "正在加载媒体工具…");
    const files = await withFFmpegLease(
        async ({ ffmpeg, filePrefix }) => {
            const input = filePrefix + "in.mp4";
            const cube = filePrefix + "grade.cube";
            const cleanup = [input];
            const results: VideoResult[] = [];
            try {
                update(4, "正在读取视频…");
                await ffmpeg.writeFile(input, await readVideo(videoUrl, signal));
                if (edit.kind === "lut") {
                    cleanup.push(cube);
                    await ffmpeg.writeFile(cube, new TextEncoder().encode(edit.cube));
                }
                let codec = "";
                if (edit.kind === "lut" || edit.kind === "crop") {
                    const report = filePrefix + "audio.txt";
                    cleanup.push(report);
                    codec = await sourceAudioCodec(ffmpeg, input, report, signal);
                }
                const plans = planVideoEdit(edit, input, cube, codec);
                const range = "start" in edit ? { start: edit.start, end: edit.end } : undefined;
                for (const [index, plan] of plans.entries()) {
                    signal.throwIfAborted();
                    const audio = plan.extension === "wav" || plan.extension === "mp3";
                    const name = audio ? "音轨" : plan.silent ? "无声视频" : plan.extension === "mp4" ? action : plan.extension.toUpperCase();
                    const progress = ({ progress, time }: { progress: number; time: number }) => {
                        const ratio = range ? time / 1_000_000 / (range.end - range.start) : progress;
                        if (Number.isFinite(ratio)) update(7 + Math.round((85 * (index + Math.max(0, Math.min(1, ratio)))) / plans.length), "正在处理" + name + "…");
                    };
                    ffmpeg.on("progress", progress);
                    try {
                        const attempts = plan.fallback ? [plan, plan.fallback] : [plan];
                        for (const { args, extension } of attempts) {
                            signal.throwIfAborted();
                            const output = `${filePrefix}out${index}.${extension}`;
                            cleanup.push(output);
                            const status = await ffmpeg.exec(["-y", ...args, output]);
                            if (status !== 0) {
                                if (extension === "mp3" && plan.fallback) continue;
                                throw new Error(audio ? "无法提取音频，请确认视频包含可解码的音轨" : `${action}失败，请检查源视频格式或缩短处理范围`);
                            }
                            results.push({ file: await outputFile(ffmpeg, output, mime[extension]), name, range, silent: plan.silent, kind: extension === "mp4" ? "video" : audio ? "audio" : "image" });
                            break;
                        }
                    } finally {
                        ffmpeg.off("progress", progress);
                    }
                }
                return results;
            } finally {
                await Promise.all(cleanup.map((path) => ffmpeg.deleteFile(path).catch(() => undefined)));
            }
        },
        { signal },
    );
    signal.throwIfAborted();
    update(95, "正在保存到画布…");
    await save(node, files, signal);
    update(100, "已完成");
}
