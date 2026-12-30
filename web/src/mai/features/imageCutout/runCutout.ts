import { editSource } from "@/services/canvas-image-edit";
import { runLocalImageTool } from "@/services/api/local-creation";
import type { CanvasNodeData } from "@/types/canvas";
import type { CutoutSettings } from "./cutoutCore";

export async function runCutout(
    node: CanvasNodeData,
    settings: CutoutSettings,
    signal: AbortSignal,
    device: "cpu" | "gpu",
    engine: "isnet" | "birefnet" | undefined,
    report: (percent: number, text: string) => void,
) {
    report(3, "正在读取源图片...");
    const source = await editSource(node, signal);
    let input = source;
    if (engine) {
        report(32, "正在本机推理...");
        const result = await runLocalImageTool(source, { action: "cutout", engine }, signal);
        input = result.images[0];
        if (!settings.enabled) return input;
    }
    signal.throwIfAborted();
    const image = await createImageBitmap(input);
    if (signal.aborted) image.close();
    signal.throwIfAborted();
    return new Promise<Blob>((resolve, reject) => {
        const worker = new Worker(new URL("./isnet.worker.ts", import.meta.url), { type: "module" });
        const dispose = () => {
            worker.terminate();
            signal.removeEventListener("abort", cancel);
        };
        const cancel = () => {
            dispose();
            reject(signal.reason);
        };
        signal.addEventListener("abort", cancel, { once: true });
        worker.onmessage = ({ data }) => {
            if (data.blob || data.error) {
                dispose();
                if (data.error) reject(Error(data.error));
                else resolve(data.blob);
            } else report(data.percent, data.text);
        };
        worker.onerror = (event) => {
            dispose();
            reject(Error(event.message || "本地抠图引擎加载失败"));
        };
        worker.postMessage({ image, device, masked: !!engine, settings }, [image]);
    });
}
