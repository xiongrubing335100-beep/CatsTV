import { Popover, theme } from "antd";
import { Check, ChevronDown, Layers2, Search, SlidersHorizontal } from "lucide-react";
import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { BrandLogo } from "@/components/brand/brand-logo";
import { isCatsTVEndpoint } from "@/lib/catstv-video-contracts";
import { localCreationProviderIcon } from "@/lib/creation-channels";
import { modelChannelGroup, modelChannelGroups, modelChannelVisible, modelPlatformIcon, nativeModelChannelGroups, nativeModelProviderById } from "@/lib/model-channel-display";
import { MODEL_SERVICE_PRESETS, servicePresetFor } from "@/lib/model-service-presets";
import { useCreationPreferencesStore } from "@/stores/use-creation-preferences-store";
import { isChannelModelEnabled, modelDisplayName, resolveModelChannel, useConfigStore, type AiConfig, type ModelCapability, type ModelChannel } from "@/stores/use-config-store";
import { ModelIcon } from "@/components/model-picker";
import "./channel-model-menu.css";

export type ChannelModelOption = { value: string; label: string; channelId: string; channelLabel: string; icon?: ReactNode; statusLabel?: string; statusHint?: string; disabledReason?: string };
export type ChannelModelEmptyState = { label: string; detail: string; action: string; onAction: () => void };

export function ApiChannelIcon({ channel }: { channel?: ModelChannel }) {
    if (channel && (channel.id === "catstv" || isCatsTVEndpoint(channel.baseUrl))) {
        return <BrandLogo className="size-3.5 shrink-0" fallback={<ModelIcon />} />;
    }
    if (!channel) return <ModelIcon />;
    const preset = servicePresetFor(channel);
    const icon = MODEL_SERVICE_PRESETS.find(item => item.id === preset && preset !== "compatible")?.icon
        ?? modelPlatformIcon(channel)
        ?? (channel.interfaceType?.startsWith("newapi-") ? "NewAPI" : channel.modelProfiles?.find(model => model.icon)?.icon);
    return <ModelIcon icon={icon} />;
}

export function useChannelModelOptions(config: AiConfig, models: string[], current?: string): ChannelModelOption[] {
    const visibility = useCreationPreferencesStore(state => state.preferences.modelChannels);
    return models.flatMap(value => {
        const channel = resolveModelChannel(config, value);
        if (value === current ? !isChannelModelEnabled(channel, value) : !modelChannelVisible(channel, visibility, value)) return [];
        return [{ value, label: modelDisplayName(config, value), channelId: channel.id, channelLabel: channel.publicAlias || channel.name || "未命名渠道",
            icon: <ModelIcon config={config} model={value} /> }];
    });
}

export function ChannelModelMenu({ label, options, value, disabled, placeholder, onSelect, onManage, resetLabel, variant, footer, emptyChannels, triggerDetail, configuredChannels, onOpenChange, selectedOption, channelPreferenceKey }: {
    label: string;
    options: ChannelModelOption[];
    value?: string;
    disabled?: boolean;
    placeholder: string;
    onSelect: (value: string) => void;
    onManage?: () => void;
    resetLabel?: string;
    variant?: "assistant" | "node";
    footer?: ReactNode;
    emptyChannels?: Record<string, ChannelModelEmptyState>;
    triggerDetail?: string;
    configuredChannels?: ModelChannel[];
    onOpenChange?: (open: boolean) => void;
    selectedOption?: ChannelModelOption;
    channelPreferenceKey?: ModelCapability;
}) {
    const { token } = theme.useToken();
    const visibility = useCreationPreferencesStore(state => state.preferences.modelChannels);
    const preferredChannel = useCreationPreferencesStore(state => channelPreferenceKey ? state.preferences.providers?.[channelPreferenceKey] : undefined);
    const storedChannels = useConfigStore(state => state.config.channels);
    const catalogChannels = configuredChannels ?? storedChannels;
    const layout = visibility?.style || "split";
    const allGroup = "all-enabled-channels";
    const [channelId, setChannelId] = useState("");
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const trigger = useRef<HTMLButtonElement>(null);
    const popup = useRef<HTMLDivElement>(null);
    const dialogId = useId();
    const selection = selectedOption ?? options.find(option => option.value === value);
    const selectionLabel = variant === "assistant" && selection
        ? `${selection.channelLabel} · ${selection.label}` : selection?.label || placeholder;
    const channelNames = new Map(options.map(option => [option.channelId, option.channelLabel]));
    if (selection) channelNames.set(selection.channelId, selection.channelLabel);
    for (const [id, channel] of Object.entries(emptyChannels ?? {})) channelNames.set(id, channel.label);
    if (visibility?.hideEmpty === false) for (const channel of catalogChannels) {
        if (!channelNames.has(channel.id) && modelChannelVisible(channel, visibility)) channelNames.set(channel.id, channel.publicAlias || channel.name || "未命名渠道");
    }
    const configuredById = new Map(catalogChannels.map(channel => [channel.id, channel]));
    const grouped = Array.from(channelNames, ([id, name]) => {
        const channel = configuredById.get(id);
        const provider = nativeModelProviderById.get(id);
        return {
            id, name,
            group: provider ? nativeModelChannelGroups[provider] : channel ? modelChannelGroup(channel) : "custom",
            icon: provider ? <ModelIcon icon={localCreationProviderIcon[provider]} /> : <ApiChannelIcon channel={channel} />,
        };
    });
    const sections = modelChannelGroups.map(group => ({
        ...group, channels: grouped.filter(channel => channel.group === group.id),
    })).filter(group => group.channels.length);
    const channels = sections.flatMap(section => section.channels);
    const showAll = layout === "grouped" && channels.length > 1;
    const selectedChannel = selection?.channelId || channels[0]?.id;
    const initialChannel = showAll ? allGroup : selectedChannel;
    const browsedChannel = preferredChannel ?? channelId;
    const canBrowseChannel = (showAll && browsedChannel === allGroup) || channels.some(item => item.id === browsedChannel);
    const activeChannel = canBrowseChannel ? browsedChannel : (preferredChannel ? selectedChannel : initialChannel);
    const filter = query.trim().toLowerCase();
    const filtered = options.filter(option => (activeChannel === allGroup || filter || option.channelId === activeChannel) &&
        (filter || activeChannel !== allGroup || !option.disabledReason || !emptyChannels?.[option.channelId]) &&
        [option.label, option.value, option.channelLabel].some(text => text.toLowerCase().includes(filter)));
    const singleResultChannel = filtered.length && filtered.every(option => option.channelId === filtered[0].channelId)
        ? filtered[0].channelId : undefined;
    const emptyChannel = filter && singleResultChannel ? emptyChannels?.[singleResultChannel] : filter
        ? Object.values(emptyChannels ?? {}).find(item => !filtered.length && item.label.toLowerCase().includes(filter))
        : activeChannel ? emptyChannels?.[activeChannel] : undefined;
    const changeChannel = (next: string) => {
        if (channelPreferenceKey) useCreationPreferencesStore.getState().rememberModelProvider(channelPreferenceKey, next);
        else setChannelId(next);
        setQuery("");
    };

    const optionButtons = () => Array.from(popup.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') || []);
    const focusSelected = () => {
        const items = optionButtons();
        (items.find(item => item.getAttribute("aria-selected") === "true") || items[0])?.focus();
    };
    const dismiss = () => { changeOpen(false); trigger.current?.focus(); };
    const setupAction = (state: ChannelModelEmptyState) => (
        <button className="channel-model-manage" type="button" onClick={() => { dismiss(); state.onAction(); }}>
            {state.action}
        </button>
    );
    const changeOpen = (next: boolean) => {
        if (next) {
            if (disabled) return;
            if (!channelPreferenceKey) setChannelId(initialChannel || "");
            setQuery("");
        }
        setOpen(next);
        onOpenChange?.(next);
    };
    const handleKeys = (event: KeyboardEvent) => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); dismiss(); return; }
        const target = event.target as HTMLElement;
        if (target.tagName === "INPUT" && event.key === "ArrowDown") {
            event.preventDefault();
            optionButtons()[0]?.focus();
            return;
        }
        if (target.getAttribute("role") !== "option" || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const items = optionButtons();
        const current = items.indexOf(target as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
    };

    const channelButton = ({ id, name, icon }: Pick<typeof channels[number], "id" | "name"> & { icon: ReactNode }) =>
        <button type="button" key={id} aria-pressed={id === activeChannel}
            title={name} onClick={() => changeChannel(id)}>{icon}<span>{name}</span></button>;
    const renderSection = (section: typeof sections[number]) => <div className="channel-model-section" role="group" aria-label={section.label} key={section.id}>
        <div className="channel-model-section-label">{section.label}</div>
        {section.channels.map(channelButton)}
    </div>;

    return <Popover open={open && !disabled} onOpenChange={changeOpen} trigger="click" arrow={false} placement="topRight"
        destroyOnHidden styles={{ container: { padding: 0, borderRadius: 12, background: "transparent", boxShadow: "none" } }}
        afterOpenChange={visible => { if (visible && document.activeElement === trigger.current) focusSelected(); }}
        content={<div className="channel-model-menu" data-layout={layout} data-variant={variant} id={dialogId} ref={popup} role="dialog" aria-label={`选择${label}`} onKeyDown={handleKeys} data-canvas-no-zoom
            onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}
            style={{ "--model-menu-bg": token.colorBgElevated, "--model-menu-active": token.colorFillSecondary, "--model-menu-hover": token.colorFillTertiary, "--model-menu-ink": token.colorText, "--model-menu-muted": token.colorTextSecondary, "--model-menu-border": token.colorBorderSecondary } as CSSProperties}>
            {variant === "assistant" && <div className="channel-model-heading"><Layers2 size={15} aria-hidden /><span className="min-w-0 truncate" title={selectionLabel}>{selection ? "当前 · " + selectionLabel : "对话模型"}</span></div>}
            <div className="channel-model-rail">
                {layout === "bubbles" && channels.length ? <div className="channel-model-classic-picker">
                    {channels.find(channel => channel.id === activeChannel)?.icon}
                    <select aria-label="模型渠道" className="channel-model-classic" value={activeChannel || ""} onChange={event => changeChannel(event.target.value)}>
                        {sections.map(section => <optgroup key={section.id} label={section.label}>
                            {section.channels.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
                        </optgroup>)}
                    </select>
                </div> : <div className="channel-model-channels" aria-label="模型渠道">
                    {showAll && channelButton({ id: allGroup, name: "全部已启用", icon: <Layers2 size={14} aria-hidden /> })}
                    {sections.map(renderSection)}
                </div>}
                {onManage && <button type="button" className="channel-model-manage" onClick={() => { dismiss(); onManage(); }}><span>管理渠道</span><SlidersHorizontal size={13} aria-hidden /></button>}
            </div>
            <div className="channel-model-results">
                <label className="channel-model-search"><Search size={15} aria-hidden /><input type="search" aria-label="筛选模型" placeholder="筛选模型…" value={query} onChange={event => setQuery(event.target.value)} /></label>
                <div className="channel-model-options" role="listbox" aria-label={label}>
                    {filtered.length > 0 && emptyChannel && filtered.every(option => option.disabledReason) && <p role="status">{emptyChannel.detail}</p>}
                    {filtered.map((option, index) => <div key={option.value} role="presentation">
                        {(activeChannel === allGroup || filter) && filtered[index - 1]?.channelId !== option.channelId && <>
                            <p className="channel-model-group-label">{option.channelLabel}</p>
                            {!singleResultChannel && option.disabledReason && emptyChannels?.[option.channelId] && <>
                                <p role="status">{emptyChannels[option.channelId].detail}</p>
                                {setupAction(emptyChannels[option.channelId])}
                            </>}
                        </>}
                        <button type="button" role="option" aria-selected={value === option.value} title={option.disabledReason || option.label} disabled={Boolean(option.disabledReason)}
                        onClick={() => { if (option.value !== value) onSelect(option.value); dismiss(); }}>
                        {option.icon}<span>{option.label}</span>
                        {option.statusLabel && <small className="shrink-0 text-xs text-[var(--model-menu-muted)]" title={option.statusHint}>{option.statusLabel}</small>}
                        {value === option.value && <Check size={16} aria-hidden />}
                    </button></div>)}
                    {!filtered.length && <p role="status">{emptyChannel?.detail || (filter ? "没有匹配的模型" : "暂无可选模型")}</p>}
                </div>
                {emptyChannel && setupAction(emptyChannel)}
                {resetLabel && value && <button className="channel-model-reset" type="button" onClick={() => { onSelect(""); dismiss(); }}>{resetLabel}</button>}
                {footer && (selection?.channelId === activeChannel || activeChannel === allGroup) && <div className="channel-model-footer">{footer}</div>}
            </div>
        </div>}>
        <button type="button" className="channel-model-trigger" data-variant={variant} ref={trigger} role="combobox" aria-label={label} aria-haspopup="dialog"
            aria-expanded={open && !disabled} aria-controls={open ? dialogId : undefined} disabled={disabled || (!channels.length && !onManage && !(value && resetLabel))}
            title={selectionLabel} onKeyDown={event => {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    if (open) focusSelected(); else changeOpen(true);
                }
            }}>
            {selection?.icon}
            <span>{selectionLabel}</span>
            {triggerDetail && <span className="channel-model-trigger-detail" title={`思维强度：${triggerDetail}`}>{triggerDetail}</span>}
            <ChevronDown className="channel-model-chevron" size={14} aria-hidden />
        </button>
    </Popover>;
}
