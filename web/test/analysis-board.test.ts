import { expect, it } from "bun:test";
import { createAnalysisBoard } from "../src/mai/video/analysisBoard";
import type { ShotBreakdownResult } from "../src/mai/utils/shotBreakdown";
import type { CanvasNodeData } from "../src/types/canvas";
import { boardOverrides } from "../src/lib/canvas/canvas-storyboard-cost";

it("converts a short portrait shot without treating reference assets as generated output", () => {
    const source = { id: "v", width: 180, height: 320, metadata: { storageKey: "movie" } } as CanvasNodeData;
    const result = { meta: { createdAt: "test" }, storyboard: [{ shotNo: 2, shotTime: { startSec: 1, endSec: 1.3 }, promptZh: "风景", content: "湖" }], cameraMoves: [{ shotNo: 2, cameraMove: "跟拍" }] } as ShotBreakdownResult;
    const children = [
        { id: "img", type: "image", title: "S02", metadata: { videoFrameSourceNodeId: "v" } },
        { id: "clip", type: "video", title: "M02" },
    ] as CanvasNodeData[];
    const board = createAnalysisBoard(source, result, children);
    const row = board.metadata!.storyboard!.rows[0];
    expect(row).toMatchObject({ durationSeconds: 1, sourceStartSec: 1, sourceEndSec: 1.3, sourceClipId: "clip", boardSettings: { ratio: "9:16" } });
    expect(row.assetBindings[0].nodeId).toBe("img");
    expect(row.imageNodeId).toBeUndefined();
    expect(row.videoNodeId).toBeUndefined();
    expect(row.videoMotionPrompt).toContain("跟拍");
    row.boardSettings = { imageModel: "A", videoModel: "B", ratio: "9:16", imageCount: 2, resolution: "720p" };
    expect(boardOverrides(row, "image")).toEqual({ model: "A", size: "9:16", count: 2 });
    expect(boardOverrides(row, "video")).toEqual({ model: "B", size: "9:16", vquality: "720p" });
});
