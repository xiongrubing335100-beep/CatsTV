import { useEffect, useRef, useState } from "react";
import { App } from "antd";
import { nanoid } from "nanoid";
import { scopedStorageKey } from "@/lib/user-scope";
import { ensureAgentUiSession } from "@/services/api/agent-ui-session";
import { http } from "@/services/api/request";
import { getResource, ownedResourceIdFromMediaRef, resourceFileUrl, resourceStorageKey } from "@/services/api/resources";
import { useSourceFps } from "./frameRate";
import { useVideoJob, type VideoPanelProps } from "./VideoDock";

type Phase = "submitted" | "confirmation" | "succeeded" | "failed" | "unavailable";
type Status = { phase: Phase; ceiling?: number; resourceId?: string; message?: string };
type Saved = Status & { operationId: string; resultId: string; target: string; model?: string };
const active = new Set<string>();
const read = (key: string): Saved | undefined => {
    const data = localStorage.getItem(key);
    if (!data) return;
    const saved: Saved = JSON.parse(data);
    if (!saved.operationId || !saved.resultId) throw new Error("即梦任务记录异常，未重新提交");
    return saved;
};
function safeRead(key: string) {
    try {
        return read(key);
    } catch {
        return undefined;
    }
}

export function useCanvasVideoJob(props: VideoPanelProps, tool: "interpolate" | "upscale", enabled = true) {
    const { node, projectId, save, close } = props;
    const resourceId = ownedResourceIdFromMediaRef(node.metadata?.storageKey, node.metadata?.content);
    const key = scopedStorageKey(`canvas-video:${projectId}:${node.id}:${resourceId}:${tool}`);
    const [job, setJob] = useState(() => safeRead(key));
    const [model, setModel] = useState(job?.model || "");
    const [target, setTarget] = useState(job?.target || (tool === "interpolate" ? "30" : "2K"));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const { modal } = App.useApp();
    const { abortRef, showAppToast } = useVideoJob();
    const title = tool === "interpolate" ? "补帧" : "超清";
    const measuredFps = useSourceFps(props.media, tool === "interpolate");
    const knownFps = Number(localStorage.getItem(scopedStorageKey("canvas-video-fps:" + resourceId))) || measuredFps;

    const run = async (approve = false) => {
        if (active.has(key) || abortRef.current || !enabled) return;
        if (!resourceId) {
            setError("请先将源视频保存到本地素材，再提交到即梦画布");
            return;
        }
        active.add(key);
        const controller = new AbortController();
        abortRef.current = controller;
        const { signal } = controller;
        setBusy(true);
        setError("");
        try {
            let receipt = read(key);
            if (receipt?.phase === "confirmation" && approve) {
                const allowed = await modal.confirm({
                    title: `即梦${title}积分确认`,
                    content: `即梦 CLI ${title}最多使用 ${receipt.ceiling} 积分，是否继续？`,
                    okText: `确认${title}`,
                    cancelText: "取消",
                });
                if (!allowed) return;
            }
            signal.throwIfAborted();
            if (receipt?.phase !== "succeeded") {
                const token = await ensureAgentUiSession();
                signal.throwIfAborted();
                const start = !receipt || receipt.phase === "failed" || receipt.phase === "unavailable";
                const action = start ? "start" : receipt?.phase === "confirmation" && approve ? "confirm" : "query";
                if (start) receipt = { phase: "submitted", target, model, resultId: nanoid(), operationId: crypto.randomUUID() };
                if (!receipt) return;
                localStorage.setItem(key, JSON.stringify(receipt));
                const status = await http.post<Status>(
                    "/assistant/local-creation/canvas-video",
                    {
                        canvasId: projectId,
                        resourceId,
                        tool,
                        action,
                        operationId: receipt.operationId,
                        model: receipt.model,
                        target: receipt.target,
                        ceiling: action === "confirm" ? receipt.ceiling : undefined,
                    },
                    { headers: { "X-Catstv-Ui-Session": token }, timeout: 650000, signal },
                );
                receipt = { model: receipt.model, target: receipt.target, operationId: receipt.operationId, resultId: receipt.resultId, ...status };
                localStorage.setItem(key, JSON.stringify(receipt));
                signal.throwIfAborted();
                setJob(receipt);
                if (receipt.phase !== "succeeded") return;
            }
            if (!receipt.resourceId) throw new Error("即梦任务未返回视频");
            const file = await getResource(receipt.resourceId, { signal });
            if (file.kind !== "video" || file.status !== "ready") throw new Error("视频还未准备好，请稍后查询");
            await save(
                node,
                [
                    {
                        kind: "video",
                        name: `即梦${title} · ${receipt.target}${tool === "interpolate" ? " FPS" : ""}`,
                        resultId: receipt.resultId,
                        ownedVideo: { url: resourceFileUrl(file.id), storageKey: resourceStorageKey(file.id), mimeType: file.mimeType, bytes: file.size, width: file.width, height: file.height, durationMs: file.durationMs },
                    },
                ],
                signal,
            );
            if (tool === "interpolate") localStorage.setItem(scopedStorageKey("canvas-video-fps:" + file.id), receipt.target);
            localStorage.removeItem(key);
            if (!signal.aborted) {
                showAppToast("success", `即梦${title}结果已添加到画布`);
                close();
            }
        } catch (reason) {
            if (!signal.aborted) {
                setJob(safeRead(key));
                setError(reason instanceof Error ? reason.message : "即梦请求失败，请稍后查询");
            }
        } finally {
            active.delete(key);
            abortRef.current = null;
            if (!signal.aborted) setBusy(false);
        }
    };
    const poll = useRef(run);
    poll.current = run;
    useEffect(() => {
        if (!enabled || busy || job?.phase !== "submitted") return;
        const timer = window.setTimeout(() => void poll.current(), 15000);
        return () => clearTimeout(timer);
    }, [enabled, busy, job]);
    return { job, busy, error: error || job?.message, knownFps, target, setTarget, model, setModel, run };
}
