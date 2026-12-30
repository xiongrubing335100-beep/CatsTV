// Video controls from Atelier-Canvas TopazUpscaleNodeInline. Keep edits in a
// local draft until the user submits, so opening HD never mutates the source.
import { useState } from "react";
import { fitHdList } from "./fitHdList";
import { ArrowUp, ChevronDown, Loader2, X } from "lucide-react";
import { tUi } from "../i18n/uiLanguage";
import { RoundedSelect } from "../components/UI/RoundedSelect";
import { VideoDock, type VideoPanelProps } from "./VideoDock";
import { useCanvasVideoJob } from "./useCanvasVideoJob";
import { useVideoEnhancement } from "./useVideoEnhancement";
import { isRunningHubSizedTool, resolveRunningHubTool, resolveRunningHubToolResolution, runningHubOutputSize, RunningHubToolFields } from "./RunningHubToolFields";
import {
    buildFluxVideoUpscaleInput,
    FLUX_VIDEO_UPSCALE_API_PATH,
    FLUX_VIDEO_UPSCALE_CREATIVITY_OPTIONS,
    FLUX_VIDEO_UPSCALE_MODEL_OPTIONS,
    FLUX_VIDEO_UPSCALE_RESOLUTIONS,
    FLUX_VIDEO_UPSCALE_SAFETY_MAX,
    FLUX_VIDEO_UPSCALE_SAFETY_MIN,
    mapFluxVideoUpscaleFactor,
    normalizeFluxVideoUpscaleCreativity,
    normalizeFluxVideoUpscaleResolution,
    normalizeFluxVideoUpscaleSafetyTolerance,
} from "./fluxVideoUpscaleFal";
import {
    buildTopazVideoUpscaleInput,
    findTopazVideoModelOption,
    getDefaultTopazVideoModelForLine,
    getTopazVideoModelsForLine,
    normalizeTopazVideoCreativity,
    normalizeTopazVideoRealism,
    normalizeTopazVideoSharp,
    normalizeTopazVideoSoftness,
    resolveTopazVideoApiPath,
    resolveTopazVideoLine,
    resolveTopazVideoModel,
    TOPAZ_VIDEO_LINE_OPTIONS,
    TOPAZ_VIDEO_SHARP_DEFAULT,
    TOPAZ_VIDEO_SOFTNESS_MAX,
    TOPAZ_VIDEO_SOFTNESS_MIN,
} from "./topazVideoUpscaleFal";

const JIMENG_CLI_VIDEO_UPSCALE_RESOLUTIONS = ["2K", "4K"] as const;
const JIMENG_VIDEO_UPSCALE_MODELS = [
    { id: "", label: "即梦智能超清" },
    { id: "video_upscale_mediakit_fast", label: "火山 · 快速" },
    { id: "video_upscale_mediakit_standard", label: "火山 · 标准" },
    { id: "video_upscale_mediakit_professional", label: "火山 · 专业" },
    { id: "video_upscale_mediakit_generative", label: "火山 · 生成式" },
];
function jimengVideoUpscaleResolutions(model?: string): readonly string[] {
    return model && JIMENG_VIDEO_UPSCALE_MODELS.some((item) => item.id === model) ? ["1080P", "2K", "4K", "6K", "8K"] : JIMENG_CLI_VIDEO_UPSCALE_RESOLUTIONS;
}
const FRAME_INTERPOLATION_OPTIONS = [
    { value: "none", label: "不补帧" },
    { value: "hq", label: "高画质补帧" },
] as const;
type VideoEnhanceProvider = "topaz" | "flux" | "jimeng-cli" | "runninghub";
type Settings = Record<string, unknown> & { videoEnhanceProvider?: VideoEnhanceProvider };
export default function HdPanel(props: VideoPanelProps) {
    const [settings, setSettings] = useState<Settings>({});
    const node = { id: props.node.id, settings };
    const isDark = true;
    const [isVideoModelOpen, setIsVideoModelOpen] = useState(false);
    const [isFrameInterpOpen, setIsFrameInterpOpen] = useState(false);
    const videoEnhanceProvider = settings.videoEnhanceProvider || "topaz";
    const isJimeng = videoEnhanceProvider === "jimeng-cli";
    const cli = useCanvasVideoJob(props, "upscale", isJimeng);
    const pending = cli.job?.phase === "confirmation" || cli.job?.phase === "submitted" || cli.job?.phase === "succeeded";
    const videoResolution = isJimeng ? cli.target : String(settings.videoResolution || "1080P");
    const updateNode = (_id: string, draft: { settings: Settings }) => {
        const next = draft.settings;
        if (next.videoEnhanceProvider === "jimeng-cli") {
            if (pending) return;
            if (typeof next.jimengVideoUpscaleModel === "string") cli.setModel(next.jimengVideoUpscaleModel);
            if (typeof next.videoResolution === "string") cli.setTarget(next.videoResolution);
            return;
        }
        setSettings(next);
    };
    const setVideoEnhanceProvider = (videoEnhanceProvider: VideoEnhanceProvider) => {
        setSettings((current) => ({ ...current, videoEnhanceProvider }));
        setIsVideoModelOpen(false);
        setIsFrameInterpOpen(false);
    };
    const jimengVideoModel = JIMENG_VIDEO_UPSCALE_MODELS.find((item) => item.id === cli.model) || JIMENG_VIDEO_UPSCALE_MODELS[0];
    const jimengVideoResolutions = jimengVideoUpscaleResolutions(jimengVideoModel.id);
    const jimengVideoResolution = jimengVideoResolutions.find((value) => value === videoResolution) || "2K";
    const frameInterpolationMode = (node.settings?.frameInterpolationMode as string) || "none";
    const targetFps = Math.max(16, Math.min(60, Number(node.settings?.targetFps ?? 30)));
    const slowMotionFactor = (node.settings?.slowMotionFactor as string) || "1x";
    const topazVideoModel = resolveTopazVideoModel((node.settings?.topazVideoModel as string) || "Proteus");
    const topazVideoLine = resolveTopazVideoLine(String(node.settings?.topazVideoLine || ""), topazVideoModel);
    const topazVideoModelsForLine = getTopazVideoModelsForLine(topazVideoLine);
    const topazSt = node.settings || {};
    const topazCreativePrompt = String(topazSt.topazCreativePrompt || topazSt.topazAstraPrompt || "");
    const topazCreativity = normalizeTopazVideoCreativity(topazSt.topazCreativity ?? topazSt.topazAstraCreativity);
    const topazRealism = normalizeTopazVideoRealism(topazSt.topazRealism ?? topazSt.topazAstraRealism);
    const topazSharp = normalizeTopazVideoSharp(topazSt.topazSharp ?? topazSt.topazAstraSharp);
    const topazSoftness = normalizeTopazVideoSoftness(topazSt.topazSoftness);
    const fluxVideoModelRaw = String(node.settings?.fluxVideoModel || "FLUX 3");
    const fluxVideoModel = FLUX_VIDEO_UPSCALE_MODEL_OPTIONS.some((m) => m.api === fluxVideoModelRaw) ? fluxVideoModelRaw : "FLUX 3";
    const fluxCreativity = normalizeFluxVideoUpscaleCreativity(node.settings?.fluxCreativity);
    const fluxUpscalePrompt = String(node.settings?.fluxUpscalePrompt || "");
    const fluxSafetyTolerance = normalizeFluxVideoUpscaleSafetyTolerance(node.settings?.fluxSafetyTolerance);
    const fluxVideoResolution = normalizeFluxVideoUpscaleResolution(videoResolution);
    const { videoWidth: w, videoHeight: h } = props.media;
    const rh = resolveRunningHubTool("videoUpscale", String(settings.rhToolModel || ""));
    const rhResolution = resolveRunningHubToolResolution(rh, String(settings.rhToolResolution || ""));
    const isFlux = videoEnhanceProvider === "flux";
    const isRH = videoEnhanceProvider === "runninghub";
    const scale = videoResolution === "4K" ? 4 : videoResolution === "2K" ? 2 : 1;
    const task = useVideoEnhancement(props, {
        provider: videoEnhanceProvider,
        path: isRH ? rh.endpoints[0].path : isFlux ? FLUX_VIDEO_UPSCALE_API_PATH : resolveTopazVideoApiPath(topazVideoModel),
        title: isRH ? rh.label : isFlux ? "FLUX 超分" : topazVideoModel,
        modelId: isRH ? rh.id : isFlux ? "flux-video-upscale" : "topaz-upscale-video",
        native: !isFlux && !isRH && !isJimeng && frameInterpolationMode === "none" && (topazVideoLine === "precision" || (topazVideoLine === "generative" && topazSoftness == null)) ? { mode: topazVideoLine, model: topazVideoModel, scale } : undefined,
        body(videoUrl) {
            if (isRH) {
                const fields = rh.endpoints[0].body;
                return { ...fields, videoUrl, ...(fields.resolution ? { resolution: rhResolution } : {}), ...(isRunningHubSizedTool(rh) ? runningHubOutputSize(rhResolution, { w, h }) : {}) };
            }
            if (isFlux)
                return buildFluxVideoUpscaleInput({
                    videoUrl,
                    upscaleFactor: mapFluxVideoUpscaleFactor(fluxVideoResolution, w, h),
                    creativity: fluxCreativity,
                    prompt: fluxUpscalePrompt,
                    safetyTolerance: fluxSafetyTolerance,
                });
            return buildTopazVideoUpscaleInput({
                videoUrl,
                model: topazVideoModel,
                upscaleFactor: scale,
                targetFps: frameInterpolationMode === "none" ? undefined : Math.min(60, Math.round(targetFps * parseInt(slowMotionFactor, 10))),
                astraCreativity: topazCreativity,
                astraPrompt: topazCreativePrompt,
                astraRealism: topazRealism,
                astraSharp: topazSharp ?? TOPAZ_VIDEO_SHARP_DEFAULT,
                softness: topazSoftness,
            });
        },
    });
    const isGenerating = task.busy || cli.busy;
    const error = isJimeng ? cli.error : task.error;
    const info = isJimeng
        ? cli.job?.phase === "confirmation"
            ? `本次最多 ${cli.job.ceiling} 积分，点击确认后继续。`
            : cli.job?.phase === "submitted"
              ? "任务处理中，可关闭后恢复查询。"
              : cli.job?.phase === "succeeded"
                ? "超清已完成，点击添加到画布。"
                : "使用即梦 CLI 账号，生成前确认积分。"
        : task.info;
    const button = isJimeng ? "开始即梦视频智能超清" : isFlux ? "开始 FLUX 超分" : "开始视频高清";
    const canGenerate = !isGenerating && (isJimeng || task.available);
    const dropdownListClass = isDark
        ? "bg-[#1f1f1f] border-white/20 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.28)_transparent] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/25 hover:[&::-webkit-scrollbar-thumb]:bg-white/35"
        : "bg-white border-zinc-200 [scrollbar-width:thin] [scrollbar-color:rgba(113,113,122,0.35)_transparent] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-500/35 hover:[&::-webkit-scrollbar-thumb]:bg-zinc-500/50";
    const fieldClass = `h-9 w-full rounded-lg border px-3 text-sm flex items-center justify-between gap-2 ${isDark ? "border-white/20 bg-[#1f1f1f] text-white" : "border-zinc-300 bg-white text-zinc-900"}`;
    const labelClass = `text-xs shrink-0 w-[4.5rem] ${isDark ? "text-white/70" : "text-zinc-500"}`;
    const segmentActive = isDark ? "bg-white text-black border-white" : "bg-zinc-900 text-white border-zinc-900";
    const segmentIdle = isDark ? "border-white/20 text-white/90 hover:bg-white/5" : "border-zinc-300 text-zinc-800 hover:bg-zinc-50";
    return (
        <VideoDock panel={props} busy={isGenerating}>
            <div
                data-upscale-settings
                className="rounded-2xl border border-white/15 bg-[#1f1f1f] p-4 text-white"
                style={{ width: 472 }}
                onMouseDown={(e) => {
                    if ((e.target as Element).closest("button,[data-hd-list]")) return;
                    setIsVideoModelOpen(false);
                    setIsFrameInterpOpen(false);
                }}
            >
                <fieldset disabled={isGenerating} className="min-w-0">
                    <div className="mb-4 flex items-center gap-3">
                        <div className={`flex min-w-0 flex-1 flex-wrap gap-1 rounded-xl p-1 ${isDark ? "bg-black/25" : "bg-zinc-100"}`}>
                            {(
                                [
                                    { id: "topaz" as const, label: "高清放大", visible: true },
                                    { id: "flux" as const, label: "FLUX 超分", visible: true },
                                    { id: "jimeng-cli" as const, label: "即梦 CLI", visible: true },
                                    { id: "runninghub" as const, label: "RunningHub", visible: true },
                                ] as const
                            )
                                .filter((tab) => tab.visible)
                                .map((tab) => (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        aria-pressed={videoEnhanceProvider === tab.id}
                                        className={`h-8 flex-auto whitespace-nowrap rounded-lg px-2 text-xs font-medium leading-none transition-colors ${
                                            videoEnhanceProvider === tab.id
                                                ? isDark
                                                    ? "bg-white/15 text-white shadow-sm"
                                                    : "bg-white text-zinc-900 shadow-sm"
                                                : isDark
                                                  ? "text-white/65 hover:bg-white/5 hover:text-white"
                                                  : "text-zinc-600 hover:bg-white/70"
                                        }`}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setVideoEnhanceProvider(tab.id);
                                        }}
                                    >
                                        {tUi(tab.label)}
                                    </button>
                                ))}
                        </div>
                        <button type="button" onClick={props.close} aria-label="关闭高清放大" className="p-1 text-white/60 hover:text-white">
                            <X size={16} />
                        </button>
                    </div>
                    <fieldset className="min-w-0" disabled={isJimeng && pending}>
                        {videoEnhanceProvider === "runninghub" ? (
                            <div data-upscale-parameters="runninghub-video" className="space-y-2.5">
                                <RunningHubToolFields
                                    tool="videoUpscale"
                                    modelId={String(node.settings?.rhToolModel || "")}
                                    resolution={String(node.settings?.rhToolResolution || "")}
                                    isDark={isDark}
                                    disabled={isGenerating}
                                    labelClass={labelClass}
                                    fieldClass={fieldClass}
                                    dropdownListClass={dropdownListClass}
                                    segmentActive={segmentActive}
                                    segmentIdle={segmentIdle}
                                    onChange={(patch) => updateNode(node.id, { settings: { ...node.settings, ...patch } })}
                                />
                            </div>
                        ) : videoEnhanceProvider === "jimeng-cli" ? (
                            <div data-upscale-parameters="jimeng-cli-video" className={`grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-x-3 gap-y-3 text-xs ${isDark ? "text-white/70" : "text-zinc-600"}`}>
                                <span>{tUi("超清模型")}</span>
                                <RoundedSelect
                                    isDark={isDark}
                                    aria-label="超清模型"
                                    value={jimengVideoModel.id}
                                    className={`border p-0 text-xs font-normal tracking-[0.04em] transition-colors [&_.rounded-select-button]:rounded-lg [&_.rounded-select-button]:h-9 [&_button.rounded-select-button]:px-3.5 ${
                                        isDark ? "border-white/15 bg-white/5 text-white hover:border-white/30" : "border-zinc-200 bg-white text-zinc-900 hover:border-zinc-400"
                                    }`}
                                    onValueChange={(model) => {
                                        const resolution = jimengVideoUpscaleResolutions(model).includes(jimengVideoResolution) ? jimengVideoResolution : "2K";
                                        updateNode(node.id, { settings: { ...node.settings, jimengVideoUpscaleModel: model, videoResolution: resolution } });
                                    }}
                                >
                                    {JIMENG_VIDEO_UPSCALE_MODELS.map((item) => (
                                        <option key={item.id} value={item.id}>
                                            {tUi(item.label)}
                                        </option>
                                    ))}
                                </RoundedSelect>
                                <span>{tUi("分辨率")}</span>
                                <div className="flex flex-wrap gap-1.5">
                                    {jimengVideoResolutions.map((resolution) => (
                                        <button
                                            key={resolution}
                                            type="button"
                                            aria-pressed={jimengVideoResolution === resolution}
                                            className={`h-8 flex-auto whitespace-nowrap rounded-lg border px-2 text-xs font-medium transition-colors ${jimengVideoResolution === resolution ? segmentActive : segmentIdle}`}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                updateNode(node.id, { settings: { ...node.settings, videoResolution: resolution } });
                                            }}
                                        >
                                            {resolution}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ) : videoEnhanceProvider === "flux" ? (
                            <div className="space-y-2.5">
                                <p className={`text-[11px] leading-relaxed ${isDark ? "text-white/45" : "text-zinc-500"}`}>{tUi("FLUX 3 超分，最长约 20 秒 / 50MB，提升至 1080p、2K 或 4K")}</p>
                                <div className="flex items-center gap-2">
                                    <span className={labelClass}>{tUi("模型选择")}</span>
                                    <div className="relative flex-1 min-w-0">
                                        <button
                                            type="button"
                                            className={fieldClass}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setIsVideoModelOpen((v) => !v);

                                                setIsFrameInterpOpen(false);
                                            }}
                                        >
                                            <span className="truncate text-left">{FLUX_VIDEO_UPSCALE_MODEL_OPTIONS.find((m) => m.api === fluxVideoModel)?.label ?? fluxVideoModel}</span>
                                            <ChevronDown size={14} className={`shrink-0 transition-transform ${isVideoModelOpen ? "rotate-180" : ""}`} />
                                        </button>
                                        {isVideoModelOpen && (
                                            <div ref={fitHdList} data-hd-list="" className={`absolute z-40 left-0 right-0 top-full mt-1 max-h-48 overflow-y-auto rounded-lg border p-1 ${dropdownListClass}`} onMouseDown={(e) => e.stopPropagation()}>
                                                {FLUX_VIDEO_UPSCALE_MODEL_OPTIONS.map((item) => (
                                                    <button
                                                        key={item.api}
                                                        type="button"
                                                        className={`w-full text-left px-2 py-1.5 text-sm rounded truncate ${
                                                            fluxVideoModel === item.api ? (isDark ? "bg-white/15" : "bg-zinc-100") : ""
                                                        } ${isDark ? "text-zinc-100 hover:bg-white/10" : "text-zinc-800 hover:bg-zinc-100"}`}
                                                        onClick={() => {
                                                            updateNode(node.id, {
                                                                settings: {
                                                                    ...node.settings,
                                                                    videoEnhanceProvider: "flux",
                                                                    fluxVideoModel: item.api,
                                                                },
                                                            });
                                                            setIsVideoModelOpen(false);
                                                        }}
                                                    >
                                                        {tUi(item.label)}
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>

                                <div className="flex items-center gap-2">
                                    <span className={labelClass}>{tUi("分辨率")}</span>
                                    <div className="flex flex-1 gap-2">
                                        {FLUX_VIDEO_UPSCALE_RESOLUTIONS.map((res) => (
                                            <button
                                                key={res}
                                                type="button"
                                                className={`flex-1 h-8 rounded-lg text-xs border transition-colors ${fluxVideoResolution === res ? segmentActive : segmentIdle}`}
                                                onClick={() =>
                                                    updateNode(node.id, {
                                                        settings: {
                                                            ...node.settings,
                                                            videoEnhanceProvider: "flux",
                                                            videoResolution: res,
                                                        },
                                                    })
                                                }
                                            >
                                                {res}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="flex items-center gap-2">
                                    <span className={labelClass}>{tUi("超分模式")}</span>
                                    <div className="flex flex-1 gap-2">
                                        {FLUX_VIDEO_UPSCALE_CREATIVITY_OPTIONS.map((item) => (
                                            <button
                                                key={item.value}
                                                type="button"
                                                className={`flex-1 h-8 rounded-lg text-xs border transition-colors ${fluxCreativity === item.value ? segmentActive : segmentIdle}`}
                                                title={item.value === 0 ? tUi("忠实原片（creativity=0）") : tUi("创意增强细节（creativity=1）")}
                                                onClick={() =>
                                                    updateNode(node.id, {
                                                        settings: {
                                                            ...node.settings,
                                                            videoEnhanceProvider: "flux",
                                                            fluxCreativity: item.value,
                                                        },
                                                    })
                                                }
                                            >
                                                {tUi(item.label)}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="flex items-start gap-2">
                                    <span className={`${labelClass} pt-2`}>{tUi("提示词")}</span>
                                    <textarea
                                        value={fluxUpscalePrompt}
                                        rows={2}
                                        placeholder={tUi("可选，用于引导创意增强细节")}
                                        className={`min-h-[2.5rem] flex-1 resize-none rounded-lg border px-3 py-2 text-sm leading-snug ${
                                            isDark ? "border-white/20 bg-[#1f1f1f] text-white placeholder:text-white/35" : "border-zinc-300 bg-white text-zinc-900 placeholder:text-zinc-400"
                                        }`}
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={(e) =>
                                            updateNode(node.id, {
                                                settings: {
                                                    ...node.settings,
                                                    videoEnhanceProvider: "flux",
                                                    fluxUpscalePrompt: e.target.value,
                                                },
                                            })
                                        }
                                    />
                                </div>

                                <div className="flex items-center gap-2">
                                    <span className={labelClass}>{tUi("安全等级")}</span>
                                    <div className="flex flex-1 gap-1">
                                        {Array.from({ length: FLUX_VIDEO_UPSCALE_SAFETY_MAX - FLUX_VIDEO_UPSCALE_SAFETY_MIN + 1 }, (_, i) => FLUX_VIDEO_UPSCALE_SAFETY_MIN + i).map((level) => (
                                            <button
                                                key={level}
                                                type="button"
                                                className={`flex-1 h-8 rounded-lg text-xs border transition-colors ${fluxSafetyTolerance === level ? segmentActive : segmentIdle}`}
                                                title={tUi("safety_tolerance={0}，越低越严格", level)}
                                                onClick={() =>
                                                    updateNode(node.id, {
                                                        settings: {
                                                            ...node.settings,
                                                            videoEnhanceProvider: "flux",
                                                            fluxSafetyTolerance: level,
                                                        },
                                                    })
                                                }
                                            >
                                                {level}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                <p className={`text-[10px] ${isDark ? "text-white/35" : "text-zinc-400"}`}>{tUi("安全等级越低越严格，默认 2")}</p>
                            </div>
                        ) : (
                            <div className="space-y-2.5">
                                <div className="flex items-center gap-2">
                                    <span className={labelClass}>{tUi("产品线")}</span>
                                    <div className="flex flex-1 gap-1.5">
                                        {TOPAZ_VIDEO_LINE_OPTIONS.map((item) => (
                                            <button
                                                key={item.id}
                                                type="button"
                                                title={item.hint}
                                                className={`flex-1 h-8 rounded-lg text-xs border transition-colors ${topazVideoLine === item.id ? segmentActive : segmentIdle}`}
                                                onClick={() => {
                                                    const nextModel = getTopazVideoModelsForLine(item.id).some((m) => m.api === topazVideoModel) ? topazVideoModel : getDefaultTopazVideoModelForLine(item.id);
                                                    updateNode(node.id, {
                                                        settings: {
                                                            ...node.settings,
                                                            topazVideoLine: item.id,
                                                            topazVideoModel: nextModel,
                                                        },
                                                    });
                                                }}
                                            >
                                                {tUi(item.label)}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                <p className={`text-[11px] leading-relaxed ${isDark ? "text-white/45" : "text-zinc-500"}`}>{TOPAZ_VIDEO_LINE_OPTIONS.find((item) => item.id === topazVideoLine)?.hint}</p>

                                <div className="flex items-center gap-2">
                                    <span className={labelClass}>{tUi("模型选择")}</span>
                                    <div className="relative flex-1 min-w-0">
                                        <button
                                            type="button"
                                            className={fieldClass}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setIsVideoModelOpen((v) => !v);

                                                setIsFrameInterpOpen(false);
                                            }}
                                        >
                                            <span className="truncate text-left">{findTopazVideoModelOption(topazVideoModel)?.label ?? topazVideoModel}</span>
                                            <ChevronDown size={14} className={`shrink-0 transition-transform ${isVideoModelOpen ? "rotate-180" : ""}`} />
                                        </button>
                                        {isVideoModelOpen && (
                                            <div ref={fitHdList} data-hd-list="" className={`absolute z-40 left-0 right-0 top-full mt-1 max-h-48 overflow-y-auto rounded-lg border p-1 ${dropdownListClass}`} onMouseDown={(e) => e.stopPropagation()}>
                                                {FLUX_VIDEO_UPSCALE_MODEL_OPTIONS.map((item) => (
                                                    <button
                                                        key={item.api}
                                                        type="button"
                                                        className={`w-full text-left px-2 py-1.5 text-sm rounded truncate ${isDark ? "text-zinc-100 hover:bg-white/10" : "text-zinc-800 hover:bg-zinc-100"}`}
                                                        title={tUi("切换到 FLUX 超分（blackforestlabs/flux-video-upscale）")}
                                                        onClick={() => {
                                                            updateNode(node.id, {
                                                                settings: {
                                                                    ...node.settings,
                                                                    videoEnhanceProvider: "flux",
                                                                    fluxVideoModel: item.api,
                                                                },
                                                            });
                                                            setIsVideoModelOpen(false);
                                                        }}
                                                    >
                                                        {tUi(item.label)}
                                                    </button>
                                                ))}
                                                <div className={`my-1 h-px ${isDark ? "bg-white/10" : "bg-zinc-200"}`} aria-hidden />
                                                {topazVideoModelsForLine.map((item) => (
                                                    <button
                                                        key={item.api}
                                                        type="button"
                                                        className={`w-full text-left px-2 py-1.5 text-sm rounded truncate ${
                                                            topazVideoModel === item.api ? (isDark ? "bg-white/15" : "bg-zinc-100") : ""
                                                        } ${isDark ? "text-zinc-100 hover:bg-white/10" : "text-zinc-800 hover:bg-zinc-100"}`}
                                                        title={item.api}
                                                        onClick={() => {
                                                            updateNode(node.id, {
                                                                settings: {
                                                                    ...node.settings,
                                                                    topazVideoLine,
                                                                    topazVideoModel: item.api,
                                                                },
                                                            });
                                                            setIsVideoModelOpen(false);
                                                        }}
                                                    >
                                                        {tUi(item.label)}
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {topazVideoLine === "creative" ? (
                                    <>
                                        <div className="flex items-center gap-2">
                                            <span className={labelClass}>{tUi("创意度")}</span>
                                            <div className="flex min-w-0 flex-1 items-center gap-2">
                                                <input
                                                    type="range"
                                                    min={0}
                                                    max={1}
                                                    step={0.05}
                                                    value={topazCreativity}
                                                    className={`h-1.5 min-w-0 flex-1 ${isDark ? "accent-white" : "accent-zinc-800"}`}
                                                    onMouseDown={(e) => e.stopPropagation()}
                                                    onPointerDown={(e) => e.stopPropagation()}
                                                    onChange={(e) =>
                                                        updateNode(node.id, {
                                                            settings: {
                                                                ...node.settings,
                                                                topazCreativity: normalizeTopazVideoCreativity(e.target.value),
                                                            },
                                                        })
                                                    }
                                                />
                                                <span className={`w-8 shrink-0 text-right text-[11px] tabular-nums ${isDark ? "text-white/70" : "text-zinc-500"}`}>{topazCreativity.toFixed(2)}</span>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <span className={labelClass}>{tUi("真实感")}</span>
                                            <div className="flex min-w-0 flex-1 items-center gap-2">
                                                <input
                                                    type="range"
                                                    min={0}
                                                    max={1}
                                                    step={0.05}
                                                    value={topazRealism ?? 0.5}
                                                    className={`h-1.5 min-w-0 flex-1 ${isDark ? "accent-white" : "accent-zinc-800"}`}
                                                    onMouseDown={(e) => e.stopPropagation()}
                                                    onPointerDown={(e) => e.stopPropagation()}
                                                    onChange={(e) =>
                                                        updateNode(node.id, {
                                                            settings: {
                                                                ...node.settings,
                                                                topazRealism: normalizeTopazVideoRealism(e.target.value),
                                                            },
                                                        })
                                                    }
                                                />
                                                <span className={`w-8 shrink-0 text-right text-[11px] tabular-nums ${isDark ? "text-white/70" : "text-zinc-500"}`}>{(topazRealism ?? 0.5).toFixed(2)}</span>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <span className={labelClass}>{tUi("锐度")}</span>
                                            <div className="flex min-w-0 flex-1 items-center gap-2">
                                                <input
                                                    type="range"
                                                    min={0}
                                                    max={1}
                                                    step={0.05}
                                                    value={topazSharp}
                                                    className={`h-1.5 min-w-0 flex-1 ${isDark ? "accent-white" : "accent-zinc-800"}`}
                                                    onMouseDown={(e) => e.stopPropagation()}
                                                    onPointerDown={(e) => e.stopPropagation()}
                                                    onChange={(e) =>
                                                        updateNode(node.id, {
                                                            settings: {
                                                                ...node.settings,
                                                                topazSharp: normalizeTopazVideoSharp(e.target.value),
                                                            },
                                                        })
                                                    }
                                                />
                                                <span className={`w-8 shrink-0 text-right text-[11px] tabular-nums ${isDark ? "text-white/70" : "text-zinc-500"}`}>{topazSharp.toFixed(2)}</span>
                                            </div>
                                        </div>
                                        <div className="flex items-start gap-2">
                                            <span className={`${labelClass} pt-2`}>{tUi("提示词")}</span>
                                            <textarea
                                                value={topazCreativePrompt}
                                                rows={2}
                                                placeholder={tUi("可选，引导 Astra 2 生成细节")}
                                                className={`min-h-[2.5rem] flex-1 resize-none rounded-lg border px-3 py-2 text-sm leading-snug ${
                                                    isDark ? "border-white/20 bg-[#1f1f1f] text-white placeholder:text-white/35" : "border-zinc-300 bg-white text-zinc-900 placeholder:text-zinc-400"
                                                }`}
                                                onClick={(e) => e.stopPropagation()}
                                                onChange={(e) =>
                                                    updateNode(node.id, {
                                                        settings: {
                                                            ...node.settings,
                                                            topazCreativePrompt: e.target.value,
                                                        },
                                                    })
                                                }
                                            />
                                        </div>
                                    </>
                                ) : null}

                                {topazVideoLine === "generative" && topazVideoModel === "Starlight Precise 2.6" ? (
                                    <div className="flex items-center gap-2">
                                        <span className={labelClass}>{tUi("柔化")}</span>
                                        <div className="flex min-w-0 flex-1 items-center gap-2">
                                            <input
                                                type="range"
                                                min={TOPAZ_VIDEO_SOFTNESS_MIN}
                                                max={TOPAZ_VIDEO_SOFTNESS_MAX}
                                                step={0.5}
                                                value={topazSoftness ?? 3}
                                                className={`h-1.5 min-w-0 flex-1 ${isDark ? "accent-white" : "accent-zinc-800"}`}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                onPointerDown={(e) => e.stopPropagation()}
                                                onChange={(e) =>
                                                    updateNode(node.id, {
                                                        settings: {
                                                            ...node.settings,
                                                            topazSoftness: normalizeTopazVideoSoftness(e.target.value),
                                                        },
                                                    })
                                                }
                                            />
                                            <span className={`w-8 shrink-0 text-right text-[11px] tabular-nums ${isDark ? "text-white/70" : "text-zinc-500"}`}>{(topazSoftness ?? 3).toFixed(1)}</span>
                                        </div>
                                    </div>
                                ) : null}

                                <div className="flex items-center gap-2">
                                    <span className={labelClass}>{tUi("分辨率")}</span>
                                    <div className="flex flex-1 gap-2">
                                        {(["1080P", "2K", "4K"] as const).map((res) => (
                                            <button
                                                key={res}
                                                type="button"
                                                className={`flex-1 h-8 rounded-lg text-xs border transition-colors ${videoResolution === res || (res === "1080P" && videoResolution === "720P") ? segmentActive : segmentIdle}`}
                                                onClick={() =>
                                                    updateNode(node.id, {
                                                        settings: { ...node.settings, videoResolution: res },
                                                    })
                                                }
                                            >
                                                {res}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="flex items-center gap-2">
                                    <span className={labelClass}>{tUi("补帧模式")}</span>
                                    <div className="relative flex-1 min-w-0">
                                        <button
                                            type="button"
                                            className={fieldClass}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setIsFrameInterpOpen((v) => !v);

                                                setIsVideoModelOpen(false);
                                            }}
                                        >
                                            <span className="truncate text-left">{FRAME_INTERPOLATION_OPTIONS.find((m) => m.value === frameInterpolationMode)?.label ?? tUi("不补帧")}</span>
                                            <ChevronDown size={14} className={`shrink-0 transition-transform ${isFrameInterpOpen ? "rotate-180" : ""}`} />
                                        </button>
                                        {isFrameInterpOpen && (
                                            <div ref={fitHdList} data-hd-list="" className={`absolute z-40 left-0 right-0 top-full mt-1 max-h-48 overflow-y-auto rounded-lg border p-1 ${dropdownListClass}`} onMouseDown={(e) => e.stopPropagation()}>
                                                {FRAME_INTERPOLATION_OPTIONS.map((item) => (
                                                    <button
                                                        key={item.value}
                                                        type="button"
                                                        className={`w-full text-left px-2 py-1.5 text-sm rounded truncate ${
                                                            frameInterpolationMode === item.value ? (isDark ? "bg-white/15" : "bg-zinc-100") : ""
                                                        } ${isDark ? "text-zinc-100 hover:bg-white/10" : "text-zinc-800 hover:bg-zinc-100"}`}
                                                        onClick={() => {
                                                            updateNode(node.id, {
                                                                settings: {
                                                                    ...node.settings,
                                                                    frameInterpolationMode: item.value,
                                                                },
                                                            });
                                                            setIsFrameInterpOpen(false);
                                                        }}
                                                    >
                                                        {tUi(item.label)}
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {frameInterpolationMode !== "none" && (
                                    <>
                                        <div className="flex items-center gap-2">
                                            <span className={labelClass}>{tUi("帧率")}</span>
                                            <RoundedSelect
                                                isDark={isDark}
                                                value={String(targetFps)}
                                                onValueChange={(selectedValue) =>
                                                    updateNode(node.id, {
                                                        settings: {
                                                            ...node.settings,
                                                            targetFps: Number(selectedValue),
                                                        },
                                                    })
                                                }
                                                className={`h-9 flex-1 rounded-lg border px-2 text-sm ${isDark ? "border-white/20 bg-[#1f1f1f] text-white" : "border-zinc-300 bg-white text-zinc-900"}`}
                                            >
                                                {[24, 30, 48, 60].map((fps) => (
                                                    <option key={fps} value={fps}>
                                                        {fps}fps
                                                    </option>
                                                ))}
                                            </RoundedSelect>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <span className={labelClass}>{tUi("减速强度")}</span>
                                            <RoundedSelect
                                                isDark={isDark}
                                                value={slowMotionFactor}
                                                onValueChange={(selectedValue) =>
                                                    updateNode(node.id, {
                                                        settings: {
                                                            ...node.settings,
                                                            slowMotionFactor: selectedValue,
                                                        },
                                                    })
                                                }
                                                className={`h-9 flex-1 rounded-lg border px-2 text-sm ${isDark ? "border-white/20 bg-[#1f1f1f] text-white" : "border-zinc-300 bg-white text-zinc-900"}`}
                                            >
                                                {["1x", "2x", "3x", "5x"].map((x) => (
                                                    <option key={x} value={x}>
                                                        {x}
                                                    </option>
                                                ))}
                                            </RoundedSelect>
                                        </div>
                                    </>
                                )}
                            </div>
                        )}
                    </fieldset>
                </fieldset>
                {error ? (
                    <div role="alert" className="mt-2 text-[11px] text-red-400">
                        {error}
                    </div>
                ) : null}
                <div data-upscale-actions className="mt-3 flex items-center justify-end gap-2">
                    {info && (
                        <span role="status" className="mr-auto text-[11px] leading-4 text-white/55">
                            {info}
                        </span>
                    )}
                    <button
                        type="button"
                        title={button}
                        aria-label={button}
                        disabled={!canGenerate}
                        onClick={() => void (isJimeng ? cli.run(cli.job?.phase === "confirmation") : task.run())}
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-opacity active:scale-95 ${canGenerate ? "bg-white text-black hover:opacity-90" : "cursor-not-allowed bg-white/25 text-black/40"}`}
                    >
                        {isGenerating ? <Loader2 size={16} className="animate-spin" strokeWidth={2.5} /> : <ArrowUp size={16} strokeWidth={2.5} />}
                    </button>
                </div>
            </div>
        </VideoDock>
    );
}
