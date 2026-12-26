import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert, Button, Checkbox, Form, Input, Segmented, Select, Spin } from "antd";
import { ArrowLeft, Check, ChevronDown, ExternalLink, KeyRound, Pencil, Search, Settings2, Sparkles, ShieldCheck, Trash2 } from "lucide-react";
import { AppModal } from "@/components/ui/product/app-modal";
import { useInterfaceLanguage } from "@/stores/use-interface-language";
import { ChannelHeadersEditor, validateChannelHeaders } from "@/components/channel-headers-editor";
import { fetchChannelModels, type ChannelModelFetchResult } from "@/services/api/image-models";
import { fetchPluginProviderCatalog } from "@/services/api/plugin-catalog";
import { getDesktopAppBinding } from "@/services/desktop-runtime";
import { setPluginActivation, syncPartnerCatalogFromBackend, syncPluginsFromBackend } from "@/services/plugin-sync";
import { isDesktopShellOrigin } from "@/lib/desktop-shell";
import { mergeFetchedChannelModelProfiles, type ChannelModelCatalogItem } from "@/lib/channel-model-catalog";
import { normalizeChannelBaseUrl } from "@/lib/channel-url";
import { builtinProtocolsAvailable, getBuiltinPresetsVersion, livePartnerSyncIssues, markPartnersNoticed, subscribeBuiltinPresets } from "@/lib/builtin-service-presets";
import { channelAllowsEmptyAPIKey, isOfferedService, CAPABILITY_LABELS, MODEL_SERVICE_PRESETS, createPluginServiceChannel, createServicePresetChannel, createVendorPresetChannel, isBuiltinPresetService, isTopazUpscaleChannel, partnerServicePresets, pluginServices, presetCatalogFor, presetKeysUrl, presetModelCount, presetPluginId, presetPromoText, builtinPresetDescription, builtinPresetIntro, serviceConnectionError, serviceModelProfile, servicePresetFor, standardServicePresets, vendorPresetFor, ollamaPreset, serviceVendorShortcuts, isLocalVendor, type ModelServicePresetId, type VendorPreset } from "@/lib/model-service-presets";
import { capabilityForAssignedProtocol, hasUserModelCapability } from "@/lib/model-capabilities";
import { serviceCredentialGuide } from "@/lib/service-credentials";
import type { ModelProtocolDefinition } from "@/lib/model-protocols";
import type { ModelCapability, ModelChannel } from "@/stores/use-config-store";
import { ChannelModelSettings } from "./channel-model-settings";
import { includePausedModels } from "./service-model-directory";
import { ChannelRequestAddressBlocks } from "./channel-request-addresses";
import { currentModelConnectionReceipt, modelTestStatus, modelTestSummary, useModelConnectionTests } from "@/stores/use-model-connection-tests";
import { ModelServicePicker, LocalServiceHelp, ProviderMark } from "./model-service-shortcuts";
import { ServiceAssistantPanel } from "./service-assistant-panel";
import type { ConnectionProposal } from "@/lib/service-assistant";
import "./model-service-editor.css";
import { getTransportFailureKind } from "@/services/api/request";

export function removeManualModelEntry(channel: ModelChannel, catalog: ChannelModelCatalogItem[], id: string) {
    return {
        catalog: catalog.filter((item) => item.id !== id),
        channel: {
            ...channel,
            models: channel.models.filter((model) => model !== id),
            disabledModels: channel.disabledModels?.filter((model) => model !== id),
            modelProfiles: (channel.modelProfiles || []).filter((profile) => profile.model !== id),
        },
    };
}

export function updateManualModelEntry(options: {
    channel: ModelChannel;
    catalog: ChannelModelCatalogItem[];
    previousId: string;
    nextId: string;
    capability: ModelCapability;
    protocols: ModelProtocolDefinition[];
    withSiblingProtocol?: (channel: ModelChannel, profile: NonNullable<ModelChannel["modelProfiles"]>[number]) => NonNullable<ModelChannel["modelProfiles"]>[number];
}): { error?: string; catalog: ChannelModelCatalogItem[]; channel: ModelChannel; profile?: NonNullable<ModelChannel["modelProfiles"]>[number] } {
    const { channel, catalog, previousId, capability, protocols } = options;
    const nextId = options.nextId.trim();
    if (!nextId) return { error: "请填写模型 ID", catalog, channel };
    if (nextId !== previousId && catalog.some((candidate) => candidate.id === nextId)) {
        return { error: "这个模型已在列表中", catalog, channel };
    }
    const prevItem = catalog.find((candidate) => candidate.id === previousId) || { id: previousId };
    const nextItem: ChannelModelCatalogItem = {
        ...prevItem,
        id: nextId,
        displayName: prevItem.displayName === previousId ? undefined : prevItem.displayName,
        modelType: capability,
    };
    const prevProfile = (channel.modelProfiles || []).find((p) => p.model === previousId);
    const strippedDraft = { ...channel, modelProfiles: (channel.modelProfiles || []).filter((p) => p.model !== previousId) };
    const resolveSibling = options.withSiblingProtocol ?? ((_, profile) => profile);
    const nextProfile = prevProfile && prevProfile.capability === capability
        ? resolveSibling(strippedDraft, {
            ...prevProfile,
            model: nextId,
            routingSource: "user",
            displayName: prevProfile.displayName === previousId ? undefined : prevProfile.displayName,
        })
        : resolveSibling(strippedDraft, { ...serviceModelProfile(strippedDraft, nextItem, protocols, capability), routingSource: "user" });
    return {
        catalog: catalog.map((item) => item.id === previousId ? nextItem : item),
        channel: {
            ...channel,
            models: [...new Set(channel.models.map((m) => m === previousId ? nextId : m))],
            disabledModels: channel.disabledModels?.map((m) => m === previousId ? nextId : m),
            modelProfiles: [...(channel.modelProfiles || []).filter((p) => p.model !== previousId && p.model !== nextId), nextProfile],
        },
        profile: nextProfile,
    };
}

export function refreshNewBuiltinDraftProfiles(current: ModelChannel, protocols: ModelProtocolDefinition[]): ModelChannel {
    const preset = servicePresetFor(current);
    if (!isBuiltinPresetService(preset)) return current;
    const presetItems = presetCatalogFor(preset);
    const presetIds = new Set(presetItems.map((item) => item.id));
    const existingByModel = new Map((current.modelProfiles || []).map((item) => [item.model, item]));
    const refreshed = presetItems.map((item) => {
        const previous = existingByModel.get(item.id);
        if (previous && previous.protocol && (hasUserModelCapability(previous) || previous.defaultOptions)) {
            return previous;
        }
        return serviceModelProfile(current, item, protocols);
    });
    const extras = (current.modelProfiles || []).filter((item) => !presetIds.has(item.model));
    const nextProfiles = [...refreshed, ...extras];
    if (JSON.stringify(current.modelProfiles || []) === JSON.stringify(nextProfiles)) {
        return current;
    }
    return { ...current, modelProfiles: nextProfiles };
}

type EditorProps = {
    initial?: ModelChannel;
    startOllama?: boolean;
    initialModel?: string;
    onBack?: () => void;
    onClose: () => void;
    onSave: (channel: ModelChannel, presetId?: ModelServicePresetId) => Promise<void>;
};

type NewService = {
    channel: ModelChannel;
    presetId: ModelServicePresetId;
    vendor?: VendorPreset;
    assisted?: boolean;
};

export function ModelServiceEditor({ startOllama, initial, initialModel, onClose, onSave, onBack }: EditorProps) {
    const [choice, setChoice] = useState<NewService | undefined>(() => {
        const vendor = startOllama && ollamaPreset;
        if (vendor) return { channel: { ...createVendorPresetChannel(vendor), apiKey: "ollama" }, presetId: "compatible", vendor };
    });
    const [protocols, setProtocols] = useState<ModelProtocolDefinition[]>([]);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const revision = useSyncExternalStore(subscribeBuiltinPresets, getBuiltinPresetsVersion, getBuiltinPresetsVersion);
    const partners = partnerServicePresets().filter(item => isOfferedService(item.id));
    const partnerIds = partners.map(item => item.id).join(",");
    useEffect(() => {
        if (!initial && partnerIds) markPartnersNoticed(partnerIds.split(","));
    }, [initial, partnerIds]);

    useEffect(() => {
        if (!initial || isBuiltinPresetService(servicePresetFor(initial))) {
            void syncPartnerCatalogFromBackend({ retryFailed: true }).catch(() => undefined);
        }
    }, [initial]);

    useEffect(() => {
        if (initial && isTopazUpscaleChannel(initial)) return;
        let cancelled = false;
        setLoading(true);
        setFailed(false);
        void fetchPluginProviderCatalog("user.custom-channel")
            .then(items => { if (!cancelled) setProtocols(items); })
            .catch(() => { if (!cancelled) setFailed(true); })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [revision, attempt, initial]);

    const retry = failed && <Alert type="error" showIcon title="无法读取模型能力" action={<Button size="small" onClick={() => setAttempt(value => value + 1)}>重试</Button>} />;
    const channel = initial ?? choice?.channel;
    return <>
        {!initial && <ModelServicePicker partners={partners} vendors={serviceVendorShortcuts(protocols)} plugins={pluginServices(protocols)}
            onBack={onBack}
            onPreset={({ id }, assisted) => setChoice({ channel: createServicePresetChannel(id, undefined, protocols), presetId: id, assisted })}
            onVendor={vendor => setChoice({ channel: createVendorPresetChannel(vendor), presetId: "compatible", vendor })}
            onPlugin={plugin => setChoice({ channel: createPluginServiceChannel(plugin), presetId: "compatible" })} />}
        {!channel && retry}
        {channel && <ServiceConnection key={channel.id} channel={channel} choice={choice} initialModel={initialModel}
            protocols={protocols} setProtocols={setProtocols} protocolLoading={loading || failed} retry={retry}
            onClose={initial ? onClose : () => setChoice(undefined)}
            onSave={async saved => {
                // 只有明确选用合作方预设时才合并渠道。手动接入同一域名的不同账号也应独立。
                await onSave(saved, choice?.presetId ?? "compatible");
                setChoice(undefined);
                onClose();
            }} />}
    </>;
}

function ServiceConnection({ channel, choice, initialModel, protocols, setProtocols, protocolLoading, retry, onClose, onSave }: Omit<EditorProps, "initial" | "onBack"> & {
    channel: ModelChannel;
    choice?: NewService;
    protocols: ModelProtocolDefinition[];
    setProtocols: (items: ModelProtocolDefinition[]) => void;
    protocolLoading: boolean;
    retry: React.ReactNode;
}) {
    const initial = choice ? undefined : channel;
    const [draft, setDraft] = useState<ModelChannel>(() => structuredClone(channel));
    const presetId = choice?.presetId ?? servicePresetFor(channel);
    const [step, setStep] = useState(initial ? 1 : 0);
    const [assisting, setAssisting] = useState(Boolean(choice?.assisted));
    const english = useInterfaceLanguage(state => state.language === "en-US");
    const [assistedModel, setAssistedModel] = useState("");
    const [advanced, setAdvanced] = useState(false);
    const [catalog, setCatalog] = useState<ChannelModelCatalogItem[]>(() => {
        const presetItems = presetCatalogFor(presetId);
        const byId = new Map(presetItems.map((item) => [item.id, item]));
        for (const id of initial?.models || []) if (!byId.has(id)) byId.set(id, { id });
        return [...byId.values()];
    });
    const [sourceCatalogIds, setSourceCatalogIds] = useState<Set<string>>(() =>
        new Set((presetCatalogFor(presetId)).map((item) => item.id)),
    );
    const [catalogRead, setCatalogRead] = useState(false);

    const [busy, setBusy] = useState(false);
    const [saving, setSaving] = useState(false);
    const catalogRequest = useRef<AbortController | null>(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState("all");
    const [manualName, setManualName] = useState("");
    // 目录读不到时只能手填模型 ID，类型由用户自己选：默认选「文本」会让
    // doubao-seedance-2.5 这类视频模型按文本存下来，而模型名猜类型被评审否掉了
    // （qwen3-omni-flash 就是文本模型）。每加一个模型都重新选一次，避免上一次的
    // 视频类型被悄悄带到下一个文本模型上。
    const [manualCapability, setManualCapability] = useState<ModelCapability>();
    const [editingManualId, setEditingManualId] = useState<string | null>(null);
    const [editingCapabilities, setEditingCapabilities] = useState(Boolean(initialModel));
    const [focusModel, setFocusModel] = useState<{ model: string; token: number } | null>(initialModel ? { model: initialModel, token: 0 } : null);
    const alive = useRef(true);
    const receipts = useModelConnectionTests((state) => state.receipts);
    // 凭证字段名跟着模型实际使用的协议走：AK/SK 签名和 Agent Plan 专属 Key
    // 都不能沿用「API Key」这一个名字。
    const credential = serviceCredentialGuide(draft, protocols);
    const keyOptional = channelAllowsEmptyAPIKey(draft, protocols);

    useEffect(() => {
        alive.current = true;
        return () => { alive.current = false; catalogRequest.current?.abort(); };
    }, []);

    useEffect(() => {
        if (!initial && isBuiltinPresetService(presetId)) {
            setDraft(current => refreshNewBuiltinDraftProfiles(current, protocols));
        }
    }, [initial, presetId, protocols]);
    // 需要两个密钥时，把已有的高级设置展开，否则用户只填了 AK 就点了保存。
    useEffect(() => {
        if (credential.secretKeyRequired) setAdvanced(true);
    }, [credential.secretKeyRequired]);

    const patch = (value: Partial<ModelChannel>) => {
        setDraft((current) => ({ ...current, ...value }));
        setError("");
        setCatalogRead(false);
    };
    const applyProposal = ({ name, baseUrl, apiFormat, item, profile }: ConnectionProposal) => {
        const changed = normalizeChannelBaseUrl(draft.baseUrl) !== baseUrl;
        // Never carry credentials or model metadata across service addresses.
        const next = changed ? { ...draft, apiKey: "", secretKey: "", headers: [], referenceAssetOrigin: "",
            models: [], modelProfiles: [] } : draft;
        if (changed) setSourceCatalogIds(new Set());
        const remaining = changed ? [] : catalog;
        setCatalog(item ? [item, ...remaining.filter(entry => entry.id !== item.id)] : remaining);
        patch({ ...next, name, baseUrl, apiFormat, ...(item && profile ? {
            models: [...new Set([...next.models, item.id])],
            modelProfiles: [...(next.modelProfiles || []).filter(entry => entry.model !== item.id), profile],
        } : {}) });
        setAssistedModel(item?.id || "");
        if (changed && choice?.channel.baseUrl) setAdvanced(true);
        setQuery("");
        setFilter("all");
        setNotice("");
        setAssisting(false);
    };
    const validateConnection = (requireCredential = true, channel: ModelChannel = draft) => {
        const problem = serviceConnectionError(channel, { protocols, requireCredential }) || validateChannelHeaders(channel.headers);
        if (problem) {
            setError(problem);
            if (channel.headers?.length || channel.referenceAssetOrigin || credential.secretKeyRequired) setAdvanced(true);
        }
        return !problem;
    };
    const applyCatalog = (result: ChannelModelFetchResult) => {
        const byId = new Map(catalog.map((item) => [item.id, item]));
        for (const item of result.catalog) byId.set(item.id, item);
        for (const id of result.models) if (!byId.has(id)) byId.set(id, { id });
        const fetchedIds = new Set([...result.models, ...result.catalog.map((item) => item.id)]);
        setSourceCatalogIds((current) => new Set([...current, ...fetchedIds]));
        const next = [...byId.values()];
        const profiles = next.map((item) => serviceModelProfile(draft, item, protocols));
        // Catalog refresh enriches new entries; explicitly configured profiles win.
        const enriched = mergeFetchedChannelModelProfiles({ ...draft, modelProfiles: [] }, result.catalog);
        const existingByModel = new Map((draft.modelProfiles ?? []).map((item) => [item.model, item]));
        setDraft((current) => ({ ...current, modelProfiles: profiles.map((profile) => {
            if (protocols.some((item) => item.value === profile.protocol && item.module)) return profile;
            const previous = existingByModel.get(profile.model);
            const metadata = enriched.find((item) => item.model === profile.model);
            if (!metadata?.capabilityConfig || profile.routingSource === "user" || metadata.capability !== profile.capability || hasUserModelCapability(previous)) return profile;
            if (previous?.capabilityConfig && previous.capability === profile.capability && !metadata.imageCapabilitiesVersion && !metadata.videoCapabilitiesVersion) return profile;
            return { ...profile, capabilityConfig: metadata.capabilityConfig };
        }) }));
        setCatalog(next);
        setCatalogRead(true);
        setNotice(result.models.length ? `已读取 ${result.models.length} 个模型，勾选你要使用的模型；列表里没有的模型可以在下面直接填 ID 添加。` : "服务没有返回模型，在下面填写模型 ID 再点「添加」。");
        setStep(1);
    };
    const fetchModels = async () => {
        if (busy || protocolLoading || isTopazUpscaleChannel(draft)) return;
        if (!validateConnection()) return;
        catalogRequest.current?.abort();
        const request = new AbortController();
        catalogRequest.current = request;
        setBusy(true);
        setError("");
        setNotice("");
        try {
            const result = await fetchChannelModels(draft, true, request.signal);
            if (alive.current && !request.signal.aborted) applyCatalog(result);
        } catch (failure) {
            if (alive.current && !request.signal.aborted) {
                setError(getTransportFailureKind(failure) === "timeout" ? "读取模型目录超时，请检查地址和网络后重试" : failure instanceof Error ? failure.message : "读取模型失败");
                // 第二步没有「手动添加模型」按钮，只有下方的模型 ID 输入框；提示要跟着当前步骤走。
                setNotice(servicePresetFor(draft) === "ark"
                    ? `火山方舟不提供 OpenAI 格式的模型目录，${step === 0 ? "点「手动添加模型」" : "在下面填写模型 ID"}手动填写。`
                    : `读不到模型目录时仍可手动添加模型 ID，${step === 0 ? "点「手动添加模型」" : "在下面填写"}继续；生成仍需要正确的服务地址、凭证和接口格式。`);
            }
        } finally { if (alive.current) setBusy(false); }
    };
    const withSiblingProtocol = (channel: ModelChannel, profile: NonNullable<ModelChannel["modelProfiles"]>[number]): NonNullable<ModelChannel["modelProfiles"]>[number] => {
        if (profile.protocol) return profile;
        const selected = new Set(channel.models);
        const siblingProtocols = [...new Set(
            (channel.modelProfiles || [])
                .filter((item) => item.model !== profile.model && selected.has(item.model) && item.capability === profile.capability && item.protocol && item.protocol !== "full-video")
                .map((item) => item.protocol!),
        )];
        if (siblingProtocols.length !== 1) return profile;
        const definition = protocols.find((item) => item.value === siblingProtocols[0] && item.capability === profile.capability && item.enabled !== false);
        if (!definition) return profile;
        return {
            ...profile,
            protocol: definition.value,
            authType: definition.authType,
            ...capabilityForAssignedProtocol(profile, definition.value, protocols, { keepNonMediaExisting: true }),
        };
    };
    const changeModelCapability = (id: string, capability: ModelCapability) => {
        const existingItem = catalog.find((candidate) => candidate.id === id) || { id };
        const nextItem: ChannelModelCatalogItem = { ...existingItem, modelType: capability };
        const profile = withSiblingProtocol(draft, { ...serviceModelProfile(draft, nextItem, protocols, capability),
            routingSource: "user", imageCapabilitiesVersion: undefined, videoCapabilitiesVersion: undefined,
            mediaCapabilities: undefined, mediaCapabilitiesVersion: undefined });
        setCatalog((current) => current.some((item) => item.id === id) ? current.map((item) => item.id === id ? nextItem : item) : [...current, nextItem]);
        setDraft((current) => ({ ...current, modelProfiles: [...(current.modelProfiles || []).filter((p) => p.model !== id), profile] }));
        if (draft.models.includes(id) && !profile.protocol) {
            setNotice("请在高级模型设置中，为这个模型选择服务商要求的接口格式。");
            setEditingCapabilities(true);
        }
        setError("");
    };
    const toggleModel = (id: string, enabled: boolean) => {
        const item = catalog.find((candidate) => candidate.id === id) || { id };
        const profile = withSiblingProtocol(draft, serviceModelProfile(draft, item, protocols));
        setDraft((current) => ({ ...current, models: enabled ? [...new Set([...current.models, id])] : current.models.filter((model) => model !== id), modelProfiles: [...(current.modelProfiles || []).filter((p) => p.model !== id), profile] }));
        if (enabled && !profile.protocol) {
            setNotice("请在高级模型设置中，按服务商文档选择接口格式。视频接口的地址和格式可能不同。");
            setEditingCapabilities(true);
        }
        setError("");
    };
    const startEditManual = (id: string) => {
        const item = catalog.find((candidate) => candidate.id === id) || { id };
        const profile = serviceModelProfile(draft, item, protocols);
        setEditingManualId(id);
        setManualName(id);
        setManualCapability(profile.capability);
        setError("");
    };
    const cancelEditManual = () => {
        setEditingManualId(null);
        setManualName("");
        setManualCapability(undefined);
        setError("");
    };
    const removeManualModel = (id: string) => {
        const next = removeManualModelEntry(draft, catalog, id);
        setCatalog(next.catalog);
        setDraft(next.channel);
        if (editingManualId === id) {
            setEditingManualId(null);
            setManualName("");
            setManualCapability(undefined);
        }
        if (focusModel?.model === id) setFocusModel(null);
        setError("");
    };
    const submitManual = () => {
        const id = manualName.trim();
        if (!id) return;
        if (!manualCapability) { setError(editingManualId ? "请先选择模型类型，再保存修改" : "请先选择模型类型，再点「添加」"); return; }
        if (editingManualId !== null) {
            const updated = updateManualModelEntry({
                channel: draft,
                catalog,
                previousId: editingManualId,
                nextId: id,
                capability: manualCapability,
                protocols,
                withSiblingProtocol,
            });
            if (updated.error) { setError(updated.error); return; }
            if (updated.profile && !updated.profile.protocol) {
                setNotice("请在高级模型设置中，为这个模型选择服务商要求的接口格式。");
                setEditingCapabilities(true);
            }
            setCatalog(updated.catalog);
            setDraft(updated.channel);
            if (focusModel?.model === editingManualId) setFocusModel({ model: id, token: focusModel.token + 1 });
            setEditingManualId(null);
            setManualName("");
            setManualCapability(undefined);
            setError("");
            return;
        }
        const existingItem = catalog.find((candidate) => candidate.id === id);
        const existingCapability = existingItem ? serviceModelProfile(draft, existingItem, protocols).capability : undefined;
        if (draft.models.includes(id) && existingCapability === manualCapability) { setError("这个模型已在列表中"); return; }
        const nextItem: ChannelModelCatalogItem = { ...(existingItem || { id }), modelType: manualCapability };
        const profile = withSiblingProtocol(draft, { ...serviceModelProfile(draft, nextItem, protocols, manualCapability), routingSource: "user" });
        if (!profile.protocol) {
            setNotice("请在高级模型设置中，为这个模型选择服务商要求的接口格式。");
            setEditingCapabilities(true);
        }
        setCatalog((current) => current.some((item) => item.id === id) ? current.map((item) => item.id === id ? nextItem : item) : [...current, nextItem]);
        setDraft((current) => ({ ...current, models: current.models.includes(id) ? current.models : [...current.models, id], modelProfiles: [...(current.modelProfiles || []).filter((p) => p.model !== id), profile] }));
        setManualName("");
        setManualCapability(undefined);
        setError("");
    };
    const save = async () => {
        if (busy) return;
        if (!validateConnection()) { setStep(0); return; }
        if (!draft.models.length) { setError("请至少选择或添加一个模型"); return; }
        const profiles = isTopazUpscaleChannel(draft) ? draft.modelProfiles || [] : draft.models.map((id) => withSiblingProtocol(draft, serviceModelProfile(draft, catalog.find((item) => item.id === id) || { id }, protocols)));
        const missing = profiles.find((profile) => !profile.protocol);
        if (missing) {
            setError(`${missing.model} 还需要选择接口格式，请打开高级模型设置`);
            setEditingCapabilities(true);
            setFocusModel((current) => ({ model: missing.model, token: (current?.token || 0) + 1 }));
            return;
        }
        // 没单独配置协议的模型会在上面补成预设协议，所以凭证要按真正提交的 profiles 再查一次，
        // 否则「旧连接里的文本模型 + Agent Plan 视频模型」这种混用会被漏过去。
        if (!validateConnection(true, { ...draft, modelProfiles: profiles })) { setStep(0); return; }
        setBusy(true);
        setSaving(true);
        setError("");
        try {
            const connection = {
                ...draft, name: draft.name.trim() || "我的模型服务", baseUrl: normalizeChannelBaseUrl(draft.baseUrl),
                apiKey: draft.apiKey.trim(), secretKey: draft.secretKey?.trim(), modelProfiles: profiles,
                disabledModels: draft.disabledModels?.filter(id => draft.models.includes(id)),
            };
            const available = catalogRead && !initial ? catalog.filter(item => sourceCatalogIds.has(item.id)) : [];
            await onSave(includePausedModels(connection, available, protocols));
        } catch (failure) { setError(failure instanceof Error ? failure.message : "保存失败，请重试"); }
        finally { if (alive.current) { setBusy(false); setSaving(false); } }
    };
    const visibleModels = catalog.filter((item) => {
        const profile = serviceModelProfile(draft, item, protocols);
        return `${item.id} ${item.displayName || ""}`.toLowerCase().includes(query.toLowerCase()) && (filter === "all" || profile.capability === filter);
    });
    const suggestedProfile = assistedModel && draft.models.includes(assistedModel)
        ? draft.modelProfiles?.find(profile => profile.model === assistedModel) : undefined;
    const suggestedProtocol = suggestedProfile?.protocol && protocols.find(protocol =>
        protocol.value === suggestedProfile.protocol && protocol.capability === suggestedProfile.capability);

    const selectedPreset = MODEL_SERVICE_PRESETS.find((item) => item.id === presetId) ?? standardServicePresets()[0];
    const presetWebsite = selectedPreset.website;
    const pluginServiceList = pluginServices(protocols);
    const pluginService = pluginServiceList.find((item) => item.value === draft.interfaceType);
    const vendor = choice ? choice.vendor : vendorPresetFor(channel, serviceVendorShortcuts(protocols));
    const localVendor = vendor && isLocalVendor(vendor);
    const builtinReady = !isBuiltinPresetService(presetId) || builtinProtocolsAvailable(presetId, protocols);
    const builtinPluginWarning = isBuiltinPresetService(presetId) && !protocolLoading && !builtinReady
        ? `${selectedPreset.name} 的预置协议暂不可用。`
        : "";
    const partnerSyncIssues = !initial ? livePartnerSyncIssues().filter(item => isOfferedService(item.id)) : [];
    const partnerSyncWarning = partnerSyncIssues.length > 0
        ? partnerSyncIssues.map((item) => `${item.name}：${item.error}`).join("；")
        : "";
    const activeKeysUrl = !pluginService && !vendor && isOfferedService(presetId) ? presetKeysUrl(presetId) : undefined;
    const activePromoText = !pluginService && !vendor && isOfferedService(presetId) ? presetPromoText(presetId) : undefined;

    const quick = choice && !localVendor && (Boolean(choice.vendor) || ["openai", "gemini", "ark"].includes(presetId));
    const custom = choice && !channel.name;
    const title = initial ? `管理 ${initial.name}` : custom ? (english ? "Add a third-party service" : "添加第三方模型服务")
        : (english ? "Connect " : "连接 ") + channel.name;
    const nameField = <Form.Item label={english ? "Connection name" : "连接名称"}>
        <Input aria-label={english ? "Connection name" : "连接名称"} placeholder={english ? "My model service" : "例如：我的模型服务"} value={draft.name} onChange={event => patch({ name: event.target.value })} />
    </Form.Item>;
    const urlField = <Form.Item label={english ? "Base URL" : "服务地址"} help={english ? "Appends /v1 by default. End with # to skip." : "默认补齐 /v1，无版本前缀时在地址末尾加 #"}>
        <Input aria-label={english ? "Base URL" : "服务地址"} inputMode="url" placeholder="https://api.example.com/v1" value={draft.baseUrl} onChange={event => patch({ baseUrl: event.target.value })} />
    </Form.Item>;

    if (isTopazUpscaleChannel(draft)) return <AppModal open centered width={520} title="fal · Topaz 专用超分" footer={null} closable={!saving} keyboard={!saving} mask={{ closable: false }} onCancel={onClose}>
        <Form layout="vertical" requiredMark={false} disabled={saving} className="pt-2" onFinish={() => void save()}>
            <p className="mb-4 text-sm text-foreground/65">从图片或视频节点上方的「AI超分」使用。</p>
            <Form.Item label="渠道名称"><Input aria-label="渠道名称" value={draft.name} onChange={event => patch({ name: event.target.value })} /></Form.Item>
            <Form.Item label="API Key"><Input.Password prefix={<KeyRound size={15} />} aria-label="API Key" autoComplete="new-password" placeholder={draft.hasApiKey ? "已保存密钥；填写以替换" : "粘贴 fal API Key"} value={draft.apiKey} onChange={event => patch({ apiKey: event.target.value })} /></Form.Item>
            <Form.Item label="服务地址"><Input aria-label="服务地址" value={draft.baseUrl} onChange={event => patch({ baseUrl: event.target.value })} /></Form.Item>
            <p className="mb-4 text-sm text-foreground/65">已配置 {draft.models.length} 个超分接口</p>
            {error ? <Alert className="mb-4" type="error" title={error} /> : null}
            <div className="flex justify-end gap-2"><Button onClick={onClose}>取消</Button><Button type="primary" htmlType="submit" loading={saving}>保存</Button></div>
        </Form>
    </AppModal>;
    const enableService = async () => {
        const id = presetPluginId(presetId);
        if (busy || !id) return;
        setBusy(true);
        setError("");
        try {
            const { plugins, states } = await syncPluginsFromBackend();
            const plugin = plugins.find(item => item.manifest.id === id);
            if (!plugin) throw new Error("找不到此服务的接口插件。");
            if (!states[id]?.effectiveEnabled) {
                if (!states[id]?.canToggle) throw new Error(states[id]?.blockedReason || "此服务无法启用。");
                await setPluginActivation(id, true, plugin.management.activationScope);
            }
            const next = await fetchPluginProviderCatalog("user.custom-channel");
            if (alive.current) setProtocols(next);
            if (!builtinProtocolsAvailable(presetId, next)) throw new Error("服务协议仍不可用，请检查连接后重试。");
        } catch (error) {
            if (alive.current) setError(error instanceof Error ? error.message : "启用服务失败");
        } finally {
            if (alive.current) setBusy(false);
        }
    };

    const openPartnerKeysPage = (event: React.MouseEvent<HTMLAnchorElement>) => {
        const targetUrl = event.currentTarget.href;
        const desktopOpen = isDesktopShellOrigin() ? getDesktopAppBinding()?.OpenPartnerKeysURL : undefined;
        if (desktopOpen) {
            event.preventDefault();
            void desktopOpen(presetPluginId(presetId) || presetId).catch(() => {
                if (window.runtime?.BrowserOpenURL && targetUrl) {
                    window.runtime.BrowserOpenURL(targetUrl);
                } else if (targetUrl) {
                    window.open(targetUrl, "_blank", "noopener,noreferrer");
                }
            });
            return;
        }
        if (window.runtime?.BrowserOpenURL && targetUrl) {
            event.preventDefault();
            window.runtime.BrowserOpenURL(targetUrl);
        }
    };

    const reviewModels = () => {
        if (!validateConnection(false)) return;
        setNotice("");
        setStep(1);
    };

    return <AppModal open centered width={step === 0 ? 528 : 904} flush footer={null} aria-label={title} closable={!saving} keyboard={!saving} mask={{ closable: false }} onCancel={onClose} rootClassName={step === 0 ? "model-service-modal model-service-connection-modal" : "model-service-modal"}>
        <div className="model-service-header">
            {quick && <ProviderMark id={vendor?.id || presetId} icon={selectedPreset.icon} size={22} />}
            <h2>{title}</h2>
        </div>
        {retry}
        <div className="model-service-body" aria-busy={busy} inert={busy}>
            {step === 0 ? <div className="model-service-fields">
                    {localVendor && <LocalServiceHelp key={vendor.id} vendor={vendor} />}
                    {assisting ? <ServiceAssistantPanel key={vendor?.id || pluginService?.value || presetId}
                        draft={draft} protocols={protocols} loading={protocolLoading}
                        providerUrl={vendor?.baseUrl || pluginService?.baseUrl || selectedPreset.baseUrl} onApply={applyProposal} onManual={() => setAssisting(false)} /> :
                    <Form layout="vertical" requiredMark={false} disabled={busy} onFinish={() => void fetchModels()}>
                        {isBuiltinPresetService(presetId) && <div className="model-service-form-title"><div><h3>
                            {presetWebsite ? <a className="model-service-provider-website" href={presetWebsite} target="_blank" rel="noopener noreferrer" onClick={openPartnerKeysPage}>{selectedPreset.name}</a> : selectedPreset.name}
                        </h3>{builtinPresetIntro(presetId) && <p>{builtinPresetIntro(presetId)}</p>}{activePromoText && <p>{activePromoText}</p>}
                            <p>已预置 {presetModelCount(presetId)} 款{builtinPresetDescription(presetId)}模型及协议。</p></div></div>}
                        {suggestedProfile && <div role="status" className="model-service-proposal">
                            <Check size={15} />{[assistedModel, suggestedProfile.capability && CAPABILITY_LABELS[suggestedProfile.capability], suggestedProtocol && suggestedProtocol.label].filter(Boolean).join(" · ")}
                        </div>}
                        {!quick && <>{nameField}{urlField}</>}
                        <Form.Item className={activeKeysUrl ? "model-service-key-item" : undefined} label={activeKeysUrl ? <span className="model-service-key-label"><span>{credential.apiKeyLabel}</span><a href={activeKeysUrl} target="_blank" rel="noopener noreferrer" className="model-service-key-link" onClick={openPartnerKeysPage}>获取 API Key<ExternalLink size={12} aria-hidden /></a></span> : credential.apiKeyLabel} help={credential.apiKeyHelp}><Input.Password prefix={<KeyRound size={15} />} aria-label={credential.apiKeyLabel} autoFocus={Boolean(quick)} autoComplete="new-password" placeholder={keyOptional ? "此连接无需密钥，可留空" : credential.apiKeyPlaceholder} value={draft.apiKey} onChange={(event) => patch({ apiKey: event.target.value })} /></Form.Item>
                        <div className="model-service-options">
                            <button type="button" className="model-service-advanced" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
                                <Settings2 size={15} /><span>{english ? "Advanced" : "高级设置"}</span><ChevronDown size={14} />
                            </button>
                            {!initial && <button type="button" className="model-service-assist" onClick={() => { setAssisting(true); setError(""); setNotice(""); }}>
                                <Sparkles size={15} /><span>{english ? "Set up with Agent" : "让 Agent 帮我填写"}</span>
                            </button>}
                        </div>
                        {advanced && <div className="model-service-advanced-fields">
                            {quick && <>{nameField}{urlField}</>}
                            <Form.Item label="素材服务地址（可选）" help="公网素材域名使用 HTTPS。本机、局域网或 CGNAT 可填写 HTTP，并可带端口。留空时只接受与 API 同主机的素材。"><Input aria-label="素材服务地址" inputMode="url" placeholder="https://assets.example.com" value={draft.referenceAssetOrigin || ""} onChange={(event) => patch({ referenceAssetOrigin: event.target.value })} /></Form.Item>
                            {!pluginService && <Form.Item label="目录接口格式"><Select aria-label="目录接口格式" value={draft.apiFormat} options={[{ value: "openai", label: "OpenAI 兼容" }, { value: "gemini", label: "Gemini 原生" }]} onChange={(apiFormat) => patch({ apiFormat })} /></Form.Item>}
                            <Form.Item label={credential.secretKeyRequired ? `${credential.secretKeyLabel} · 必填` : "Secret Key（按需填写）"} help={credential.secretKeyHelp}><Input.Password aria-label={credential.secretKeyLabel} autoComplete="new-password" placeholder={credential.secretKeyRequired ? "粘贴 Secret Key" : ""} value={draft.secretKey} onChange={(event) => patch({ secretKey: event.target.value })} /></Form.Item>
                            <ChannelHeadersEditor value={draft.headers} onChange={(headers) => patch({ headers })} />
                            {!pluginService && <ChannelRequestAddressBlocks channel={draft} />}
                        </div>}
                        {!keyOptional && !localVendor && <div className="model-service-note"><ShieldCheck size={16} aria-hidden /><p>{english ? "Your key stays on this device. Your provider handles billing." : "密钥保存在这台设备上。生成费用由服务商结算。"}</p></div>}
                    </Form>}
            </div> : <div className="model-service-models">
                <div className="model-service-catalog-header"><div>
                    <h3>{initial ? "管理服务中的模型" : "选择你要使用的模型"}</h3>
                    <p>{draft.name || "我的模型服务"} · {initial ? "勾选保留模型，开关控制启停。助手模型在 Super Agent 输入框下方选择。" : catalogRead ? "目录已读取" : "支持手动添加模型"}</p>
                </div><Button icon={<Search size={14} />} loading={busy} disabled={protocolLoading} onClick={() => void fetchModels()}>读取模型</Button></div>
                <Input aria-label="搜索模型" prefix={<Search size={16} />} placeholder="搜索模型名称" value={query} onChange={(event) => setQuery(event.target.value)} allowClear />
                <div className="model-service-filter"><Segmented value={filter} onChange={(value) => setFilter(String(value))} options={[{ label: "全部", value: "all" }, ...Object.entries(CAPABILITY_LABELS).map(([value, label]) => ({ value, label }))]} /><span>已保留 {draft.models.length} 个</span></div>
                <div className="model-service-catalog">
                    {protocolLoading ? <Spin /> : visibleModels.length ? visibleModels.map((item) => {
                        const profile = serviceModelProfile(draft, item, protocols);
                        const receipt = currentModelConnectionReceipt(receipts, draft, item.id);
                        const displayName = (item.displayName || item.id) + (draft.disabledModels?.includes(item.id) ? "（已停用）" : "");
                        const isManualItem = !sourceCatalogIds.has(item.id);
                        return <label key={item.id} className="model-service-model"><Checkbox disabled={busy} checked={draft.models.includes(item.id)} onChange={(event) => toggleModel(item.id, event.target.checked)} /><span><strong>{displayName}</strong>{displayName !== item.id && <small>{item.id}</small>}</span><span className="model-service-kind-wrap" onClick={(event) => { event.preventDefault(); event.stopPropagation(); }}><Select aria-label={`${displayName} 模型类型`} className="model-service-kind" size="small" variant="borderless" popupMatchSelectWidth={false} classNames={{ popup: { root: "model-service-type-select-popup" } }} disabled={busy} value={profile.capability} options={Object.entries(CAPABILITY_LABELS).map(([value, label]) => ({ value, label }))} onChange={(nextCapability) => changeModelCapability(item.id, nextCapability)} /></span><Button size="small" type="text" aria-label={`配置与测试 ${item.id}`}
                            title={draft.models.includes(item.id) ? "配置与测试 · " + modelTestSummary(receipt) : "请先勾选模型"}
                            disabled={busy || !draft.models.includes(item.id)} onClick={event => {
                                event.preventDefault();
                                event.stopPropagation();
                                setEditingCapabilities(true);
                                setFocusModel(current => ({ model: item.id, token: (current?.token || 0) + 1 }));
                            }}>{modelTestStatus(receipt)} ›</Button>{isManualItem && <span className="model-service-row-actions" onClick={(event) => { event.preventDefault(); event.stopPropagation(); }}><button type="button" className="model-service-icon-btn" aria-label={`修改模型 ${item.id}`} title="修改模型 ID" disabled={busy} onClick={() => startEditManual(item.id)}><Pencil size={13} /></button><button type="button" className="model-service-icon-btn is-danger" aria-label={`删除模型 ${item.id}`} title="删除模型" disabled={busy} onClick={() => removeManualModel(item.id)}><Trash2 size={13} /></button></span>}</label>;
                    }) : <div className="model-service-empty"><Search size={23} /><strong>{query ? "没有找到匹配的模型" : "添加你的第一个模型"}</strong><p>{query ? "换个关键词，或在下方手动添加。" : "读取服务商的模型目录，或填写准确的模型 ID。"}</p></div>}
                </div>
                <div className={`model-service-manual${editingManualId !== null ? " is-editing" : ""}`}><Input aria-label="模型 ID" placeholder={editingManualId !== null ? "修改模型 ID" : "手动输入模型 ID"} value={manualName} disabled={busy} onChange={(event) => setManualName(event.target.value)} onPressEnter={submitManual} /><Select aria-label="模型类型" placeholder="选择类型" value={manualCapability} disabled={busy} popupMatchSelectWidth={false} classNames={{ popup: { root: "model-service-type-select-popup" } }} onChange={setManualCapability} options={Object.entries(CAPABILITY_LABELS).map(([value, label]) => ({ value, label }))} /><Button type={editingManualId !== null ? "primary" : "default"} disabled={busy || protocolLoading || !manualName.trim()} onClick={submitManual}>{editingManualId !== null ? "保存修改" : "添加"}</Button>{editingManualId !== null && <Button disabled={busy} onClick={cancelEditManual}>取消</Button>}</div>
                {draft.models.length > 0 && <><button type="button" className="model-service-advanced" aria-expanded={editingCapabilities} onClick={() => setEditingCapabilities(!editingCapabilities)}><Settings2 size={15} />高级模型设置与测试<ChevronDown size={14} /></button>{editingCapabilities && <ChannelModelSettings draft channel={draft} focusModel={focusModel} onChange={(modelProfiles) => setDraft((current) => ({ ...current, modelProfiles }))} />}</>}
            </div>}
        </div>
        {/* 提示放在滚动区外面：表单长的时候，滚到底部才看到的错误等于没提示。 */}
        {(error || notice || credential.conflict || builtinPluginWarning || partnerSyncWarning) && <div className="model-service-feedback">
            {/* 凭证混用不等到点按钮才说：选完模型就应该看到要拆连接。 */}
            {(error || credential.conflict) && <Alert type="error" showIcon title={error || credential.conflict} />}
            {builtinPluginWarning && <Alert type="warning" showIcon title={builtinPluginWarning} action={<Button size="small" loading={busy} onClick={() => void enableService()}>启用并重试</Button>} />}
            {partnerSyncWarning && <Alert type="warning" showIcon title={partnerSyncWarning} />}
            {notice && <Alert type="info" showIcon title={notice} />}
        </div>}
        {!assisting && <div className="model-service-footer">
            {step === 1 && <span>保存后，可在创作页选择这些模型</span>}
            <div>{step === 0 ? <>
                <Button type={suggestedProfile ? "primary" : "default"} disabled={busy} onClick={reviewModels}>
                    {isBuiltinPresetService(presetId) ? "查看预置模型 (" + draft.models.length + ")" : suggestedProfile ? (english ? "Review model" : "核对模型") : (english ? "Add model manually" : "手动添加模型")}
                </Button>
                {isBuiltinPresetService(presetId) && <Button disabled={busy || protocolLoading || !draft.models.length || !builtinReady} icon={<Check size={15} />} onClick={() => void save()}>一键保存并启用</Button>}
                <Button type={suggestedProfile ? "default" : "primary"} loading={busy}
                    disabled={protocolLoading || Boolean(quick && !draft.apiKey.trim() && !keyOptional)}
                    onClick={() => void fetchModels()}>{initial ? (english ? "Load models" : "读取模型") : english ? "Connect" : "连接并读取模型"}</Button>
            </> : <>
                <Button disabled={busy} icon={<ArrowLeft size={15} />} onClick={() => { setStep(0); setError(""); }}>连接信息</Button>
                <Button type="primary" loading={busy} disabled={!draft.models.length || protocolLoading} icon={<Check size={15} />} onClick={() => void save()}>{initial?.enabled === false ? "保存修改" : "保存并使用"}</Button>
            </>}</div>
        </div>}
    </AppModal>;
}
