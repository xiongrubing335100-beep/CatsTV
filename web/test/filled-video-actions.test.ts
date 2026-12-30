import { videoEditDraftGeometry } from "../src/mai/video/placeVideoDraft";
import { ensureMediaNodeMinimumSize } from "../src/lib/canvas/canvas-node-size";
import { describe, expect, test } from "bun:test";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";
import { hasEditableVideo, videoSourceIdentity } from "../src/mai/video/videoActions";
import { videoFrameTools, videoMenuTools } from "../src/components/canvas/filled-video-actions";
import { planVideoEdit } from "../src/mai/video/videoFilters";
import { frameCount, outputHeight } from "../src/mai/video/gifCore";
import { buildTopazVideoUpscaleInput, resolveTopazVideoApiPath } from "../src/mai/video/topazVideoUpscaleFal";
import { buildFluxVideoUpscaleInput, mapFluxVideoUpscaleFactor } from "../src/mai/video/fluxVideoUpscaleFal";
import { enhanceVideo, type RemoteTask, type Enhancement } from "../src/mai/video/videoEnhancement";
import type { ChannelTransport } from "../src/services/api/channel-transport";

const clip: CanvasNodeData = { id: "test", type: CanvasNodeType.Video, title: "视频", position: { x: 20, y: 70 }, width: 240, height: 160, metadata: { storageKey: "clip.mp4" } };

describe("已填充的视频节点", () => {
    test("仅对已有视频的普通节点启用，不将封面或引用当成视频", () => {
        expect(hasEditableVideo(clip)).toBe(true);
        expect(hasEditableVideo({ ...clip, metadata: { content: "https://example.org/clip.webm" } })).toBe(true);
        expect(hasEditableVideo({ ...clip, metadata: {} })).toBe(false);
        expect(hasEditableVideo({ ...clip, metadata: { storageKey: "  ", content: "  ", previewContent: "poster.png" } })).toBe(false);
        expect(hasEditableVideo({ ...clip, metadata: { content: "", storageKey: "" } })).toBe(false);
        expect(hasEditableVideo({ ...clip, metadata: { ...clip.metadata, workflowKind: "video_retake" } })).toBe(false);
        expect(hasEditableVideo({ ...clip, metadata: { ...clip.metadata, directorSceneId: "scene" } })).toBe(false);
        for (const type of [CanvasNodeType.Text, CanvasNodeType.Image, CanvasNodeType.Audio, CanvasNodeType.Sequence]) {
            expect(hasEditableVideo({ ...clip, type })).toBe(false);
        }
        expect(videoSourceIdentity({ ...clip, metadata: { storageKey: "new" } })).not.toBe(videoSourceIdentity(clip));
    });
    test("竖屏视频续写和局部修改按编辑卡片的最终尺寸避让，不移动原片和手排结果", () => {
        const original = { ...clip, width: 292.5, height: 520, position: { x: 0, y: 0 } };
        const blocker = { ...original, id: "existing", position: { x: 388.5, y: 0 }, metadata: { ...clip.metadata, manualPosition: true } };
        const existing = [original, blocker];
        const snapshot = structuredClone(existing);
        const draft = { ...original, id: "new", metadata: { status: "idle" as const, size: "adaptive" } };
        const placed = { ...draft, ...videoEditDraftGeometry(existing, original, draft) };
        expect(ensureMediaNodeMinimumSize(placed)).toEqual(placed);
        expect(placed.width).toBeGreaterThan(original.width);
        expect(placed.position.x >= blocker.position.x + blocker.width || placed.position.y >= blocker.height).toBe(true);
        expect(existing).toEqual(snapshot);
    });
    test("每个操作只派发一次，独立抽帧不会重复出现在更多菜单", () => {
        const calls: string[] = [];
        const menu = videoMenuTools((name) => calls.push(name));
        for (const item of menu) item.onClick();
        expect(calls).toEqual(["视频拆解", "逐帧拉片", "视频续写", "视频局部修改", "即梦 CLI 补帧", "深度提取", "画幅裁切", "时长裁切", "时序倒置", "音视频分离", "视频压缩", "动图导出", "LUT 调色", "字幕", "视频去字幕", "视频去水印", "隐私打码", "剪辑"]);
        expect(new Set(menu.map((x) => x.section)).size).toBe(6);
        const frames = videoFrameTools((name) => calls.push(name), []);
        frames.forEach((x) => x.onClick());
        expect(calls.slice(-2)).toEqual(["自定义抽帧", "提取首尾帧"]);
    });
    test("分离时可以选择音频、静音画面或者二者，越界和空选区拒绝编码", () => {
        const range = { start: 0, end: 37 / 24, kind: "audio" as const };
        for (const mode of ["分离音视频", "仅提取音频", "仅去除声音"] as const) {
            const result = planVideoEdit({ ...range, mode }, "clip", "");
            expect(result.map((x) => x.extension)).toEqual(mode === "分离音视频" ? ["mp4", "wav"] : mode === "仅提取音频" ? ["mp3"] : ["mp4"]);
            if (mode === "仅提取音频") {
                expect(result[0].args).toContain("192k");
                expect(result[0].fallback?.extension).toBe("wav");
            }
            expect(result.every((x) => (x.extension === "mp4" ? x.silent && x.args.includes("-an") : x.args.includes("-vn")))).toBe(true);
        }
        for (const end of [-1, 0, Number.NaN]) expect(() => planVideoEdit({ ...range, end, mode: "仅提取音频" }, "clip", "")).toThrow();
    });
    test("逆序同步视频和音频，动画输出遵守选区上限和奇数高度", () => {
        const [reverse] = planVideoEdit({ start: 0, end: 2, mode: "分离音视频", kind: "reverse" }, "clip", "");
        expect(reverse.args).toContain("areverse,asetpts=N/SR/TB");
        expect(reverse.args.join(" ")).toContain("reverse,setpts");
        expect(outputHeight(320, 720, 1280)).toBe(569);
        expect(frameCount(0, 1.58, 10)).toBe(15);
        for (const format of ["webp", "gif"] as const) {
            const [animation] = planVideoEdit({ kind: "gif", format, width: 320, fps: 15, colors: 128, start: 0, end: 30 }, "clip", "");
            expect(animation.args.join(" ")).toContain("trim=end_frame=300");
        }
    });
});

describe("视频 HD 服务适配", () => {
    const signal = new AbortController().signal;
    const origin = "https://gateway.example";
    const path = resolveTopazVideoApiPath("Proteus");
    const job: Enhancement = { title: "Proteus", provider: "topaz", path, modelId: "topaz-upscale-video", body: (videoUrl) => buildTopazVideoUpscaleInput({ videoUrl, upscaleFactor: 2, targetFps: 60, model: "Proteus" }) };
    const common = { origin, signal, task: job, read: async () => new Blob(["video"], { type: "video/mp4" }), progress: () => {} };
    test("FLUX 根据源长边换算、创意参数仅在开启时使用", () => {
        const factor = mapFluxVideoUpscaleFactor("4K", 1080, 1920);
        const body = buildFluxVideoUpscaleInput({ videoUrl: "source", upscaleFactor: factor, creativity: 1, prompt: "细节", safetyTolerance: 3 });
        expect(body).toMatchObject({ video_url: "source", creativity: 1, safety_tolerance: 3, prompt: "细节", upscale_factor: factor });
    });
    test("Topaz 已排队任务重开后只在原渠道查询，外部成片不携带密钥", async () => {
        let pending: RemoteTask | undefined;
        const record = (receipt?: RemoteTask) => {
            pending = receipt;
        };
        const sent: string[] = [];
        const client = {
            get: async (url: string) => {
                sent.push(url);
                return url.endsWith("/status") ? { status: "COMPLETED", response_url: "https://foreign.example/secret" } : { video: { url: "https://media.example/video.mp4" } };
            },
            getExternalBlob: async (url: string, headers: Record<string, string>) => {
                expect(headers).toEqual({});
                sent.push(url);
                return new Blob(["clip"], { type: "video/mp4" });
            },
            postForm: async () => ({ data: { url: "https://media.example/upload.mp4" } }),
            postJson: async (_url: string, body: Record<string, unknown>) => {
                expect(body).toMatchObject({ video_url: "https://media.example/upload.mp4", target_fps: 60, upscale_factor: 2 });
                return { status_url: "https://foreign.example/other", request_id: "abc" };
            },
        } as unknown as ChannelTransport;
        const controller = new AbortController();
        await expect(
            enhanceVideo({
                ...common,
                signal: controller.signal,
                client,
                record: (r) => {
                    record(r);
                    controller.abort();
                },
            }),
        ).rejects.toThrow();
        expect(pending?.id).toBe("abc");
        const result = await enhanceVideo({ ...common, pending, record, client });
        expect(result.size).toBe(4);
        expect(sent).toEqual([origin + "/fal/" + path + "/requests/abc/status", origin + "/fal/" + path + "/requests/abc", "https://media.example/video.mp4"]);
    });
    test("RunningHub 使用视频专用上传接口以及所选模型的目标宽高", async () => {
        const base = "https://www.runninghub.cn";
        const task: Enhancement = { ...job, provider: "runninghub", path: "/openapi/v2/topazlabs/video-astra", body: (videoUrl) => ({ videoUrl, outputWidth: 1080, outputHeight: 1920 }) };
        const sent: string[] = [];
        const client = {
            postForm: async (url: string, form: FormData) => {
                sent.push(url);
                expect(form.has("file")).toBe(true);
                return { data: { download_url: "https://cdn.example/in.mp4" } };
            },
            postJson: async (url: string, params: unknown) => {
                sent.push(url);
                expect(params).toEqual({ videoUrl: "https://cdn.example/in.mp4", outputWidth: 1080, outputHeight: 1920 });
                return { taskId: "rh", status: "SUCCESS", results: [{ url: "https://cdn.example/out.mp4" }] };
            },
            getExternalBlob: async (url: string) => {
                sent.push(url);
                return new Blob(["1"], { type: "video/mp4" });
            },
        } as unknown as ChannelTransport;
        await enhanceVideo({ ...common, task, client, origin: base, record: () => {} });
        expect(sent).toEqual([base + "/openapi/v2/media/upload/binary", base + task.path, "https://cdn.example/out.mp4"]);
    });
});
