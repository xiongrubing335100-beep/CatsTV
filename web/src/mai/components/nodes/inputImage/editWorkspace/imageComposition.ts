import type { CropSelection } from "../../CropSelectOverlay";
import type { EditImageLayerRecord } from "../inputImageEditImagePrimitives";

export type ImageComposite = {
    layers: EditImageLayerRecord[];
    opacity: number;
};

export function reorderLayers<T extends { id: string }>(layers: T[], from: string, to: string) {
    const a = layers.findIndex((x) => x.id === from),
        b = layers.findIndex((x) => x.id === to);
    if (a === b || a < 0 || b < 0) return layers;
    const next = layers.slice();
    next.splice(b, 0, ...next.splice(a, 1));
    return next;
}

export function readImage(url: string) {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = url;
    return image.decode().then(() => image);
}

function makeSurface(w: number, h: number) {
    if (w * h > 64000000 || Math.max(w, h) > 16384) throw Error("画幅超出本机处理范围，请先缩小图片");
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) throw Error("无法创建画板");
    return ctx;
}

export function selectionMask(width: number, height: number, box: CropSelection) {
    const ctx = makeSurface(width, height);
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, width, height);
    ctx.clearRect(box.x, box.y, box.width, box.height);
    return ctx.canvas.toDataURL("image/png");
}

export async function composite(
    image: HTMLImageElement,
    state: ImageComposite,
    frame: { width: number; height: number; x: number; y: number; zoom: number },
) {
    const ctx = makeSurface(frame.width, frame.height);
    ctx.translate(frame.width / 2 + frame.x, frame.height / 2 + frame.y);
    ctx.scale(frame.zoom, frame.zoom);
    const w = image.naturalWidth,
        h = image.naturalHeight;
    ctx.translate(-w / 2, -h / 2);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    ctx.globalAlpha = state.opacity / 100;
    ctx.drawImage(image, 0, 0);
    for (const layer of state.layers) {
        if (!layer.opacity || layer.visible === false) continue;
        const pixels = await readImage(layer.content);
        ctx.globalAlpha = layer.opacity / 100;
        const { x, y, width, height } = layer.bounds;
        const k = Math.min(width / pixels.naturalWidth, height / pixels.naturalHeight);
        const dw = pixels.naturalWidth * k,
            dh = pixels.naturalHeight * k;
        ctx.drawImage(pixels, x + (width - dw) / 2, y + (height - dh) / 2, dw, dh);
    }
    return new Promise<Blob>((resolve, reject) =>
        ctx.canvas.toBlob((blob) => (blob?.size ? resolve(blob) : reject(Error("图层合并失败"))), "image/png"),
    );
}
