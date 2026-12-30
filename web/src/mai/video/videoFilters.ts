import type { CropPlan } from "../features/videoAspectCrop/cropGeometry";
import { frameCount, type GifFormatValue } from "./gifCore";
import type { TrimRange } from "./trimCore";

export type AudioMode = "仅提取音频" | "仅去除声音" | "分离音视频";
export type VideoEdit =
    | ({ kind: "trim" | "reverse" | "audio"; mode: AudioMode } & TrimRange)
    | ({ kind: "gif"; fps: number; width: number; colors: number; format: GifFormatValue } & TrimRange)
    | { kind: "compress"; width: number; height: number; fps?: number | null }
    | { kind: "crop"; plan: CropPlan; mirror: boolean }
    | { kind: "lut"; cube: string; vignette: number };

export type RenderPlan = { args: string[]; extension: "gif" | "webp" | "mp4" | "wav" | "mp3"; silent?: boolean; fallback?: { args: string[]; extension: "wav" } };
const videoParams = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast"];
const audioParams = ["-c:a", "aac", "-b:a", "160k"];
export function planVideoEdit(edit: VideoEdit, input: string, lutFile: string, sourceAudioCodec = ""): RenderPlan[] {
    const seek: string[] = [];
    if ("start" in edit) {
        if (!Number.isFinite(edit.start) || edit.start < 0 || !Number.isFinite(edit.end) || edit.end <= edit.start) throw new Error("请选择有效的时间范围");
        seek.push("-ss", edit.start.toFixed(6), "-t", (Math.floor((edit.end - edit.start) * 1e6) / 1e6).toFixed(6));
    }
    const source = [...seek, "-i", input];
    // Frame-only edits must leave an existing AAC track bit-for-bit intact.
    // Range edits, reverse and compression need a separate audio pass.
    const audio = (edit.kind === "crop" || edit.kind === "lut") && sourceAudioCodec === "aac" ? ["-c:a", "copy"] : audioParams;
    const mp4 = (filters: string[], silent = false, audioFilter?: string): RenderPlan => ({
        extension: "mp4",
        silent,
        args: [
            ...source,
            "-map",
            "0:v:0",
            ...(!silent ? ["-map", "0:a:0?", ...audio] : ["-an"]),
            ...(audioFilter ? ["-af", audioFilter] : []),
            "-vf",
            [...filters, "setsar=1"].join(","),
            ...videoParams,
            "-crf",
            edit.kind === "compress" ? "26" : "17",
            "-movflags",
            "+faststart",
        ],
    });
    switch (edit.kind) {
        case "gif": {
            // Animated WebP/GIF support odd dimensions. Match the panel's stated
            // dimensions and frame count, including its maximum of 300 frames.
            const frames = frameCount(edit.start, edit.end, edit.fps);
            const filter = `fps=${edit.fps},trim=end_frame=${frames},scale=${edit.width}:-1:flags=lanczos`;
            if (edit.format === "webp") {
                return [{ extension: "webp", args: [...source, "-an", "-vf", filter, "-loop", "0", "-c:v", "libwebp_anim", "-q:v", String(edit.colors >= 256 ? 92 : edit.colors >= 128 ? 82 : 65)] }];
            }
            return [{ extension: "gif", args: [...source, "-an", "-filter_complex", `[0:v]${filter},split[a][b];[a]palettegen=max_colors=${edit.colors}[p];[b][p]paletteuse=dither=sierra2_4a`, "-loop", "0"] }];
        }
        case "crop": {
            const { cropX, cropY, cropW, cropH, outW, outH } = edit.plan;
            return [mp4([`crop=${cropW}:${cropH}:${cropX}:${cropY}`, ...(edit.mirror ? ["hflip"] : []), `scale=${outW}:${outH}:flags=lanczos`])];
        }
        case "compress":
            return [mp4([`scale=${edit.width}:${edit.height}:flags=lanczos`, ...(edit.fps ? [`fps=${edit.fps}`] : [])])];
        case "audio": {
            const plans: RenderPlan[] = [];
            if (edit.mode !== "仅提取音频") plans.push(mp4([], true));
            if (edit.mode !== "仅去除声音") {
                const track = [...source, "-map", "0:a:0", "-vn", "-c:a"];
                const wave = { extension: "wav" as const, args: [...track, "pcm_s16le"] };
                // Standalone extraction mirrors Atelier's MP3 preference. When
                // splitting a pair, export PCM to avoid padding the time range.
                plans.push(edit.mode === "仅提取音频" ? { extension: "mp3", args: [...track, "libmp3lame", "-b:a", "192k"], fallback: wave } : wave);
            }
            return plans;
        }
        case "reverse":
            // The first and last decoded audio packets can have different sizes.
            // Rebuild timestamps from sample counts after reversing packet order.
            return [mp4(["reverse", "setpts=PTS-STARTPTS"], false, "areverse,asetpts=N/SR/TB")];
        case "trim":
            return [mp4([])];
        case "lut":
            return [mp4([`lut3d=file=${lutFile}:interp=trilinear`, ...(edit.vignette ? [`vignette=angle=${(Math.abs(edit.vignette) * Math.PI) / 400}:mode=${edit.vignette > 0 ? "forward" : "backward"}`] : [])])];
    }
}
