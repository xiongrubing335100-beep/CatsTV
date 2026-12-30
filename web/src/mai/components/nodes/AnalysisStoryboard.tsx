// Adapted from Atelier Canvas StoryboardNodeInline.tsx (MIT, see ../../LICENSE).
import "./storyboard-controls.css";
import { createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Grid3X3, ImagePlus, LayoutGrid, List, Loader2, Maximize2, Minimize2, Play, Plus, Settings2, Table, Trash2, Type, X } from "lucide-react";
import { useIsFetching } from "@tanstack/react-query";
import { App } from "antd";
import { tUi, useUiLanguage } from "../../i18n/uiLanguage";
import type { ScriptNodeProps } from "@/components/canvas/canvas-script-node";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { resolveMediaUrl } from "@/services/file-storage";
import type { CanvasNodeData, StoryboardRow } from "@/types/canvas";
import { useAssistantLocalMediaOptions } from "@/pages/canvas/assistant-local-media-options";
import { createPortal } from "react-dom";

import { Parameters, MaiBatchSettings, type Form, type Channels } from "./MaiParameters";
import { MaiShotList } from "./MaiShotList";
type Props = ScriptNodeProps & { onReplaceRows: (rows: StoryboardRow[]) => void };
const getShotImageUrls = (shot: Record<string, unknown>) => shot.images as string[];
const source = (n?: CanvasNodeData) => resolveMediaUrl(n?.metadata?.storageKey, n?.metadata?.content, { renderable: true });
function Media({ node }: { node: CanvasNodeData }) {
    const [src, setSrc] = useState("");
    useEffect(() => {
        let current = true;
        setSrc("");
        void source(node)
            .then((url) => {
                if (current) setSrc(url);
            })
            .catch(() => {});
        return () => {
            current = false;
        };
    }, [node.id, node.metadata?.storageKey, node.metadata?.content]);
    if (!src) return null;
    return node.type === "video" ? <video className="size-full object-contain" src={src} controls preload="metadata" /> : <img alt={node.title} className="size-full object-contain" src={src} />;
}

export function AnalysisStoryboard(props: Props) {
    const { node, nodes, onReplaceRows, onUpdateRow, onGenerateImages, onGenerateVideos, onRemoveRow } = props;
    const local = useAssistantLocalMediaOptions(true);
    const channels: Channels = {
        pending: useIsFetching({ queryKey: ["local-creation-status"], predicate: (q) => q.state.data === undefined }) > 0,
        image: local("image").options.filter((m) => !m.disabledReason),
        video: local("video").options.filter((m) => !m.disabledReason),
    };
    const rows = node.metadata!.storyboard!.rows;
    const insertShot = (after = rows.length - 1) => {
        const previous = rows[after];
        const next = createStoryboardRow(after + 2);
        if (previous) {
            next.boardSettings = { ...previous.boardSettings };
            next.durationSeconds = previous.durationSeconds;
        }
        const updated = [...rows];
        updated.splice(after + 1, 0, next);
        onReplaceRows(updated.map((row, index) => ({ ...row, shotNumber: index + 1 })));
    };
    const isDark = useActiveTheme() === "dark";
    const { modal, message } = App.useApp();
    const [viewMode, setViewMode] = useState<"list" | "grid" | "table">("list");
    const [selectedShots, setSelectedShots] = useState(new Set<string>());
    const [showBatchSettingsModal, setShowBatchSettingsModal] = useState(false);
    const [showBatchPrefixModal, setShowBatchPrefixModal] = useState(false);
    const [batchPrefixInput, setBatchPrefixInput] = useState("");
    const [rewrite, setRewrite] = useState("前缀");
    const [replacement, setReplacement] = useState("");
    const [settings, setSettings] = useState<Form>({});
    const [effectiveDownloading, setDownloading] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [pick, setPick] = useState("");
    const [focus, setFocus] = useState("");
    const lookup = new Map(nodes.map((n) => [n.id, n]));
    const get = (id?: string) => (id ? lookup.get(id) : undefined);
    const assets = (row: StoryboardRow) => [get(row.imageNodeId), ...row.assetBindings.map((b) => get(b.nodeId))].filter((n): n is CanvasNodeData => n?.type === "image" && !!(n.metadata?.content || n.metadata?.storageKey));
    const shots = rows.map((row) => ({
        id: row.id,
        scene_index: row.shotNumber,
        images: assets(row).map((n) => n.id),
        model: channels.video.find((m) => m.value === row.boardSettings?.videoModel)?.label || row.boardSettings?.videoModel,
        ratio: row.boardSettings?.ratio,
        duration: String(row.durationSeconds),
        video_url: get(row.videoNodeId)?.metadata?.content || get(row.videoNodeId)?.metadata?.storageKey,
        description_zh: row.plotDescription,
        description_en: row.descriptionEn || "",
        dialogue: row.dialogue,
        character: row.characters.map((c) => c.characterName).join("、"),
        shot_size: row.shotSize,
        camera_angle: row.camera,
        camera: row.motion,
        prompt: row.videoMotionPrompt,
        status: get(row.videoNodeId)?.metadata?.status === "loading" ? "generating" : row.status,
    }));
    const ids = rows.filter((row) => !selectedShots.size || selectedShots.has(row.id)).map((row) => row.id);
    const waitingForImageModel = channels.pending && rows.some((r) => ids.includes(r.id) && r.boardSettings?.imageModel?.startsWith("local-") && !channels.image.some((option) => option.value === r.boardSettings?.imageModel));
    useEffect(() => {
        if (!focus) return;
        const el = document.querySelector<HTMLElement>('[data-analysis-board="' + CSS.escape(node.id) + '"] [data-shot-id="' + CSS.escape(focus) + '"]');
        el?.scrollIntoView({ block: "nearest" });
        el?.focus({ preventScroll: true });
        setFocus("");
    }, [focus, node.id]);
    useEffect(() => {
        if (!pick && !expanded) return;
        const key = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.stopPropagation();
                if (pick) setPick("");
                else setExpanded(false);
            }
        };
        const choose = (e: PointerEvent) => {
            if (!pick || !(e.target instanceof Element)) return;
            const id = e.target.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
            if (!id || id === node.id) return;
            e.stopPropagation();
            e.preventDefault();
            if (get(id)?.type !== "image" || !(get(id)?.metadata?.content || get(id)?.metadata?.storageKey)) {
                void message.info("请选择图片节点");
                return;
            }
            const row = rows.find((r) => r.id === pick);
            if (row && !row.assetBindings.some((b) => b.nodeId === id)) onUpdateRow(pick, { assetBindings: [...row.assetBindings, { nodeId: id, role: "style", priority: row.assetBindings.length + 1 }] });
            setPick("");
        };
        window.addEventListener("keydown", key, true);
        window.addEventListener("pointerdown", choose, true);
        return () => {
            window.removeEventListener("keydown", key, true);
            window.removeEventListener("pointerdown", choose, true);
        };
    }, [pick, expanded, rows, nodes]);
    const handleApplyBatchPrefix = () => {
        if (!batchPrefixInput.trim()) return;
        const edit = (s: string) => (rewrite === "前缀" ? batchPrefixInput + s : rewrite === "后缀" ? s + batchPrefixInput : s.split(batchPrefixInput).join(replacement));
        onReplaceRows(
            rows.map((row) =>
                !ids.includes(row.id) ? row : { ...row, plotDescription: edit(row.plotDescription), imageGenerationPrompt: edit(row.imageGenerationPrompt || row.plotDescription), videoMotionPrompt: edit(row.videoMotionPrompt || row.plotDescription) },
            ),
        );
        setBatchPrefixInput("");
        setReplacement("");
        setShowBatchPrefixModal(false);
    };
    const handleApplyBatchSettings = () => {
        const { durationSeconds, ...boardSettings } = settings;
        onReplaceRows(rows.map((row) => (!ids.includes(row.id) ? row : { ...row, boardSettings: { ...row.boardSettings, ...boardSettings }, durationSeconds: durationSeconds || row.durationSeconds })));
        setShowBatchSettingsModal(false);
    };
    const handleBatchDownloadVideos = async () => {
        if (effectiveDownloading) return;
        setDownloading(true);
        try {
            const files: Record<string, Uint8Array> = {};
            for (const row of rows.filter((r) => ids.includes(r.id))) {
                for (const part of [get(row.videoNodeId), get(row.imageNodeId)]) {
                    if (!part?.metadata?.content && !part?.metadata?.storageKey) continue;
                    const url = await source(part);
                    if (!url) throw Error("无法读取镜头媒体");
                    const response = await fetch(url);
                    if (!response.ok) throw Error("读取镜头媒体失败");
                    const blob = await response.blob();
                    const ext = ({ "image/jpeg": "jpg", "image/webp": "webp", "video/webm": "webm" } as Record<string, string>)[blob.type] || (part.type === "video" ? "mp4" : "png");
                    files["S" + String(row.shotNumber).padStart(3, "0") + "." + ext] = new Uint8Array(await blob.arrayBuffer());
                }
            }
            if (!Object.keys(files).length) {
                void message.info("选中的镜头还没有生成结果");
                return;
            }
            const { zipSync } = await import("fflate");
            const a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob([new Uint8Array(zipSync(files, { level: 0 }))], { type: "application/zip" }));
            a.download = "分镜结果.zip";
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        } catch (e) {
            void message.error(e instanceof Error ? e.message : "下载失败");
        } finally {
            setDownloading(false);
        }
    };
    const updateShot = (_: string, id: string, patch: Record<string, unknown>) => {
        const [key, v] = Object.entries(patch)[0];
        const fields: Record<string, keyof StoryboardRow> = { description_zh: "plotDescription", description_en: "descriptionEn", dialogue: "dialogue", camera: "motion", camera_angle: "camera", shot_size: "shotSize" };
        if (key === "duration") {
            if (Number(v) > 0 && Number.isFinite(Number(v))) onUpdateRow(id, { durationSeconds: Math.max(1, Math.min(60, Number(v))) });
        } else if (key === "character") {
            const prev = rows.find((r) => r.id === id)?.characters;
            onUpdateRow(id, {
                characters: String(v)
                    .split("、")
                    .map((characterName) => prev?.find((c) => c.characterName === characterName) || { characterName }),
            });
        } else if (fields[key]) onUpdateRow(id, { [fields[key]]: v });
    };
    const handleOneClickGenerate = () => {
        if (ids.length) onGenerateVideos(ids);
    };
    useEffect(() => {
        if ([...selectedShots].some((id) => !rows.some((r) => r.id === id))) setSelectedShots(new Set());
    }, [rows, selectedShots]);
    const hairlineClass = isDark ? "border-white/[0.07]" : "border-zinc-200/80";
    const segTrackClass = isDark ? "bg-white/[0.05]" : "bg-zinc-100";
    const segActiveClass = isDark ? "bg-white/[0.14] text-zinc-100" : "bg-white text-zinc-900 shadow-sm";
    const segIdleClass = isDark ? "text-zinc-400 hover:text-zinc-200" : "text-zinc-500 hover:text-zinc-800";
    const ghostActionClass = isDark ? "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100" : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800";
    const subtleCtaClass = isDark ? "bg-white/[0.1] hover:bg-white/[0.16] text-zinc-100" : "bg-zinc-900 hover:bg-black text-white";

    const body = (
        <div
            data-mai-ui
            data-storyboard-ui
            data-theme={isDark ? "dark" : "light"}
            data-analysis-board={node.id}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            style={{ background: isDark ? "#202022" : "white", color: isDark ? "#ddd" : "#222", colorScheme: isDark ? "dark" : "light" }}
            className="flex h-full w-full rounded-2xl overflow-hidden pointer-events-auto transition-colors storyboard-container"
        >
            {/* 分镜表主内容区 */}
            <div className="flex flex-col h-full min-w-0 flex-1 overflow-hidden">
                {/* Header 顶栏：极简标题 + 轻量快捷操作 + 统一视图分段切换 */}
                <div className={`flex-wrap px-3 py-2 border-b flex items-center justify-between gap-2 shrink-0 ${hairlineClass}`}>
                    <div className="group/board flex items-center gap-2 min-w-0 flex-wrap">
                        <span className={`text-[12px] font-medium whitespace-nowrap ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>{tUi("分镜表")}</span>
                        {shots.length > 0 && (
                            <span className={`text-[11px] tabular-nums whitespace-nowrap ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                                {shots.length} {tUi("镜")}
                            </span>
                        )}
                        <div className="flex items-center gap-1 opacity-0 group-hover/board:opacity-100 focus-within:opacity-100 transition-opacity">
                            {rows.some((r) => r.imageNodeId || r.videoNodeId) && (
                                <button
                                    type="button"
                                    onClick={() => handleBatchDownloadVideos()}
                                    disabled={effectiveDownloading}
                                    className={`px-2 py-1 rounded-md text-[11px] transition-colors flex items-center gap-1 whitespace-nowrap ${
                                        effectiveDownloading ? (isDark ? "text-zinc-600 cursor-not-allowed" : "text-zinc-400 cursor-not-allowed") : ghostActionClass
                                    }`}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    title="批量下载选中的图片/视频"
                                >
                                    {effectiveDownloading ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />} 下载
                                </button>
                            )}
                            <button className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] ${ghostActionClass}`} title="批量生图" onClick={() => onGenerateImages(ids)} disabled={!ids.length || waitingForImageModel}>
                                <ImagePlus size={12} /> 生图
                            </button>
                            <button className={ghostActionClass} title={expanded ? "退出全屏" : "全屏"} onClick={() => setExpanded(!expanded)}>
                                {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                            </button>
                        </div>
                    </div>
                    <div className="flex items-center gap-1 flex-wrap">
                        {shots.length > 0 && (
                            <button
                                type="button"
                                onClick={() => {
                                    setShowBatchSettingsModal(false);

                                    setShowBatchPrefixModal((v) => !v);
                                }}
                                className={`px-2 py-1 rounded-md text-[11px] transition-colors flex items-center gap-1 whitespace-nowrap ${
                                    showBatchPrefixModal ? (isDark ? "bg-white/[0.12] text-zinc-100" : "bg-zinc-200/80 text-zinc-900") : ghostActionClass
                                }`}
                                onMouseDown={(e) => e.stopPropagation()}
                                title={tUi("在所有镜头的画面描述/提示词前批量添加相同前缀")}
                            >
                                <Type size={12} className="opacity-80" />
                                <span>{tUi("前缀")}</span>
                            </button>
                        )}
                        {shots.length > 0 && (
                            <button
                                type="button"
                                onClick={() => {
                                    setShowBatchPrefixModal(false);
                                    setSettings(rows.find((r) => ids.includes(r.id))?.boardSettings || {});
                                    setShowBatchSettingsModal((v) => !v);
                                }}
                                className={`px-2 py-1 rounded-md text-[11px] transition-colors flex items-center gap-1 whitespace-nowrap ${
                                    showBatchSettingsModal ? (isDark ? "bg-white/[0.12] text-zinc-100" : "bg-zinc-200/80 text-zinc-900") : ghostActionClass
                                }`}
                                onMouseDown={(e) => e.stopPropagation()}
                                title={tUi("一键批量调整本分镜表中所有镜头的模型 / 比例 / 时长")}
                            >
                                <Settings2 size={12} className="opacity-80" />
                                <span>{tUi("设置")}</span>
                            </button>
                        )}
                        {shots.some((s) => (s.status as string) !== "generating" && ((s.prompt as string)?.trim() || s.images.length > 0)) && (
                            <button
                                type="button"
                                onClick={handleOneClickGenerate}
                                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors flex items-center gap-1 whitespace-nowrap ${isDark ? "bg-zinc-100 hover:bg-white text-zinc-900" : "bg-zinc-900 hover:bg-black text-white"}`}
                                onMouseDown={(e) => e.stopPropagation()}
                                title={tUi("一键启动所有可生成镜头（有提示词或参考图且未在生成中的镜头）")}
                            >
                                <Play size={10} fill="currentColor" />
                                <span>{tUi("一键生成")}</span>
                            </button>
                        )}
                        <div className={`flex items-center p-0.5 rounded-lg ml-0.5 ${segTrackClass}`}>
                            <button
                                type="button"
                                onClick={() => setViewMode("list")}
                                className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors flex items-center gap-1 whitespace-nowrap ${viewMode === "list" ? segActiveClass : segIdleClass}`}
                                onMouseDown={(e) => e.stopPropagation()}
                            >
                                <List size={11} />
                                <span>{tUi("列表")}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setViewMode("grid")}
                                className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors flex items-center gap-1 whitespace-nowrap ${viewMode === "grid" ? segActiveClass : segIdleClass}`}
                                onMouseDown={(e) => e.stopPropagation()}
                            >
                                <LayoutGrid size={11} />
                                <span>{tUi("宫格")}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setViewMode("table")}
                                className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors flex items-center gap-1 whitespace-nowrap ${viewMode === "table" ? segActiveClass : segIdleClass}`}
                                onMouseDown={(e) => e.stopPropagation()}
                            >
                                <Table size={11} />
                                <span>{tUi("表格")}</span>
                            </button>
                        </div>
                    </div>
                </div>

                {/* 内联批量添加前缀面板（替代全屏弹窗，保留在当前节点内） */}
                {showBatchPrefixModal && (
                    <div data-storyboard-batch-panel className={`px-3 py-2 border-b shrink-0 space-y-1.5 ${hairlineClass} ${isDark ? "bg-white/[0.025]" : "bg-zinc-50/80"}`} onMouseDown={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                                <span className={`text-[11px] font-medium ${isDark ? "text-zinc-200" : "text-zinc-800"}`}>{tUi("批量添加前缀")}</span>
                                <span className={`text-[10px] truncate ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{tUi("修改画面描述和提示词")}</span>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setShowBatchPrefixModal(false);
                                    setBatchPrefixInput("");
                                }}
                                className={`p-1 rounded-md transition-colors ${ghostActionClass}`}
                                title={tUi("关闭")}
                            >
                                <X size={12} />
                            </button>
                        </div>
                        <div className="flex items-center gap-1.5">
                            <select value={rewrite} onChange={(e) => setRewrite(e.target.value)} className="rounded-md bg-zinc-500/10 px-2 py-1 text-[11px]">
                                <option>前缀</option>
                                <option>后缀</option>
                                <option>替换</option>
                            </select>
                            {rewrite === "替换" && <input className="rounded-lg p-1.5 text-[12px] border border-zinc-500/30" placeholder="查找" value={batchPrefixInput} onChange={(e) => setBatchPrefixInput(e.target.value)} />}
                            <input
                                type="text"
                                autoFocus
                                value={rewrite === "替换" ? replacement : batchPrefixInput}
                                onChange={(e) => (rewrite === "替换" ? setReplacement(e.target.value) : setBatchPrefixInput(e.target.value))}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter" && batchPrefixInput.trim()) {
                                        e.preventDefault();
                                        handleApplyBatchPrefix();
                                    } else if (e.key === "Escape") {
                                        setShowBatchPrefixModal(false);
                                        setBatchPrefixInput("");
                                    }
                                }}
                                placeholder={rewrite === "替换" ? "替换为" : "例如：国风风格，"}
                                className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border text-[12px] outline-none bg-transparent transition-colors ${
                                    isDark ? "border-white/[0.1] text-zinc-100 placeholder:text-zinc-500/80 focus:border-white/25" : "bg-white border-zinc-200 text-zinc-800 placeholder:text-zinc-400 focus:border-zinc-400"
                                }`}
                                onMouseDown={(e) => e.stopPropagation()}
                            />
                            <button
                                type="button"
                                onClick={() => {
                                    setShowBatchPrefixModal(false);
                                    setBatchPrefixInput("");
                                }}
                                className={`shrink-0 px-2 py-1 rounded-md text-[11px] transition-colors ${ghostActionClass}`}
                            >
                                {tUi("取消")}
                            </button>
                            <button
                                type="button"
                                onClick={handleApplyBatchPrefix}
                                disabled={!batchPrefixInput.trim()}
                                className={`shrink-0 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                    !batchPrefixInput.trim()
                                        ? isDark
                                            ? "bg-white/[0.06] text-zinc-600 cursor-not-allowed"
                                            : "bg-zinc-200 text-zinc-400 cursor-not-allowed"
                                        : isDark
                                          ? "bg-zinc-100 hover:bg-white text-zinc-900"
                                          : "bg-zinc-900 hover:bg-black text-white"
                                }`}
                                title={tUi("确定（共 {0} 个镜头）", ids.length)}
                            >
                                {tUi("应用")} · {ids.length}
                            </button>
                        </div>
                    </div>
                )}

                {/* 内联批量设置面板（替代全屏弹窗，保留在当前节点内） */}
                {showBatchSettingsModal && <MaiBatchSettings channels={channels} value={settings} change={setSettings} onClose={() => setShowBatchSettingsModal(false)} onApply={handleApplyBatchSettings} count={ids.length} />}
                <MediaLookup.Provider value={lookup}>
                    {viewMode === "list" ? (
                        <MaiShotList
                            insertShot={insertShot}
                            {...props}
                            pick={pick}
                            startPick={(id) => {
                                setExpanded(false);
                                setPick(id);
                            }}
                            channels={channels}
                            parameters={(value, change) => <Parameters channels={channels} value={value} change={change} />}
                        />
                    ) : viewMode === "grid" ? (
                        <div className="min-h-0 flex-1">
                            <GridView
                                shots={shots}
                                isDark={isDark}
                                onShotClick={(s) => {
                                    setViewMode("list");
                                    setFocus(String(s.id));
                                }}
                            />
                        </div>
                    ) : (
                        <div className="min-h-0 flex-1">
                            <TableView
                                shots={shots}
                                isDark={isDark}
                                updateShot={updateShot}
                                deleteShot={(_, id) => {
                                    onRemoveRow(id);
                                    setSelectedShots(new Set());
                                }}
                                nodeId={node.id}
                                selectedShots={selectedShots}
                                setSelectedShots={setSelectedShots}
                                onBatchDelete={() =>
                                    modal.confirm({
                                        title: "批量删除",
                                        content: "确定删除所选的 " + ids.length + " 个镜头？",
                                        onOk: () => {
                                            onReplaceRows(rows.filter((r) => !selectedShots.has(r.id)).map((r, i) => ({ ...r, shotNumber: i + 1 })));
                                            setSelectedShots(new Set());
                                        },
                                    })
                                }
                                onBatchDownload={handleBatchDownloadVideos}
                                isBatchDownloading={effectiveDownloading}
                            />
                        </div>
                    )}
                </MediaLookup.Provider>
                {/* Footer：极简底栏（左侧统计，右侧轻量主按钮） */}
                <div className={`flex items-center justify-between px-3 py-2 border-t shrink-0 ${hairlineClass}`}>
                    <span className={`text-[11px] tabular-nums select-none ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                        {shots.length} {tUi("镜")}
                    </span>
                    <button
                        type="button"
                        onClick={() => insertShot()}
                        title={shots.length > 0 ? tUi("新建镜头并继承上一镜头的模型、比例、时长、分辨率等开关（不含文案与参考图）") : tUi("新建空白镜头")}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${isDark ? "bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100" : "bg-zinc-100 hover:bg-zinc-200 text-zinc-800"}`}
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <Plus size={13} />
                        <span>{tUi("添加空白镜头")}</span>
                    </button>
                </div>
            </div>
        </div>
    );
    return expanded ? createPortal(<div className="fixed inset-0 z-[1000] bg-black/70 p-6">{body}</div>, document.body) : body;
}
const MediaLookup = React.createContext(new Map<string, CanvasNodeData>());
function ShotReferenceThumb({ storedUrl, className }: { storedUrl: string; className: string; alt: string; isDark: boolean }) {
    const node = React.useContext(MediaLookup).get(storedUrl);
    return node ? (
        <div className={className}>
            <Media node={node} />
        </div>
    ) : null;
}
// 宫格视图组件
// ============================================
interface GridViewProps {
    shots: Array<Record<string, unknown>>;
    isDark: boolean;
    onShotClick: (shot: Record<string, unknown>) => void;
}

const GridView: React.FC<GridViewProps> = ({ shots, isDark, onShotClick }) => {
    useUiLanguage();
    // 获取图片数组（支持向后兼容）
    const getImageUrls = useCallback((shot: Record<string, unknown>): string[] => getShotImageUrls(shot), []);

    // 根据数量决定网格布局（使用 useMemo 优化计算）
    const gridCols = useMemo(() => {
        if (shots.length <= 4) return 2;
        if (shots.length <= 9) return 3;
        if (shots.length <= 16) return 4;
        return 5; // 超过16个镜头使用5列
    }, [shots.length]);

    return (
        <div className="flex flex-col h-full">
            <div className={`flex-1 overflow-y-auto minimal-scrollbar p-3 min-h-0 ${shots.length > 0 ? "" : "flex flex-col"}`} onWheel={(e) => e.stopPropagation()}>
                {shots.length > 0 ? (
                    <div
                        className="grid gap-2"
                        style={{
                            gridTemplateColumns: `repeat(${gridCols}, 1fr)`,
                        }}
                    >
                        {shots.map((shot, idx) => (
                            <div
                                key={shot.id as string}
                                className={`aspect-video rounded-xl border overflow-hidden relative group cursor-pointer transition-colors ${
                                    isDark ? "border-white/[0.07] bg-white/[0.025] hover:border-white/[0.16]" : "border-zinc-200/80 bg-zinc-50 hover:border-zinc-300"
                                }`}
                                onClick={() => onShotClick(shot)}
                                onMouseDown={(e) => e.stopPropagation()}
                                title={shot.description ? tUi("镜头 {0}: {1}", idx + 1, shot.description as string) : tUi("镜头 {0}", idx + 1)}
                            >
                                {(() => {
                                    const imageUrls = getImageUrls(shot);
                                    if (imageUrls.length > 0) {
                                        return (
                                            <div className={`w-full h-full ${imageUrls.length === 1 ? "" : imageUrls.length === 2 ? "grid grid-cols-2 gap-0.5" : "grid grid-cols-2 gap-0.5"}`}>
                                                {imageUrls.slice(0, 3).map((url, imgIdx) => (
                                                    <ShotReferenceThumb
                                                        key={imgIdx}
                                                        storedUrl={url}

                                                        className={`object-cover rounded ${imageUrls.length === 1 ? "w-full h-full" : imageUrls.length === 2 ? "w-full h-full" : imgIdx === 0 ? "col-span-2 h-1/2" : "w-full h-1/2"}`}
                                                        alt={tUi("镜头 {0} - 图片 {1}", idx + 1, imgIdx + 1)}
                                                        isDark={isDark}
                                                    />
                                                ))}
                                            </div>
                                        );
                                    }
                                    return (
                                        <div className={`w-full h-full flex flex-col items-center justify-center ${isDark ? "bg-zinc-800" : "bg-zinc-100"}`}>
                                            <Grid3X3 size={20} className={`mb-1 ${isDark ? "text-zinc-500" : "text-zinc-400"}`} />
                                            <span className={`text-xs ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>
                                                {tUi("镜头 ")}
                                                {idx + 1}
                                            </span>
                                        </div>
                                    );
                                })()}
                                {/* 镜头编号标签 */}
                                <div className={`absolute top-1 left-1 px-1.5 py-0.5 rounded text-xs font-medium ${isDark ? "bg-black/60 text-white" : "bg-white/80 text-zinc-700"}`}>{idx + 1}</div>
                                {/* 生成状态指示 */}
                                {!!(shot.status === "generating") && (
                                    <div className={`absolute top-1 right-1 px-1.5 py-0.5 rounded ${isDark ? "bg-zinc-800/90 text-zinc-100" : "bg-zinc-900/85 text-white"}`}>
                                        <Loader2 size={10} className="animate-spin" />
                                    </div>
                                )}
                                {/* Hover时显示描述和参数（类似图二的卡片效果） */}
                                {!!(shot.description_zh || shot.description) && (
                                    <div className={`absolute bottom-0 left-0 right-0 p-2 rounded-b bg-gradient-to-t from-black/80 to-transparent opacity-0 group-hover:opacity-100 transition-opacity ${isDark ? "text-white" : "text-white"}`}>
                                        <div className="text-xs font-medium line-clamp-2">{(shot.description_zh as string) || (shot.description as string) || ""}</div>
                                        {/* 镜头参数标签 */}
                                        {!!(shot.model || shot.ratio || shot.duration) && (
                                            <div className="flex flex-wrap gap-1 mt-1">
                                                {!!shot.model && <span className="px-1.5 py-0.5 bg-white/15 rounded text-[10px]">{(shot.model as string).toUpperCase()}</span>}
                                                {!!shot.ratio && <span className="px-1.5 py-0.5 bg-white/15 rounded text-[10px]">{shot.ratio as string}</span>}
                                                {!!shot.duration && <span className="px-1.5 py-0.5 bg-white/15 rounded text-[10px]">{shot.duration as string}</span>}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className="flex-1 flex flex-col items-center justify-center gap-1.5 select-none">
                        <Grid3X3 size={24} className={isDark ? "text-zinc-600" : "text-zinc-300"} />
                        <span className={`text-[12px] ${isDark ? "text-zinc-500" : "text-zinc-500"}`}>{tUi("暂无分镜，请添加或同步分析结果")}</span>
                    </div>
                )}
            </div>
        </div>
    );
};
// 表格视图组件
// ============================================
interface TableViewProps {
    shots: Array<Record<string, unknown>>;
    isDark: boolean;
    updateShot: (nodeId: string, shotId: string, updates: Record<string, unknown>) => void;
    deleteShot: (nodeId: string, shotId: string) => void;
    nodeId: string;
    selectedShots: Set<string>;
    setSelectedShots: React.Dispatch<React.SetStateAction<Set<string>>>;
    onBatchDelete: () => void;
    onBatchDownload: () => void;
    isBatchDownloading: boolean;
}

const TableView: React.FC<TableViewProps> = ({ shots, isDark, updateShot, deleteShot, nodeId, selectedShots, setSelectedShots, onBatchDelete, onBatchDownload, isBatchDownloading }) => {
    useUiLanguage();
    // 获取图片数组（支持向后兼容）
    const getImageUrls = useCallback((shot: Record<string, unknown>): string[] => getShotImageUrls(shot), []);

    // 全选/取消全选
    const handleSelectAll = useCallback(
        (checked: boolean) => {
            if (checked) {
                setSelectedShots(new Set(shots.map((s) => s.id as string)));
            } else {
                setSelectedShots(new Set());
            }
        },
        [shots, setSelectedShots],
    );

    // 单个选择切换
    const handleToggleSelect = useCallback(
        (shotId: string) => {
            setSelectedShots((prev) => {
                const newSet = new Set(prev);
                if (newSet.has(shotId)) {
                    newSet.delete(shotId);
                } else {
                    newSet.add(shotId);
                }
                return newSet;
            });
        },
        [setSelectedShots],
    );

    return (
        <div data-storyboard-table className="flex flex-col h-full">
            {/* 表格工具栏 */}
            {shots.length > 0 && (
                <div className={`px-3 py-1.5 border-b flex items-center justify-between shrink-0 ${isDark ? "border-white/[0.07] bg-white/[0.015]" : "border-zinc-200/80 bg-zinc-50/70"}`}>
                    <div className="flex items-center gap-2">
                        <input type="checkbox" checked={selectedShots.size === shots.length && shots.length > 0} onChange={(e) => handleSelectAll(e.target.checked)} className="cursor-pointer" onMouseDown={(e) => e.stopPropagation()} />
                        <span className={`text-[11px] tabular-nums ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>
                            {tUi("已选择 ")}
                            {selectedShots.size}
                            {tUi(" 个镜头")}
                        </span>
                    </div>
                    <div className="flex gap-1">
                        <button
                            type="button"
                            onClick={onBatchDownload}
                            disabled={selectedShots.size === 0 || isBatchDownloading}
                            className={`px-2 py-1 rounded-md text-[11px] transition-colors flex items-center gap-1 ${
                                selectedShots.size === 0 || isBatchDownloading ? (isDark ? "text-zinc-600 cursor-not-allowed" : "text-zinc-400 cursor-not-allowed") : isDark ? "text-zinc-300 hover:bg-white/[0.08]" : "text-zinc-700 hover:bg-zinc-200/70"
                            }`}
                            onMouseDown={(e) => e.stopPropagation()}
                            title={tUi("下载选中镜头中已生成的视频")}
                        >
                            {isBatchDownloading ? <Loader2 size={11} className="animate-spin" /> : <Download size={11} />}
                            {isBatchDownloading ? tUi("下载中...") : tUi("批量下载")}
                        </button>
                        <button
                            type="button"
                            onClick={onBatchDelete}
                            disabled={selectedShots.size === 0}
                            className={`px-2 py-1 rounded-md text-[11px] transition-colors flex items-center gap-1 ${
                                selectedShots.size === 0 ? (isDark ? "text-zinc-600 cursor-not-allowed" : "text-zinc-400 cursor-not-allowed") : isDark ? "text-red-400 hover:bg-red-500/15" : "text-red-600 hover:bg-red-50"
                            }`}
                            onMouseDown={(e) => e.stopPropagation()}
                        >
                            <Trash2 size={11} />
                            {tUi("批量删除")}
                        </button>
                    </div>
                </div>
            )}

            {/* 表格内容 */}
            <div className={`flex-1 overflow-y-auto overflow-x-auto minimal-scrollbar min-h-0 ${shots.length > 0 ? "" : "flex flex-col"}`} style={{ height: 0 }}>
                {shots.length > 0 ? (
                    <table className={`w-full border-collapse text-[12px] ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>
                        <thead className={`sticky top-0 z-10 text-[11px] font-medium ${isDark ? "bg-[#252527] text-zinc-400" : "bg-zinc-50 text-zinc-500"}`}>
                            <tr>
                                <th className={`px-2.5 py-2 border-b text-left w-10 whitespace-nowrap ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>
                                    <input type="checkbox" checked={selectedShots.size === shots.length && shots.length > 0} onChange={(e) => handleSelectAll(e.target.checked)} className="cursor-pointer" onMouseDown={(e) => e.stopPropagation()} />
                                </th>
                                <th className={`px-2.5 py-2 border-b text-left min-w-[44px] whitespace-nowrap ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>{tUi("镜号")}</th>
                                <th className={`px-2.5 py-2 border-b text-left min-w-[92px] whitespace-nowrap ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>{tUi("画面")}</th>
                                <th className={`px-2.5 py-2 border-b text-left min-w-[200px] whitespace-nowrap ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>{tUi("中英画面描述")}</th>
                                <th className={`px-2.5 py-2 border-b text-left min-w-[140px] whitespace-nowrap ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>{tUi("对白/旁白")}</th>
                                <th className={`px-2.5 py-2 border-b text-left min-w-[68px] whitespace-nowrap ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>{tUi("角色")}</th>
                                <th className={`px-2.5 py-2 border-b text-left min-w-[60px] whitespace-nowrap ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>{tUi("景别")}</th>
                                <th className={`px-2.5 py-2 border-b text-left min-w-[60px] whitespace-nowrap ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>{tUi("角度")}</th>
                                <th className={`px-2.5 py-2 border-b text-left min-w-[60px] whitespace-nowrap ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>{tUi("运镜")}</th>
                                <th className={`px-2.5 py-2 border-b text-left min-w-[56px] whitespace-nowrap ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>{tUi("时长")}</th>
                                <th className={`px-2.5 py-2 border-b text-left min-w-[52px] whitespace-nowrap ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>{tUi("操作")}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {shots.map((shot) => (
                                <tr key={shot.id as string} className={`transition-colors ${isDark ? "hover:bg-white/[0.02]" : "hover:bg-zinc-50/70"}`}>
                                    <td className={`px-2.5 py-2 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-200/80"}`}>
                                        <input type="checkbox" checked={selectedShots.has(shot.id as string)} onChange={() => handleToggleSelect(shot.id as string)} className="cursor-pointer" onMouseDown={(e) => e.stopPropagation()} />
                                    </td>
                                    <td className={`px-2.5 py-2 border-b tabular-nums ${isDark ? "border-white/[0.06] text-zinc-500" : "border-zinc-200/80 text-zinc-400"}`}>{String(shot.scene_index ?? "")}</td>
                                    <td className={`px-2.5 py-2 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-200/80"}`}>
                                        {(() => {
                                            const imageUrls = getImageUrls(shot);
                                            if (imageUrls.length > 0) {
                                                return (
                                                    <div className={`flex gap-0.5 ${imageUrls.length === 1 ? "w-16" : imageUrls.length === 2 ? "w-28" : "w-28"}`}>
                                                        {imageUrls.slice(0, 3).map((url, imgIdx) => (
                                                            <ShotReferenceThumb
                                                                key={imgIdx}
                                                                storedUrl={url}

                                                                alt={tUi("图片 {0}", imgIdx + 1)}
                                                                className={`object-cover rounded-md ${imageUrls.length === 1 ? "w-16 h-10" : imageUrls.length === 2 ? "w-14 h-10 flex-1" : "w-9 h-10 flex-1"}`}
                                                                isDark={isDark}
                                                            />
                                                        ))}
                                                    </div>
                                                );
                                            }
                                            return <div className={`w-16 h-10 rounded-md flex items-center justify-center text-[10px] ${isDark ? "bg-white/[0.04] text-zinc-600" : "bg-zinc-100 text-zinc-400"}`}>{tUi("无图")}</div>;
                                        })()}
                                    </td>
                                    <td className={`px-2.5 py-2 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-200/80"}`}>
                                        <div className="space-y-1">
                                            <input
                                                type="text"
                                                value={(shot.description_zh as string) || (shot.description as string) || ""}
                                                onChange={(e) => updateShot(nodeId, shot.id as string, { description_zh: e.target.value })}
                                                className={`w-full px-1.5 py-1 text-[12px] border border-transparent rounded-md outline-none bg-transparent transition-colors ${
                                                    isDark
                                                        ? "hover:bg-white/[0.04] focus:bg-white/[0.06] focus:border-white/20 text-zinc-200 placeholder:text-zinc-600"
                                                        : "hover:bg-zinc-100 focus:bg-white focus:border-zinc-300 text-zinc-800 placeholder:text-zinc-400"
                                                }`}
                                                placeholder={tUi("中文描述")}
                                                onMouseDown={(e) => e.stopPropagation()}
                                            />
                                            <input
                                                type="text"
                                                value={(shot.description_en as string) || ""}
                                                onChange={(e) => updateShot(nodeId, shot.id as string, { description_en: e.target.value })}
                                                className={`w-full px-1.5 py-1 text-[12px] border border-transparent rounded-md outline-none bg-transparent transition-colors ${
                                                    isDark
                                                        ? "hover:bg-white/[0.04] focus:bg-white/[0.06] focus:border-white/20 text-zinc-300 placeholder:text-zinc-600"
                                                        : "hover:bg-zinc-100 focus:bg-white focus:border-zinc-300 text-zinc-600 placeholder:text-zinc-400"
                                                }`}
                                                placeholder="English Description"
                                                onMouseDown={(e) => e.stopPropagation()}
                                            />
                                        </div>
                                    </td>
                                    <td className={`px-2.5 py-2 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-200/80"}`}>
                                        <input
                                            type="text"
                                            value={(shot.dialogue as string) || ""}
                                            onChange={(e) => updateShot(nodeId, shot.id as string, { dialogue: e.target.value })}
                                            className={`w-full px-1.5 py-1 text-[12px] border border-transparent rounded-md outline-none bg-transparent transition-colors ${
                                                isDark
                                                    ? "hover:bg-white/[0.04] focus:bg-white/[0.06] focus:border-white/20 text-zinc-200 placeholder:text-zinc-600"
                                                    : "hover:bg-zinc-100 focus:bg-white focus:border-zinc-300 text-zinc-800 placeholder:text-zinc-400"
                                            }`}
                                            placeholder={tUi("对白/旁白")}
                                            onMouseDown={(e) => e.stopPropagation()}
                                        />
                                    </td>
                                    <td className={`px-2.5 py-2 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-200/80"}`}>
                                        <input
                                            type="text"
                                            value={(shot.character as string) || ""}
                                            onChange={(e) => updateShot(nodeId, shot.id as string, { character: e.target.value })}
                                            className={`w-full px-1.5 py-1 text-[12px] border border-transparent rounded-md outline-none bg-transparent transition-colors ${
                                                isDark
                                                    ? "hover:bg-white/[0.04] focus:bg-white/[0.06] focus:border-white/20 text-zinc-200 placeholder:text-zinc-600"
                                                    : "hover:bg-zinc-100 focus:bg-white focus:border-zinc-300 text-zinc-800 placeholder:text-zinc-400"
                                            }`}
                                            placeholder={tUi("角色")}
                                            onMouseDown={(e) => e.stopPropagation()}
                                        />
                                    </td>
                                    <td className={`px-2.5 py-2 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-200/80"}`}>
                                        <input
                                            type="text"
                                            value={(shot.shot_size as string) || ""}
                                            onChange={(e) => updateShot(nodeId, shot.id as string, { shot_size: e.target.value })}
                                            className={`w-full px-1.5 py-1 text-[12px] border border-transparent rounded-md outline-none bg-transparent transition-colors ${
                                                isDark
                                                    ? "hover:bg-white/[0.04] focus:bg-white/[0.06] focus:border-white/20 text-zinc-200 placeholder:text-zinc-600"
                                                    : "hover:bg-zinc-100 focus:bg-white focus:border-zinc-300 text-zinc-800 placeholder:text-zinc-400"
                                            }`}
                                            placeholder={tUi("景别")}
                                            onMouseDown={(e) => e.stopPropagation()}
                                        />
                                    </td>
                                    <td className={`px-2.5 py-2 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-200/80"}`}>
                                        <input
                                            type="text"
                                            value={(shot.camera_angle as string) || ""}
                                            onChange={(e) => updateShot(nodeId, shot.id as string, { camera_angle: e.target.value })}
                                            className={`w-full px-1.5 py-1 text-[12px] border border-transparent rounded-md outline-none bg-transparent transition-colors ${
                                                isDark
                                                    ? "hover:bg-white/[0.04] focus:bg-white/[0.06] focus:border-white/20 text-zinc-200 placeholder:text-zinc-600"
                                                    : "hover:bg-zinc-100 focus:bg-white focus:border-zinc-300 text-zinc-800 placeholder:text-zinc-400"
                                            }`}
                                            placeholder={tUi("角度")}
                                            onMouseDown={(e) => e.stopPropagation()}
                                        />
                                    </td>
                                    <td className={`px-2.5 py-2 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-200/80"}`}>
                                        <input
                                            type="text"
                                            value={(shot.camera as string) || ""}
                                            onChange={(e) => updateShot(nodeId, shot.id as string, { camera: e.target.value })}
                                            className={`w-full px-1.5 py-1 text-[12px] border border-transparent rounded-md outline-none bg-transparent transition-colors ${
                                                isDark
                                                    ? "hover:bg-white/[0.04] focus:bg-white/[0.06] focus:border-white/20 text-zinc-200 placeholder:text-zinc-600"
                                                    : "hover:bg-zinc-100 focus:bg-white focus:border-zinc-300 text-zinc-800 placeholder:text-zinc-400"
                                            }`}
                                            placeholder={tUi("运镜")}
                                            onMouseDown={(e) => e.stopPropagation()}
                                        />
                                    </td>
                                    <td className={`px-2.5 py-2 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-200/80"}`}>
                                        <input
                                            type="text"
                                            key={shot.duration as string}
                                            inputMode="decimal"
                                            defaultValue={shot.duration as string}
                                            onKeyDown={(e) => {
                                                if (e.key === "Enter") e.currentTarget.blur();
                                            }}
                                            onBlur={(e) => {
                                                const v = Number(e.target.value.trim().replace(/s$/, ""));
                                                if (!(v > 0 && Number.isFinite(v))) e.target.value = String(shot.duration);
                                                else if (v !== Number(shot.duration)) updateShot(nodeId, shot.id as string, { duration: v });
                                            }}
                                            className={`w-full px-1.5 py-1 text-[12px] border border-transparent rounded-md outline-none bg-transparent transition-colors ${
                                                isDark
                                                    ? "hover:bg-white/[0.04] focus:bg-white/[0.06] focus:border-white/20 text-zinc-200 placeholder:text-zinc-600"
                                                    : "hover:bg-zinc-100 focus:bg-white focus:border-zinc-300 text-zinc-800 placeholder:text-zinc-400"
                                            }`}
                                            placeholder={tUi("时长")}
                                            onMouseDown={(e) => e.stopPropagation()}
                                        />
                                    </td>
                                    <td className={`px-2.5 py-2 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-200/80"}`}>
                                        <button
                                            type="button"
                                            onClick={() => deleteShot(nodeId, shot.id as string)}
                                            className={`p-1.5 rounded-md transition-colors ${isDark ? "text-zinc-500 hover:bg-white/[0.08] hover:text-red-400" : "text-zinc-400 hover:bg-red-50 hover:text-red-600"}`}
                                            onMouseDown={(e) => e.stopPropagation()}
                                            title={tUi("删除")}
                                        >
                                            <Trash2 size={13} />
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                ) : (
                    <div className="flex-1 flex flex-col items-center justify-center gap-1.5 select-none">
                        <Table size={24} className={isDark ? "text-zinc-600" : "text-zinc-300"} />
                        <span className={`text-[12px] ${isDark ? "text-zinc-500" : "text-zinc-500"}`}>{tUi("暂无分镜，请添加或同步分析结果")}</span>
                    </div>
                )}
            </div>
        </div>
    );
};
