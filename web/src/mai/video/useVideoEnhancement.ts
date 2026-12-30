import { useEffect, useRef, useState } from "react";
import { App } from "antd";
import { createDefaultUpscaleSettings } from "@/lib/canvas/canvas-upscale";
import { videoFrameFetchCredentials } from "@/lib/canvas/canvas-video-frame";
import { mediaConversionSourceFingerprint } from "@/lib/canvas/media-conversion-fingerprint";
import { scopedStorageKey } from "@/lib/user-scope";
import { createChannelTransport } from "@/services/api/channel-transport";
import { getUpscaleCapabilities, type UpscaleCapability } from "@/services/api/media-upscale";
import { isActiveCatsTVChannel, isChannelModelEnabled, useEffectiveConfig, type ModelChannel } from "@/stores/use-config-store";
import { useVideoJob, type VideoPanelProps } from "./VideoDock";
import { enhanceVideo, type RemoteTask, type Enhancement } from "./videoEnhancement";

function configuredFor(channel: ModelChannel, task: Enhancement) {
    if (!channel.apiKey?.trim() || channel.enabled === false || channel.scope === "system" || channel.credentialRef) return false;
    let url: URL;
    try {
        url = new URL(channel.baseUrl);
    } catch {
        return false;
    }
    if (!url || url.protocol !== "https:" || url.username || url.password) return false;
    const rh = /^(?:www\.)?runninghub\.(?:cn|ai)$/.test(url.hostname);
    if ((task.provider === "runninghub") !== rh) return false;
    const ids = [task.modelId, task.path, task.path.replace(/^\//, ""), task.title];
    if (task.provider === "topaz") ids.push("topaz-video-upscale");
    const matches = channel.models.filter((value) => ids.includes(value));
    if (matches.length) return matches.some((value) => isChannelModelEnabled(channel, value));
    // Only a channel explicitly configured as a video HD gateway may serve as
    // a fallback. Never send media to an arbitrary OpenAI-compatible provider.
    return rh ? !channel.models.some((m) => m.startsWith("rh:")) : url.pathname.replace(/\/+$/, "") === "/fal" && !channel.models.length;
}

function stored(key: string): RemoteTask | undefined {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : undefined;
}
const running = new Set<string>();
export function useVideoEnhancement(props: VideoPanelProps, task: Enhancement) {
    const { channels } = useEffectiveConfig();
    const { modal } = App.useApp();
    const { abortRef, showAppToast } = useVideoJob();
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState("");
    const [error, setError] = useState("");
    const [caps, setCaps] = useState<UpscaleCapability[]>([]);
    const [maxDuration, setMaxDuration] = useState(0);
    const cloud = channels.some(isActiveCatsTVChannel);
    const { provider, native } = task;
    const remote = channels.find((ch) => configuredFor(ch, task));
    useEffect(() => {
        if (!cloud) return;
        const controller = new AbortController();
        void getUpscaleCapabilities(controller.signal)
            .then((value) => {
                if (!controller.signal.aborted) {
                    setCaps(value.modes.filter((m) => m.mediaType === "video"));
                    setMaxDuration(value.maxVideoDurationMs);
                }
            })
            .catch(() => {
                if (!controller.signal.aborted) setCaps([]);
            });
        return () => controller.abort();
    }, [cloud]);
    const supported = cloud && native && caps.some((mode) => mode.mode === native.mode && mode.models.includes(native.model) && mode.scales.includes(native.scale));
    const key = scopedStorageKey(
        `video-hd:${props.projectId}:${props.node.id}:${props.node.metadata?.storageKey || mediaConversionSourceFingerprint(props.node)}:${remote?.id}:${remote && new URL(remote.baseUrl).origin}:${provider}:${task.modelId}:${task.path}`,
    );
    const [pending, setPending] = useState<RemoteTask>();
    const latest = useRef(key);
    latest.current = key;
    useEffect(() => {
        setError("");
        setProgress("");
        try {
            setPending(stored(key));
        } catch {
            setError("无法读取超清任务记录，请检查本地存储");
        }
    }, [key, provider]);
    const available = Boolean(supported || remote);
    const info =
        progress ||
        (pending
            ? "已有超清任务，点击继续查询"
            : remote
              ? `使用 ${remote.name} · ${task.title}`
              : supported
                ? "使用 Cat’s TV 云端超分，提交前确认费用。"
                : provider === "runninghub"
                  ? "请在「API 接入」配置 RunningHub 共享密钥"
                  : `请在「API 接入」配置支持 ${task.title} 的 FAL 中转渠道`);
    const run = async () => {
        if (!available || running.has(key) || abortRef.current) return;
        const controller = new AbortController();
        const { signal } = controller;
        running.add(key);
        setBusy(true);
        setError("");
        setProgress("");
        abortRef.current = controller;
        try {
            if (!remote && native && supported) {
                if (maxDuration && props.media.duration * 1000 > maxDuration) throw new Error("视频超过云端超分时长上限，请先裁切");
                await props.upscale(props.node, { ...createDefaultUpscaleSettings(), scale: native.scale, video: { mode: native.mode, model: native.model } });
                return;
            }
            if (!remote) return;
            const origin = new URL(remote.baseUrl).origin;
            const pending = stored(key);
            if (!pending) {
                if (provider === "flux" && props.media.duration > 20) throw new Error("FLUX 超分支持 20 秒以内的视频");
                const allowed = await modal.confirm({ title: `使用 ${task.title} 处理视频`, content: `将上传原视频至 ${origin}，由该服务商按账户方案计费。`, okText: "上传并提交", cancelText: "取消" });
                if (!allowed || latest.current !== key) return;
            }
            signal.throwIfAborted();
            const record = (job: RemoteTask | undefined) => {
                if (job) localStorage.setItem(key, JSON.stringify(job));
                else localStorage.removeItem(key);
                if (!signal.aborted) setPending(job);
            };
            const file = await enhanceVideo({
                task,
                origin,
                client: createChannelTransport({ ...remote, apiFormat: "openai" }, "video"),
                signal,
                pending,
                record,
                progress: setProgress,
                read: async () => {
                    const response = await fetch(props.videoUrl, { signal, credentials: videoFrameFetchCredentials(props.videoUrl) });
                    if (!response.ok) throw new Error("读取原视频失败");
                    return response.blob();
                },
            });
            await props.save(props.node, [{ kind: "video", file, name: task.title + " · 超清" }], signal);
            record(undefined);
            if (!signal.aborted) {
                showAppToast("success", "超清视频已添加到画布");
                props.close();
            }
        } catch (reason) {
            if (!signal.aborted) setError(reason instanceof Error ? reason.message : "视频超清失败");
        } finally {
            abortRef.current = null;
            running.delete(key);
            if (!signal.aborted) {
                setBusy(false);
                setProgress("");
            }
        }
    };
    return { run, busy, available, info, error };
}
