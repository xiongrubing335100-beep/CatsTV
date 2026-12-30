// Adapted from Atelier Canvas – see ../../LICENSE
import { useState, useContext, useMemo, useEffect } from "react";
import { Scissors, Loader2, AlertCircle, ImagePlus, Merge, Download } from "lucide-react";
import { mediaConversionSourceFingerprint } from "@/lib/canvas/media-conversion-fingerprint";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { useCanvasNodeActions } from "@/components/canvas/canvas-node-action-context";
import { CanvasNodeGraphContext, useUpstreamNodes } from "@/components/canvas/canvas-node-graph-context";
import { resolveImageUrl, uploadImage } from "@/services/image-storage";
import { imageMetadata } from "@/lib/canvas/canvas-generation-task-sync";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { useEffectiveConfig } from "@/stores/use-config-store";
import { alignTo8, getLocalCropRecommendation, buildCropExportMeta, type CropRatioRecommendResult } from "../../utils/cropAspectRatioRecommend";
import { tUi } from "../../i18n/uiLanguage";
import { resolveInpaintPlacement, resolveInpaintFeatherEdges, type InpaintState } from "../../utils/inpaint";

type Props = { node: CanvasNodeData; readOnly?: boolean };
type ToolProps = Props & { isDark: boolean };
export default function Inpaint({ node, readOnly }: Props) {
    const isDark = useActiveTheme() !== "light";
    const state = node.metadata?.inpaint;
    if (!state) return null;
    const props = { node, readOnly, isDark };
    return (
        <div
            data-mai-ui=""
            data-canvas-keyboard-scope=""
            data-canvas-no-zoom=""
            className={`size-full text-left leading-normal rounded-2xl overflow-hidden [&_button:enabled]:cursor-pointer ${isDark ? "bg-[#1a1a1a] text-zinc-200" : "bg-white text-zinc-800"}`}
            onMouseDown={(e) => {
                if ((e.target as HTMLElement).closest("button,input,label")) e.stopPropagation();
            }}
            onPointerDown={(e) => {
                if ((e.target as HTMLElement).closest("button,input,label")) e.stopPropagation();
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
        >
            {state.kind === "crop" ? <Crop {...props} state={state} /> : <Stitch {...props} state={state} />}
        </div>
    );
}

function key(node?: CanvasNodeData) {
    return node?.metadata?.storageKey || node?.metadata?.content;
}
async function load(node: CanvasNodeData) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = await resolveImageUrl(node.metadata?.storageKey, node.metadata?.content, { renderable: true, cacheMiss: true });
    await img.decode();
    return img;
}

function Crop({ node, isDark, readOnly, state }: ToolProps & { state: Extract<InpaintState, { kind: "crop" }> }) {
    const { updateMetadata } = useCanvasNodeActions();
    const { applyInpaint, getNode } = useContext(CanvasNodeGraphContext);
    const source = useUpstreamNodes(node.id).find((n) => n.type === CanvasNodeType.Image && key(n));
    const inputUrl = key(source);
    const [isLoading, setIsLoading] = useState(false);
    const [isExporting, setIsExporting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [selectedRecommendIdx, setSelectedRecommendIdx] = useState(0);
    const config = useEffectiveConfig();
    const model = (state.generatorId && getNode?.(state.generatorId)?.metadata?.model) || config.imageModel || "";
    const options = modelCapabilityConfigFor(config, model).image?.size?.values?.filter((r) => /^\d+:\d+$/.test(r));
    const ratioOptions = options?.length ? options : ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9"];
    const { cropX: x, cropY: y, cropWidth: w, cropHeight: h, contextPixels, cropTargetRatio: preferredRatio } = state;
    const wAligned = alignTo8(w),
        hAligned = alignTo8(h);
    const localRecommend: CropRatioRecommendResult | null = getLocalCropRecommendation(x, y, w, h, ratioOptions, state.sourceWidth, state.sourceHeight, preferredRatio);
    const activeRatioLabel = preferredRatio || localRecommend?.nearestRatio;

    const displayOptions = useMemo(() => {
        type Opt = {
            key: string;
            label: string;
            x: number;
            y: number;
            w: number;
            h: number;
            reason?: string;
        };

        if (!localRecommend) return [] as Opt[];

        const s = localRecommend.standard;
        const m = localRecommend.minimal;
        const sameRect = s.x === m.x && s.y === m.y && s.w === m.w && s.h === m.h;

        const items: Opt[] = [
            {
                key: "standard",
                label: `标准 ${localRecommend.nearestRatio}`,
                x: s.x,
                y: s.y,
                w: s.w,
                h: s.h,
                reason: sameRect ? "已对齐标准比例 + 8 倍数，可直接应用" : "严格标准比例 + 8 倍数，拼回最稳",
            },
        ];

        if (!sameRect) {
            items.push({
                key: "minimal",
                label: `微调 ${localRecommend.nearestRatio}`,
                x: m.x,
                y: m.y,
                w: m.w,
                h: m.h,
                reason: "尽量贴近原框，仍为标准比例",
            });
        }

        return items;
    }, [localRecommend]);

    const updateSetting = (name: string, value: number) => {
        if (readOnly) return;
        setSelectedRecommendIdx(0);
        updateMetadata?.(node.id, { inpaint: { ...state, [name]: value } });
    };
    const selectRecommendOption = (idx: number, opt: { x: number; y: number; w: number; h: number }) => {
        if (readOnly) return;
        setSelectedRecommendIdx(idx);
        updateMetadata?.(node.id, { inpaint: { ...state, cropX: opt.x, cropY: opt.y, cropWidth: opt.w, cropHeight: opt.h, cropTargetRatio: activeRatioLabel } });
    };
    async function crop(exportOnly: boolean) {
        if (readOnly || !source || !applyInpaint || isLoading || isExporting) return;
        const busy = exportOnly ? setIsExporting : setIsLoading;
        setError(null);
        busy(true);
        try {
            const img = await load(source);
            const sourceWidth = img.naturalWidth,
                sourceHeight = img.naturalHeight;
            if (x >= sourceWidth || y >= sourceHeight || !Number.isFinite(w + h + contextPixels) || w > sourceWidth + 7 || h > sourceHeight + 7) throw new Error("请检查裁剪区域与原图尺寸");
            const meta = buildCropExportMeta({ x, y, w, h, contextPixels, sourceWidth, sourceHeight, targetRatio: activeRatioLabel });
            const { x0, y0, outWidth, outHeight } = meta;
            const canvas = document.createElement("canvas");
            canvas.width = outWidth;
            canvas.height = outHeight;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("无法创建 Canvas");
            ctx.drawImage(img, x0, y0, outWidth, outHeight, 0, 0, outWidth, outHeight);
            await applyInpaint(node, source, canvas.toDataURL("image/png"), meta, exportOnly);
        } catch (e) {
            setError(e instanceof Error ? e.message : "裁剪失败");
        } finally {
            busy(false);
        }
    }
    const handleApplyCrop = () => crop(false);
    const handleExportCropToInputImage = () => crop(true);
    const panelClass = `w-full h-full flex flex-col rounded-2xl p-3 overflow-y-auto min-h-0 inpaint-crop-scroll ${isDark ? "bg-transparent" : "bg-white border border-zinc-200"}`;
    const emptyClass = `w-full h-full flex flex-col items-center justify-center rounded-2xl p-4 min-h-0 ${isDark ? "bg-[#1f1f1f]/50 border border-zinc-800" : "bg-zinc-100 border border-zinc-300"}`;
    const inputClass = `min-w-0 w-full h-7 px-2 rounded-md border text-[11px] tabular-nums outline-none focus:border-zinc-400 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
        isDark ? "bg-white/5 border-white/10 text-zinc-200" : "bg-zinc-50 border-zinc-200 text-zinc-800"
    }`;

    if (!inputUrl) {
        return (
            <div className={emptyClass}>
                <Scissors size={28} className="mb-2 text-zinc-500" />
                <span className="text-xs text-zinc-500 text-center">{tUi("连接图片输入节点")}</span>
                <span className="text-[10px] text-zinc-500 text-center mt-1">{tUi("在图片上点击 ✂️ 框选裁剪区域")}</span>
            </div>
        );
    }

    return (
        <div className={panelClass} data-inpaint-crop-panel>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 mb-2 shrink-0">
                {[
                    { key: "cropX", label: "X", value: x, min: 0 },
                    { key: "cropY", label: "Y", value: y, min: 0 },
                    { key: "cropWidth", label: "W", value: w, min: 8 },
                    { key: "cropHeight", label: "H", value: h, min: 8 },
                ].map((field) => (
                    <label key={field.key} onMouseDown={(e) => e.stopPropagation()} className={`flex items-center gap-1.5 min-w-0 text-[10px] ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                        <span className="w-3 shrink-0">{field.label}</span>
                        <input type="number" aria-label={field.label} min={field.min} value={field.value} onChange={(e) => updateSetting(field.key, Math.max(field.min, parseInt(e.target.value, 10) || field.min))} className={inputClass} />
                    </label>
                ))}
            </div>

            <div className={`flex items-center justify-between gap-2 mb-2 shrink-0 text-[10px] ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                <label className="flex items-center gap-1.5 min-w-0" onMouseDown={(e) => e.stopPropagation()}>
                    <span className="shrink-0">{tUi("上下文")}</span>
                    <input type="number" aria-label={tUi("上下文")} min={0} value={contextPixels} onChange={(e) => updateSetting("contextPixels", Math.max(0, parseInt(e.target.value, 10) || 0))} className={`${inputClass} max-w-16`} />
                    <span className="shrink-0" title={tUi("px 扩展")}>
                        px
                    </span>
                </label>
                <span className="min-w-0 truncate text-[9px] tabular-nums opacity-70" title={`W ${wAligned} · H ${hAligned}${tUi(" (8倍数)")}`}>
                    {w !== wAligned || h !== hAligned ? `→ ${wAligned} × ${hAligned}` : tUi(" (8倍数)")}
                </span>
            </div>

            {localRecommend && (
                <div className={`grid gap-1.5 mb-2 shrink-0 ${displayOptions.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                    {displayOptions.map((opt, idx) => (
                        <div
                            key={opt.key}
                            className={`min-w-0 flex items-stretch rounded-md text-[10px] border transition-colors focus-within:ring-1 focus-within:ring-zinc-400 ${
                                selectedRecommendIdx === idx || displayOptions.length === 1
                                    ? isDark
                                        ? "border-white/20 bg-white/10 text-zinc-100"
                                        : "border-zinc-300 bg-zinc-100 text-zinc-900"
                                    : isDark
                                      ? "border-white/5 text-zinc-400 hover:bg-white/5"
                                      : "border-zinc-200 text-zinc-600 hover:bg-zinc-50"
                            }`}
                        >
                            <button
                                type="button"
                                aria-pressed={selectedRecommendIdx === idx || displayOptions.length === 1}
                                title={`${tUi(opt.label)}\nX ${opt.x} · Y ${opt.y} · W ${opt.w} · H ${opt.h}\n${opt.reason || ""}`}
                                onClick={() => selectRecommendOption(idx, opt)}
                                className={`min-w-0 flex-1 flex px-2 ${displayOptions.length > 1 ? "flex-col items-start gap-0.5 py-1" : "items-center justify-between gap-2 py-2"}`}
                            >
                                <span className="max-w-full truncate">{tUi(opt.label)}</span>
                                <span className="shrink-0 text-[9px] tabular-nums opacity-70">
                                    {opt.w}×{opt.h}
                                </span>
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {error && (
                <div role="alert" className="flex items-start gap-1.5 mb-2 text-red-500 text-[10px] shrink-0">
                    <AlertCircle size={12} className="shrink-0 mt-0.5" />
                    <span className="break-words min-w-0">{error}</span>
                </div>
            )}

            <div className="flex items-stretch gap-1.5 shrink-0">
                <button
                    type="button"
                    onClick={handleApplyCrop}
                    disabled={readOnly || isLoading || isExporting || !applyInpaint}
                    className={`flex-1 min-w-0 h-8 rounded-md text-[11px] font-medium flex items-center justify-center gap-1.5 ${
                        isDark ? "bg-zinc-700 hover:bg-zinc-600 text-zinc-100 disabled:opacity-50" : "bg-zinc-200 hover:bg-zinc-300 text-zinc-800 disabled:opacity-50"
                    }`}
                >
                    {isLoading ? <Loader2 size={13} className="animate-spin" /> : <Scissors size={13} />}
                    {tUi("应用裁剪")}
                </button>
                <button
                    type="button"
                    onClick={handleExportCropToInputImage}
                    disabled={readOnly || isLoading || isExporting || !applyInpaint}
                    title={tUi("将当前裁剪区域导出到右侧图片输入节点")}
                    className={`shrink-0 px-2.5 h-8 rounded-md text-[11px] flex items-center justify-center gap-1 border ${
                        isDark ? "border-white/10 hover:bg-white/5 text-zinc-300 disabled:opacity-50" : "border-zinc-200 hover:bg-zinc-50 text-zinc-700 disabled:opacity-50"
                    }`}
                >
                    {isExporting ? <Loader2 size={13} className="animate-spin" /> : <ImagePlus size={13} />}
                    {tUi("导出裁剪")}
                </button>
            </div>

            {(source || node.metadata?.content) && (
                <div className={`flex items-center gap-1.5 mt-2 text-[9px] min-w-0 shrink-0 ${isDark ? "text-zinc-500" : "text-zinc-400"}`} title={node.metadata?.content ? tUi("裁剪局部重绘、图片输入-原图") : undefined}>
                    <span className={`w-1 h-1 rounded-full shrink-0 ${source ? "bg-green-500/80" : "bg-current"}`} />
                    <span className="truncate">{source ? tUi("已从图片输入节点框选") : tUi("裁剪局部重绘、图片输入-原图")}</span>
                </div>
            )}
        </div>
    );
}
function Stitch({ node, isDark, readOnly, state }: ToolProps & { state: Extract<InpaintState, { kind: "stitch" }> }) {
    const { updateMetadata } = useCanvasNodeActions();
    const { getUpstreamNodes, canvas } = useContext(CanvasNodeGraphContext);
    const incoming = useUpstreamNodes(node.id);
    const cropNode = incoming.find((n) => n.metadata?.inpaint?.kind === "crop");
    const cropState = cropNode?.metadata?.inpaint;
    const stitcher = cropState?.kind === "crop" ? (state.stitcher ?? cropState.stitcher) : undefined;
    const originalNode = cropNode ? getUpstreamNodes?.(cropNode.id).find((n) => n.type === CanvasNodeType.Image && key(n)) : undefined;
    const generatorId = state.generatorId;
    const inpaintedNode =
        incoming.filter((n) => n.type === CanvasNodeType.Image && n.id !== cropNode?.id && n.id !== originalNode?.id && key(n)).at(-1) ??
        (generatorId && canvas?.connections.some((c) => c.fromNodeId === generatorId && c.toNodeId === node.id) ? canvas.nodes.filter((n) => n.metadata?.generatedFromNodeId === generatorId && n.type === CanvasNodeType.Image && key(n)).at(-1) : undefined);
    const [isLoading, setIsLoading] = useState(false),
        [isExporting, setIsExporting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [preview, setPreview] = useState("");
    const psdLayers = state.layers;
    const hasAll = !!stitcher && !!originalNode && !!inpaintedNode;
    const content = node.metadata?.content;
    const storageKey = node.metadata?.storageKey;
    useEffect(() => {
        let live = true;
        if (storageKey || content)
            void resolveImageUrl(storageKey, content, { renderable: true })
                .then((url) => {
                    if (live) setPreview(url);
                })
                .catch(() => {
                    if (live) setError("拼回结果读取失败");
                });
        return () => {
            live = false;
        };
    }, [storageKey, content]);
    async function handleStitch() {
        if (!hasAll || !updateMetadata || readOnly || isLoading) return;
        setIsLoading(true);
        setError(null);
        try {
            if (cropState?.kind !== "crop" || (state.sourceKey ?? cropState.sourceKey) !== (originalNode.metadata?.storageKey || mediaConversionSourceFingerprint(originalNode))) throw new Error("原图已更改，请重新应用裁剪");
            if (key(originalNode) === key(inpaintedNode)) throw new Error("重绘结果不能与原图相同");
            const [origImg, inpImg] = await Promise.all([load(originalNode), load(inpaintedNode)]);
            if (origImg.naturalWidth !== stitcher.sourceWidth || origImg.naturalHeight !== stitcher.sourceHeight) throw new Error("原图尺寸发生变化，请重新应用裁剪");
            const { sourceWidth, sourceHeight } = stitcher;

            const placement = resolveInpaintPlacement(inpImg.width, inpImg.height, stitcher);
            const rx0 = Math.floor(Math.max(0, placement.destX));
            const ry0 = Math.floor(Math.max(0, placement.destY));
            const drawW = Math.min(Math.max(1, Math.round(placement.destW)), Math.max(0, sourceWidth - rx0));
            const drawH = Math.min(Math.max(1, Math.round(placement.destH)), Math.max(0, sourceHeight - ry0));
            if (drawW <= 0 || drawH <= 0) {
                throw new Error("重绘区域尺寸异常或超出原图边界，请检查 Crop 节点");
            }

            const canvas = document.createElement("canvas");
            canvas.width = sourceWidth;
            canvas.height = sourceHeight;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("无法创建 Canvas");

            ctx.drawImage(origImg, 0, 0, sourceWidth, sourceHeight);

            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";

            // 保留柔和过渡，但羽化不能侵入用户选区或让原图边界漏出旧内容。
            const minSide = Math.min(drawW, drawH);
            const scaleRatio = Math.max(inpImg.width / drawW, inpImg.height / drawH);
            let featherPx = scaleRatio > 1.5 ? Math.min(80, Math.floor(minSide * 0.14)) : Math.min(64, Math.floor(minSide * 0.1));
            featherPx = Math.min(featherPx + 4, Math.floor(minSide / 2));
            const feather = resolveInpaintFeatherEdges(stitcher, featherPx);
            const hasFeather = Object.values(feather).some((width) => width > 0);

            const patchCanvas = document.createElement("canvas");
            patchCanvas.width = drawW;
            patchCanvas.height = drawH;
            const patchCtx = patchCanvas.getContext("2d");
            if (!patchCtx) throw new Error("无法创建重绘图层");
            patchCtx.imageSmoothingEnabled = true;
            patchCtx.imageSmoothingQuality = "high";
            patchCtx.drawImage(inpImg, placement.srcX, placement.srcY, placement.srcW, placement.srcH, 0, 0, drawW, drawH);
            if (hasFeather) {
                // 羽化遮罩：中心不透明，边缘用柔和曲线渐隐（多段渐变减轻“一刀切”的线条感）
                const maskCanvas = document.createElement("canvas");
                maskCanvas.width = drawW;
                maskCanvas.height = drawH;
                const mCtx = maskCanvas.getContext("2d", { alpha: true });
                if (mCtx) {
                    mCtx.fillStyle = "rgba(255,255,255,1)";
                    mCtx.fillRect(0, 0, drawW, drawH);
                    mCtx.globalCompositeOperation = "destination-in";

                    const softEdgeFade = (x1: number, y1: number, x2: number, y2: number) => {
                        const gr = mCtx.createLinearGradient(x1, y1, x2, y2);
                        gr.addColorStop(0, "rgba(255,255,255,0)");
                        gr.addColorStop(0.4, "rgba(255,255,255,0.25)");
                        gr.addColorStop(0.7, "rgba(255,255,255,0.65)");
                        gr.addColorStop(1, "rgba(255,255,255,1)");
                        mCtx.fillStyle = gr;
                        mCtx.fillRect(0, 0, drawW, drawH);
                    };
                    if (feather.top > 0) softEdgeFade(0, 0, 0, feather.top);
                    if (feather.bottom > 0) softEdgeFade(0, drawH, 0, drawH - feather.bottom);
                    if (feather.left > 0) softEdgeFade(0, 0, feather.left, 0);
                    if (feather.right > 0) softEdgeFade(drawW, 0, drawW - feather.right, 0);

                    patchCtx.globalCompositeOperation = "destination-in";
                    patchCtx.drawImage(maskCanvas, 0, 0);
                    patchCtx.globalCompositeOperation = "source-over";
                }
            }
            ctx.drawImage(patchCanvas, rx0, ry0);

            const [result, patch, original] = await Promise.all([uploadImage(canvas.toDataURL("image/png")), uploadImage(patchCanvas.toDataURL("image/png")), (origImg.src.startsWith("blob:") && originalNode.metadata?.storageKey) || uploadImage(origImg.src).then((i) => i.storageKey)]);
            updateMetadata(node.id, { ...imageMetadata(result), inpaint: { ...state, layers: { originalKey: original, patchKey: patch.storageKey, width: sourceWidth, height: sourceHeight, x: rx0, y: ry0 } } });
        } catch (e) {
            setError(e instanceof Error ? e.message : "拼回失败");
        } finally {
            setIsLoading(false);
        }
    }
    async function handleExportPsd() {
        if (!psdLayers || isLoading || isExporting) return;
        setIsExporting(true);
        setError(null);
        try {
            const { exportInpaintStitchPsd } = await import("../../utils/inpaintStitchPsd");
            const [original, patch] = await Promise.all([resolveImageUrl(psdLayers.originalKey), resolveImageUrl(psdLayers.patchKey)]);
            const blob = await exportInpaintStitchPsd({ ...psdLayers, original, patch });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = (node.title || "无缝拼回") + ".psd";
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        } catch (e) {
            setError(e instanceof Error ? e.message : "PSD 导出失败");
        } finally {
            setIsExporting(false);
        }
    }
    return (
        <div className={`w-full h-full flex flex-col rounded-2xl p-3 overflow-hidden min-h-0 ${isDark ? "bg-transparent" : "bg-white border border-zinc-200"}`}>
            <div className={`text-[10px] space-y-1 mb-3 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                <div className={cropNode ? "text-green-600" : "text-zinc-500"}>{cropNode ? tUi("✓ 裁剪局部重绘") : tUi("○ 连接裁剪局部重绘")}</div>
                <div className={originalNode ? "text-green-600" : "text-zinc-500"}>{originalNode ? tUi("✓ 图片输入-原图") : tUi("○ 连接图片输入-原图")}</div>
                <div className={inpaintedNode ? "text-green-600" : "text-zinc-500"}>{inpaintedNode ? tUi("✓ 重绘结果") : tUi("○ 连接重绘结果")}</div>
            </div>

            {error && (
                <div className="flex items-center gap-1.5 mb-2 text-red-500 text-[10px]">
                    <AlertCircle size={12} />
                    {error}
                </div>
            )}

            <div className="flex shrink-0 items-stretch gap-1.5">
                <button
                    onClick={handleStitch}
                    disabled={isLoading || isExporting || !hasAll || readOnly}
                    className={`min-w-0 flex-1 py-1.5 rounded text-xs font-medium flex items-center justify-center gap-1.5 ${
                        isDark ? "bg-zinc-700 hover:bg-zinc-600 text-zinc-100 disabled:opacity-50 disabled:cursor-not-allowed" : "bg-zinc-200 hover:bg-zinc-300 text-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed"
                    }`}
                >
                    {isLoading ? <Loader2 size={14} className="animate-spin" /> : <Merge size={14} />}
                    {tUi("拼回原图")}
                </button>
                {content && (
                    <button
                        type="button"
                        onClick={handleExportPsd}
                        disabled={isLoading || isExporting || !psdLayers}
                        title={psdLayers ? tUi("导出原图与重绘覆盖两个图层，保存到设置的下载目录") : tUi("请重新拼回一次，保存两个独立图层后导出 PSD")}
                        className={`shrink-0 px-2.5 py-1.5 rounded text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed ${
                            isDark ? "border border-zinc-600 bg-zinc-800 hover:bg-zinc-700 text-zinc-100" : "border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800"
                        }`}
                    >
                        {isExporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                        {tUi("导出 PSD")}
                    </button>
                )}
            </div>

            {content && (
                <div className="mt-2 flex-1 min-h-0 rounded overflow-hidden flex items-center justify-center bg-zinc-100 dark:bg-zinc-800/50">
                    {preview && <img src={preview} alt={tUi("拼回结果")} className="w-full h-full object-contain" draggable={false} />}
                </div>
            )}
        </div>
    );
}
