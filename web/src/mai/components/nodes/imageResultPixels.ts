export function subjectBounds(data: Uint8ClampedArray, width: number, height: number) {
    let minX = width,
        minY = height,
        maxX = -1,
        maxY = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (data[(y * width + x) * 4 + 3] < 8) continue;
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x);
            maxY = Math.max(maxY, y);
        }
    }
    if (maxX < 0) throw Error("未检测到主体，请尝试其他抠图模型");
    return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export async function trimSubject(blob: Blob) {
    const image = await createImageBitmap(blob);
    try {
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(image, 0, 0);
        const box = subjectBounds(ctx.getImageData(0, 0, image.width, image.height).data, image.width, image.height);
        canvas.width = box.width;
        canvas.height = box.height;
        ctx.drawImage(image, -box.x, -box.y);
        return canvas.toDataURL();
    } finally {
        image.close();
    }
}

export function enlargePixels(image: HTMLImageElement, scale: number, pixel: boolean) {
    const width = image.naturalWidth * scale,
        height = image.naturalHeight * scale;
    if (width * height > 64000000 || Math.max(width, height) > 16384) throw Error("放大后尺寸过大，请降低倍率");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = !pixel;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, width, height);
    const url = canvas.toDataURL();
    if (url === "data:,") throw Error("放大后图片尺寸超出浏览器限制");
    return url;
}
