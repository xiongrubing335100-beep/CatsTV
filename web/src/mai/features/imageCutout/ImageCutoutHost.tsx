import React, { useEffect, useRef, useState } from "react";
import { App } from "antd";
import type { CanvasNodeData } from "@/types/canvas";
import { scopedStorageKey } from "@/lib/user-scope";
import { useLocalImageTools } from "@/hooks/use-local-image-tools";
import { runCutout } from "./runCutout";
import { hasCachedCutoutModel } from "./isnetWeights";
import { MediaAdjustPanelChrome } from "../../components/UI/mediaAdjust/MediaAdjustPanelChrome";
import { SlidingSegmentedRow } from "../../components/UI/SlidingSegmentedRow";
import {
    applyPreset,
    CUTOUT_PRESET_LABELS,
    CUTOUT_PRESETS,
    CUTOUT_STORAGE_KEY,
    loadSettings,
    matchPreset,
    presetHint,
    resetSettings,
    type CutoutSettings,
} from "./cutoutCore";
import { tUi, useUiLanguage } from "../../i18n/uiLanguage";

function AdjustRow({ label, isDark, children }: { label: string; isDark: boolean; children: React.ReactNode }) {
    useUiLanguage();
    return (
        <div className="flex items-center gap-3">
            <div className={`w-[4.25rem] shrink-0 text-[11px] ${isDark ? "text-white/45" : "text-zinc-500"}`}>{label}</div>
            {children}
        </div>
    );
}

function readStoredSettings(): CutoutSettings {
    try {
        return loadSettings(localStorage.getItem(scopedStorageKey(CUTOUT_STORAGE_KEY)));
    } catch {
        return resetSettings();
    }
}

function writeStoredSettings(settings: CutoutSettings) {
    try {
        localStorage.setItem(scopedStorageKey(CUTOUT_STORAGE_KEY), JSON.stringify(settings));
    } catch {
        /* ignore */
    }
}

export function ImageCutoutHost({
    node,
    onSave,
    onClose,
    isDark,
}: {
    node: CanvasNodeData;
    onSave: (url: string) => Promise<void>;
    onClose: () => void;
    isDark: boolean;
}) {
    const { message } = App.useApp();
    const { data } = useLocalImageTools();
    const engine = data?.engines.includes("isnet") ? "isnet" : undefined;
    const abortRef = useRef<AbortController | null>(null);
    const [settings, setSettings] = useState<CutoutSettings>(readStoredSettings);
    const [running, setRunning] = useState(false);
    const [progress, setProgress] = useState(0);
    const [progressText, setProgressText] = useState("");
    const [device, setDevice] = useState<"cpu" | "gpu">("cpu");
    const [cached, setCached] = useState(false);
    const modelReady = Boolean(engine || cached);
    useEffect(() => {
        let live = true;
        if (!engine) {
            void hasCachedCutoutModel()
                .then((found) => {
                    if (live) setCached(found);
                })
                .catch(() => {});
            const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
            void gpu
                ?.requestAdapter()
                .then((adapter) => {
                    if (adapter && live) setDevice("gpu");
                })
                .catch(() => {});
        }
        return () => {
            live = false;
        };
    }, [engine]);

    useEffect(() => () => abortRef.current?.abort(), []);

    const presetLabel = CUTOUT_PRESETS.find((item) => item.key === matchPreset(settings))?.shortLabel || CUTOUT_PRESET_LABELS[0];

    const updateSettings = (next: CutoutSettings) => {
        setSettings(next);
        writeStoredSettings(next);
    };

    const startOrStop = async () => {
        if (abortRef.current) {
            if (progress < 98) abortRef.current.abort();
            return;
        }
        const controller = new AbortController();
        abortRef.current = controller;
        setRunning(true);
        setProgress(2);
        setProgressText("正在准备...");
        try {
            const blob = await runCutout(node, settings, controller.signal, device, engine, (percent, text) => {
                setProgress(percent);
                setProgressText(text);
            });
            controller.signal.throwIfAborted();
            setProgress(98);
            setProgressText("正在保存...");
            const url = URL.createObjectURL(blob);
            try {
                await onSave(url);
            } finally {
                URL.revokeObjectURL(url);
            }
        } catch (err) {
            if (!controller.signal.aborted) message.error(err instanceof Error ? err.message : "智能抠图失败");
        } finally {
            if (abortRef.current === controller) abortRef.current = null;
            setRunning(false);
        }
    };

    return (
        <MediaAdjustPanelChrome
            title={tUi("智能抠图")}
            testId="image-cutout-panel"
            dataAttr="data-image-cutout-panel"
            isDark={isDark}
            width={436}
            generatePlacement="footer"
            bodyClassName="px-4 pb-3"
            onClose={running ? undefined : onClose}
            onGenerate={() => void startOrStop()}
            generateTitle={running ? "停止抠图" : "开始抠图"}
            footer={
                running ? (
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                        <div className="min-w-0 flex-1">
                            <div className={`truncate text-[11px] ${isDark ? "text-white/45" : "text-zinc-500"}`}>
                                {progressText || tUi("正在准备...")}
                            </div>
                            <div className={`mt-1 h-1 overflow-hidden rounded-full ${isDark ? "bg-white/10" : "bg-black/8"}`}>
                                <div
                                    className={`h-full rounded-full transition-[width] duration-300 ${isDark ? "bg-white/80" : "bg-zinc-900"}`}
                                    style={{ width: `${progress}%` }}
                                />
                            </div>
                        </div>
                        <span className={`tabular-nums text-[11px] ${isDark ? "text-white/55" : "text-zinc-500"}`}>{progress}%</span>
                    </div>
                ) : (
                    <div className={`truncate text-center text-[11px] ${isDark ? "text-white/30" : "text-zinc-400"}`}>
                        {modelReady
                            ? tUi("模型已就绪，可直接抠图")
                            : device === "gpu"
                              ? tUi("本地 GPU 抠图，首次约需下载 95MB 模型")
                              : tUi("本地抠图，无 GPU 时回退 CPU，首次约需下载 95MB 模型")}
                    </div>
                )
            }
        >
            <div className={`flex flex-col gap-2 ${running ? "pointer-events-none opacity-60" : ""}`}>
                <AdjustRow label={tUi("抠图预设")} isDark={isDark}>
                    <SlidingSegmentedRow
                        isDark={isDark}
                        options={CUTOUT_PRESET_LABELS}
                        value={presetLabel}
                        disabled={running}
                        onChange={(label) => updateSettings(applyPreset(settings, label))}
                    />
                </AdjustRow>
                <AdjustRow label={tUi("边缘精修")} isDark={isDark}>
                    <SlidingSegmentedRow
                        isDark={isDark}
                        options={["开启", "关闭"]}
                        value={settings.enabled ? "开启" : "关闭"}
                        disabled={running}
                        onChange={(label) => updateSettings({ ...settings, enabled: label === "开启" })}
                    />
                </AdjustRow>
                <AdjustRow label={tUi("推理引擎")} isDark={isDark}>
                    <div className={`min-w-0 flex-1 text-[11px] ${isDark ? "text-white/50" : "text-zinc-500"}`}>
                        {device === "gpu" ? "WebGPU · ISNet" : device === "cpu" ? "CPU · ISNet" : tUi("检测中…")}
                    </div>
                </AdjustRow>
                <div className={`pl-[4.25rem] text-[11px] leading-relaxed ${isDark ? "text-white/35" : "text-zinc-400"}`}>
                    {settings.enabled ? presetHint(settings) : tUi("关闭后只出原始模型结果，不再做去色边和收边")}
                </div>
            </div>
        </MediaAdjustPanelChrome>
    );
}
