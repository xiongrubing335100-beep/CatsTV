import { createClientId } from "@/lib/client-id";
import { editPrompt, type ImageEdit } from "@/lib/canvas/image-edit";
import { localImageLoopGif, localLoopGif } from "@/services/api/local-creation";
import { ApiError } from "@/services/api/request";
import { getResourceBlob, resourceStorageKey, uploadResourceFile } from "@/services/api/resources";
import { arrangeLayers, type EditOutput } from "@/services/canvas-image-edit";
import { imageEditMask } from "@/services/image-edit-session";
import { findAtelierGeneration, readAtelierGeneration, submitAtelierGeneration, type AtelierGenerationRequest } from "./bridge";
import { restoreReference, visualReference } from "./visual-reference";
import { toolTaskId } from "./tool-jobs";

type Run = {
    source: Blob;
    edit: ImageEdit;
    progress: (status: string) => void;
    signal: AbortSignal;
    canvasId?: string;
    id?: string;
    resume?: boolean;
    maskDataUrl?: string;
};

async function selectedPixels({signal, canvasId, id, maskDataUrl, resume}: Run) {
    if (resume && canvasId && id) {
        const key = imageEditMask(canvasId,id);
        if (key) {
            const saved = await getResourceBlob(resourceStorageKey(key), {signal});
            if (saved) return saved;
        }
        throw Error("无法恢复原选区，已保留渠道结果，没有重新提交。");
    }
    const prefix = "data:image/png;base64,";
    if (!maskDataUrl?.startsWith(prefix)) throw Error("请重新涂抹需要修改的区域。");
    const blob = new Blob([Uint8Array.from(atob(maskDataUrl.slice(prefix.length)), char => char.charCodeAt(0))], {type:"image/png"});
    if (!blob.size || blob.size > 8 << 20) throw Error("选区为空或超过 8 MiB。");
    if (canvasId && id) {
        const saved = await uploadResourceFile(blob, "image", {fileName:"selection.png", idempotencyKey:id+"-mask"}, undefined,signal);
        imageEditMask(canvasId,id,saved.id);
    }
    return blob;
}

const tools = { animate:"motion-gif", edit:"motion-edit", mask:"mask-edit", expand:"outpaint", layers:"layers", redraw:"instruction-edit" };

export async function runVisualEdit(run: Run): Promise<EditOutput[]> {
    const { edit, progress, signal, canvasId, id = createClientId(), resume } = run;
    let source = edit.workspace?.source ?? run.source;
    const { action, route, engine } = edit;
    if (!route || action === "resize" || action === "cutout") throw Error("请重新选择处理方式。");
    const toolId = tools[action];
    const options = { projectId: canvasId, toolId, signal, report:progress };
    const selection = action === "mask" ? await selectedPixels(run) : undefined;
    const protectedEdit = action === "expand" || action === "mask";
    if (protectedEdit && canvasId && action === "mask") {
        // Recompose a recovered mask against the very same flattened artboard.
        if (!resume && edit.workspace?.source) {
            const saved = await uploadResourceFile(source, "image", {fileName:"artboard.png", idempotencyKey:id+"-artboard"}, undefined, signal);
            imageEditMask(canvasId, id, saved.id, "compositeId");
        } else if (resume) {
            const original = imageEditMask(canvasId, id, undefined, "compositeId");
            if (original) {
                const blob = await getResourceBlob(resourceStorageKey(original), {signal});
                if (!blob) throw Error("未能取回改图底稿，已保留原始结果。");
                source = blob;
            }
        }
    }
    const video = action === "animate" && route.motionKind !== "image";
    const mode = video ? "video" : "image";
    const recover = async () => {
        if (engine.startsWith("tool-local:")) return toolTaskId(toolId, "atelier:"+toolId+":"+id);
        const original = await findAtelierGeneration(toolId,id,options);
        if (!original || original.mode !== mode) throw Error("暂时查不到原任务，请检查任务记录。没有重新提交。");
        return original.id;
    };
    let job: string;
    if (resume) {
        progress("正在读取原任务…");
        job = await recover();
    } else {
        progress(protectedEdit ? "正在准备原图和保护区域…" : "正在准备原图…");
        const guide = protectedEdit ? await visualReference(source,edit,selection) : undefined;
        const file = guide?.image ?? source;
        const reference = { file, name: file.type === "image/jpeg" ? "source.jpg" : file.type === "image/webp" ? "source.webp" : "source.png",
            width: guide?.width || edit.width || undefined, height: guide?.height || edit.height || undefined };
        const request: AtelierGenerationRequest = {
            mode, toolId, model:engine, clientOperationId:id, images:[reference, ...(edit.workspace?.references ?? []).map((file,i)=>({
                file, name:"reference-"+(i+1)+(file.type === "image/jpeg" ? ".jpg" : file.type === "image/webp" ? ".webp" : ".png"),
            }))],
            prompt: guide?.prompt ?? (action === "redraw" ? edit.prompt : editPrompt(edit)),
            mask: guide?.mask ? {...reference, file:guide.mask, name:"mask.png"} : undefined,
            options: {
                count:1, aspectRatio:route.ratio, resolution:route.resolution, quality:route.quality, effort:route.effort,
                ...(video ? { videoOperation:"image_to_video", durationSeconds:route.duration, generateAudio:false } : {}),
                ...(action === "layers" ? { imageLayers:true } : {}),
            },
        };
        progress("正在提交至" + route.label + "…");
        signal.throwIfAborted();
        try {
            job = (await submitAtelierGeneration(request,options)).id;
        } catch (error) {
            if (signal.aborted || !(error instanceof ApiError && error.retryable)) throw error;
            progress("正在核对原任务回执…");
            job = await recover();
        }
    }
    progress(video ? "正在生成循环视频…" : action === "animate" ? "正在生成动作关键帧…" : action === "expand" ? "正在补全画面边缘…" : "等待渠道返回图片…");
    const result = await readAtelierGeneration(job,options);
    signal.throwIfAborted();
    if (result.task.mode !== mode) throw Error("结果类型与当前任务不一致。");
    if (video) {
        if (!result.video?.blob) throw Error("未取得生成的视频。");
        progress("正在检查动作与首尾衔接，合成 GIF…");
        return [{blob:await localLoopGif(result.video.blob,signal),label:"动点做图 GIF"}];
    }
    const parts = result.images.map(({blob,resourceId},index) => {
        if (!blob) throw Error("未取得渠道返回的图片。");
        return {blob,resourceId,label:result.imageLayers?.find(layer => layer.imageIndex === index)?.name ?? ""};
    });
    if (action === "layers") {
        progress("正在检查透明图层…");
        return arrangeLayers(parts,edit.limit,signal);
    }
    if (parts.length !== 1) throw Error("模型未返回单张编辑图，已停止写入画布。");
    if (action === "animate") {
        progress("正在检查动作、补帧并合成循环 GIF…");
        // The channel resource is a key pose. Always store the validated animation separately.
        const blob = await localImageLoopGif(source, parts[0].blob, signal);
        return [{ blob, label: "动点做图 GIF" }];
    }
    if (protectedEdit) {
        progress(action === "expand" ? "正在检查接缝，保留原图…" : "正在还原选区外的像素…");
        const blob = await restoreReference(source,parts[0].blob,edit,selection);
        return [{blob,label:action === "expand" ? "AI 扩图" : "局部重绘"}];
    }
    return [{...parts[0],label:action === "redraw" ? "指令改图" : "动点做图"}];
}
