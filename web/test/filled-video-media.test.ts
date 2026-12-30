import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, test } from "bun:test";
import { planVideoEdit, type VideoEdit } from "../src/mai/video/videoFilters";

const mediaAvailable = ["ffmpeg", "ffprobe"].every((tool) => spawnSync(tool, ["-version"]).status === 0);

function run(cwd: string, tool: string, args: string[]) {
    const result = spawnSync(tool, ["-v", "error", ...args], { cwd, encoding: "utf8" });
    if (result.status !== 0) throw new Error(result.stderr || tool + " failed");
    return result.stdout;
}

type Track = { codec_type: string; codec_name: string; bit_rate: string; duration: string; nb_frames: string; width: number; height: number };
function onSample(assert: (edit: (spec: VideoEdit) => Track[], audio: (file: string) => string) => void) {
    const dir = mkdtempSync(join(tmpdir(), "catstv-video-tools-"));
    try {
        run(dir, "ffmpeg", ["-f", "lavfi", "-i", "testsrc2=s=216x384:r=24:d=3", "-f", "lavfi", "-i", "sine=sample_rate=44100:duration=3", "-c:v", "libx264", "-g", "48", "-pix_fmt", "yuv420p", "-c:a", "aac", "source.mp4"]);
        writeFileSync(join(dir, "neutral.cube"), "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n");
        const edit = (spec: VideoEdit) =>
            planVideoEdit(spec, "source.mp4", "neutral.cube", "aac").flatMap((plan) => {
                const output = spec.kind + "." + plan.extension;
                run(dir, "ffmpeg", ["-y", ...plan.args, output]);
                const info = run(dir, "ffprobe", ["-show_entries", "stream=codec_type,codec_name,bit_rate,duration,nb_frames,width,height", "-of", "json", output]);
                return JSON.parse(info).streams as Track[];
            });
        const audio = (file: string) => run(dir, "ffmpeg", ["-i", file, "-map", "0:a", "-c", "copy", "-f", "hash", "-hash", "sha256", "-"]);
        assert(edit, audio);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

describe.skipIf(!mediaAvailable)("有视频的节点 · 实际编码", () => {
    test("24 FPS 的非关键帧选区剪切、倒序与音视频分离保持帧数和音画同步", () => {
        onSample((edit) => {
            for (const kind of ["trim", "reverse", "audio"] as const) {
                const result = edit({ kind, start: 7 / 24, end: 44 / 24, mode: "分离音视频" });
                expect(result.map((t) => t.codec_type)).toEqual(["video", "audio"]);
                expect(Number(result[0].nb_frames)).toBe(37);
                expect(Math.abs(Number(result[1].duration) - 37 / 24)).toBeLessThan(0.002);
            }
        });
    });
    test("仅提取音频生成 192 kbps MP3，不写入视频流", () => {
        onSample((edit) => {
            const result = edit({ kind: "audio", start: 7 / 24, end: 44 / 24, mode: "仅提取音频" });
            expect(result).toHaveLength(1);
            expect(result[0].codec_name).toBe("mp3");
            expect(Number(result[0].bit_rate)).toBe(192000);
        });
    });
    test("镜像裁切和 LUT 处理不会重新编码原片 AAC 音轨", () => {
        onSample((edit, audio) => {
            const [square] = edit({ kind: "crop", mirror: true, plan: { cropX: 0, cropY: 56, cropW: 216, cropH: 216, outW: 216, outH: 216, stretch: false } });
            expect([square.width, square.height]).toEqual([216, 216]);
            const [graded] = edit({ kind: "lut", cube: "neutral.cube", vignette: 0 });
            expect([graded.width, graded.height]).toEqual([216, 384]);
            const original = audio("source.mp4");
            expect(audio("crop.mp4")).toBe(original);
            expect(audio("lut.mp4")).toBe(original);
        });
    });
});
