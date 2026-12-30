import { useState } from "react";
import { fitHdList } from "./fitHdList";
import { ChevronDown } from "lucide-react";
import { tUi, useUiLanguage } from "../i18n/uiLanguage";

// The video subset of Atelier's runningHubModelCatalog. Keep other node types untouched.
type RunningHubModel = {
    id: string;
    tool: "videoUpscale";
    label: string;
    variant: string;
    resolutions?: string[];
    endpoints: { path: string; body: Record<string, string | number> }[];
};
const models: RunningHubModel[] = [
    {
        id: "rh:516250199",
        tool: "videoUpscale",
        label: "DetailX Video Super Resolution",
        variant: "",
        resolutions: ["720p", "1080p", "2K", "4K"],
        endpoints: [{ path: "/openapi/v2/arklin/video-super-resolution", body: { videoUrl: "$firstVideo", resolution: "$resolution" } }],
    },
    { id: "rh:448184453", tool: "videoUpscale", label: "RH Video Fps Increaser", variant: "", endpoints: [{ path: "/openapi/v2/rhart-video/video-fps-increaser", body: { videoUrl: "$firstVideo" } }] },
    { id: "rh:448184454", tool: "videoUpscale", label: "RH Video Upscaler", variant: "", endpoints: [{ path: "/openapi/v2/rhart-video/video-upscaler", body: { videoUrl: "$firstVideo", targetResolution: "1080p" } }] },
    { id: "rh:495680098", tool: "videoUpscale", label: "Topaz Video Astra", variant: "", endpoints: [{ path: "/openapi/v2/topazlabs/video-astra", body: { videoUrl: "$firstVideo", outputWidth: 1280, outputHeight: 720, model: "ast-2" } }] },
    { id: "rh:495680099", tool: "videoUpscale", label: "Topaz Video Denoise", variant: "", endpoints: [{ path: "/openapi/v2/topazlabs/video-denoise", body: { videoUrl: "$firstVideo", outputWidth: 1280, outputHeight: 720, model: "nyx-3" } }] },
    {
        id: "rh:495680097",
        tool: "videoUpscale",
        label: "Topaz Video Frame Interpolation",
        variant: "",
        endpoints: [{ path: "/openapi/v2/topazlabs/video-frame-interpolation", body: { videoUrl: "$firstVideo", outputWidth: 1280, outputHeight: 720, model: "apo-8" } }],
    },
    { id: "rh:495680101", tool: "videoUpscale", label: "Topaz Video Proteus", variant: "", endpoints: [{ path: "/openapi/v2/topazlabs/video-proteus", body: { videoUrl: "$firstVideo", outputWidth: 1280, outputHeight: 720, model: "prob-4" } }] },
    { id: "rh:495680100", tool: "videoUpscale", label: "Topaz Video Starlight", variant: "", endpoints: [{ path: "/openapi/v2/topazlabs/video-starlight", body: { videoUrl: "$firstVideo", outputWidth: 1280, outputHeight: 720, model: "slp-2.5" } }] },
    {
        id: "rh:516012527",
        tool: "videoUpscale",
        label: "Volc Enhance Fast Video",
        variant: "",
        resolutions: ["240p", "360p", "480p", "540p", "720p", "1080p", "2K", "4K"],
        endpoints: [{ path: "/openapi/v2/volc-enhance-fast/video", body: { videoUrl: "$firstVideo", resolution: "$resolution" } }],
    },
    {
        id: "rh:516012529",
        tool: "videoUpscale",
        label: "Volc Enhance Generative Video",
        variant: "",
        resolutions: ["720p", "1080p", "2K"],
        endpoints: [{ path: "/openapi/v2/volc-enhance-generative/video", body: { videoUrl: "$firstVideo", resolution: "$resolution" } }],
    },
    {
        id: "rh:516012528",
        tool: "videoUpscale",
        label: "Volc Enhance Video",
        variant: "",
        resolutions: ["240p", "360p", "480p", "540p", "720p", "1080p", "2K", "4K", "8K"],
        endpoints: [{ path: "/openapi/v2/volc-enhance/video", body: { videoUrl: "$firstVideo", resolution: "$resolution" } }],
    },
];
const listRunningHubTools = (tool: RunningHubModel["tool"]) => models.filter((item) => item.tool === tool);
/** 增强 / 分层面板里的 RunningHub 子模型与分辨率选择；只渲染控件，参数由面板写入节点。 */
export function RunningHubToolFields({
    tool,
    modelId,
    resolution,
    isDark,
    disabled,
    labelClass,
    fieldClass,
    dropdownListClass,
    segmentActive,
    segmentIdle,
    onChange,
}: {
    tool: NonNullable<RunningHubModel["tool"]>;
    modelId: string;
    resolution?: string;
    isDark: boolean;
    disabled?: boolean;
    labelClass: string;
    fieldClass: string;
    dropdownListClass: string;
    segmentActive: string;
    segmentIdle: string;
    onChange: (patch: { rhToolModel?: string; rhToolResolution?: string }) => void;
}) {
    useUiLanguage();
    const [open, setOpen] = useState(false);
    const tools = listRunningHubTools(tool);
    const current = resolveRunningHubTool(tool, modelId);
    const resolutions = runningHubToolResolutions(current);
    const currentResolution = resolveRunningHubToolResolution(current, resolution);
    return (
        <>
            <div className="flex items-center gap-2">
                <span className={labelClass}>{tUi("RH 模型")}</span>
                <div className="relative flex-1 min-w-0">
                    <button
                        type="button"
                        className={fieldClass}
                        disabled={disabled}
                        onClick={(e) => {
                            e.stopPropagation();
                            setOpen((v) => !v);
                        }}
                    >
                        <span className="truncate text-left">{current?.label || tUi("选择模型")}</span>
                        <ChevronDown size={14} className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
                    </button>
                    {open && (
                        <div ref={fitHdList} data-hd-list="runninghub" className={`absolute z-40 left-0 right-0 bottom-full mb-1 max-h-[260px] overflow-y-auto rounded-lg border p-1 ${dropdownListClass}`} onMouseDown={(e) => e.stopPropagation()}>
                            {tools.map((item) => (
                                <button
                                    key={item.id}
                                    type="button"
                                    className={`w-full text-left px-2 py-1.5 text-sm rounded ${item.id === current?.id ? (isDark ? "bg-white/15" : "bg-zinc-100") : ""} ${isDark ? "text-zinc-100 hover:bg-white/10" : "text-zinc-800 hover:bg-zinc-100"}`}
                                    onClick={() => {
                                        onChange({ rhToolModel: item.id });
                                        setOpen(false);
                                    }}
                                >
                                    {item.label}
                                    {item.variant ? ` ${item.variant}` : ""}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>
            {resolutions.length > 1 && (
                <div className="flex items-center gap-2">
                    <span className={labelClass}>{tUi("分辨率")}</span>
                    <div className="flex flex-1 flex-wrap gap-2">
                        {resolutions.map((value) => (
                            <button
                                key={value}
                                type="button"
                                disabled={disabled}
                                aria-pressed={currentResolution === value}
                                className={`flex-1 h-8 min-w-[56px] rounded-lg text-xs border transition-colors ${currentResolution === value ? segmentActive : segmentIdle}`}
                                onClick={() => onChange({ rhToolResolution: value })}
                            >
                                {value}
                            </button>
                        ))}
                    </div>
                </div>
            )}
        </>
    );
}

export function resolveRunningHubTool(tool: NonNullable<RunningHubModel["tool"]>, modelId?: string) {
    const tools = listRunningHubTools(tool);
    return tools.find((item) => item.id === modelId) || tools[0];
}

/** Topaz 视频等按输出宽高放大的模型：画布给出档位，提交时按原视频比例换算宽高。 */
export const RUNNINGHUB_SIZED_RESOLUTIONS = ["720P", "1080P", "2K", "4K"] as const;
export const isRunningHubSizedTool = (model?: RunningHubModel) => Boolean(model && Object.hasOwn(model.endpoints[0]?.body || {}, "outputWidth"));

export function runningHubToolResolutions(model?: RunningHubModel): string[] {
    if (model?.resolutions?.length) return model.resolutions;
    return isRunningHubSizedTool(model) ? [...RUNNINGHUB_SIZED_RESOLUTIONS] : [];
}

export function resolveRunningHubToolResolution(model: RunningHubModel | undefined, resolution?: string) {
    const list = runningHubToolResolutions(model);
    return list.find((value) => value === resolution) || (isRunningHubSizedTool(model) ? "1080P" : list[list.length - 1]);
}

/** 按原尺寸比例换算输出宽高（短边对齐档位，取偶数）。 */
export function runningHubOutputSize(resolution: string, source?: { w: number; h: number } | null) {
    const short = ({ "720P": 720, "1080P": 1080, "2K": 1440, "4K": 2160 } as Record<string, number>)[resolution] || 1080;
    const w = source?.w || 16,
        h = source?.h || 9;
    const scale = short / Math.min(w, h);
    const even = (value: number) => Math.max(2, Math.round((value * scale) / 2) * 2);
    return { outputWidth: even(w), outputHeight: even(h) };
}
