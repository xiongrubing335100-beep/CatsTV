import type { ModelProbeKind, ModelProbeResult } from "@/services/api/model-probe";
import { create } from "zustand";
import { channelConnectionSignature, type ModelChannel } from "./use-config-store";

export type ModelConnectionReceipt = ModelProbeResult & {
    signature: string;
    checks: Partial<Record<ModelProbeKind, ModelProbeResult>>;
};

// Session-only evidence: changing credentials, protocol or capabilities makes
// an old test inapplicable. Neither credentials nor receipts enter browser storage.
export function modelConnectionTestSignature(channel: ModelChannel, model: string) {
    const profile = channel.modelProfiles?.find(item => item.model === model);
    // Legacy OpenAI-compatible profiles gain the default bearer label when saved.
    const authType = profile?.authType || "bearer";
    return JSON.stringify([channelConnectionSignature(channel), model, channel.modelAliases?.[model],
        profile?.capability, profile?.protocol, authType, profile?.capabilityConfig, profile?.defaultOptions, profile?.referenceMediaTransport]);
}

export const useModelConnectionTests = create<{ receipts: Record<string, ModelConnectionReceipt>; record: (channel: ModelChannel, model: string, receipt: ModelProbeResult, kind?: ModelProbeKind) => void }>((set) => ({
    receipts: {},
    record: (channel, model, receipt, kind) => set((state) => {
        const previous = currentModelConnectionReceipt(state.receipts, channel, model);
        const checks = { ...previous?.checks };
        if (kind) checks[kind] = receipt;
        else if (channel.modelProfiles?.some(item => item.model === model && item.capability === "text")) checks.chat = receipt;
        return { receipts: { ...state.receipts, [`${channel.id}::${model}`]: {
            ...receipt, checks, signature: modelConnectionTestSignature(channel, model),
        } } };
    }),
}));

export function modelTestStatus(receipt?: ModelConnectionReceipt) {
    if (!receipt) return "未测试";
    const { chat, tools, vision } = receipt.checks;
    if (chat && !chat.success) return "不可用";
    if (tools?.textOnly) return "仅对话";
    if (tools && !tools.success) return chat?.success ? "工具未通过" : "不可用";
    if (tools && chat) return "可用";
    if (tools) return "工具通过";
    if (chat) return "对话通过";
    if (vision) return vision.success ? "看图通过" : "看图未通过";
    return receipt.success ? "可用" : "不可用";
}

export function modelTestSummary(receipt?: ModelConnectionReceipt) {
    if (!receipt) return "尚未测试，本次启动期间的测试结果仅在本机显示";
    const { chat, tools, vision } = receipt.checks;
    if (!chat && !tools && !vision) return receipt.detail;
    const label = (result?: ModelProbeResult) => !result ? "未测" : result.success ? "通过" : "未通过";
    return `对话${label(chat)} · 看图${label(vision)} · 工具调用${label(tools)}`;
}

export function currentModelConnectionReceipt(receipts: Record<string, ModelConnectionReceipt>, channel: ModelChannel, model: string) {
    const receipt = receipts[`${channel.id}::${model}`];
    return receipt?.signature === modelConnectionTestSignature(channel, model) ? receipt : undefined;
}
