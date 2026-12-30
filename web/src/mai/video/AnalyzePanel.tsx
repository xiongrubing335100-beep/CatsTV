// Adapted from Atelier-Canvas VideoAnalyzeNodeInline (see ../LICENSE).
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { useState, useMemo, useEffect } from "react";
import { ArrowUp, Camera, Loader2, ChevronRight, Code, ClipboardCopy, Image as ImageIcon, X, Square } from "lucide-react";
import { useToolChannelStatus } from "@/services/tool-generation/tool-channels";
import { analyze, models } from "../shotEngine";
import { type ShotBreakdownResult, shotBreakdownResultToMarkdown } from "../utils/shotBreakdown";
import { tUi } from "../i18n/uiLanguage";
import { VideoDock, useVideoJob, type VideoPanelProps } from "./VideoDock";
import { extractFrameFromVideo } from "./extractFrames";

function scenesFor(result: ShotBreakdownResult | null) {
    const shots = result?.storyboard ?? [];
    return shots.map((shot, i) => ({
        scene_index: shot.shotNo,
        time_range: shot.shotTime.tcStart + " – " + shot.shotTime.tcEnd,
        keyframes: ["prev", "current", "next"].flatMap((type, j) => {
            const frame = shots[i + j - 1];
            return frame ? [{ type, time: frame.keyframeAtSec, description: frame.content, mj_prompt: frame.promptEn, jimeng_prompt: frame.promptZh }] : [];
        }),
    }));
}

function Frame({ url, time, alt, fallback }: { url: string; time: number; alt: string; fallback: string }) {
    const [image, setImage] = useState("");
    useEffect(() => {
        let active = true;
        setImage("");
        void extractFrameFromVideo(url, time, { preserveOriginal: false, maxSide: 300 }).then(
            (value) => {
                if (active) setImage(value);
            },
            () => {},
        );
        return () => {
            active = false;
        };
    }, [url, time]);
    return image ? <img src={image} className="w-full h-full object-cover" alt={alt} loading="lazy" /> : <div className="w-full h-full flex items-center justify-center text-[8px] text-zinc-500">{fallback}</div>;
}

export default function AnalyzePanel(panel: VideoPanelProps) {
    const checkingModels = useToolChannelStatus().some(({query})=>query.isFetching);
    const { abortRef, showAppToast } = useVideoJob();
    const channels = models();
    const [selected, setSelected] = useState("");
    const model = selected || channels.find(c=>c.id.startsWith("tool-local:codex:"))?.id || channels[0]?.id || "";
    const [result, setResult] = useState<ShotBreakdownResult | null>(panel.previousAnalysis ?? null);
    const [customAnalysisPrompt, setCustom] = useState("");
    const [error, setError] = useState("");
    const [progress, setProgress] = useState("");
    const [expanded, setExpanded] = useState<number[]>([]);
    const [isGenerating, setGenerating] = useState(false);
    const analysisResults = useMemo(() => scenesFor(result), [result]);
    const isDark = useActiveTheme() !== "light";
    const videoFileName = panel.node.title;
    const displayVideoUrl = panel.videoUrl;
    const metaLabel = panel.media.duration.toFixed(1) + "s";
    const hasResults = analysisResults.length > 0;
    const actionLabel = isGenerating ? tUi("AI 正在拆解视频中...") : tUi("开始拆解视频");
    const createGenImageNode = async (prompt: string) => {
        try {
            await panel.createImageDraft(panel.node, prompt);
        } catch (e) {
            showAppToast("error", e instanceof Error ? e.message : "创建生图节点失败");
        }
    };
    const copy = async (value: string) => {
        try {
            await navigator.clipboard.writeText(value);
            showAppToast("success", "已复制");
        } catch {
            showAppToast("error", "复制失败，请手动选取文本");
        }
    };
    const stop = () => {
        abortRef.current?.abort();
        abortRef.current = null;
        setGenerating(false);
    };
    const triggerAnalysis = async () => {
        if (abortRef.current) return;
        if (!channels.some((c) => c.id === model)) return setError("请先配置可用的视觉模型");
        const controller = new AbortController();
        abortRef.current = controller;
        setGenerating(true);
        setError("");
        setProgress("");
        try {
            const output = await analyze(
                displayVideoUrl,
                model,
                "video",
                controller.signal,
                (s) => {
                    if (!controller.signal.aborted) setProgress(s);
                },
                {
                    projectId: panel.projectId,
                    customInstruction: customAnalysisPrompt,
                    videoName: videoFileName,
                    dims: { storyboard: true, cameraMoves: false, musicRef: false },
                },
            );
            controller.signal.throwIfAborted();
            if (!output.storyboard.length) throw new Error("模型未返回可用分镜，请重试");
            setResult(output);
            setExpanded([]);
            await panel.save(panel.node, [{ kind: "text", name: "视频拆解", file: new File([shotBreakdownResultToMarkdown(output)], "analysis.md", { type: "text/markdown" }), breakdown: output }], controller.signal);
        } catch (e) {
            if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "拆解失败");
        } finally {
            if (abortRef.current === controller) {
                abortRef.current = null;
                setGenerating(false);
            }
        }
    };
    return (
        <VideoDock panel={panel} side busy={isGenerating}>
            <div className="size-full rounded-2xl overflow-hidden">
                <div className={`relative w-full h-full flex flex-col overflow-hidden transition-colors pointer-events-auto video-analyze-container ${isDark ? "bg-[#1a1a1a]" : "bg-white"}`}>
                    <div className="flex-1 flex flex-col gap-2.5 px-3 pt-2 pb-3 overflow-hidden min-h-0">
                        {/* 视频预览区：无结果时自适应占满空间，有结果时收拢为紧凑预览条 */}
                        <div className={`relative w-full rounded-xl overflow-hidden border ${hasResults ? "shrink-0 h-[128px]" : "flex-1 min-h-[120px]"} ${isDark ? "bg-[#121212] border-white/10" : "bg-zinc-100 border-zinc-200"}`}>
                            <video src={displayVideoUrl} muted playsInline preload="metadata" className="absolute inset-0 w-full h-full object-contain" />
                            {/* 底部轻量信息角标（仅占底部细遮罩，不遮挡视频主体） */}
                            {!isGenerating && (videoFileName || metaLabel) ? (
                                <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-2.5 pb-1.5 pt-5 text-[10px]">
                                    <span className="min-w-0 truncate text-white/85" title={videoFileName}>
                                        {videoFileName}
                                    </span>
                                    {metaLabel ? <span className="shrink-0 tabular-nums text-white/70">{metaLabel}</span> : null}
                                </div>
                            ) : null}

                            {/* 生成中浮层 */}
                            {isGenerating ? (
                                <div className="absolute inset-0 bg-black/45 flex flex-col items-center justify-center gap-1.5">
                                    <Loader2 size={20} className="animate-spin text-white" />
                                    <span className="text-[11px] text-white/90">{progress || actionLabel}</span>
                                </div>
                            ) : null}
                        </div>

                        {/* 底部统一输入与控制栏（对齐逐帧拉片与对话输入样式） */}
                        <div className={`sketch-chat-input relative flex flex-col border border-[#ffffff1f] rounded-[22px/20px] bg-[#0e0e10] nodrag nowheel shrink-0 ${isDark ? "sketch-chat-input-dark" : ""}`} onMouseDown={(e) => e.stopPropagation()}>
                            <textarea
                                value={customAnalysisPrompt}
                                placeholder={tUi("自定义 Prompt（可选）")}
                                onChange={(e) => setCustom(e.target.value)}
                                onMouseDown={(e) => e.stopPropagation()}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                                        e.preventDefault();
                                        triggerAnalysis();
                                    }
                                }}
                                className="chat-scroll-minimal w-full px-3 py-2.5 resize-none text-[12px] text-[#ffffffeb] placeholder:text-[#ffffff61] border-0 bg-transparent outline-none"
                                style={{ height: 48 }}
                            />
                            <div className={`sketch-chat-toolbar flex items-center justify-between gap-2 px-2 py-1.5 ${isDark ? "sketch-chat-toolbar-dark" : ""}`}>
                                <select
                                    disabled={isGenerating}
                                    className="text-[11px] font-medium text-[#ffffffe0] truncate min-w-0 max-w-full bg-transparent rounded-full px-2 h-8 scheme-dark"
                                    aria-label="拆解模型"
                                    value={model}
                                    onChange={(e) => setSelected(e.target.value)}
                                >
                                    {!channels.length && <option value="">{checkingModels?"读取模型中…":"暂无视觉模型"}</option>}
                                    {channels.map((c) => (
                                        <option key={c.id} value={c.id}>
                                            {c.label}
                                        </option>
                                    ))}
                                </select>
                                <button
                                    type="button"
                                    title={isGenerating ? "停止" : actionLabel}
                                    aria-label={isGenerating ? "停止" : actionLabel}
                                    onClick={isGenerating ? stop : triggerAnalysis}
                                    className="rounded-full shrink-0 w-8 h-8 text-[#f5f5f5] bg-[#f5f5f526] hover:bg-[#f5f5f540] flex items-center justify-center"
                                >
                                    {isGenerating ? <Square size={12} /> : <ArrowUp size={16} strokeWidth={2} />}
                                </button>
                            </div>
                        </div>

                        {error && <div className={`shrink-0 text-[11px] px-2.5 py-1.5 rounded-lg border ${isDark ? "text-red-400 bg-red-500/10 border-red-500/20" : "text-red-600 bg-red-50 border-red-200"}`}>{error}</div>}

                        {/* 结果展示区 - 轻量手风琴列表 */}
                        {hasResults && (
                            <div className="space-y-1.5 flex-1 flex flex-col min-h-0">
                                <div className={`text-[11px] font-medium shrink-0 flex items-center gap-1.5 ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>
                                    <Camera size={12} className="text-zinc-400" />
                                    <span>
                                        {tUi(" 拆解提示词 (")}
                                        {analysisResults.length}
                                        {tUi(" 个场景)")}
                                    </span>
                                </div>
                                <div className="space-y-1.5 flex-1 overflow-y-auto custom-scrollbar min-h-0">
                                    {analysisResults.map((result, idx) => {
                                        const currentKeyframe = result.keyframes?.find((k) => k.type === "current") || result.keyframes?.[0];
                                        const prevKeyframe = result.keyframes?.find((k) => k.type === "prev");
                                        const nextKeyframe = result.keyframes?.find((k) => k.type === "next");
                                        const shortDescription = currentKeyframe?.description || result.keyframes?.[0]?.description || "无描述";

                                        // 手风琴展开状态
                                        const isExpanded = expanded.includes(idx);

                                        return (
                                            <div key={idx} className={`rounded-xl border overflow-hidden ${isDark ? "bg-white/[0.025] border-white/10" : "bg-zinc-50/70 border-zinc-200"}`}>
                                                {/* 手风琴标题栏 - 可点击展开/收起 */}
                                                <button
                                                    type="button"
                                                    className={`w-full px-3 py-2 flex items-center justify-between text-left transition-colors ${isDark ? "hover:bg-white/[0.05] text-zinc-200" : "hover:bg-zinc-100 text-zinc-800"}`}
                                                    aria-expanded={isExpanded}
                                                    onClick={() => setExpanded((current) => (isExpanded ? current.filter((i) => i !== idx) : [...current, idx]))}
                                                    onMouseDown={(e) => e.stopPropagation()}
                                                >
                                                    <div className="flex items-center gap-1.5 min-w-0">
                                                        <ChevronRight size={13} className={`shrink-0 text-zinc-400 transition-transform ${isExpanded ? "rotate-90" : ""}`} />
                                                        <span className="font-medium text-[11px]">
                                                            {tUi("场景 ")}
                                                            {result.scene_index || idx + 1}
                                                        </span>
                                                        <span className="text-[10px] text-zinc-500 tabular-nums truncate">{result.time_range}</span>
                                                    </div>
                                                </button>

                                                {/* 手风琴内容 */}
                                                {isExpanded && (
                                                    <div className="px-3 pb-3 space-y-2.5">
                                                        {/* 简短描述 */}
                                                        <div className={`text-[10px] leading-relaxed line-clamp-2 select-text cursor-text ${isDark ? "text-zinc-400" : "text-zinc-600"}`} onMouseDown={(e) => e.stopPropagation()}>
                                                            {shortDescription}
                                                        </div>

                                                        {/* 关键帧缩略图 */}
                                                        {
                                                            <div className="grid grid-cols-3 gap-1.5">
                                                                {[prevKeyframe, currentKeyframe, nextKeyframe].map((kf, kfIdx) => {
                                                                    if (!kf) return <div key={kfIdx} className={`aspect-video rounded-md ${isDark ? "bg-white/[0.04]" : "bg-zinc-200"}`} />;
                                                                    return (
                                                                        <div key={kfIdx} className="relative aspect-video bg-black rounded-md overflow-hidden">
                                                                            <Frame
                                                                                url={displayVideoUrl}
                                                                                time={kf.time}
                                                                                alt={tUi("关键帧 {0}", kfIdx + 1)}
                                                                                fallback={kf.type === "prev" ? tUi("上一帧") : kf.type === "current" ? tUi("当前帧") : tUi("下一帧")}
                                                                            />
                                                                            <div className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-[8px] px-1 py-0.5 text-center tabular-nums">{kf.time.toFixed(1)}s</div>
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        }

                                                        {/* 提示词列表 */}
                                                        <div className="space-y-2">
                                                            {result.keyframes?.map((kf, kfIdx) => (
                                                                <div key={kfIdx} className="space-y-1.5">
                                                                    {hasResults ? (
                                                                        <div className="text-[9px] text-zinc-500 tabular-nums">
                                                                            {kf.type === "prev" ? tUi("上一帧") : kf.type === "current" ? tUi("当前帧") : kf.type === "next" ? tUi("下一帧") : tUi("帧 {0}", kfIdx + 1)} ({kf.time.toFixed(1)}s)
                                                                        </div>
                                                                    ) : null}

                                                                    {/* MJ 提示词 */}
                                                                    {kf.mj_prompt && (
                                                                        <div className={`p-2 rounded-lg border ${isDark ? "bg-black/20 border-white/10" : "bg-white border-zinc-200"}`}>
                                                                            <div className="flex items-start justify-between gap-2">
                                                                                <div className="flex-1 min-w-0">
                                                                                    <div className={`text-[9px] mb-1 flex items-center gap-1 ${isDark ? "text-zinc-400" : "text-emerald-600"}`}>
                                                                                        <Code size={10} /> MJ Prompt
                                                                                    </div>
                                                                                    <div className={`text-[10px] leading-relaxed break-words select-text cursor-text ${isDark ? "text-zinc-200" : "text-zinc-700"}`} onMouseDown={(e) => e.stopPropagation()}>
                                                                                        {kf.mj_prompt}
                                                                                    </div>
                                                                                </div>
                                                                                <div className="flex items-center gap-0.5 shrink-0">
                                                                                    <button
                                                                                        type="button"
                                                                                        onClick={async () => {
                                                                                            await copy(kf.mj_prompt || "");
                                                                                        }}
                                                                                        className={`p-1 rounded-md transition-colors ${
                                                                                            isDark ? "text-zinc-400 hover:text-zinc-100 hover:bg-white/10" : "text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100"
                                                                                        }`}
                                                                                        onMouseDown={(e) => e.stopPropagation()}
                                                                                        title={tUi("复制")}
                                                                                    >
                                                                                        <ClipboardCopy size={12} />
                                                                                    </button>
                                                                                    <button
                                                                                        type="button"
                                                                                        onClick={() => createGenImageNode(kf.mj_prompt || "")}
                                                                                        className={`p-1 rounded-md transition-colors ${
                                                                                            isDark ? "text-zinc-400 hover:text-zinc-100 hover:bg-white/10" : "text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100"
                                                                                        }`}
                                                                                        onMouseDown={(e) => e.stopPropagation()}
                                                                                        title="创建生图节点"
                                                                                    >
                                                                                        <ImageIcon size={12} />
                                                                                    </button>
                                                                                </div>
                                                                            </div>
                                                                        </div>
                                                                    )}

                                                                    {/* 即梦提示词 */}
                                                                    {kf.jimeng_prompt && (
                                                                        <div className={`p-2 rounded-lg border ${isDark ? "bg-black/20 border-white/10" : "bg-white border-zinc-200"}`}>
                                                                            <div className="flex items-start justify-between gap-2">
                                                                                <div className="flex-1 min-w-0">
                                                                                    <div className={`text-[9px] mb-1 flex items-center gap-1 ${isDark ? "text-zinc-400" : "text-amber-600"}`}>
                                                                                        <Code size={10} />
                                                                                        {tUi(" 即梦 Prompt")}
                                                                                    </div>
                                                                                    <div className={`text-[10px] leading-relaxed break-words select-text cursor-text ${isDark ? "text-zinc-200" : "text-zinc-700"}`} onMouseDown={(e) => e.stopPropagation()}>
                                                                                        {kf.jimeng_prompt}
                                                                                    </div>
                                                                                </div>
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={async () => {
                                                                                        await copy(kf.jimeng_prompt || "");
                                                                                    }}
                                                                                    className={`p-1 rounded-md transition-colors shrink-0 ${
                                                                                        isDark ? "text-zinc-400 hover:text-zinc-100 hover:bg-white/10" : "text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100"
                                                                                    }`}
                                                                                    onMouseDown={(e) => e.stopPropagation()}
                                                                                    title={tUi("复制")}
                                                                                >
                                                                                    <ClipboardCopy size={12} />
                                                                                </button>
                                                                            </div>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </VideoDock>
    );
}
