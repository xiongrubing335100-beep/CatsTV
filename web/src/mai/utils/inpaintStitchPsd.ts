/** 压缩 PNG 快照随节点保存，不依赖之后可能改变的上游图片或选区。 */
export type InpaintStitchPsdLayers = {
    width: number;
    height: number;
    original: string;
    patch: string;
    x: number;
    y: number;
};

export async function exportInpaintStitchPsd(layers: InpaintStitchPsdLayers): Promise<Blob> {
    const images: ImageBitmap[] = [];
    try {
        for (const url of [layers.original, layers.patch]) {
            images.push(await createImageBitmap(await (await fetch(url)).blob()));
        }
        const canvas = document.createElement("canvas");
        const { width, height } = layers;
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("无法创建 PSD 画布");
        ctx.drawImage(images[0], 0, 0, width, height);
        const original = ctx.getImageData(0, 0, width, height);
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(images[1], layers.x, layers.y);
        const patch = ctx.getImageData(0, 0, width, height);
        ctx.putImageData(original, 0, 0);
        ctx.drawImage(images[1], layers.x, layers.y);
        const { writePsd } = await import("ag-psd");
        const buffer = writePsd({
            width,
            height,
            canvas,
            children: [
                { name: "原图", imageData: original },
                { name: "重绘覆盖", imageData: patch },
            ],
        });
        return new Blob([buffer], { type: "image/vnd.adobe.photoshop" });
    } finally {
        images.forEach((image) => image.close());
    }
}
