/** object-fit: cover 时在节点本地坐标系中的可见图片区域 */
export function getCoverDisplayRectLocal(
    nodeWidth: number,
    nodeHeight: number,
    iw: number,
    ih: number,
): { left: number; top: number; width: number; height: number } {
    if (!iw || !ih || !nodeWidth || !nodeHeight) {
        return { left: 0, top: 0, width: nodeWidth, height: nodeHeight };
    }
    const ar = iw / ih;
    let dw: number;
    let dh: number;
    if (nodeWidth / nodeHeight > ar) {
        dh = nodeHeight;
        dw = nodeHeight * ar;
    } else {
        dw = nodeWidth;
        dh = nodeWidth / ar;
    }
    return {
        left: (nodeWidth - dw) / 2,
        top: (nodeHeight - dh) / 2,
        width: dw,
        height: dh,
    };
}

export type ImageBoundsRect = { x: number; y: number; width: number; height: number };

/** 在 bounds 内按 contain 放置图片，保持宽高比（改图图层与底图比例不一致时使用） */
export function getImageContainRectInBounds(
    bounds: ImageBoundsRect,
    imgW: number,
    imgH: number,
): ImageBoundsRect {
    if (!imgW || !imgH || bounds.width <= 0 || bounds.height <= 0) return bounds;
    const scale = Math.min(bounds.width / imgW, bounds.height / imgH);
    const w = imgW * scale;
    const h = imgH * scale;
    return {
        x: bounds.x + (bounds.width - w) / 2,
        y: bounds.y + (bounds.height - h) / 2,
        width: w,
        height: h,
    };
}

/** 将原图像素矩形映射为节点内 cover 显示区域的 CSS 定位（百分比基于节点容器） */
export function imageBoundsToCoverOverlayStyle(
    bounds: ImageBoundsRect,
    nodeWidth: number,
    nodeHeight: number,
    naturalWidth: number,
    naturalHeight: number,
): { left: string; top: string; width: string; height: string } {
    const disp = getCoverDisplayRectLocal(nodeWidth, nodeHeight, naturalWidth, naturalHeight);
    const left = disp.left + (bounds.x / naturalWidth) * disp.width;
    const top = disp.top + (bounds.y / naturalHeight) * disp.height;
    const width = (bounds.width / naturalWidth) * disp.width;
    const height = (bounds.height / naturalHeight) * disp.height;
    return {
        left: `${(left / nodeWidth) * 100}%`,
        top: `${(top / nodeHeight) * 100}%`,
        width: `${(width / nodeWidth) * 100}%`,
        height: `${(height / nodeHeight) * 100}%`,
    };
}

/** 改图图层 overlay：按图层像素尺寸 contain 进 bounds，避免 cover 裁切或与橡皮导出不一致 */
export function editImageLayerToOverlayStyle(
    bounds: ImageBoundsRect,
    layerPixelW: number,
    layerPixelH: number,
    nodeWidth: number,
    nodeHeight: number,
    naturalWidth: number,
    naturalHeight: number,
): { left: string; top: string; width: string; height: string } {
    const fit =
        layerPixelW > 0 && layerPixelH > 0
            ? getImageContainRectInBounds(bounds, layerPixelW, layerPixelH)
            : bounds;
    return imageBoundsToCoverOverlayStyle(fit, nodeWidth, nodeHeight, naturalWidth, naturalHeight);
}

/** 原图坐标系中的 fit 区域 → 节点内像素矩形（橡皮擦定位用） */
export function imageFitRectToNodeDisplayRect(
    fitRect: ImageBoundsRect,
    nodeWidth: number,
    nodeHeight: number,
    naturalWidth: number,
    naturalHeight: number,
): { left: number; top: number; width: number; height: number } {
    const disp = getCoverDisplayRectLocal(nodeWidth, nodeHeight, naturalWidth, naturalHeight);
    return {
        left: disp.left + (fitRect.x / naturalWidth) * disp.width,
        top: disp.top + (fitRect.y / naturalHeight) * disp.height,
        width: (fitRect.width / naturalWidth) * disp.width,
        height: (fitRect.height / naturalHeight) * disp.height,
    };
}

/** 节点本地坐标 → 原图像素（object-fit: cover） */
export function localNodePointToNatural(
    localX: number,
    localY: number,
    nodeWidth: number,
    nodeHeight: number,
    naturalWidth: number,
    naturalHeight: number,
): { x: number; y: number } {
    const disp = getCoverDisplayRectLocal(nodeWidth, nodeHeight, naturalWidth, naturalHeight);
    if (!disp.width || !disp.height || !naturalWidth || !naturalHeight) {
        return { x: 0, y: 0 };
    }
    return {
        x: ((localX - disp.left) / disp.width) * naturalWidth,
        y: ((localY - disp.top) / disp.height) * naturalHeight,
    };
}

/** 原图像素 → 节点本地坐标 */
export function naturalPointToLocalNode(
    naturalX: number,
    naturalY: number,
    nodeWidth: number,
    nodeHeight: number,
    naturalWidth: number,
    naturalHeight: number,
): { x: number; y: number } {
    const disp = getCoverDisplayRectLocal(nodeWidth, nodeHeight, naturalWidth, naturalHeight);
    if (!disp.width || !disp.height || !naturalWidth || !naturalHeight) {
        return { x: 0, y: 0 };
    }
    return {
        x: disp.left + (naturalX / naturalWidth) * disp.width,
        y: disp.top + (naturalY / naturalHeight) * disp.height,
    };
}

/** 鼠标 client 坐标 + 容器 rect → 原图像素 */
export function pointerEventToNaturalInCover(
    e: { clientX: number; clientY: number },
    containerRect: DOMRect,
    nodeWidth: number,
    nodeHeight: number,
    naturalWidth: number,
    naturalHeight: number,
): { x: number; y: number } {
    const localX = e.clientX - containerRect.left;
    const localY = e.clientY - containerRect.top;
    return localNodePointToNatural(localX, localY, nodeWidth, nodeHeight, naturalWidth, naturalHeight);
}

/** 拖动改图图层时限制 bounds，至少 minInside 像素留在可见区域内 */
export function clampEditImageLayerBounds(
    bounds: ImageBoundsRect,
    naturalWidth: number,
    naturalHeight: number,
    minInside = 24,
): ImageBoundsRect {
    const w = Math.max(1, bounds.width);
    const h = Math.max(1, bounds.height);
    const minX = minInside - w;
    const maxX = naturalWidth - minInside;
    const minY = minInside - h;
    const maxY = naturalHeight - minInside;
    return {
        x: Math.min(maxX, Math.max(minX, bounds.x)),
        y: Math.min(maxY, Math.max(minY, bounds.y)),
        width: w,
        height: h,
    };
}
