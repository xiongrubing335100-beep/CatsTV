import type { ModelChannel } from "@/stores/use-config-store";
import { http } from "./request";

export type ModelProbeKind = "chat" | "vision" | "tools";
export type ModelProbeResult = { success: boolean; detail: string; textOnly?: boolean };

export function probeChannelModel(channel: ModelChannel, model: string, protocol: string, kind: ModelProbeKind) {
    return http.post<ModelProbeResult>("/ai/model-probe", {
        baseUrl: channel.baseUrl, apiKey: channel.apiKey, apiFormat: channel.apiFormat,
        headers: channel.headers, model: channel.modelAliases?.[model] || model, protocol, kind,
    }, { timeout: 50_000 });
}
