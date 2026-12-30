import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import React, { useMemo, useState } from "react";
import { AlertCircle, AudioLines, Check, FileText, Film, LayoutGrid, Loader2, MessageSquare, Play, RotateCcw, Square, Table2 } from "lucide-react";
import { anyShotBreakdownDim, fmtClockMmSs, shotBreakdownResultToMarkdown, SHOT_BREAKDOWN_DIM_LABELS, type ShotBreakdownDimKey, type ShotBreakdownDims } from "../../utils/shotBreakdown";
import { ShotBreakdownResultDialog, type ShotBreakdownTableWidths } from "./ShotBreakdownResultDialog";
import { tUi } from "../../i18n/uiLanguage";
import "./ShotBreakdownNodeInline.css";
const DIM_ICONS: Record<ShotBreakdownDimKey, typeof LayoutGrid> = {
    storyboard: LayoutGrid,
    cameraMoves: Film,
    musicRef: AudioLines,
};

async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        try {
            const ta = document.createElement("textarea");
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand("copy");
            ta.remove();
            return ok;
        } catch {
            return false;
        }
    }
}

import { App } from "antd";
import { analyze, models } from "../../shotEngine";
import { useToolChannelStatus } from "@/services/tool-generation/tool-channels";
import { VideoDock, useVideoJob, type VideoPanelProps } from "../../video/VideoDock";
import { textOutput, shotOutputs } from "../../video/shotOutputs";

import { DEFAULT_SHOT_BREAKDOWN_DIMS, type ShotBreakdownResult } from "../../utils/shotBreakdown";

export default function ShotPanel(panel: VideoPanelProps) {
    const checkingModels = useToolChannelStatus().some(({query})=>query.isFetching);
    const { message } = App.useApp();
    const { abortRef } = useVideoJob();
    const { node, media, videoUrl: displayVideoUrl, projectId } = panel;
    const [result, setResult] = useState(panel.previousAnalysis);
    const [resultOpen, setResultOpen] = useState(false);
    const [dims, setDims] = useState<ShotBreakdownDims>(result?.meta.dimsUsed || DEFAULT_SHOT_BREAKDOWN_DIMS);
    const [settings, update] = useState<{ shotBreakdownTab?: ShotBreakdownDimKey; customAnalysisPrompt?: string; shotBreakdownTableColumnWidths?: ShotBreakdownTableWidths }>({});
    const patchSettings = (patch: typeof settings) => update((old) => ({ ...old, ...patch }));
    const activeTab = settings.shotBreakdownTab || "storyboard";
    const customAnalysisPrompt = settings.customAnalysisPrompt || "";
    const [error, setError] = useState("");
    const [status, setStatus] = useState("idle");
    const [progress, setProgress] = useState("");
    const [model, setModel] = useState("");
    const chatModels = models();
    const selectedModelId = model || chatModels.find((m) => m.id.startsWith("tool-local:codex:"))?.id || chatModels[0]?.id;
    const isDark = useActiveTheme() !== "light",
        isGenerating = status === "running" || status === "grouping";
    const effectiveMeta = { duration: media.duration, w: media.videoWidth, h: media.videoHeight };
    const groupedCount = new Set(result?.storyboard.map((s) => s.scene)).size;
    const canStart = !isGenerating && anyShotBreakdownDim(dims) && chatModels.some((m) => m.id === selectedModelId);
    const toggleDim = (key: ShotBreakdownDimKey) => {
        if (!isGenerating) setDims((old) => ({ ...old, [key]: !old[key] }));
    };
    const stopBreakdown = () => abortRef.current?.abort();
    const toast = (text: string, type: "success" | "error") => void message[type](text);
    const latest = React.useRef(panel);
    latest.current = panel;
    const writeToTextNode = async () => {
        if (!result) return false;
        try {
            await panel.save(node, [textOutput(result)], new AbortController().signal);
            return true;
        } catch (e) {
            message.error(String(e));
            return false;
        }
    };
    const sendToChat = async () => {
        if (await writeToTextNode())
            requestAnimationFrame(() => {
                latest.current.askAboutResult();
                panel.close();
            });
    };
    const unsaved = React.useRef<ShotBreakdownResult | undefined>(undefined);
    const startBreakdown = async (retry?: ShotBreakdownResult) => {
        if (!canStart || abortRef.current) return;
        const job = new AbortController();
        abortRef.current = job;
        const { signal } = job;
        setError("");
        unsaved.current = undefined;
        setStatus("running");
        setProgress("分析视频中…");
        try {
            const data = retry ?? (await analyze(displayVideoUrl, selectedModelId, "shot", signal, setProgress, { dims, customInstruction: customAnalysisPrompt, videoName: node.title, projectId }));
            signal.throwIfAborted();
            unsaved.current = data;
            setResult(data);
            setStatus("grouping");
            const outputs = await shotOutputs(data, displayVideoUrl, signal, setProgress);
            await panel.save(node, outputs, signal);
            unsaved.current = undefined;
            setStatus("done");
            setResultOpen(true);
        } catch (e) {
            if (signal.aborted) setStatus("idle");
            else {
                setStatus("failed");
                setError((unsaved.current ? "分析已完成，重试仅回填。" : "") + (e instanceof Error ? e.message : String(e)));
            }
        } finally {
            abortRef.current = null;
        }
    };
    const primaryLabel = isGenerating ? tUi("停止") : status === "failed" ? tUi("重试") : result ? tUi("重新拉片") : tUi("开始拉片");
    const visibleTabs = [
        dims.storyboard || (result?.storyboard.length ?? 0) > 0 ? (["storyboard", `${tUi("分镜")}${result?.storyboard.length ? ` (${result.storyboard.length})` : ""}`] as const) : null,
        dims.cameraMoves || (result?.cameraMoves.length ?? 0) > 0 ? (["cameraMoves", `${tUi("动态")}${result?.cameraMoves.length ? ` (${result.cameraMoves.length})` : ""}`] as const) : null,
        dims.musicRef || result?.musicRef ? (["musicRef", tUi("音乐")] as const) : null,
    ].filter(Boolean) as Array<readonly [ShotBreakdownDimKey, string]>;
    const tab = visibleTabs.some(([key]) => key === activeTab) ? activeTab : visibleTabs[0]?.[0] || "storyboard";

    const resultStats = useMemo(() => {
        if (!result) return "";
        const parts: string[] = [];
        if (result.storyboard.length) parts.push(`${tUi("分镜")} ${result.storyboard.length}`);
        if (result.cameraMoves.length) parts.push(`${tUi("动态")} ${result.cameraMoves.length}`);
        if (result.musicRef) parts.push(tUi("音乐"));
        if (groupedCount > 0) parts.push(tUi("{0} 组", groupedCount));
        return parts.join(" · ") || tUi("拉片完成");
    }, [result, groupedCount]);

    const metaText = useMemo(() => {
        const items: string[] = [];
        if (effectiveMeta.duration > 0) items.push(fmtClockMmSs(effectiveMeta.duration));
        if (effectiveMeta.w > 0 && effectiveMeta.h > 0) items.push(`${effectiveMeta.w}×${effectiveMeta.h}`);
        return items.join(" · ");
    }, [effectiveMeta]);

    return (
        <VideoDock panel={panel} side busy={isGenerating || resultOpen}>
            <div className={`size-full overflow-hidden rounded-2xl ${isDark ? "bg-[#1a1a1a]" : "bg-white"}`} data-canvas-keyboard-scope>
                <div className={`sb-node ${isDark ? "is-dark" : ""}`}>
                    <div className="sb-body custom-scrollbar">
                        <div className={`sb-preview `}>
                            <video src={displayVideoUrl} muted playsInline preload="metadata" />
                            {metaText && !isGenerating ? <div className="sb-preview-meta">{metaText}</div> : null}

                            {isGenerating ? (
                                <div className="sb-preview-overlay">
                                    <Loader2 size={20} className="animate-spin" />
                                    <span className="text-xs font-medium">{progress}</span>
                                    <div className="sb-progress-track">
                                        <div className="sb-progress-bar" style={{ width: `${status === "grouping" ? 95 : 50}%` }} />
                                    </div>
                                    <button type="button" className="sb-stop-pill nodrag" onMouseDown={(e) => e.stopPropagation()} onClick={stopBreakdown}>
                                        <Square size={10} fill="currentColor" />
                                        {tUi("停止")}
                                    </button>
                                </div>
                            ) : null}
                        </div>

                        <div className="sb-section">
                            <div className="sb-section-head">
                                <span className="sb-section-title">{tUi("拆解维度")}</span>
                                <span className="sb-section-hint">{tUi("可多选")}</span>
                            </div>
                            <div className="sb-dims-grid">
                                {SHOT_BREAKDOWN_DIM_LABELS.map(({ key, label }) => {
                                    const on = dims[key];
                                    const Icon = DIM_ICONS[key];
                                    return (
                                        <button key={key} type="button" aria-pressed={on} onClick={() => toggleDim(key)} onMouseDown={(e) => e.stopPropagation()} className={`sb-dim-btn nodrag ${on ? "is-active" : ""}`}>
                                            {on ? <Check size={12} strokeWidth={2.5} /> : <Icon size={12} />}
                                            {tUi(label)}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="sb-composer nodrag nowheel" onMouseDown={(e) => e.stopPropagation()}>
                            <textarea
                                value={customAnalysisPrompt}
                                placeholder={tUi("补充要求（可选），如：关注转场和节奏")}
                                onChange={(e) => patchSettings({ customAnalysisPrompt: e.target.value })}
                                onMouseDown={(e) => e.stopPropagation()}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                                        e.preventDefault();
                                        startBreakdown();
                                    }
                                }}
                                className="sb-prompt-input custom-scrollbar"
                            />
                            <div className="sb-action-row">
                                <div className="sb-model-slot">
                                    <select className="node-dropdown-button w-full min-w-0 text-xs" aria-label="拉片模型" value={selectedModelId || ""} disabled={isGenerating} onChange={(e) => setModel(e.target.value)}>
                                        {chatModels.map((m) => (
                                            <option key={m.id} value={m.id}>
                                                {m.label}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <button
                                    type="button"
                                    disabled={!isGenerating && !canStart}
                                    onClick={isGenerating ? stopBreakdown : () => startBreakdown()}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`sb-primary-btn nodrag ${isGenerating ? "is-stop" : ""}`}
                                >
                                    {isGenerating ? <Square size={11} fill="currentColor" /> : status === "failed" ? <RotateCcw size={12} /> : <Play size={11} fill="currentColor" />}
                                    {primaryLabel}
                                </button>
                            </div>
                        </div>
                        {!chatModels.length && !checkingModels && <div className="sb-notice is-warn">请先在设置中启用视觉模型</div>}
                        {error ? (
                            <div className="sb-notice is-error">
                                <AlertCircle size={14} className="shrink-0 mt-0.5" />
                                <span className="sb-notice-text">{error}</span>
                                {canStart ? (
                                    <button type="button" className="sb-notice-action nodrag" onMouseDown={(e) => e.stopPropagation()} onClick={() => startBreakdown(unsaved.current)}>
                                        {tUi("重试")}
                                    </button>
                                ) : null}
                            </div>
                        ) : null}

                        {result ? (
                            <div className="sb-result nodrag" onMouseDown={(e) => e.stopPropagation()}>
                                <button type="button" aria-haspopup="dialog" aria-expanded={resultOpen} onClick={() => setResultOpen(true)} className="sb-result-main">
                                    <Table2 size={16} className="shrink-0 opacity-70" />
                                    <span className="min-w-0 flex-1">
                                        <span className="sb-result-title">{tUi("查看拉片表格")}</span>
                                        <span className="sb-result-sub">{resultStats}</span>
                                    </span>
                                </button>
                                <div className="sb-result-actions">
                                    <button type="button" className="sb-icon-btn" title={tUi("写入文本节点")} aria-label={tUi("写入文本节点")} onClick={writeToTextNode}>
                                        <FileText size={13} />
                                    </button>
                                    <button
                                        type="button"
                                        className="sb-icon-btn"
                                        title={tUi("发送到对话")}
                                        aria-label={tUi("发送到对话")}
                                        onClick={() => {
                                            void sendToChat();
                                        }}
                                    >
                                        <MessageSquare size={13} />
                                    </button>
                                </div>
                            </div>
                        ) : null}
                    </div>

                    {resultOpen && result && (
                        <ShotBreakdownResultDialog
                            result={result}
                            tab={tab}
                            tabs={visibleTabs}
                            isDark={isDark}
                            columnWidths={settings.shotBreakdownTableColumnWidths as ShotBreakdownTableWidths | undefined}
                            onColumnWidthsChange={(key, widths) =>
                                patchSettings({
                                    shotBreakdownTableColumnWidths: {
                                        ...(settings.shotBreakdownTableColumnWidths as ShotBreakdownTableWidths),
                                        [key]: widths,
                                    },
                                })
                            }
                            onTabChange={(key) => patchSettings({ shotBreakdownTab: key })}
                            onCopy={async (text) => {
                                const ok = await copyText(text);
                                toast(ok ? tUi("已复制") : tUi("复制失败"), ok ? "success" : "error");
                            }}
                            onCreateBoard={async () => {
                                if (!result) return;
                                try {
                                    await panel.save(node, [{...textOutput(result), createBoard:true}], new AbortController().signal);
                                    setResultOpen(false);
                                    message.success("已选中分镜工作台");
                                } catch(e) { message.error(String(e)); }
                            }}
                            onWriteToText={() => {
                                writeToTextNode();
                                setResultOpen(false);
                            }}
                            onSendToChat={() => {
                                void sendToChat();
                                setResultOpen(false);
                            }}
                            onClose={() => setResultOpen(false)}
                        />
                    )}
                </div>
            </div>
        </VideoDock>
    );
}
