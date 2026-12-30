import { test, expect } from "bun:test";
import { buildCropExportMeta } from "../src/mai/utils/cropAspectRatioRecommend";
import { resolveInpaintPlacement, resolveInpaintFeatherEdges } from "../src/mai/utils/inpaint";
import { layoutShots } from "../src/mai/video/shotOutputs";

import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";

test("非等比生成的裁片完整映射回原位，羽化不侵入选区或图像边缘", () => {
    for (const [x, y] of [
        [0, 0],
        [81, 187],
        [147, 362],
    ]) {
        const m = buildCropExportMeta({ x, y, w: 128, h: 128, contextPixels: 32, sourceWidth: 275, sourceHeight: 490, targetRatio: "1:1" });
        const placement = resolveInpaintPlacement(1024, 768, m);
        expect(placement).toMatchObject({ srcX: 0, srcY: 0, srcW: 1024, srcH: 768, destX: m.x0, destY: m.y0, destW: m.outWidth, destH: m.outHeight });
        const fade = resolveInpaintFeatherEdges(m, 500);
        expect(m.x0 + fade.left).toBeLessThanOrEqual(x);
        expect(m.y0 + fade.top).toBeLessThanOrEqual(y);
        expect(m.x0 + m.outWidth - fade.right).toBeGreaterThanOrEqual(x + 128);
        expect(m.y0 + m.outHeight - fade.bottom).toBeGreaterThanOrEqual(y + 128);
    }
});

test("新分镜组和已有手排节点不相交，保留原节点与组内相对位置", () => {
    const card = (id: string, x: number): CanvasNodeData => ({ id, type: CanvasNodeType.Image, title: id, position: { x, y: 0 }, width: 320, height: 180 });
    const existing = [card("source", 0), card("manual", 450)];
    const before = structuredClone(existing);
    const items = [card("a", 0), card("b", 0)];
    const arranged = layoutShots(
        items,
        items.map((n) => ({ name: n.id, group: "棚下", kind: "image", file: new File(["test"], "test.jpg") })),
        existing[0],
        existing,
    );
    const [frame, a, b] = arranged;
    expect(existing).toEqual(before);
    expect(a.parentId).toBe(frame.id);
    expect(b.position.x - a.position.x).toBe(352);
    for (const n of existing) expect(frame.position.y >= n.height || frame.position.x >= n.position.x + n.width).toBe(true);
});

import {shotCardSize} from "../src/mai/video/shotCardSize";
test("分镜和运镜卡按素材比例排列，横竖版短边保持一致",()=>{
    expect(shotCardSize(360,640)).toEqual({width:250,height:444});
    expect(shotCardSize(1280,720)).toEqual({width:444,height:250});
    expect(shotCardSize(500,500)).toEqual({width:250,height:250});
    expect(()=>shotCardSize(0,0)).toThrow();
});
