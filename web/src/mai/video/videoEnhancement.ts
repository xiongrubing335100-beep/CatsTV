import type { ChannelTransport } from "@/services/api/channel-transport";

export type Enhancement = {
    provider: "topaz" | "flux" | "runninghub" | "jimeng-cli";
    title: string;
    modelId: string;
    path: string;
    body: (videoUrl: string) => Record<string, unknown>;
    native?: { mode: "precision" | "generative"; model: string; scale: number };
};

export type RemoteTask = { id: string; statusPath?: string; responsePath?: string };
type Reply = {
    data?: Reply;
    url?: string;
    download_url?: string;
    file_url?: string;
    video_url?: string;
    video?: { url?: string };
    output?: Reply;
    results?: { url?: string; outputType?: string }[];
    status?: string;
    state?: string;
    status_url?: string;
    response_url?: string;
    taskId?: string;
    request_id?: string;
    requestId?: string;
};

function videoOutput(reply: Reply) {
    const urls = reply.results?.filter((item) => item.url);
    return (
        reply.video?.url ||
        reply.video_url ||
        reply.output?.video?.url ||
        reply.output?.video_url ||
        reply.output?.url ||
        urls?.find((item) => /^(mp4|webm|mov|video)/i.test(item.outputType || ""))?.url ||
        urls?.[0]?.url ||
        reply.data?.video?.url ||
        reply.data?.video_url ||
        reply.data?.url ||
        reply.url
    );
}

const falJob = /^\/fal\/(?:topaz\/(?:upscale(?:\/video(?:\/(?:precision|creative|generative))?)?|denoise(?:\/video)?)|blackforestlabs\/flux-video-upscale)\/requests\/[A-Za-z0-9_-]{1,128}(?:\/status)?$/;
// Never send channel credentials to a URL from an untrusted response. Rebuild
// only recognized video job paths under the configured relay origin.
function falPath(value: string | undefined, origin: string) {
    if (!value) return;
    const url = new URL(value, origin + "/fal/");
    if (url.origin !== origin && url.hostname !== "queue.fal.run" && url.hostname !== "fal.run") return;
    const path = url.pathname.startsWith("/fal/") ? url.pathname : "/fal" + url.pathname;
    if (falJob.test(path)) return path;
}

function waitForPoll(signal: AbortSignal) {
    signal.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
        const cancel = () => {
            clearTimeout(timer);
            reject(signal.reason);
        };
        const timer = setTimeout(() => {
            signal.removeEventListener("abort", cancel);
            resolve();
        }, 3500);
        signal.addEventListener("abort", cancel, { once: true });
    });
}

export async function enhanceVideo(options: {
    task: Enhancement;
    origin: string;
    client: ChannelTransport;
    read: () => Promise<Blob>;
    signal: AbortSignal;
    pending?: RemoteTask;
    record: (value: RemoteTask | undefined) => void;
    progress: (label: string) => void;
}) {
    const { task, origin, client, signal, record, progress } = options;
    const rh = task.provider === "runninghub";
    const cfg = { headers: { "X-Canvas-Video-Tool": "upscale" }, signal };
    let pending = options.pending;
    let reply: Reply | undefined;
    if (!pending) {
        progress("准备原视频…");
        const source = await options.read();
        if (!source.size) throw new Error("源视频为空");
        if (task.provider === "flux" && source.size > 50 * 1024 * 1024) throw new Error("FLUX 超分支持 50 MB 以内的视频");
        signal.throwIfAborted();
        const form = new FormData();
        form.append("file", source, source.type === "video/webm" ? "video.webm" : source.type === "video/quicktime" ? "video.mov" : "video.mp4");
        const upload = await client.postForm<Reply>(origin + (rh ? "/openapi/v2/media/upload/binary" : "/v1/upload"), form, cfg);
        const input = upload.data?.download_url || upload.data?.url || upload.url || upload.file_url || upload.data?.file_url;
        if (!input || !/^https?:\/\//i.test(input)) throw new Error("服务商未返回视频上传地址");
        progress("提交超清任务…");
        const url = origin + (rh ? task.path : "/fal/" + task.path);
        reply = await client.postJson<Reply>(url, task.body(input), cfg);
        const id = String(reply.taskId || reply.request_id || reply.requestId || reply.data?.request_id || "");
        const statusPath = falPath(reply.status_url || reply.data?.status_url, origin);
        const responsePath = falPath(reply.response_url || reply.data?.response_url, origin);
        if (/^[\w-]{1,128}$/.test(id) || (!rh && (statusPath || responsePath))) {
            pending = { id, statusPath, responsePath };
            record(pending);
        }
    }
    const started = Date.now();
    while (true) {
        signal.throwIfAborted();
        const state = String(reply?.status || reply?.state || reply?.data?.status || "").toUpperCase();
        if (["FAILED", "ERROR", "CANCEL", "CANCELED", "CANCELLED"].includes(state)) {
            record(undefined);
            throw new Error("视频超清失败或已取消，请检查服务商任务记录");
        }
        const result = reply && videoOutput(reply);
        if (result) {
            progress("保存超清视频…");
            const url = new URL(result);
            if (url.protocol !== "https:" || url.username || url.password) throw new Error("超清服务返回的结果地址无效");
            const blob = await client.getExternalBlob(url.href, {}, { signal });
            if (!blob.size || (blob.type && !/^(video\/|application\/octet-stream)/.test(blob.type))) throw new Error("未能读取有效的超清视频");
            return new File([blob], "hd-video.mp4", { type: blob.type.startsWith("video/") ? blob.type : "video/mp4" });
        }
        if (!pending) throw new Error("服务未返回视频或任务编号，请先检查服务商任务记录");
        if (Date.now() - started > 1200000) throw new Error("任务仍在运行，已保存任务编号，可继续查询");
        progress("超清处理中，可关闭面板后继续查询…");
        if (reply) await waitForPoll(signal);
        if (rh) {
            reply = await client.postJson<Reply>(origin + "/openapi/v2/query", { taskId: pending.id }, cfg);
        } else {
            const jobPath = falPath(pending.responsePath, origin) || falPath(pending.statusPath, origin)?.replace(/\/status$/, "") || falPath(`/fal/${task.path}/requests/${encodeURIComponent(pending.id)}`, origin);
            if (!jobPath) throw new Error("无效的超清任务编号");
            reply = await client.get<Reply>(origin + jobPath + "/status", cfg);
            if (String(reply.status || reply.state).toUpperCase() === "COMPLETED" && !videoOutput(reply)) {
                reply = await client.get<Reply>(origin + (falPath(reply.response_url, origin) || jobPath), cfg);
            }
        }
    }
}
