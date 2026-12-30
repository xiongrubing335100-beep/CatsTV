import { placeNewResultGroup } from "@/lib/canvas/canvas-generation-layout";
import { withFFmpegLease } from "@/lib/canvas/canvas-ffmpeg-session";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { type ShotBreakdownResult, shotBreakdownResultToMarkdown } from "../utils/shotBreakdown";
import { planShotBreakdownCanvas, formatStoryboardCardName } from "../utils/shotBreakdownGroups";
import { extractFrameBlobFromVideo } from "./extractFrames";
import { readVideo, outputFile } from "./convertVideo";
import { planVideoEdit } from "./videoFilters";
import type { VideoResult } from "./videoActions";

export function textOutput(result: ShotBreakdownResult): VideoResult {
    return { kind: "text", file: new File([shotBreakdownResultToMarkdown(result)], "shots.md"), name: "逐帧拉片", breakdown: result };
}

export async function shotOutputs(data: ShotBreakdownResult, url: string, signal: AbortSignal, report: (text: string) => void) {
    const outputs: VideoResult[] = [textOutput(data)];
    const { clusters, cameraClips, music } = planShotBreakdownCanvas(data);
    for (const cluster of clusters)
        for (const shot of cluster.shots) {
            signal.throwIfAborted();
            report("提取分镜 " + shot.shotNo);
            const time = Math.min(Math.max(0, data.meta.durationSec - 0.04), shot.keyframeAtSec);
            const blob = await extractFrameBlobFromVideo(url, time);
            const move = data.cameraMoves.find((m) => m.shotNo === shot.shotNo);
            outputs.push({
                kind: "image", shotNo:shot.shotNo,
                name: formatStoryboardCardName(shot),
                group: cluster.name,
                file: new File([blob], "shot-" + shot.shotNo + ".jpg", { type: blob.type }),
                timeMs: Math.round(time * 1000),
                prompt: [shot.promptZh, move?.cameraMove, move?.subjectAction].filter(Boolean).join(" · "),
            });
        }
    if (cameraClips.length || music)
        await withFFmpegLease(
            async ({ ffmpeg, filePrefix }) => {
                const input = filePrefix + "source.mp4";
                try {
                    await ffmpeg.writeFile(input, await readVideo(url, signal));
                    const jobs = [
                        ...cameraClips.map((c) => ({ audio: false, start: c.startSec, end: c.endSec, name: c.name, prompt: c.cameraMove + " · " + c.subjectAction })),
                        ...(music ? [{ audio: true, start: 0, end: data.meta.durationSec, name: music.name, prompt: music.summary }] : []),
                    ];
                    for (const [i, j] of jobs.entries()) {
                        signal.throwIfAborted();
                        report("提取" + (j.audio ? "音轨" : "运镜 " + (i + 1) + "/" + cameraClips.length));
                        const range = { start: j.start, end: j.end };
                        const [plan] = planVideoEdit({ kind: j.audio ? "audio" : "trim", mode: "仅提取音频", ...range }, input, "", "");
                        const path = filePrefix + "clip" + i + "." + plan.extension;
                        try {
                            if ((await ffmpeg.exec(["-y", ...plan.args, path])) !== 0) throw Error("无法提取" + j.name);
                            const file = await outputFile(ffmpeg, path, j.audio ? "audio/mpeg" : "video/mp4");
                            outputs.push({ kind: j.audio ? "audio" : "video", range, file, shotNo:cameraClips[i]?.shotNo, prompt: j.prompt, name: j.name, group: j.audio ? undefined : "动态 · 运镜参考" });
                        } finally {
                            await ffmpeg.deleteFile(path).catch(() => {});
                        }
                    }
                } finally {
                    await ffmpeg.deleteFile(input).catch(() => {});
                }
            },
            { signal },
        );
    return outputs;
}

// Build frames only around this submission. The writer places this whole rectangle against the live canvas.
export function layoutShots(nodes: CanvasNodeData[], results: VideoResult[], source: CanvasNodeData, occupied: CanvasNodeData[]) {
    const x = source.position.x + source.width + 96;
    let y = source.position.y;
    const frames: CanvasNodeData[] = [];
    const parentById = new Map<string, string>();
    for (let i = 0; i < nodes.length;) {
        const group = results[i].group;
        let end = i + 1;
        if (!group) {
            nodes[i].position = { x, y };
            y += nodes[i].height + 128;
            i = end;
            continue;
        }
        while (end < nodes.length && results[end].group === group) end++;
        const items = nodes.slice(i, end);
        const columns = Math.min(items.every(n=>n.height>n.width) ? 5 : 4, items.length);
        const w = Math.max(...items.map((n) => n.width)) + 32,
            h = Math.max(...items.map((n) => n.height)) + 62;
        const width = columns * w + 16,
            height = Math.ceil(items.length / columns) * h + 64;
        const frame = createCanvasNode(CanvasNodeType.Frame, { x: x + width / 2, y: y + height / 2 }, { frame: { collapsed: false, expandedWidth: width, expandedHeight: height } }, { width, height });
        frame.title = group;
        frames.push(frame);
        items.forEach((n, k) => {
            n.position = { x: x + 24 + (k % columns) * w, y: y + 84 + Math.floor(k / columns) * h };
            parentById.set(n.id, frame.id);
        });
        y += height + 128;
        i = end;
    }
    // Existing frame members are intentionally excluded from auto-placement.
    // Assign the new memberships only after moving the group as one rectangle.
    const outputs = placeNewResultGroup(occupied, [...frames, ...nodes]);
    for (const item of outputs) if (parentById.has(item.id)) item.parentId = parentById.get(item.id);
    return outputs;
}
