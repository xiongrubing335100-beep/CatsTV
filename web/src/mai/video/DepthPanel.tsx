import { useEffect, useMemo, useRef, useState } from "react";
import { MediaAdjustPanelChrome } from "../components/UI/mediaAdjust/MediaAdjustPanelChrome";
import { tUi, useUiLanguage } from "../i18n/uiLanguage";
import { describeLocalInferenceFailure } from "../utils/originCleanImage";
import { DEPTH_PRESETS, DURATION_WARN_SEC, isDepthPresetDisabled, type DepthPresetKey } from "./depthPresets";
import { AdjustRow, SlidingSegmentedRow } from "./VideoControls";
import { VideoDock, useVideoJob, type VideoPanelProps } from "./VideoDock";
import { convertDepth, hasDepthModel } from "./videoDepth";

export default function DepthPanel(props: VideoPanelProps) {
    useUiLanguage();
    const { media, node, close: onClose } = props;
    const meta = { width: media.videoWidth, height: media.videoHeight, duration: media.duration };
    const { abortRef, showAppToast } = useVideoJob();
    const [native, setNative] = useState(false);
    const preview = useRef<HTMLCanvasElement>(null);
    const [preset, setPreset] = useState<DepthPresetKey>("source");
    const [invert, setInvert] = useState(false);
    const [smooth, setSmooth] = useState(true);
    const [running, setRunning] = useState(false);
    const [progress, setProgress] = useState(0);
    const [progressText, setProgressText] = useState("");
    const [backend, setBackend] = useState("");
    const [modelReady, setModelReady] = useState(false);
    const srcMin = meta.width && meta.height ? Math.min(meta.width, meta.height) : 0;

    const presetOptions = useMemo(() => DEPTH_PRESETS.filter((item) => !isDepthPresetDisabled(item, srcMin)).map((item) => item.label), [srcMin]);
    const presetLabel = DEPTH_PRESETS.find((item) => item.key === preset)?.label || DEPTH_PRESETS[0].label;

    useEffect(() => {
        void hasDepthModel().then(setModelReady);
    }, []);
    const engineLabel = backend === "webgpu" ? "WebGPU 硬件加速" : backend === "wasm" ? "CPU 推理（较慢）" : "gpu" in navigator && navigator.gpu ? "WebGPU 可用" : "CPU 推理";
    const startOrStop = async () => {
        if (abortRef.current) {
            abortRef.current.abort();
            return;
        }
        if (native) {
            onClose();
            props.nativeDepth(node);
            return;
        }
        const controller = new AbortController();
        abortRef.current = controller;
        setRunning(true);
        const choice = DEPTH_PRESETS.find((item) => item.key === preset) || DEPTH_PRESETS[0];
        try {
            const file = await convertDepth(
                media,
                choice,
                invert,
                smooth,
                controller.signal,
                (p, t) => {
                    setProgress(p);
                    setProgressText(t);
                },
                setBackend,
                preview.current,
            );
            setModelReady(true);
            setProgress(96);
            setProgressText("正在保存到画布…");
            await props.save(node, [{ file, name: "深度提取", kind: "video", silent: true }], controller.signal);
            showAppToast("success", "深度提取成功，已添加为新节点");
            onClose();
        } catch (err) {
            if (!controller.signal.aborted) showAppToast("error", describeLocalInferenceFailure(err, "深度提取失败"));
        } finally {
            abortRef.current = null;
            setRunning(false);
            setProgress(0);
        }
    };
    return (
        <VideoDock
            panel={props}
            busy={running}
            overlay={
                <>
                    <video className="absolute inset-0 size-full rounded-2xl object-contain" src={props.videoUrl} muted playsInline controls={!running} />
                    <canvas ref={preview} hidden={!running || progress < 18} className="absolute inset-0 size-full rounded-2xl object-contain" />
                </>
            }
        >
            <MediaAdjustPanelChrome
                title={tUi("深度提取")}
                testId="video-depth-panel"
                dataAttr="data-video-depth-panel"
                width={436}
                generatePlacement="footer"
                bodyClassName="px-4 pb-3"
                onClose={running ? undefined : onClose}
                onGenerate={() => void startOrStop()}
                generateTitle={running ? "停止转换" : "开始转换"}
                footer={
                    running ? (
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                            <div className="min-w-0 flex-1">
                                <div className="truncate text-[11px] text-white/45">{progressText || tUi("正在准备...")}</div>
                                <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
                                    <div className="h-full rounded-full bg-white/80 transition-[width] duration-300" style={{ width: `${progress}%` }} />
                                </div>
                            </div>
                            <span className="tabular-nums text-[11px] text-white/55">{progress}%</span>
                        </div>
                    ) : (
                        <div className="truncate text-center text-[11px] text-white/30">{native ? "本地高质量深度任务 · 沿用原生引擎的输出设置" : modelReady ? tUi("模型已就绪，可直接转换") : tUi("本地逐帧推理，首次约需下载 26MB 模型")}</div>
                    )
                }
            >
                <div className="flex flex-col gap-2">
                    <AdjustRow label={tUi("源视频")}>
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[11px] text-white/70">
                            <span className="tabular-nums">{meta.width ? `${meta.width} × ${meta.height}` : tUi("读取中…")}</span>
                            {meta.duration > 0 ? <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-white/45">{meta.duration.toFixed(1)}s</span> : null}
                            {meta.duration > DURATION_WARN_SEC ? <span className="rounded-full bg-amber-400/15 px-1.5 py-0.5 text-amber-200/90">{tUi("较长")}</span> : null}
                        </div>
                    </AdjustRow>
                    {!native && (
                        <>
                            <AdjustRow label={tUi("输出分辨率")}>
                                <SlidingSegmentedRow
                                    options={presetOptions}
                                    value={presetOptions.includes(presetLabel) ? presetLabel : presetOptions[0]}
                                    disabled={running || native}
                                    onChange={(label) => {
                                        const next = DEPTH_PRESETS.find((item) => item.label === label);
                                        if (next) setPreset(next.key);
                                    }}
                                />
                            </AdjustRow>
                            <AdjustRow label={tUi("深度映射")}>
                                <SlidingSegmentedRow options={["近白远黑", "近黑远白"]} value={invert ? "近黑远白" : "近白远黑"} disabled={running || native} onChange={(label) => setInvert(label === "近黑远白")} />
                            </AdjustRow>
                            <AdjustRow label={tUi("时域平滑")}>
                                <SlidingSegmentedRow options={["开启", "关闭"]} value={smooth ? "开启" : "关闭"} disabled={running || native} onChange={(label) => setSmooth(label === "开启")} />
                            </AdjustRow>
                        </>
                    )}
                    <AdjustRow label={tUi("推理引擎")}>
                        <select
                            className="min-w-0 flex-1 cursor-pointer appearance-none bg-transparent text-[11px] text-white/50 hover:text-white"
                            aria-label="推理引擎"
                            title="切换推理引擎"
                            style={{ colorScheme: "dark" }}
                            disabled={running}
                            value={native ? "native" : "auto"}
                            onChange={(event) => setNative(event.target.value === "native")}
                        >
                            <option value="auto">{tUi(engineLabel)}</option>
                            <option value="native">Video Depth Anything</option>
                        </select>
                    </AdjustRow>
                </div>
            </MediaAdjustPanelChrome>
        </VideoDock>
    );
}
