// Adapted from Atelier Canvas StoryboardNodeInline.tsx (MIT, see ../../LICENSE).
import { ModelIcon } from "@/components/model-picker";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { modelOptionLabel, selectableModelsByCapability, useEffectiveConfig } from "@/stores/use-config-store";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { videoDurationOptions } from "@/lib/model-capabilities-video";
import { useAssistantLocalMediaOptions } from "@/pages/canvas/assistant-local-media-options";
import { useNativeModelOptions } from "@/pages/canvas/use-native-model-settings";
import { storyboardNativeSettings } from "../../video/storyboard-native";
import { resolveNativeSettings } from "@/lib/canvas/native-model-settings";
import { createPortal } from "react-dom";
type Settings = NonNullable<StoryboardRow["boardSettings"]>;
export type Form = Settings & { durationSeconds?: number };
export type Channels = { pending?: boolean } & Record<"image" | "video", ReturnType<ReturnType<typeof useAssistantLocalMediaOptions>>["options"]>;

import React, { useState, useCallback, useRef, useLayoutEffect, useEffect, useId } from "react";
import { Search, X, ChevronDown, Box } from "lucide-react";
import type { StoryboardRow } from "@/types/canvas";
import { tUi } from "../../i18n/uiLanguage";
import { NodeParamDropdown, type NodeDropdownActive } from "../UI/NodeParamDropdown";
import { scrollDropdownMenuToSelected } from "../../utils/dropdownScrollToSelected";
import { MinimalModelList } from "./MaiMinimalModelList";
import "./MaiModelMenu.css";

type ModelEntry = { id: string; label: string; channelLabel: string; icon?: React.ReactNode };
type ToolbarProps = { value: Form; change: (value: Form) => void; channels: Channels };
function ModelDropdown({
    models,
    value,
    onSelect,
    scopeId,
    dropdownType,
    isDark,
    activeDropdown,
    setActiveDropdown,
    label,
    pending,
}: {
    pending?: boolean;
    models: ModelEntry[];
    value: string;
    onSelect: (v: string) => void;
    scopeId: string;
    dropdownType: string;
    isDark: boolean;
    activeDropdown: NodeDropdownActive;
    setActiveDropdown: React.Dispatch<React.SetStateAction<NodeDropdownActive>>;
    label: string;
}) {
    const selected = models.find((m) => m.id === value);
    const isOpen = activeDropdown?.nodeId === scopeId && activeDropdown.type === dropdownType;
    const [channel, setChannel] = useState("全部");
    const [query, setQuery] = useState("");
    const channels = Array.from(new Set(["全部", ...models.slice(1).map((m) => m.channelLabel)]));
    const items = models.filter((m) => channel === "全部" || channel === m.channelLabel).map((m) => ({ ...m, item: m, searchText: m.label + " " + m.channelLabel }));
    const resolvedMenuZIndex = 2147483600;
    const buttonRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const placementRef = useRef<"below" | "above">("below");
    const menuMinWidthRef = useRef(192);

    const lockPlacement = useCallback(() => {
        const rect = buttonRef.current?.getBoundingClientRect();
        if (!rect) return;
        placementRef.current = window.innerHeight - rect.bottom < 180 && rect.top > window.innerHeight - rect.bottom ? "above" : "below";
        menuMinWidthRef.current = Math.min(window.innerWidth - 16, 380);
    }, []);
    const syncMenuPosition = useCallback(() => {
        const btn = buttonRef.current;
        const menu = menuRef.current;
        if (!btn || !menu || typeof window === "undefined") return;
        const rect = btn.getBoundingClientRect();
        const gap = 4;
        const viewportPad = 8;
        const openBelow = placementRef.current === "below";
        const availableWidth = Math.max(0, window.innerWidth - viewportPad * 2);
        const targetWidth = Math.min(menuMinWidthRef.current, availableWidth);
        const preferredLeft = rect.left - 108;
        const clampedLeft = Math.max(viewportPad, Math.min(preferredLeft, window.innerWidth - viewportPad - targetWidth));
        menu.style.position = "fixed";
        menu.style.left = `${clampedLeft}px`;
        menu.style.width = `${targetWidth}px`;
        menu.style.minWidth = `${targetWidth}px`;
        menu.style.maxWidth = "calc(100vw - 16px)";
        menu.style.zIndex = String(resolvedMenuZIndex);
        menu.style.visibility = "visible";
        const available = openBelow ? Math.max(window.innerHeight - rect.bottom - gap - viewportPad, 120) : Math.max(rect.top - gap - viewportPad, 120);
        const nextHeight = Math.min(available, 420);
        menu.style.maxHeight = `${nextHeight}px`;
        if (openBelow) {
            menu.style.top = `${rect.bottom + gap}px`;
            menu.style.bottom = "";
        } else {
            menu.style.top = "";
            menu.style.bottom = `${window.innerHeight - rect.top + gap}px`;
        }
    }, [resolvedMenuZIndex]);

    useLayoutEffect(() => {
        if (!isOpen) return;
        lockPlacement();
        syncMenuPosition();
        scrollDropdownMenuToSelected(menuRef.current);
        let rafId = 0;
        const tick = () => {
            syncMenuPosition();
            rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(rafId);
    }, [isOpen, lockPlacement, syncMenuPosition, value, models.length]);

    useEffect(() => {
        if (!isOpen) return;
        const onDocPointerDown = (evt: PointerEvent) => {
            const target = evt.target as HTMLElement | null;
            if (!target) return;
            if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) {
                return;
            }
            setActiveDropdown(null);
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.stopPropagation();
                setActiveDropdown(null);
                buttonRef.current?.focus();
            }
        };
        window.addEventListener("pointerdown", onDocPointerDown, true);
        window.addEventListener("keydown", escape, true);
        return () => {
            window.removeEventListener("pointerdown", onDocPointerDown, true);
            window.removeEventListener("keydown", escape, true);
        };
    }, [isOpen, setActiveDropdown]);

    const menuContent = isOpen ? (
        <div
            ref={menuRef}
            className={`node-dropdown-menu text-node-chat-model-menu rounded-xl shadow-xl p-1.5 border overflow-hidden scrollbar-hide ${"mai-board-model model-channel-menu model-channel-split"} ${isDark ? "border-zinc-700 is-dark" : "border-zinc-200"}`}
            style={{
                position: "fixed",
                visibility: "hidden",
                zIndex: resolvedMenuZIndex,
                backgroundColor: isDark ? "#1f1f1f" : "#ffffff",
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
        >
            <div className={"model-channel-rail" + (isDark ? " is-dark" : "")} data-gen-model-channel-rail="true">
                <div className="model-channel-rail-list scrollbar-hide" data-scrollable="true">
                    {channels.map((c) => (
                        <button
                            key={c}
                            type="button"
                            className={"model-channel-rail-item" + (c === channel ? " is-active" : "")}
                            onClick={(e) => {
                                e.stopPropagation();
                                setChannel(c);
                                setQuery("");
                            }}
                        >
                            {c === channel && <span className="model-channel-rail-indicator" aria-hidden="true" />}
                            <span className="model-channel-rail-label">{c}</span>
                        </button>
                    ))}
                </div>
            </div>
            <div className="model-channel-main">
                <div className={"model-channel-subbar has-search" + (isDark ? " is-dark" : "")}>
                    <div className="model-channel-subbar-search">
                        <div className={`model-channel-search${isDark ? " is-dark" : ""}`} onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
                            <Search size={12} className="model-channel-search-icon" aria-hidden />
                            <input
                                type="text"
                                value={query}
                                onChange={(event) => setQuery(event.target.value)}
                                onKeyDown={(event) => event.stopPropagation()}
                                placeholder={tUi("筛选模型...")}
                                className="model-channel-search-input"
                                aria-label={tUi("筛选模型")}
                            />
                            {query ? (
                                <button
                                    type="button"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        setQuery("");
                                    }}
                                    className="model-channel-search-clear"
                                    aria-label={tUi("清空搜索")}
                                >
                                    <X size={11} />
                                </button>
                            ) : null}
                        </div>
                    </div>
                </div>
                <div data-dropdown-list-scroll data-scrollable="true" className="model-channel-results min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-hide">
                    <MinimalModelList
                        items={items}
                        isDark={isDark}
                        searchQuery={query}
                        isSelected={(id) => value === id}
                        onSelect={(id) => {
                            onSelect(id);
                            setActiveDropdown(null);
                        }}
                        renderLogo={(m) => m.icon || <Box size={14} />}
                    />
                </div>
            </div>
        </div>
    ) : null;
    return (
        <div className={`relative overflow-visible shrink-0 max-w-[155px] `} data-model-select-area>
            <button
                ref={buttonRef}
                type="button"
                aria-label={label}
                aria-expanded={isOpen}
                title={selected?.label}
                onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setQuery("");
                    setChannel("全部");
                    setActiveDropdown(isOpen ? null : { nodeId: scopeId, type: dropdownType });
                }}
                onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                }}
                className={`node-dropdown-button w-full min-w-0 flex items-center justify-between gap-1 px-2 py-1 text-xs rounded border outline-none transition-colors text-node-chat-select ${
                    isDark ? "bg-transparent hover:bg-white/5 text-white border-white/30 cursor-pointer" : "bg-white border-zinc-300 text-zinc-800 cursor-pointer"
                }`}
            >
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                    {selected?.icon}
                    <span className="truncate min-w-0 leading-normal">{selected?.label || (pending ? "正在加载模型…" : "当前模型未连接")}</span>
                </span>
                <ChevronDown size={14} className={`shrink-0 opacity-70 transition-transform ${isOpen ? "rotate-180" : ""}`} />
            </button>
            {menuContent && typeof document !== "undefined" ? createPortal(menuContent, document.body) : null}
        </div>
    );
}

export function Parameters({ value, change, channels }: ToolbarProps) {
    const scopeId = useId();
    const [activeDropdown, setActiveDropdown] = useState<NodeDropdownActive>(null);
    const isDark = useActiveTheme() === "dark";
    const common = { scopeId, activeDropdown, setActiveDropdown, isDark };
    const config = useEffectiveConfig();
    const model = value.videoModel || config.videoModel;
    const video = channels.video.find((item) => item.value === model);
    const image = channels.image.find((item) => item.value === value.imageModel);
    const videoSpec = useNativeModelOptions(video?.provider, "video", video?.settings.model);
    const imageSpec = useNativeModelOptions(image?.provider, "image", image?.settings.model);
    const row = { boardSettings: value, durationSeconds: value.durationSeconds };
    const localVideo = resolveNativeSettings(video ? storyboardNativeSettings(video.settings, row, "video", video.provider) : {}, videoSpec.options).lists;
    const localImage = resolveNativeSettings(image ? storyboardNativeSettings(image.settings, row, "image", image.provider) : {}, imageSpec.options).lists;
    const profile = model && !video ? modelCapabilityConfigFor(config, model).video : undefined;
    const durations = (video ? localVideo.durationSeconds.map(Number) : profile ? videoDurationOptions(profile) : []).filter((n) => n >= 1 && n <= 60);

    const param = (key: "ratio" | "imageResolution" | "resolution" | "durationSeconds" | "imageCount", label: string, list: readonly string[], placeholder: string, suffix = "") => {
        const current = key === "imageCount" ? String(image ? 1 : value.imageCount || Number(config.canvasImageCount || config.count) || 1) : String(value[key] ?? "");
        const options = Array.from(new Set([...list, ...(current ? [current] : [])])).map((n) => ({ label: n + suffix, value: n }));
        if (key !== "imageCount") options.unshift({ label: placeholder, value: "" });
        return (
            <NodeParamDropdown
                {...common}
                ariaLabel={label}
                dropdownType={key}
                menuZIndex={2147483600}
                minMenuWidth={72}
                menuPlacement="below"
                value={current}
                options={options}
                onSelect={(n) => change({ ...value, [key]: !n ? undefined : key === "durationSeconds" || key === "imageCount" ? Number(n) : n })}
            />
        );
    };
    return (
        <>
            {(["image", "video"] as const).map((kind) => {
                const key = kind === "image" ? "imageModel" : "videoModel";
                const label = kind === "image" ? "图片模型" : "视频模型";
                const api = selectableModelsByCapability(config, kind);
                const local = channels[kind];
                const current = value[key];

                return (
                    <ModelDropdown
                        key={key}
                        {...common}
                        pending={channels.pending}
                        label={label}
                        dropdownType={key}
                        value={current || ""}
                        models={[
                            { id: "", label: label + " · 默认", channelLabel: "全部" },
                            ...local.map((m) => ({ id: m.value, label: m.channelLabel + " · " + m.label, channelLabel: m.channelLabel, icon: m.icon })),
                            ...api.map((id) => ({ id, label: modelOptionLabel(config, id), channelLabel: "API", icon: <ModelIcon config={config} model={id} /> })),
                        ]}
                        onSelect={(id) =>
                            change({ ...value, [key]: id || undefined, ...(kind === "video" ? { resolution: undefined, durationSeconds: undefined } : { imageResolution: undefined, imageCount: local.some((m) => m.value === id) ? 1 : value.imageCount }) })
                        }
                    />
                );
            })}
            {(["ratio", "imageResolution", "resolution"] as const).map((key) => {
                const label = key === "ratio" ? "比例" : key === "imageResolution" ? "图片分辨率" : "视频分辨率";
                const ratios = video ? localVideo.ratio : profile?.ratios;
                const options =
                    key === "ratio"
                        ? ratios?.length
                            ? ratios
                            : localImage.ratio.length
                              ? localImage.ratio
                              : ["16:9", "9:16", "1:1", "4:3", "3:4"]
                        : key === "imageResolution"
                          ? localImage.resolution
                          : video
                            ? localVideo.resolution
                            : profile?.resolutions || [];

                return options.length ? <React.Fragment key={key}>{param(key, label, options, key === "ratio" ? "比例" : label)}</React.Fragment> : null;
            })}
            {!image && param("imageCount", "图片生成数量", ["1", "2", "3", "4"], "", " 张")}
            {param("durationSeconds", "镜头时长", durations.map(String), "保持时长", "s")}
        </>
    );
}
export function MaiBatchSettings({ channels, value, change, onClose, onApply, count }: ToolbarProps & { onClose: () => void; onApply: () => void; count: number }) {
    const isDark = useActiveTheme() === "dark";
    const hairlineClass = isDark ? "border-white/[0.07]" : "border-zinc-200/80";
    const ghostActionClass = isDark ? "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100" : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800";
    return (
        <div data-storyboard-batch-panel className={`px-3 py-2 border-b shrink-0 space-y-1.5 ${hairlineClass} ${isDark ? "bg-white/[0.025]" : "bg-zinc-50/80"}`} onMouseDown={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`text-[11px] font-medium ${isDark ? "text-zinc-200" : "text-zinc-800"}`}>{tUi("批量设置")}</span>
                    <span className={`text-[10px] truncate ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{tUi("统一所有镜头模型、比例与时长")}</span>
                </div>
                <button type="button" onClick={onClose} className={`p-1 rounded-md transition-colors ${ghostActionClass}`} title={tUi("关闭")}>
                    <X size={12} />
                </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
                <div className="qiaodoumayi-aux-gen-toolbar flex flex-wrap items-center gap-1 min-w-0">
                    <Parameters {...{ channels, value, change }} />
                </div>
                <div className="ml-auto flex items-center gap-1 shrink-0">
                    <button type="button" onClick={onClose} className={`px-2 py-1 rounded-md text-[11px] transition-colors ${ghostActionClass}`}>
                        {tUi("取消")}
                    </button>
                    <button
                        type="button"
                        onClick={onApply}
                        disabled={!count}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                            !count ? (isDark ? "bg-white/[0.06] text-zinc-600 cursor-not-allowed" : "bg-zinc-200 text-zinc-400 cursor-not-allowed") : isDark ? "bg-zinc-100 hover:bg-white text-zinc-900" : "bg-zinc-900 hover:bg-black text-white"
                        }`}
                        title={tUi("确定（共 {0} 个镜头）", count)}
                    >
                        {tUi("应用")} · {count}
                    </button>
                </div>
            </div>
        </div>
    );
}
