import { describe, expect, test } from "bun:test";
import {
    HANDLES,
    PLATFORM_PRESET_GROUPS,
    RATIO_PRESETS,
    applyPlatformOption,
    computeImageCropPlan,
    containBox,
    containNormalized,
    fitCropBoxToRatio,
    solveMove,
    solveResize,
} from "../src/mai/features/videoAspectCrop/cropGeometry";
import { getExpandPresetScales, expandPresetHasExpansion } from "../src/mai/components/modals/expand/expandGeometry";
import { subjectBounds } from "../src/mai/components/nodes/imageResultPixels";
import { reorderLayers } from "../src/mai/components/nodes/inputImage/editWorkspace/imageComposition";
import { getCutoutWorkerConfig, applyPreset, resetSettings, refineEdges } from "../src/mai/features/imageCutout/cutoutCore";
import { getPanoramaRenderResolution } from "../src/mai/utils/panorama/panoramaConstants";

describe("图片节点的画幅裁切", () => {
    const source = { width: 976, height: 1250 };
    const ratio = source.width / source.height;
    const initial = fitCropBoxToRatio(RATIO_PRESETS[0], ratio);
    test("手动拉宽或拉高节点后，选区按图片实际像素而非留白换算", () => {
        for (const [width, height] of [[700, 375], [244, 780]]) {
            const frame = containBox(width, height, source.width, source.height);
            expect(frame.left + frame.width / 2).toBeCloseTo(width / 2);
            expect(frame.top + frame.height / 2).toBeCloseTo(height / 2);
            expect(frame.width / frame.height).toBeCloseTo(ratio);
            const moved = solveMove(initial, 0, (frame.width * 50 / source.width) / frame.height);
            expect(computeImageCropPlan(moved, source, false)).toMatchObject({ cropY: 175, cropH: 1000 });
        }
    });
    test("原图按 80% 居中裁切，保留奇数宽度和原始像素", () => {
        expect(computeImageCropPlan(initial, source, false)).toEqual({
            cropX: 98,
            cropY: 125,
            cropW: 781,
            cropH: 1000,
            outW: 781,
            outH: 1000,
            stretch: false,
        });
        const wide = containNormalized(16 / 9, ratio);
        expect(computeImageCropPlan(wide, source, false)).toMatchObject({ cropW: 976, cropH: 549, stretch: false });
        const square = PLATFORM_PRESET_GROUPS.find((group) => group.name === "Instagram")!.options[0];
        expect(computeImageCropPlan(applyPlatformOption(square, source.width, source.height), source, false)).toMatchObject({
            cropW: 976,
            cropH: 976,
            outW: 976,
            outH: 976,
        });
    });
    test("镜像后移动的选区从原图相对边取像素", () => {
        const moved = solveMove(initial, 10, -5);
        const right = computeImageCropPlan(moved, source, false);
        const left = computeImageCropPlan(moved, source, true);
        expect(right.cropY).toBe(0);
        expect(right.cropW + right.cropX).toBe(source.width);
        expect(left).toEqual({ ...right, cropX: 0 });
    });
    test("从八个控制点拖出边界，导出仍只包含原图像素", () => {
        for (const handle of HANDLES) {
            const rect = solveResize(initial, handle, handle.includes("w") ? -2 : 2, handle.includes("n") ? -2 : 2, null, ratio);
            const plan = computeImageCropPlan(rect, source, false);
            expect(plan.cropX).toBeGreaterThanOrEqual(0);
            expect(plan.cropY).toBeGreaterThanOrEqual(0);
            expect(plan.cropW).toBeGreaterThanOrEqual(781);
            expect(plan.cropH).toBeGreaterThanOrEqual(1000);
            expect(plan.cropX + plan.outW).toBeLessThanOrEqual(source.width);
            expect(plan.cropY + plan.outH).toBeLessThanOrEqual(source.height);
        }
    });
});
test("扩图只拓展需要补足的一侧，避免在相同画幅下提交", () => {
    expect(getExpandPresetScales(900, 1200, "1:1")).toEqual({ scaleW: 1.33, scaleH: 1 });
    expect(getExpandPresetScales(900, 1200, "original", 2)).toEqual({ scaleW: 2, scaleH: 2 });
    expect(expandPresetHasExpansion(900, 1200, "3:4")).toBe(false);
});
test("去背按透明度裁掉外边界，极淡残影不扩大裁切区", () => {
    const data = new Uint8ClampedArray(5 * 6 * 4);
    expect(() => subjectBounds(data, 5, 6)).toThrow("未检测到主体");
    data[3] = 4;
    data[(1 * 5 + 1) * 4 + 3] = 255;
    data[(4 * 5 + 3) * 4 + 3] = 144;
    expect(subjectBounds(data, 5, 6)).toEqual({ x: 1, y: 1, width: 3, height: 4 });
});
test("智能抠图的边缘开关和透明度阈值作用于像素", () => {
    const settings = applyPreset(resetSettings(), "product");
    expect(getCutoutWorkerConfig({ ...settings, enabled: false }).edgeRefine).toBe(false);
    const data = new Uint8ClampedArray([30, 30, 30, 8, 90, 90, 90, 255]);
    refineEdges(data, 2, 1, { defringePasses: 0, erodeRadius: 0, alphaCutoff: 12 });
    expect([data[3], data[7]]).toEqual([0, 255]);
});
test("智能改图调整上下层不改变撤销记录", () => {
    const layers = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(reorderLayers(layers, "a", "c")).toEqual([layers[1], layers[2], layers[0]]);
    expect(layers.map((layer) => layer.id)).toEqual(["a", "b", "c"]);
    expect(reorderLayers(layers, "missing", "b")).toBe(layers);
});
test("360 全景按视窗比例导出，长边为 1536", () => {
    expect(getPanoramaRenderResolution("landscape43", 1, 1)).toEqual({ w: 1536, h: 1152 });
    expect(getPanoramaRenderResolution("custom", 9, 16)).toEqual({ w: 864, h: 1536 });
});
