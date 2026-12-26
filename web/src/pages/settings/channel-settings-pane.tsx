import { PRODUCT_NAME } from "@/lib/product-brand";
import { Alert, App, Button, Form, Input, Select } from "antd";
import { Bug, ChevronDown, ChevronRight, Plus, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { ModelEditorModal } from "@/components/model-editor-modal";
import { ChannelHeadersEditor, validateChannelHeaders } from "@/components/channel-headers-editor";
import { refreshServiceDirectory } from "./service-model-directory";
import { cleanChannelBaseUrl, isRawChannelBaseUrl } from "@/lib/channel-url";
import { ensureModelProfilesWithUiDefaults, type ModelProtocolDefinition } from "@/lib/model-protocols";
import { fetchChannelModels } from "@/services/api/image";
import { channelHasGenerationCredential, channelHasManagedCatsTVCredential, isChannelModelEnabled, isBuiltinCatsTVChannel, normalizeConfigSnapshot, useConfigStore, type ModelChannel } from "@/stores/use-config-store";
import { ChannelModelSettings } from "./channel-model-settings";
import { ModelServiceEditor } from "./model-service-editor";
import { ChannelRequestAddressLines } from "./channel-request-addresses";
import { currentModelConnectionReceipt, useModelConnectionTests } from "@/stores/use-model-connection-tests";
import { Switch } from "@/components/ui/base/switch";
import { useInterfaceLanguage } from "@/stores/use-interface-language";
import { ChannelModelDialog, DirectorySearch, ServiceIcon } from "./channel-model-dialog";
import { getBuiltinPresetsVersion, getPartnerIndicatorVersion, livePartnerSyncIssues, subscribeBuiltinPresets, subscribePartnerIndicator, unnoticedLivePartners } from "@/lib/builtin-service-presets";
import { type ModelServicePresetId, isOfferedService, serviceVendorShortcuts, isTopazUpscaleChannel, channelAllowsEmptyAPIKey, mergeSavedServiceChannel, pluginServices, servicePresetFor } from "@/lib/model-service-presets";
import { workspaceCapabilities } from "@/services/workspace-mode";
import { localWorkspaceConfig } from "@/lib/user-session";
import { getLocalModelConfig } from "@/services/api/workspace";
import { commitModelConfig, mutateModelConfig, flushModelConfig, getModelConfigPersistenceState, subscribeModelConfigPersistence, type ModelConfigPersistenceState } from "@/services/model-config-repository";
import { createChannelCatalogRequests } from "@/services/channel-catalog-requests";
import { getTransportFailureKind } from "@/services/api/request";
import { fetchPluginProviderCatalog } from "@/services/api/plugin-catalog";
import { catsTVConnectionLabel, type CatsTVConnectionSummary } from "@/services/api/catstv-connection";
import { useCatsTVConnection } from "@/components/layout/catstv-connection-provider";
import { CatsTVConnectionActions } from "@/components/catstv-connection-actions";
export { CatsTVConnectionActions } from "@/components/catstv-connection-actions";
import { mergeManagedCatsTVCatalog, withChannels } from "@/lib/managed-catstv-catalog";
export { mergeManagedCatsTVCatalog, shouldRefreshCatsTVCatalog, withChannels } from "@/lib/managed-catstv-catalog";
import { catalogDisplayAddress, isModelCatalogKeyPreset, removeModelCatalogKeyPresets } from "./settings-model-catalog-config";
import { recordChannelDelete } from "./model-settings-diagnostics";

import "./channel-settings-editor.css";
import "./channel-directory.css";

type ChannelSettingsPaneProps = {
    onOpenDiagnostics?: () => void;
    onOpenModels?: () => void;
    startOllama?: boolean;
    initialChannelId?: string;
    initialModel?: string;
};

export function ChannelSettingsPane({ startOllama, onOpenDiagnostics, onOpenModels, initialChannelId, initialModel }: ChannelSettingsPaneProps) {
    const { message } = App.useApp();
    const config = useConfigStore((state) => state.config);
    const replaceConfig = useConfigStore((state) => state.replaceConfig);
    const localMode = workspaceCapabilities().local;
    const persistence = useSyncExternalStore(subscribeModelConfigPersistence, getModelConfigPersistenceState, getModelConfigPersistenceState);
    const [loadingChannelIds, setLoadingChannelIds] = useState<string[]>([]);
    const [editingChannelId, setEditingChannelId] = useState<string | null>(null);
    const [serviceEditor, setServiceEditor] = useState<ModelChannel | null | undefined>(() =>
        startOllama ? null : initialModel ? config.channels.find(channel => channel.id === initialChannelId && !isBuiltinCatsTVChannel(channel) && channel.scope !== "system" && !channel.credentialRef) : undefined);
    const [focusedModel, setFocusedModel] = useState(initialModel);
    const [selectedChannelId, setSelectedChannelId] = useState(initialModel ? undefined : initialChannelId);
    const [savingId, setSavingId] = useState("");
    const [protocols, setProtocols] = useState<ModelProtocolDefinition[]>([]);
    const vendors = serviceVendorShortcuts(protocols);
    const english = useInterfaceLanguage(state => state.language === "en-US");
    const [channelSearch, setChannelSearch] = useState("");
    const pluginServiceIds = new Set(pluginServices(protocols).map(item => item.value));
    const { connection: beefConnection, busy: beefBusy, catalogSyncFailed, connect, cancel, disconnect, retryCatalog, openAccount } = useCatsTVConnection();
    const requests = useRef(createChannelCatalogRequests());
    const deleting = useRef(new Set<string>());
    const [deleteFailures, setDeleteFailures] = useState<Record<string, string>>({});
    useEffect(() => () => requests.current.cancelAll(), []);
    const cancelCatalog = (id: string) => {
        requests.current.cancel(id);
        setLoadingChannelIds((items) => items.filter((item) => item !== id));
    };

    const userChannels = config.channels.filter((channel) => channel.scope !== "system" && !isModelCatalogKeyPreset(channel));
    const filter = channelSearch.trim().toLowerCase();
    const filteredChannels = userChannels.filter(channel => [channel.name, channel.publicAlias, catalogDisplayAddress(channel.baseUrl)]
        .some(name => name?.toLowerCase().includes(filter)));
    const selectedChannel = userChannels.find(channel => channel.id === selectedChannelId);
    useSyncExternalStore(subscribePartnerIndicator, getPartnerIndicatorVersion, getPartnerIndicatorVersion);
    useSyncExternalStore(subscribeBuiltinPresets, getBuiltinPresetsVersion, getBuiltinPresetsVersion);
    const newPartners = unnoticedLivePartners(userChannels).filter(item => isOfferedService(item.id));
    const newPartnerTitle = newPartners.length > 0 ? `合作伙伴新增：${newPartners.map((item) => item.name).join("、")}` : undefined;
    const partnerSyncIssues = livePartnerSyncIssues().filter(item => isOfferedService(item.id) || userChannels.some(channel => servicePresetFor(channel) === item.presetId));
    const partnerSyncWarning = partnerSyncIssues.length > 0
        ? partnerSyncIssues.map((item) => `${item.name}：${item.error}`).join("；")
        : "";
    const hasChannels = userChannels.length > 0;
    useEffect(() => {
        if (!hasChannels) return;
        let cancelled = false;
        void fetchPluginProviderCatalog("user.custom-channel")
            .then(items => { if (!cancelled) setProtocols(items); })
            .catch(() => undefined);
        return () => { cancelled = true; };
    }, [hasChannels]);

    const updateChannels = (channels: ModelChannel[], baseConfig = config) => {
        replaceConfig(withChannels(baseConfig, channels));
    };

    const updateChannel = (id: string, patch: Partial<ModelChannel>) => {
        cancelCatalog(id);
        updateChannels(
            config.channels.map((channel) => {
                if (channel.id !== id) return channel;
                const models = patch.models ? uniqueModels(patch.models) : channel.models;
                const modelProfiles = patch.modelProfiles !== undefined
                    ? patch.modelProfiles
                    : patch.models && channel.scope !== "system"
                        ? ensureModelProfilesWithUiDefaults(models, channel.modelProfiles, [], channel.apiFormat)
                        : patch.models
                            ? channel.modelProfiles?.filter((item) => models.includes(item.model))
                            : channel.modelProfiles;
                return {
                    ...channel,
                    ...patch,
                    models,
                    modelProfiles,
                };
            }),
        );
    };

    const saveService = async (channel: ModelChannel, presetId?: ModelServicePresetId) => {
        cancelCatalog(channel.id);
        const saved = await mutateModelConfig(base => {
            const latest = normalizeConfigSnapshot({ config: base }).config;
            const { channels, baseConfig, mergedChannel } = mergeSavedServiceChannel(latest, channel, presetId);
            return { config: withChannels(baseConfig, channels), result: mergedChannel.name };
        });
        replaceConfig(saved.config);
        setSelectedChannelId(undefined);
        setChannelSearch("");
        message.success(saved.result + (english ? " saved" : " 已保存"));
    };

    const setAvailability = async (channel: ModelChannel, patch: Pick<ModelChannel, "enabled" | "disabledModels">) => {
        if (savingId) return;
        cancelCatalog(channel.id);
        setSavingId(channel.id);
        try {
            const saved = await mutateModelConfig(base => {
                const current = normalizeConfigSnapshot({ config: base }).config;
                const target = current.channels.find(item => item.id === channel.id);
                if (!target) throw new Error(english ? "This API has been removed." : "此 API 已移除，请刷新列表");
                const updated = { ...target, ...patch };
                if (patch.disabledModels) {
                    // 发生版本冲突时，仅覆盖本次改动的开关，保留其他窗口中的选择。
                    const before = new Set(channel.disabledModels);
                    const after = new Set(patch.disabledModels);
                    const disabled = new Set(target.disabledModels);
                    const available = new Set(target.models);
                    for (const id of channel.models) {
                        if (before.has(id) === after.has(id)) continue;
                        if (!available.has(id)) throw new Error(english ? "Models changed. Reopen this list." : "模型列表已变化，请重新打开后保存");
                        if (after.has(id)) disabled.add(id);
                        else disabled.delete(id);
                    }
                    updated.disabledModels = [...disabled];
                }
                const channels = current.channels.map(item => item.id === channel.id ? updated : item);
                return { config: withChannels(current, channels), result: undefined };
            });
            replaceConfig(saved.config);
            if (patch.disabledModels) setSelectedChannelId(undefined);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存配置失败，请重试");
        } finally {
            setSavingId("");
        }
    };

    const closeChannelEditor = () => {
        setEditingChannelId(null);
    };

    const deleteChannel = async (id: string) => {
        if (deleting.current.has(id)) return;
        const latest = useConfigStore.getState().config;
        const channel = latest.channels.find((item) => item.id === id);
        if (channel && (channel.scope === "system" || isBuiltinCatsTVChannel(channel))) {
            message.warning("系统渠道由管理员维护");
            return;
        }
        deleting.current.add(id);
        cancelCatalog(id);
        const next = withChannels(latest, removeModelCatalogKeyPresets(latest, id).filter((item) => item.id !== id));
        replaceConfig(next);
        try {
            await commitModelConfig(next);
            await flushModelConfig();
            const saved = getModelConfigPersistenceState();
            if (saved.status === "error" || saved.dirty) throw new Error(saved.error || "删除尚未保存");
            setDeleteFailures((items) => { const next = { ...items }; delete next[id]; return next; });
            recordChannelDelete({ scope: channel?.scope, before: latest.channels.length, after: next.channels.length });
            setSelectedChannelId(undefined);
            message.success("渠道已删除并保存");
        } catch (error) {
            const detail = error instanceof Error ? error.message : "保存失败";
            setDeleteFailures((items) => ({ ...items, [id]: `${channel?.name || "渠道"}删除尚未保存：${detail}。请重试，重新加载可能恢复原渠道。` }));
        } finally {
            deleting.current.delete(id);
        }
    };

    const setChannelLoading = (id: string, loading: boolean) => {
        setLoadingChannelIds((items) => (loading ? Array.from(new Set([...items, id])) : items.filter((item) => item !== id)));
    };

    const refreshChannelModels = async (channel: ModelChannel) => {
        if (isTopazUpscaleChannel(channel)) return;
        const connectionError = channelConnectionError(channel, isBuiltinCatsTVChannel(channel) ? beefConnection : null);
        if (connectionError) {
            message.error(`${channel.name || "当前渠道"}：${connectionError}`);
            return;
        }
        setChannelLoading(channel.id, true);
        const request = requests.current.start(channel.id);
        try {
            const result = await fetchChannelModels(channel, true, request.signal);
            if (!requests.current.current(channel.id, request)) return;
            if (!result.models.length) {
                message.warning(`${channel.name || "当前渠道"}未返回模型，已保留现有手工模型`);
                return;
            }
            const latestConfig = useConfigStore.getState().config;
            const latestChannel = latestConfig.channels.find((item) => item.id === channel.id);
            if (!latestChannel) return;
            if (channelConnectionSignature(latestChannel) !== channelConnectionSignature(channel)) {
                message.warning(`${latestChannel.name || "当前渠道"}的连接配置已改变，已忽略旧的拉取结果`);
                return;
            }
            if (localMode && isBuiltinCatsTVChannel(latestChannel)) {
                const server = await getLocalModelConfig();
                if (!requests.current.current(channel.id, request)) return;
                const current = useConfigStore.getState().config;
                replaceConfig(localWorkspaceConfig(normalizeConfigSnapshot({
                    config: mergeManagedCatsTVCatalog(current, server.config),
                }).config));
            } else {
                updateChannels(
                    latestConfig.channels.map((item) => (item.id === channel.id ? refreshServiceDirectory(item, result, protocols) : item)),
                    latestConfig,
                );
            }
            await flushModelConfig();
            if (getModelConfigPersistenceState().status === "error") throw new Error("模型列表保存失败");
            message.success(`${latestChannel.name || "当前渠道"}模型列表已更新`);
        } catch (error) {
            if (requests.current.current(channel.id, request)) message.error(channelModelFetchErrorMessage(error));
        } finally {
            if (requests.current.current(channel.id, request)) setChannelLoading(channel.id, false);
            requests.current.finish(channel.id, request);
        }
    };

    const refreshAllModels = async () => {
        const catalogChannels = userChannels.filter(channel => channel.enabled !== false && !isTopazUpscaleChannel(channel));
        const runnable = catalogChannels.filter((channel) => !channelConnectionError(channel, isBuiltinCatsTVChannel(channel) ? beefConnection : null));
        const skipped = catalogChannels.filter((channel) => channelConnectionError(channel, isBuiltinCatsTVChannel(channel) ? beefConnection : null));
        if (!runnable.length) {
            const detail = skipped.map((channel) => `${channel.name || "未命名渠道"}：${channelConnectionError(channel, isBuiltinCatsTVChannel(channel) ? beefConnection : null)}`).join("；");
            message.error(detail || "没有可拉取的个人模型渠道，请先填写有效 Base URL 和 API Key");
            return;
        }
        setChannelLoading("all", true);
        const batch = new Map<string, AbortController>();
        try {
            const results = await Promise.all(
                runnable.map(async (channel) => {
                    const request = requests.current.start(channel.id);
                    batch.set(channel.id, request);
                    try {
                        const result = await fetchChannelModels(channel, true, request.signal);
                        if (!requests.current.current(channel.id, request)) return { channel, result: { models: [], catalog: [] }, error: "", cancelled: true };
                        return { channel, result, error: "" };
                    } catch (error) {
                        if (!requests.current.current(channel.id, request)) return { channel, result: { models: [], catalog: [] }, error: "", cancelled: true };
                        return { channel, result: { models: [], catalog: [] }, error: channelModelFetchErrorMessage(error) };
                    }
                }),
            );
            const latestConfig = useConfigStore.getState().config;
            const successful = results.filter((item) => {
                const latestChannel = latestConfig.channels.find((channel) => channel.id === item.channel.id);
                return Boolean(item.result.models.length && latestChannel && requests.current.current(item.channel.id, batch.get(item.channel.id)!) && channelConnectionSignature(latestChannel) === channelConnectionSignature(item.channel));
            });
            const stale = results.filter((item) => {
                const latestChannel = latestConfig.channels.find((channel) => channel.id === item.channel.id);
                return Boolean(item.result.models.length && (!latestChannel || channelConnectionSignature(latestChannel) !== channelConnectionSignature(item.channel)));
            });
            const failed = results.filter((item) => !item.cancelled && !item.result.models.length);
            if (successful.length) {
                const resultMap = new Map(successful.map((item) => [item.channel.id, item.result] as const));
                const refreshedManagedCatsTV = localMode && successful.some((item) => isBuiltinCatsTVChannel(item.channel));
                const server = refreshedManagedCatsTV ? await getLocalModelConfig() : null;
                const current = useConfigStore.getState().config;
                const nextChannels = current.channels.map((channel) => {
                    if (refreshedManagedCatsTV && isBuiltinCatsTVChannel(channel)) return channel;
                    const fetched = resultMap.get(channel.id);
                    return fetched ? refreshServiceDirectory(channel, fetched, protocols) : channel;
                });
                const updated = withChannels(current, nextChannels);
                replaceConfig(server ? localWorkspaceConfig(normalizeConfigSnapshot({
                    config: mergeManagedCatsTVCatalog(updated, server.config),
                }).config) : updated);
                await flushModelConfig();
                if (getModelConfigPersistenceState().status === "error") throw new Error("模型列表保存失败");
                message.success(`已更新 ${successful.length} 个渠道的模型`);
            }
            const warnings = [
                ...failed.map((item) => `${item.channel.name || "未命名渠道"}：${item.error || "未返回模型"}`),
                ...stale.map((item) => `${item.channel.name || "未命名渠道"}：连接配置已改变，已忽略旧结果`),
                ...skipped.map((channel) => `${channel.name || "未命名渠道"}：${channelConnectionError(channel, isBuiltinCatsTVChannel(channel) ? beefConnection : null)}`),
            ];
            if (warnings.length) message.warning(`${warnings.join("；")}。未更新的渠道已保留原有模型列表`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "批量读取模型失败，原有模型列表未改动");
        } finally {
            for (const [id, request] of batch) requests.current.finish(id, request);
            setChannelLoading("all", false);
        }
    };

    const alerts = <>
        {Object.entries(deleteFailures).map(([id, detail]) => <Alert key={id} type="error" showIcon title={detail} action={<Button onClick={() => void deleteChannel(id)}>重试删除</Button>} />)}
        {partnerSyncWarning ? <Alert className="mb-3" type="warning" showIcon title={partnerSyncWarning} /> : null}
    </>;
    if (!hasChannels || serviceEditor === null) {
        const close = () => setServiceEditor(undefined);
        return <>
            {alerts}
            <ModelServiceEditor startOllama={startOllama} onBack={hasChannels ? close : undefined} onClose={close} onSave={saveService} />
        </>;
    }

    const nameOf = (channel: ModelChannel) => isBuiltinCatsTVChannel(channel) ? PRODUCT_NAME : channel.name || "未命名渠道";
    const canRefresh = (channel: ModelChannel) => channel.enabled !== false && !isTopazUpscaleChannel(channel)
        && (!isBuiltinCatsTVChannel(channel) || beefConnection?.state === "connected");
    const channel = selectedChannel;
    const builtin = channel && isBuiltinCatsTVChannel(channel);
    return <div className="channel-directory">
        {alerts}
        <div className="channel-directory-heading">
            <h3>{english ? "Added services" : "已添加的服务"} <span>{userChannels.length}</span></h3>
            <DirectorySearch value={channelSearch} label={english ? "Search providers" : "搜索服务商"} onChange={setChannelSearch} />
            <Button data-onboarding="add-api" disabled={!!savingId} icon={<Plus size={16} />} title={newPartnerTitle} onClick={() => setServiceEditor(null)}>
                {english ? "Add API" : "添加 API"}
                {newPartners.length > 0 && <span className="settings-partner-new-dot" aria-hidden="true" />}
            </Button>
        </div>
        <div className="channel-directory-providers">
            {filteredChannels.map(item => {
                const name = nameOf(item);
                const active = item.enabled !== false;
                const count = item.models.filter(model => isChannelModelEnabled(item, model)).length;
                const total = item.models.length;
                const countText = active && count !== total ? count + " / " + total : total;
                const address = catalogDisplayAddress(item.baseUrl);
                const official = isBuiltinCatsTVChannel(item);
                return <section key={item.id} aria-label={name} data-onboarding={official ? "official-channel" : undefined}>
                    <div className="channel-directory-row" data-enabled={active}>
                        <button className="channel-directory-open" disabled={!!savingId} type="button" aria-haspopup="dialog"
                            aria-label={name + (english ? " models" : " 模型")} onClick={() => setSelectedChannelId(item.id)}>
                            <span className="service-mark"><ServiceIcon channel={item} size={24} vendors={vendors} /></span>
                            <span className="channel-directory-name">
                                <strong>{name}</strong>
                                <small>
                                    {!active ? english ? "Off · " : "已关闭 · " : null}
                                    {active && count !== total && (english ? "Enabled " : "已启用 ")}
                                    {countText}{english ? " models" : " 个模型"}
                                    {address && <span> · {address}</span>}
                                </small>
                            </span>
                            <ChevronRight className="channel-directory-arrow" size={17} aria-hidden />
                        </button>
                        <Switch aria-label={name + " API"} checked={active} disabled={!!savingId} loading={savingId === item.id}
                            onChange={enabled => void setAvailability(item, { enabled })} />
                    </div>
                    {official && <div className="channel-directory-actions">
                        {catalogSyncFailed && <Button loading={beefBusy} onClick={() => void retryCatalog()}>重试更新模型列表</Button>}
                        <CatsTVConnectionActions connection={beefConnection} busy={beefBusy} onConnect={() => void connect()}
                            onCancel={() => void cancel()} onRetry={() => void connect()} onDisconnect={() => void disconnect()} onWallet={() => void openAccount()} />
                    </div>}
                </section>;
            })}
            {!filteredChannels.length && <p role="status">{english ? "No matching services" : "没有匹配的服务商"}</p>}
        </div>
        <div className="channel-directory-actions">
            {userChannels.length > 1 && <Button type="text" size="small" icon={<RefreshCw size={14} />} loading={loadingChannelIds.includes("all")}
                disabled={!!savingId || loadingChannelIds.length > 0 || !userChannels.some(canRefresh)} onClick={() => void refreshAllModels()}>
                {english ? "Refresh enabled APIs" : "拉取已启用服务的模型"}
            </Button>}
            {onOpenModels && <Button type="text" size="small" data-onboarding="open-model-defaults" onClick={onOpenModels}>默认模型</Button>}
            {onOpenDiagnostics && <Button type="text" size="small" icon={<Bug size={14} />} onClick={onOpenDiagnostics}>问题诊断</Button>}
        </div>
        {channel && <ChannelModelDialog key={channel.id} name={nameOf(channel)} channel={channel} vendors={vendors}
            saving={savingId === channel.id} refreshing={loadingChannelIds.includes(channel.id) || loadingChannelIds.includes("all")}
            onClose={() => setSelectedChannelId(undefined)}
            onSave={disabledModels => void setAvailability(channel, { disabledModels })}
            onDelete={builtin ? undefined : () => deleteChannel(channel.id)}
            onEdit={model => {
                cancelCatalog(channel.id);
                setFocusedModel(model);
                if (builtin) setEditingChannelId(channel.id);
                else setServiceEditor(channel);
                setSelectedChannelId(undefined);
            }}
            onRefresh={canRefresh(channel) ? () => void refreshChannelModels(channel) : undefined}
            details={<>
                <span>{channel.interfaceType && pluginServiceIds.has(channel.interfaceType) ? "插件提供" : channelProtocolLabel(channel)}</span>
                <ChannelStatus channel={channel} persistence={persistence} connection={builtin ? beefConnection : null} />
                {isTopazUpscaleChannel(channel) && <p>从图片或视频节点上方的「AI超分」使用</p>}
                {!builtin && !isTopazUpscaleChannel(channel) && !pluginServiceIds.has(channel.interfaceType || "") && <ChannelRequestAddressLines channel={channel} />}
            </>} />}
        {serviceEditor && <ModelServiceEditor initial={serviceEditor} initialModel={focusedModel} onClose={() => { setServiceEditor(undefined); setFocusedModel(undefined); }} onSave={saveService} />}
        {editingChannelId && userChannels.filter(channel => channel.id === editingChannelId && isBuiltinCatsTVChannel(channel)).map(channel => (
            <ModelEditorModal key={channel.id}
                open
                rootClassName="channel-settings-editor"
                title="编辑官方渠道"
                subtitle={channel.name}
                onClose={closeChannelEditor}
                footer={
                    <div className="model-editor-footer">
                        <span className="text-xs text-foreground/50">{localMode ? "自动保存到本地" : "自动保存到云端"}</span>
                        <div className="model-editor-footer-actions">
                            <Button loading={loadingChannelIds.includes(channel.id)} onClick={() => void refreshChannelModels(channel)}>
                                拉取模型
                            </Button>
                            <Button type="primary" onClick={closeChannelEditor}>完成</Button>
                        </div>
                    </div>
                }
            >
                <div className="model-editor-panel channel-editor-panel">
                    <details className="channel-editor-disclosure">
                        <summary>
                            <span>连接信息</span>
                            <small>应用内置适配</small>
                            <ChevronDown size={14} aria-hidden />
                        </summary>
                        <div className="model-editor-connection-fields grid gap-3 sm:grid-cols-2">
                            <Form.Item label="渠道名称" className="mb-0">
                                <Input value={channel.name} disabled />
                            </Form.Item>
                            <Form.Item label="目录连接类型" className="mb-0">
                                <Input value={channel.apiFormat === "gemini" ? "Gemini" : "OpenAI"} disabled />
                            </Form.Item>
                            <Form.Item label="Base URL" className="mb-0 sm:col-span-2">
                                <Input value={channel.baseUrl} disabled />
                            </Form.Item>
                            <Form.Item label="账号连接" className="mb-0 sm:col-span-2">
                                <p className="m-0 text-sm leading-6 text-foreground/80">{catsTVConnectionLabel(beefConnection)}</p>
                                {beefConnection?.balance === "zero" ? <p className="mt-1 text-xs leading-5 text-foreground/55">余额为 0 时仍可查看模型。</p> : null}
                            </Form.Item>
                            <div className="sm:col-span-2">
                                <ChannelHeadersEditor value={channel.headers} onChange={(headers) => updateChannel(channel.id, { headers })} />
                            </div>
                        </div>
                    </details>
                    <details className="channel-editor-disclosure" open={!channel.models.length || undefined}>
                        <summary>
                            <span>管理模型列表</span>
                            <small>{channel.models.length} 个模型</small>
                            <ChevronDown size={14} aria-hidden />
                        </summary>
                        <Form.Item label="模型列表" htmlFor={`channel-${channel.id}-models`} className="mb-0">
                            <Select
                                id={`channel-${channel.id}-models`}
                                mode="tags"
                                showSearch
                                allowClear
                                maxTagCount="responsive"
                                tokenSeparators={[",", "\n"]}
                                placeholder="输入模型名，或点击拉取模型"
                                value={channel.models}
                                onChange={(models) => updateChannel(channel.id, { models: uniqueModels(models) })}
                            />
                        </Form.Item>
                    </details>
                    <ChannelModelSettings compact channel={channel} onChange={(modelProfiles) => updateChannel(channel.id, { modelProfiles })} />
                </div>
            </ModelEditorModal>
        ))}
    </div>;
}

export function channelValidationError(channel: ModelChannel, connection?: CatsTVConnectionSummary | null) {
    return channelConnectionError(channel, connection) || validateChannelHeaders(channel.headers) || (!channel.models.length ? "请添加至少一个模型" : "");
}

export function isChannelReady(channel: ModelChannel) {
    return channel.models.some(id => isChannelModelEnabled(channel, id)) && !channelValidationError(channel);
}

function ChannelStatus({ channel, persistence, connection }: { channel: ModelChannel; persistence: ModelConfigPersistenceState; connection?: CatsTVConnectionSummary | null }) {
    const receipts = useModelConnectionTests((state) => state.receipts);
    const tested = channel.models.map((model) => currentModelConnectionReceipt(receipts, channel, model));
    const passed = tested.filter((result) => result?.success).length;
    const failed = tested.filter((result) => result && !result.success).length;
    const error = channelValidationError(channel, connection);
    const label = modelConfigChannelStatusLabel(channel, persistence, connection);
    const testLabel = failed ? `${failed} 个模型测试失败` : passed ? `${passed}/${channel.models.length} 个模型测试通过` : label;
    return (
        <span className={`settings-channel-status ${error || failed ? "is-warning" : "is-ready"}`}>
            <i aria-hidden="true" />
            {isBuiltinCatsTVChannel(channel) ? label : error || (persistence.status === "saving" || persistence.status === "error" ? label : testLabel)}
        </span>
    );
}


export function modelConfigChannelStatusLabel(channel: ModelChannel, persistence: ModelConfigPersistenceState, connection?: CatsTVConnectionSummary | null) {
    if (isBuiltinCatsTVChannel(channel)) {
        if (connection?.state === "connected") return catsTVConnectionLabel(connection);
        if (connection?.state && connection.state !== "disconnected") return catsTVConnectionLabel(connection);
        if (channelHasManagedCatsTVCredential(channel)) return "待确认连接";
        return "未连接";
    }
    if (!channelHasGenerationCredential(channel) && !channelAllowsEmptyAPIKey(channel)) return "待配置";
    if (persistence.status === "saving") return "保存中";
    if (persistence.status === "error") return "保存失败";
    if (persistence.status === "saved") return "已保存 · 尚未测试";
    return "尚未测试";
}


export function modelConfigChannelPresentation(channel: ModelChannel) {
    const builtin = isBuiltinCatsTVChannel(channel);
    return {
        builtin,
        deletable: !builtin,
        adapterLabel: builtin ? "应用内置适配" : "",
    };
}


function uniqueModels(models: string[]) {
    return Array.from(new Set(models.map((model) => model.trim()).filter(Boolean)));
}

function channelModelFetchErrorMessage(error: unknown) {
    if (getTransportFailureKind(error) === "timeout") return "读取模型目录超时，请检查地址和网络后重试；也可以手动添加模型 ID";
    const detail = error instanceof Error ? error.message : "读取模型失败";
    if (detail.includes("不允许访问本机") || detail.includes("不允许访问保留地址")) return `${detail}；可信私网服务需由部署管理员配置 CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS`;
    return `${detail}；也可以直接在模型列表中手动输入模型名`;
}

function channelConnectionError(channel: ModelChannel, connection?: CatsTVConnectionSummary | null) {
    const baseUrl = channel.baseUrl.trim();
    if (!baseUrl) return "请填写 Base URL";
    try {
        const parsed = new URL(isRawChannelBaseUrl(baseUrl) ? cleanChannelBaseUrl(baseUrl) : baseUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "Base URL 只支持 HTTP 或 HTTPS";
        if (parsed.hash) return "Base URL 格式不正确";
    } catch {
        return "Base URL 格式不正确";
    }
    if (isBuiltinCatsTVChannel(channel)) {
        if (connection?.state === "connected" || channelHasManagedCatsTVCredential(channel)) return "";
        return `请先连接 ${PRODUCT_NAME}`;
    }
    if (!channelHasGenerationCredential(channel) && !channelAllowsEmptyAPIKey(channel)) return "请填写 API Key / Access Key";
    if (requiresSecretKey(channel) && !channel.secretKey?.trim()) return "当前协议需要填写 Secret Key";
    return "";
}

function channelConnectionSignature(channel: ModelChannel) {
    return [channel.baseUrl.trim(), channel.referenceAssetOrigin?.trim() || "", channel.apiKey.trim(), channel.secretKey?.trim() || "", channel.apiFormat, JSON.stringify(channel.headers || [])].join("\n");
}

function channelProtocolLabel(channel: ModelChannel) {
    if (isTopazUpscaleChannel(channel)) return "fal · Topaz 专用超分";
    if (channelAllowsEmptyAPIKey(channel)) return "无需密钥";
    return channel.apiFormat === "gemini" ? "Gemini 原生" : "OpenAI 兼容";
}

function requiresSecretKey(channel: ModelChannel) {
    return channel.modelProfiles?.some((item) => item.protocol?.startsWith("volcengine-jimeng-")) === true;
}
