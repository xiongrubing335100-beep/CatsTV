import { useEffect, useRef, useState } from "react";
import { App } from "antd";
import { MediaAdjustPanelChrome } from "../../components/UI/mediaAdjust/MediaAdjustPanelChrome";
import { loadModelBytes } from "../faceRetouch/modelCache";
import { tUi } from "../../i18n/uiLanguage";
import { beginDepthJob, endDepthJob, estimateDepthFrame, isDepthSessionReady } from "./depthWorkerClient";

async function depthRgbaToPng(rgba: Uint8ClampedArray<ArrayBuffer>, srcW: number, srcH: number, depthW: number, depthH: number): Promise<Blob> {
    const src = document.createElement("canvas");
    src.width = depthW;
    src.height = depthH;
    const srcCtx = src.getContext("2d");
    if (!srcCtx) throw new Error("无法创建深度画布");
    srcCtx.putImageData(new ImageData(rgba, depthW, depthH), 0, 0);
    const out = document.createElement("canvas");
    out.width = srcW;
    out.height = srcH;
    const outCtx = out.getContext("2d");
    if (!outCtx) throw new Error("无法创建输出画布");
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = "high";
    outCtx.drawImage(src, 0, 0, srcW, srcH);
    const blob = await new Promise<Blob | null>((resolve) => {
        if (typeof out.toBlob === "function") {
            out.toBlob((next) => resolve(next), "image/png");
            return;
        }
        resolve(null);
    });
    if (!blob?.size) throw new Error("深度图导出失败");
    return blob;
}

async function runDepth(image: HTMLImageElement, signal: AbortSignal, report: (n: number, text: string) => void) {
    signal.throwIfAborted();
    report(4, "正在准备深度模型...");
    const model = isDepthSessionReady()
        ? undefined
        : {
              backend: "wasm",
              bytes: await loadModelBytes(
                  "model_quantized.onnx",
                  "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_quantized.onnx",
                  signal,
              ),
          };
    signal.throwIfAborted();
    report(28, "正在加载深度模型...");
    await beginDepthJob({ smooth: false, invert: false }, undefined, model);
    try {
        signal.throwIfAborted();
        report(40, "正在读取源图片...");
        const bitmap = await createImageBitmap(image);
        if (signal.aborted) bitmap.close();
        signal.throwIfAborted();
        report(62, "正在深度推理...");
        const depth = await estimateDepthFrame(bitmap);
        signal.throwIfAborted();
        report(82, "正在导出深度图...");
        return await depthRgbaToPng(depth.rgba, image.naturalWidth, image.naturalHeight, depth.width, depth.height);
    } finally {
        await endDepthJob();
    }
}

// The worker retains one warmed session. Finish a cancelled frame before starting the next.
let previous: Promise<void> = Promise.resolve();

export function ImageDepthProgressPanel({
    image,
    onSave,
    onClose,
}: {
    image: HTMLImageElement;
    onSave: (url: string) => Promise<void>;
    onClose: () => void;
}) {
    const { message } = App.useApp();
    const abortRef = useRef<AbortController | null>(null);
    const [progress, setProgress] = useState(2);
    const [progressText, setProgressText] = useState("正在准备...");
    const actions = useRef({ onSave, onClose });
    actions.current = { onSave, onClose };
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        abortRef.current = controller;
        const report = (value: number, text: string) => {
            if (signal.aborted) return;
            setProgress(value);
            setProgressText(text);
        };
        previous = previous.then(async () => {
            try {
                const blob = await runDepth(image, signal, report);
                signal.throwIfAborted();
                report(90, "正在保存深度图...");
                const url = URL.createObjectURL(blob);
                try {
                    await actions.current.onSave(url);
                } finally {
                    URL.revokeObjectURL(url);
                }
            } catch (e) {
                if (signal.aborted) return;
                message.error(e instanceof Error ? e.message : "深度提取失败");
                actions.current.onClose();
            }
        });
        return () => controller.abort();
    }, [image, message]);
    function cancel() {
        if (progress >= 90) return;
        abortRef.current?.abort();
        onClose();
    }
    return (
        <MediaAdjustPanelChrome
            title={tUi("深度提取")}
            testId="image-depth-panel"
            dataAttr="data-image-depth-panel"
            width={360}
            generatePlacement="footer"
            bodyClassName="px-4 pb-2"
            onClose={cancel}
            onGenerate={cancel}
            generateTitle="停止转换"
            footer={
                <div className="flex min-w-0 flex-1 items-center gap-2">
                    <div className="min-w-0 flex-1">
                        <div className="truncate text-[11px] text-white/45">{progressText || tUi("正在准备...")}</div>
                        <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
                            <div className="h-full rounded-full bg-white/80 transition-[width] duration-300" style={{ width: `${progress}%` }} />
                        </div>
                    </div>
                    <span className="tabular-nums text-[11px] text-white/55">{progress}%</span>
                </div>
            }
        >
            <div className="text-[11px] text-white/40">{tUi("正在把当前图片转为深度图")}</div>
        </MediaAdjustPanelChrome>
    );
}
