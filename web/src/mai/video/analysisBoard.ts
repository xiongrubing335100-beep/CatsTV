import { createCanvasNode, createStoryboardRow, cinematicStoryboardColumns } from "@/lib/canvas/canvas-project-domain";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import type { ShotBreakdownResult } from "../utils/shotBreakdown";
import { videoSourceIdentity } from "./videoActions";

export function analysisKey(source: CanvasNodeData, result: ShotBreakdownResult) {
    return JSON.stringify([source.id, videoSourceIdentity(source), result.meta.createdAt]);
}

export function createAnalysisBoard(source: CanvasNodeData, result: ShotBreakdownResult, children: CanvasNodeData[]) {
    if (!result.storyboard.length) throw new Error("请先分析分镜画面");
    const key = analysisKey(source, result);
    const width = source.metadata?.naturalWidth || source.width;
    const height = source.metadata?.naturalHeight || source.height;
    const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
    const divisor = gcd(Math.round(width), Math.round(height)) || 1;
    const ratio = Math.round(width) / divisor + ":" + Math.round(height) / divisor;
    const rows = result.storyboard.map((shot) => {
        const move = result.cameraMoves.find((item) => item.shotNo === shot.shotNo);
        const find = (prefix: string, type: CanvasNodeType) =>
            children.findLast(
                (n) =>
                    n.type === type &&
                    (n.metadata?.shotOrigin
                        ? n.metadata.shotOrigin.key === key && n.metadata.shotOrigin.no === shot.shotNo
                        : new RegExp("^" + prefix + "0*" + shot.shotNo + "(?![0-9])").test(n.title || "") && (type !== CanvasNodeType.Image || n.metadata?.videoFrameSourceNodeId === source.id)),
            );
        const frame = find("S", CanvasNodeType.Image);
        const clip = find("M", CanvasNodeType.Video);
        const { startSec, endSec } = shot.shotTime;
        return createStoryboardRow(shot.shotNo, {
            sourceStartSec: startSec,
            sourceEndSec: endSec,
            sourceClipId: clip?.id,
            durationSeconds: Math.min(60, Math.max(1, Math.round((endSec - startSec) * 1000) / 1000)),
            descriptionEn: shot.promptEn,
            plotDescription: shot.content,
            shotSize: shot.shotSize,
            camera: shot.camera,
            lightingAndAtmosphere: shot.lighting,
            performanceBlocking: move?.subjectAction || "",
            motion: move?.cameraMove || "",
            narrativeIntent: move?.intention || "",
            imageGenerationPrompt: shot.promptZh || shot.promptEn || shot.content,
            videoMotionPrompt: [shot.content, move?.cameraMove, move?.subjectAction, move?.moveSpeed].filter(Boolean).join("，"),
            assetBindings: frame ? [{ nodeId: frame.id, role: "style", priority: 0 }] : [],
            boardSettings: { ratio },
        });
    });
    const board = createCanvasNode(
        CanvasNodeType.Script,
        { x: 0, y: 0 },
        {
            manualSize: true,
            storyboard: { fromAnalysisId: key, rows, visibleColumns: cinematicStoryboardColumns(), referenceNodeIds: [] },
        },
        { width: 1200, height: 660 },
    );
    board.title = "分镜工作台";
    return board;
}
