import { Button, Popconfirm } from "antd";
import { Pencil, RefreshCw, Search, Server, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { ModelLogo } from "@/components/model-logo";
import { Switch } from "@/components/ui/base/switch";
import { AppModal } from "@/components/ui/product/app-modal";
import { CAPABILITY_LABELS, MODEL_SERVICE_PRESETS, type VendorPreset } from "@/lib/model-service-presets";
import { channelModelProfile, isBuiltinCatsTVChannel, type ModelChannel } from "@/stores/use-config-store";
import { currentModelConnectionReceipt, modelTestStatus, modelTestSummary, useModelConnectionTests } from "@/stores/use-model-connection-tests";
import { useInterfaceLanguage } from "@/stores/use-interface-language";
import appIcon from "../../../../assets/app-icon.png";
import { ProviderMark, providerId } from "./model-service-shortcuts";
import { recordChannelDeleteConfirmOpen } from "./model-settings-diagnostics";

export function ServiceIcon({ channel, vendors, size }: { channel: ModelChannel; vendors: VendorPreset[]; size: number }) {
    if (isBuiltinCatsTVChannel(channel)) return <img src={appIcon} alt="" width={size} height={size} draggable={false} />;
    const id = providerId(channel, vendors);
    if (id === "compatible") return <Server size={size} aria-hidden />;
    return <ProviderMark id={id} icon={MODEL_SERVICE_PRESETS.find(preset => preset.id === id)?.icon} size={size} />;
}

export function DirectorySearch({ value, label, onChange }: { value: string; label: string; onChange: (value: string) => void }) {
    return <label className="channel-directory-search">
        <Search size={15} aria-hidden />
        <input type="search" aria-label={label} placeholder={label} value={value} onChange={event => onChange(event.target.value)} />
    </label>;
}

type Props = {
    channel: ModelChannel;
    name: string;
    vendors: VendorPreset[];
    details: ReactNode;
    saving: boolean;
    refreshing: boolean;
    onClose: () => void;
    onSave: (disabled: string[]) => void;
    onDelete?: () => Promise<void>;
    onRefresh?: () => void;
    onEdit: (model?: string) => void;
};

export function ChannelModelDialog({ channel, name, vendors, details, saving, refreshing, onClose, onSave, onDelete, onRefresh, onEdit }: Props) {
    const english = useInterfaceLanguage(state => state.language === "en-US");
    const [query, setQuery] = useState("");
    // 只暂存有变化的开关。搜索、清空搜索及取消都不会改写连接和凭证。
    const [changes, setChanges] = useState(() => new Set<string>());
    const [expanded, setExpanded] = useState(false);
    const receipts = useModelConnectionTests(state => state.receipts);
    const canTest = !isBuiltinCatsTVChannel(channel) && !channel.credentialRef && channel.scope !== "system";
    const disabled = new Set(channel.disabledModels);
    const active = (id: string) => disabled.has(id) === changes.has(id);
    const selected = channel.models.filter(active).length;
    const filter = query.trim().toLowerCase();
    const visible = channel.models.filter(id => !filter || [id, channelModelProfile(channel, id)?.displayName].some(value => value?.toLowerCase().includes(filter)));
    const busy = saving || refreshing;
    const dirty = changes.size > 0;
    const title = name + (english ? " models" : " 模型");
    return <AppModal open flush width={530} footer={null} rootClassName="channel-model-dialog"
        title={<span className="channel-model-title"><span className="service-mark"><ServiceIcon channel={channel} vendors={vendors} size={20} /></span><strong>{title}</strong></span>}
        onCancel={onClose} keyboard={!saving} closable={saving ? false : { "aria-label": english ? "Close models" : "关闭模型列表" }}
        mask={{ closable: !dirty && !saving }} styles={{ mask: { backdropFilter: "none" } }}>
        <div className="channel-model-body">
            <div className="channel-model-info">
                <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                    {english ? "Connection details" : "连接详情"}<span aria-hidden>{expanded ? "−" : "+"}</span>
                </button>
                {expanded && <div>{details}</div>}
            </div>
            {channel.enabled === false && <p role="status">{english ? "This API is off. Your choices apply when you turn it on." : "此 API 已关闭，重新开启后将使用以下选择。"}</p>}
            <div className="channel-model-toolbar">
                <strong>{english ? "Enabled" : "已启用"} <span>{selected} / {channel.models.length}</span></strong>
                <DirectorySearch label={english ? "Search models" : "搜索模型"} value={query} onChange={setQuery} />
            </div>
            <ul className="channel-model-items" aria-label={english ? "Available models" : "服务模型"}>
                {visible.map(id => {
                    const profile = channelModelProfile(channel, id);
                    const receipt = currentModelConnectionReceipt(receipts, channel, id);
                    const label = profile?.displayName?.trim() || id;
                    const kind = profile && (english ? profile.capability : CAPABILITY_LABELS[profile.capability]);
                    return <li key={id}>
                        {profile?.icon ? <ModelLogo icon={profile.icon} size={19} /> : <ServiceIcon channel={channel} vendors={vendors} size={19} />}
                        <div><strong>{label}</strong>{label !== id && <small>{id}</small>}</div>
                        {kind && <span>{kind}</span>}
                        {canTest && <Button size="small" type="text" disabled={busy || dirty} onClick={() => onEdit(id)}
                            title={dirty ? "请先保存开关更改" : "配置与测试 · " + modelTestSummary(receipt)}
                            aria-label={`配置与测试 ${id}`}>{english ? "Test" : receipt ? modelTestStatus(receipt) : "测试"} ›</Button>}
                        <Switch checked={active(id)} disabled={busy} aria-label={label === id ? id : label + " · " + id}
                            onChange={() => setChanges(previous => {
                                const next = new Set(previous);
                                if (!next.delete(id)) next.add(id);
                                return next;
                            })} />
                    </li>;
                })}
                {!visible.length && <li className="channel-model-empty">{channel.models.length
                    ? english ? "No matching models" : "没有匹配的模型"
                    : english ? "Load models or add a model in Edit." : "还没有模型，可拉取模型或在编辑中手动添加。"}</li>}
            </ul>
        </div>
        <div className="channel-model-footer">
            <div>
                <Button type="text" icon={<Pencil size={15} />} aria-label={english ? "Edit" : "编辑"} disabled={busy || dirty} onClick={() => onEdit()}>{english ? "Edit" : "编辑"}</Button>
                {onRefresh && <Button type="text" icon={<RefreshCw size={15} />} loading={refreshing} disabled={saving || dirty} onClick={onRefresh}>{english ? "Refresh" : "拉取模型"}</Button>}
                {onDelete && <Popconfirm classNames={{ root: "model-channel-delete-confirm" }}
                    title={english ? "Remove this API?" : "删除这个 API？"} description={english ? "Its models will also be removed." : "同时移除此连接下的模型。"}
                    okText={english ? "Delete" : "删除"} cancelText={english ? "Cancel" : "取消"} okButtonProps={{ danger: true }}
                    onOpenChange={recordChannelDeleteConfirmOpen} onConfirm={onDelete}>
                    <Button type="text" icon={<Trash2 size={15} />} disabled={busy || dirty} aria-label={(english ? "Delete API " : "删除渠道 ") + name} />
                </Popconfirm>}
            </div>
            <div>
                <Button disabled={saving} onClick={onClose}>{english ? "Cancel" : "取消"}</Button>
                <Button type="primary" disabled={!dirty || refreshing} loading={saving}
                    onClick={() => onSave(channel.models.filter(id => !active(id)))}>{english ? "Save" : "保存配置"}</Button>
            </div>
        </div>
    </AppModal>;
}
