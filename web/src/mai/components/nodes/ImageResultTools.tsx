import { useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown, Image as ImageIcon, Loader2 } from "lucide-react";
import { tUi } from "../../i18n/uiLanguage";
import { NodeToolDock } from "../../NodeToolDock";
import type { ImageToolProps } from "../../ImageTools";
import { runCutout } from "../../features/imageCutout/runCutout";
import { resetSettings } from "../../features/imageCutout/cutoutCore";
import { hasCachedCutoutModel } from "../../features/imageCutout/isnetWeights";
import { useLocalImageTools } from "@/hooks/use-local-image-tools";
import { getUpscaleCapabilities, type UpscaleCapability } from "@/services/api/media-upscale";
import { createDefaultUpscaleSettings } from "@/lib/canvas/canvas-upscale";
import { isActiveCatsTVChannel, useEffectiveConfig } from "@/stores/use-config-store";
import { resizeRequest } from "@/lib/canvas/image-edit";
import { RoundedSelect } from "../UI/RoundedSelect";
import { trimSubject, enlargePixels } from "./imageResultPixels";

const OUTPUT_MODE_CHOICES = [
    { value: false, label: "保留画幅" },
    { value: true, label: "裁切主体" },
] as const;

type Props = ImageToolProps & { image: HTMLImageElement; isDark: boolean; onSave: (url: string) => Promise<void> };
type Provider = { id: string; label: string };
export function ImageResultTools(props: Props) {
    const { node, action, image, isDark, run, onSave } = props;
    const isHd = action === "高清放大";
    const displayInputUrl = image.src;
    const previewScale = Math.min(
        250 / Math.min(image.naturalWidth, image.naturalHeight),
        320 / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const { data } = useLocalImageTools();
    const installed = data?.engines ?? [];
    const cloud = useEffectiveConfig().channels.some(isActiveCatsTVChannel);
    const [modes, setModes] = useState<UpscaleCapability[]>([]);
    const [cached, setCached] = useState(false);
    const [providerMenuOpen, setProviderMenuOpen] = useState(false);
    const [choice, setChoice] = useState("");
    const [style, setStyle] = useState("");
    const [cropToBbox, setCropToBbox] = useState(false);
    const [factor, setFactor] = useState(2);
    const [isGenerating, setGenerating] = useState(false);
    const [progress, setProgress] = useState("");
    const [error, setError] = useState("");
    const cancel = useRef<AbortController | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        if (isHd && cloud)
            void getUpscaleCapabilities(controller.signal)
                .then((result) => {
                    if (!controller.signal.aborted && result.cloudProcessing)
                        setModes(result.modes.filter((item) => item.mediaType === "image"));
                })
                .catch(() => {});
        if (!isHd)
            void hasCachedCutoutModel()
                .then((value) => {
                    if (!controller.signal.aborted) setCached(value);
                })
                .catch(() => {});
        return () => {
            controller.abort();
            cancel.current?.abort();
        };
    }, [isHd, cloud]);

    const providerOptions: Provider[] = isHd
        ? [
              ...(modes.length ? [{ id: "cloud", label: "Topazlabs" }] : []),
              ...(installed.includes("realesrgan") ? [{ id: "realesrgan", label: "Real-ESRGAN" }] : []),
              { id: "local", label: "本地插值" },
          ]
        : [...(installed.includes("birefnet") ? [{ id: "birefnet", label: "BiRefNet" }] : []), { id: "isnet", label: "ISNet" }];
    const provider = providerOptions.find((opt) => opt.id === choice) ?? providerOptions[0];
    const isCloud = provider.id === "cloud";
    const styles = modes.flatMap((mode) =>
        (mode.modelOptions?.length ? mode.modelOptions : mode.models.map((id) => ({ id, label: id }))).map((model) => ({
            ...model,
            key: mode.mode + "/" + model.id,
            mode,
        })),
    );
    const selected = styles.find((item) => item.key === style) ?? styles[0];
    const scales =
        isCloud && selected
            ? selected.mode.fixedScale
                ? [selected.mode.fixedScale]
                : selected.mode.scales
            : provider.id === "local"
              ? [2, 4]
              : [2];
    const scale = scales.includes(factor) ? factor : (scales[0] ?? 2);
    const canGenerate = !isGenerating && (!isCloud || !!selected);
    const download = provider.id === "isnet" && !installed.includes("isnet") && !cached;
    const handleGenerate = async () => {
        if (cancel.current || !canGenerate) return;
        const controller = new AbortController();
        cancel.current = controller;
        setGenerating(true);
        setError("");
        setProviderMenuOpen(false);
        setProgress("正在处理…");
        try {
            if (isHd) {
                if (isCloud && selected) {
                    const { mode } = selected;
                    await props.upscale(node, {
                        ...createDefaultUpscaleSettings(),
                        scale,
                        image: {
                            mode: mode.mode,
                            model: selected.id,
                            outputFormat: mode.outputFormats?.includes("jpeg") ? "jpeg" : mode.outputFormats?.[0] || "png",
                        },
                    });
                    return;
                }
                if (provider.id === "realesrgan") {
                    await run(node, resizeRequest("realesrgan", image.naturalWidth * 2, image.naturalHeight * 2), setProgress);
                    props.close();
                    return;
                }
                await onSave(enlargePixels(image, scale, style === "pixel"));
                return;
            }
            const engine = provider.id === "birefnet" ? "birefnet" : installed.includes("isnet") ? "isnet" : undefined;
            const blob = await runCutout(node, { ...resetSettings(), enabled: false }, controller.signal, "cpu", engine, (n, s) =>
                setProgress(s + " " + n + "%"),
            );
            controller.signal.throwIfAborted();
            const url = URL.createObjectURL(blob);
            try {
                const result = cropToBbox ? await trimSubject(blob) : url;
                controller.signal.throwIfAborted();
                await onSave(result);
            } finally {
                URL.revokeObjectURL(url);
            }
        } catch (e) {
            if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
        } finally {
            cancel.current = null;
            setGenerating(false);
        }
    };

    const labelClass = `text-xs shrink-0 w-[4.5rem] ${isDark ? "text-white/70" : "text-zinc-500"}`;
    const segmentActive = isDark ? "bg-white text-black border-white" : "bg-zinc-900 text-white border-zinc-900";
    const segmentIdle = isDark ? "border-white/20 text-white/90 hover:bg-white/5" : "border-zinc-300 text-zinc-800 hover:bg-zinc-50";

    return (
        <NodeToolDock {...props} side busy={isGenerating} title={action}>
            <div
                data-mai-result=""
                className="flex flex-col items-center gap-3"
                style={{ width: "min(400px,90vw)" }}
                onPointerDown={(e) => {
                    if (!(e.target as Element).closest("[data-provider]")) setProviderMenuOpen(false);
                }}
            >
                <div
                    className={
                        "relative flex flex-col items-center justify-center gap-2 rounded-2xl border text-center text-xs " +
                        (isDark ? "bg-[#202022] border-white/20 text-white/55" : "bg-white border-zinc-300 text-zinc-500")
                    }
                    style={{
                        width: image.naturalWidth * previewScale,
                        maxWidth: "100%",
                        aspectRatio: image.naturalWidth / image.naturalHeight,
                        minHeight: 54,
                    }}
                >
                    {isGenerating ? <Loader2 size={22} className="animate-spin" /> : <ImageIcon size={22} className="opacity-70" />}
                    <span role="status">{isGenerating ? progress : "配置并生成"}</span>
                </div>
                <div data-gen-prompt-panel="true" className="w-full">
                    <div
                        className={`rounded-2xl border p-3 ${
                            isDark ? "border-white/15 bg-[#1f1f1f] text-white" : "border-zinc-200 bg-white text-zinc-900"
                        }`}
                        style={{
                            transition: "none",
                            width: "100%",
                        }}
                    >
                        <div className="mb-3 flex items-center gap-2">
                            <span
                                className={`inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium ${
                                    isDark ? "border-white/20 bg-[#121212] text-white" : "border-zinc-300 bg-white text-zinc-900"
                                }`}
                            >
                                {action}
                            </span>
                            <div
                                className={`h-8 w-8 shrink-0 overflow-hidden rounded-md border ${
                                    isDark ? "border-white/15 bg-black/30" : "border-zinc-200 bg-zinc-50"
                                }`}
                            >
                                {displayInputUrl ? (
                                    <img src={displayInputUrl} alt={tUi("输入")} className="h-full w-full object-cover" draggable={false} />
                                ) : (
                                    <div className="flex h-full w-full items-center justify-center opacity-40">
                                        <ImageIcon size={12} />
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="space-y-2.5">
                            <div data-provider className="relative flex items-center gap-2">
                                <span className={labelClass}>{tUi("模型选择")}</span>
                                <button
                                    type="button"
                                    disabled={isGenerating}
                                    aria-label={isHd ? "超清模型" : "去除背景模型"}
                                    className={`h-9 flex-1 rounded-lg border px-3 flex items-center justify-between text-sm ${
                                        isDark ? "border-white/20 bg-[#1f1f1f]" : "border-zinc-300 bg-white"
                                    }`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setProviderMenuOpen((v) => !v);
                                    }}
                                >
                                    <span>{provider.label}</span>
                                    <ChevronDown size={14} className="opacity-40" />
                                </button>
                                {providerMenuOpen ? (
                                    <div
                                        className={`absolute left-[4.5rem] right-0 top-[calc(100%+4px)] z-20 overflow-hidden rounded-lg border py-1 shadow-lg ${
                                            isDark ? "border-white/15 bg-[#1f1f1f] text-white" : "border-zinc-200 bg-white text-zinc-900"
                                        }`}
                                        onMouseDown={(e) => e.stopPropagation()}
                                    >
                                        {providerOptions.map((opt) => (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                className={`flex w-full items-center px-3 py-2 text-left text-sm transition-colors ${
                                                    provider.id === opt.id
                                                        ? isDark
                                                            ? "bg-white/10"
                                                            : "bg-zinc-100"
                                                        : isDark
                                                          ? "hover:bg-white/5"
                                                          : "hover:bg-zinc-50"
                                                }`}
                                                onClick={() => {
                                                    setChoice(opt.id);
                                                    setStyle("");
                                                    setProviderMenuOpen(false);
                                                    setError("");
                                                }}
                                            >
                                                {tUi(opt.label)}
                                            </button>
                                        ))}
                                    </div>
                                ) : null}
                            </div>

                            {isHd ? (
                                <>
                                    <div className="flex items-center gap-2">
                                        <span className={labelClass}>放大风格</span>
                                        <RoundedSelect
                                            className="flex-1"
                                            aria-label="放大风格"
                                            disabled={isGenerating}
                                            isDark={isDark}
                                            value={isCloud ? selected?.key || "" : style || "normal"}
                                            onValueChange={setStyle}
                                        >
                                            {isCloud ? (
                                                styles.map((item) => (
                                                    <option key={item.key} value={item.key}>
                                                        {item.label}
                                                    </option>
                                                ))
                                            ) : (
                                                <>
                                                    <option value="normal">通用</option>
                                                    {provider.id === "local" && <option value="pixel">像素画</option>}
                                                </>
                                            )}
                                        </RoundedSelect>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <span className={labelClass}>放大倍数</span>
                                        <div className="flex flex-1 gap-2">
                                            {scales.map((v) => (
                                                <button
                                                    key={v}
                                                    type="button"
                                                    disabled={isGenerating}
                                                    aria-pressed={scale === v}
                                                    className={
                                                        "flex-1 h-8 rounded-lg text-sm border transition-colors " +
                                                        (scale === v ? segmentActive : segmentIdle)
                                                    }
                                                    onClick={() => setFactor(v)}
                                                >
                                                    {v}x
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </>
                            ) : (
                                <div className="flex items-center gap-2">
                                    <span className={labelClass}>{tUi("输出方式")}</span>
                                    <div className="flex flex-1 gap-2">
                                        {OUTPUT_MODE_CHOICES.map((item) => (
                                            <button
                                                key={String(item.value)}
                                                type="button"
                                                className={`flex-1 h-8 rounded-lg text-sm border transition-colors ${
                                                    cropToBbox === item.value ? segmentActive : segmentIdle
                                                }`}
                                                onClick={() => setCropToBbox(item.value)}
                                                disabled={isGenerating}
                                                aria-pressed={cropToBbox === item.value}
                                            >
                                                {tUi(item.label)}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>

                        {error ? <div className="mt-2 text-[11px] text-red-400">{error}</div> : null}

                        <div className="mt-3 flex items-center justify-end gap-2">
                            {download && !isGenerating && (
                                <span className="mr-auto text-[11px] opacity-60">首次使用需下载本地模型（约 95 MB）</span>
                            )}
                            {isGenerating && !isHd && (
                                <button type="button" onClick={() => cancel.current?.abort()} className="text-xs">
                                    停止
                                </button>
                            )}
                            <button
                                type="button"
                                disabled={!canGenerate}
                                title={isHd ? tUi("开始放大") : tUi("开始去除背景")}
                                aria-label={isHd ? tUi("开始放大") : tUi("开始去除背景")}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    void handleGenerate();
                                }}
                                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-opacity active:scale-95 ${
                                    !canGenerate
                                        ? isDark
                                            ? "cursor-not-allowed bg-white/25 text-black/40"
                                            : "cursor-not-allowed bg-zinc-300 text-zinc-500"
                                        : "bg-white text-black hover:opacity-90"
                                }`}
                            >
                                {isGenerating ? (
                                    <Loader2 size={16} className="animate-spin" strokeWidth={2.5} />
                                ) : (
                                    <ArrowUp size={16} strokeWidth={2.5} />
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </NodeToolDock>
    );
}
