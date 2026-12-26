import { ModelIcon } from "@/components/model-picker";
import { useState } from "react";
import { browserCreationCatalogDetail, localCreationChannelId, localCreationModelLabel, localCreationProviderIcon } from "@/lib/creation-channels";
import { useSearchParams } from "react-router";
import { ChannelModelMenu, useChannelModelOptions, type ChannelModelEmptyState, type ChannelModelOption } from "@/components/channel-model-menu";
import { useLocalCreationStatus } from "@/hooks/use-local-creation-status";
import { assistantModelOptions, resolveAssistantModel } from "@/lib/assistant-model";
import { useCreationPreferencesStore } from "@/stores/use-creation-preferences-store";
import { currentModelConnectionReceipt, modelTestStatus, modelTestSummary, useModelConnectionTests } from "@/stores/use-model-connection-tests";
import { decodeChannelModel, encodeChannelModel, isBuiltinCatsTVChannel, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { AssistantEffortMenu, effortLabel } from "./assistant-effort-menu";

export function CanvasAssistantModelPicker({ busy, onManage }: { busy: boolean; onManage?: () => void }) {
    const config = useConfigStore(state => state.config);
    const visibility = useCreationPreferencesStore(state => state.preferences.modelChannels);
    const [, setSearchParams] = useSearchParams();
    const selected = resolveAssistantModel(config);
    const active = decodeChannelModel(selected);
    const [menuOpen, setMenuOpen] = useState(false);
    const codex = useLocalCreationStatus("codex", true, menuOpen);
    const antigravity = useLocalCreationStatus("antigravity", true, menuOpen);
    const gemini = useLocalCreationStatus("gemini-web");
    const receipts = useModelConnectionTests(state => state.receipts);
    const options = useChannelModelOptions(config, assistantModelOptions(config), selected).map(option => {
        const channel = config.channels.find(item => item.id === option.channelId);
        const model = decodeChannelModel(option.value)?.model;
        if (!channel || !model || channel.scope === "system" || channel.credentialRef || isBuiltinCatsTVChannel(channel)) return option;
        const receipt = currentModelConnectionReceipt(receipts, channel, model);
        return { ...option, statusLabel: modelTestStatus(receipt), statusHint: modelTestSummary(receipt) };
    });
    const emptyChannels: Record<string, ChannelModelEmptyState> = {};
    const nativeOptions: ChannelModelOption[] = [];
    let checkingModel = false;
    for (const native of [
        { provider: "codex", label: "Codex", query: codex },
        { provider: "antigravity", label: "Antigravity", query: antigravity },
        { provider: "gemini-web", label: "Gemini 网页", query: gemini },
    ] as const) {
        const id = localCreationChannelId(native.provider);
        const isCurrent = active?.channelId === id;
        const browser = native.provider === "gemini-web";
        const showStatus = !visibility?.hideUnconfigured && (browser || native.query.isPending ||
            native.query.isError || (native.query.data?.connected && !native.query.data.models?.length));
        if (!isCurrent && ((!native.query.data?.connected && !showStatus) || visibility?.hiddenChannelIds.includes(id))) continue;
        if (native.query.isLoading && (isCurrent || !selected)) checkingModel = true;
        const models = native.query.data?.connected ? native.query.data.models ?? [] : [];
        for (const model of models) {
            const value = encodeChannelModel(id, model);
            nativeOptions.push({ value, label: localCreationModelLabel(model, native.query.data), channelId: id, channelLabel: native.label, icon: <ModelIcon icon={localCreationProviderIcon[native.provider]} /> });
        }
        if (!models.length && (isCurrent || showStatus || visibility?.hideEmpty === false)) {
            emptyChannels[id] = {
                label: native.label,
                detail: native.query.isError && !native.query.data ? "暂时无法读取渠道，请重试检测。" :
                    browser ? browserCreationCatalogDetail(native.provider, "text", native.query.data) :
                    !native.query.isFetched ? "正在检查本机账号…" : native.query.data?.detail || "请先连接本机账号，再选择模型。",
                action: `打开 ${native.label} 设置`,
                onAction: () => setSearchParams(current => {
                    const next = new URLSearchParams(current);
                    next.set("canvasFeature", native.provider);
                    return next;
                }, { replace: true }),
            };
        }
    }
    const modelOptions = selected ? [...options, ...nativeOptions] : [...nativeOptions, ...options];
    const pendingSelection = checkingModel && (selected || !modelOptions.length);
    function thinkingFor(value: string): string[] {
        const model = decodeChannelModel(value);
        if (model?.channelId !== "local-codex" || !codex.data?.connected) return [];
        return codex.data.reasoningEfforts?.[model.model] ?? [];
    }
    const supportedThinking = thinkingFor(selected);
    const thinking = config.assistantThinkingLevel;
    const selectedThinking = thinking && supportedThinking.includes(thinking) ? thinking : "";
    function selectModel(value: string) {
        if (busy || !modelOptions.some(option => option.value === value)) return;
        const store = useConfigStore.getState();
        const current: AiConfig = store.config;
        if (current.assistantThinkingLevel && !thinkingFor(value).includes(current.assistantThinkingLevel)) {
            store.replaceConfig({ ...current, assistantModel: value, assistantThinkingLevel: undefined });
        } else {
            store.updateConfig("assistantModel", value);
        }
    }
    return <ChannelModelMenu variant="assistant" label="助手模型" value={selected} options={modelOptions} disabled={busy}
        onOpenChange={open => {
            setMenuOpen(open);
            if (!open) return;
            for (const query of [codex, antigravity]) {
                if (!query.isFetching && (query.isError || !query.data?.models?.length)) void query.refetch();
            }
        }} emptyChannels={emptyChannels} onManage={onManage}
        placeholder={pendingSelection ? "正在读取模型…" : modelOptions.length ? "选择助手模型" : "暂无可用模型"}
        triggerDetail={selectedThinking ? effortLabel(selectedThinking) : undefined}
        footer={supportedThinking.length && active ? <AssistantEffortMenu levels={supportedThinking} value={selectedThinking}
            modelDefault={codex.data?.defaultReasoningEfforts?.[active.model]}
            onChange={next => useConfigStore.getState().updateConfig("assistantThinkingLevel", next)} /> : undefined}
        onSelect={selectModel} />;
}
