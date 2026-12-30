import type { CropExportMeta } from "./cropAspectRatioRecommend";
import type { CanvasNodeData } from "@/types/canvas";
export type InpaintState =
    | {
          kind: "crop";
          cropX: number;
          cropY: number;
          cropWidth: number;
          cropHeight: number;
          contextPixels: number;
          cropTargetRatio?: string;
          sourceWidth: number;
          sourceHeight: number;
          stitcher?: CropExportMeta;
          sourceKey?: string;
          generatorId?: string;
      }
    | {
          kind: "stitch";
          generatorId: string;
          stitcher: CropExportMeta;
          sourceKey: string;
          layers?: { width: number; height: number; x: number; y: number; originalKey: string; patchKey: string };
      };
export type ApplyInpaint = (node: CanvasNodeData, source: CanvasNodeData, url: string, meta: CropExportMeta, exportOnly: boolean) => Promise<void>;

/** 重绘图始终对应实际导出的完整裁剪块，模型改变尺寸时也不能二次裁掉内容。 */
export function resolveInpaintPlacement(
    inpW: number,
    inpH: number,
    stitcher: CropExportMeta,
): {
    destX: number;
    destY: number;
    destW: number;
    destH: number;
    srcX: number;
    srcY: number;
    srcW: number;
    srcH: number;
    mode: "full-patch";
} {
    return {
        destX: stitcher.x0,
        destY: stitcher.y0,
        destW: stitcher.outWidth,
        destH: stitcher.outHeight,
        srcX: 0,
        srcY: 0,
        srcW: inpW,
        srcH: inpH,
        mode: "full-patch",
    };
}

/** 只在选区外的上下文内羽化，贴到原图边界的一侧保持完整覆盖。 */
export function resolveInpaintFeatherEdges(stitcher: CropExportMeta, featherPx: number) {
    const { x0, y0, outWidth, outHeight, sourceWidth, sourceHeight, cropX = x0, cropY = y0, cropWidth = outWidth, cropHeight = outHeight } = stitcher;
    return {
        left: x0 > 0 ? Math.min(featherPx, Math.max(0, cropX - x0)) : 0,
        top: y0 > 0 ? Math.min(featherPx, Math.max(0, cropY - y0)) : 0,
        right: x0 + outWidth < sourceWidth ? Math.min(featherPx, Math.max(0, x0 + outWidth - cropX - cropWidth)) : 0,
        bottom: y0 + outHeight < sourceHeight ? Math.min(featherPx, Math.max(0, y0 + outHeight - cropY - cropHeight)) : 0,
    };
}
