import { analysisKey, createAnalysisBoard } from "@/mai/video/analysisBoard";
import { useCallback } from "react";
import {shotCardSize} from "@/mai/video/shotCardSize";
import { nanoid } from "nanoid";
import { NODE_DEFAULT_SIZE } from "@/constant/canvas";
import { placeNewResultGroup } from "@/lib/canvas/canvas-generation-layout";
import { imageMetadata, audioMetadata, videoMetadata } from "@/lib/canvas/canvas-generation-task-sync";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { fitNodeSize, VIDEO_NODE_MAX_SIZE } from "@/lib/canvas/canvas-node-size";
import { mediaResultMetadata } from "@/lib/canvas/canvas-node-semantics";
import { uploadImage } from "@/services/image-storage";
import { uploadMediaFile } from "@/services/file-storage";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { hasEditableVideo, videoSourceIdentity, type VideoSaveAndLocate, type VideoResult } from "@/mai/video/videoActions";
import type { UseCanvasVideoToolsOptions } from "./use-canvas-video-tools";

async function storeMedia(result: VideoResult) {
    if (result.kind === "text" || result.kind === "draft") throw new Error("非媒体结果");
    if (result.kind === "image") {
        const uploaded = await uploadImage(result.file);
        return { uploaded, metadata: imageMetadata(uploaded) };
    }
    const uploaded = result.ownedVideo ?? (await uploadMediaFile(result.file, result.kind));
    return { uploaded, metadata: result.kind === "audio" ? audioMetadata(uploaded) : videoMetadata(uploaded) };
}

async function storeResult(source: CanvasNodeData, result: VideoResult) {
    const { name, kind, timeMs, range, silent } = result;
    if (kind === "text" || kind === "draft") {
        const content = await result.file.text();
        const child = createCanvasNode(
            kind === "text" ? CanvasNodeType.Text : CanvasNodeType.Image,
            { x: 0, y: 0 },
            kind === "draft" ? { prompt: content, composerContent: content } : { content, status: "success", freeResize: true, manualSize: true },
            kind === "text" ? { width: 560, height: 340 } : undefined,
        );
        child.title = name;
        if (result.analysisPanel) {
            child.width = name === "逐帧拉片" ? 380 : 400;
            child.height = name === "逐帧拉片" ? 440 : 500;
            child.metadata = {...child.metadata, content:"", manualSize:true, analysisPanel:{action: result.analysisPanel, source:source.id, identity:videoSourceIdentity(source)!}};
        }
        if (result.breakdown) child.metadata = { ...child.metadata, shotAnalysis: { source: source.id, identity: videoSourceIdentity(source)!, result: result.breakdown } };
        return child;
    }
    const type = kind === "audio" ? CanvasNodeType.Audio : kind === "image" ? CanvasNodeType.Image : CanvasNodeType.Video;
    const { uploaded, metadata } = await storeMedia(result);
    const size = kind === "audio" ? NODE_DEFAULT_SIZE[type] : result.group ? shotCardSize(uploaded.width || source.width, uploaded.height || source.height) : fitNodeSize(uploaded.width || source.width, uploaded.height || source.height, VIDEO_NODE_MAX_SIZE.width, VIDEO_NODE_MAX_SIZE.height);
    const node = createCanvasNode(
        type,
        { x: 0, y: 0 },
        mediaResultMetadata("derived", {
            ...metadata,
            ...(result.group && kind !== "audio" && uploaded.width && uploaded.height ? {
                shotCard:true,manualSize:true, naturalWidth:uploaded.width,naturalHeight:uploaded.height,width:uploaded.width,height:uploaded.height
            }:{}),
            ...(result.prompt ? { prompt: result.prompt } : {}),
            status: "success",
            ...(silent ? { videoAudioSourceNodeId: source.id, videoHasAudio: false } : {}),
            ...(kind === "audio" ? { audioExtractSourceNodeId: source.id, audioExtractStartMs: Math.round((range?.start || 0) * 1000), audioExtractEndMs: range && Math.round(range.end * 1000) } : {}),
            ...(timeMs !== undefined ? { videoFrameSourceNodeId: source.id, videoFrameTimeMs: timeMs } : {}),
        }),
    );
    if (result.ownedVideo) node.id = result.resultId;
    node.title = result.group ? name : `${source.title || "视频"} · ${name}`;
    node.width = size.width;
    node.height = size.height;
    return node;
}

export function useVideoResultWriter({ projectId, projectIdRef, nodesRef, connectionsRef, pageUi, setNodes, setConnections, persistMediaNodes }: UseCanvasVideoToolsOptions) {
    return useCallback<VideoSaveAndLocate>(
        async (node, results, signal) => {
            const check = () => {
                signal.throwIfAborted();
                const source = nodesRef.current.find((item) => item.id === node.id);
                if (projectId !== projectIdRef.current || !hasEditableVideo(source) || videoSourceIdentity(source) !== videoSourceIdentity(node)) {
                    throw new Error("原视频已更换或画布已关闭，本次结果未写入画布");
                }
                return source;
            };
            if (!results.length || results.some((result) => !result.ownedVideo && !result.file.size)) throw new Error("没有可保存的视频处理结果");
            // Delay inserting the whole group until every asset is available. For frame
            // sets, bound concurrent uploads and use the live layout at commit time.
            const nodes: CanvasNodeData[] = [];
            const analysis = results[0].breakdown;
            if (results[0].createBoard && analysis) {
                const live = check();
                const key = analysisKey(live, analysis);
                const existing = nodesRef.current.find(n => n.metadata?.storyboard?.fromAnalysisId === key);
                if (existing) {
                    pageUi.getState().setSelectedNodeIds(new Set([existing.id]));
                    return [existing];
                }
                const ids = new Set(connectionsRef.current.filter(c => c.fromNodeId === live.id).map(c => c.toNodeId));
                nodes.push(createAnalysisBoard(live, analysis, nodesRef.current.filter(n => ids.has(n.id))));
            } else
            for (const result of results) {
                check();
                const child = await storeResult(node, result);
                if (analysis && result.shotNo != null) child.metadata = {...child.metadata, shotOrigin:{key:analysisKey(node, analysis), no:result.shotNo}};
                nodes.push(child);
            }
            const layout = results.some((r) => r.group) ? (await import("@/mai/video/shotOutputs")).layoutShots : undefined;
            const source = check();
            if (nodes.length === 1 && results[0].ownedVideo) {
                const existing = nodesRef.current.find((item) => item.id === nodes[0].id);
                if (existing) {
                    if (existing.metadata?.storageKey !== nodes[0].metadata?.storageKey) throw new Error("已有同名结果，请检查画布");
                    const links = connectionsRef.current.filter((link) => link.fromNodeId === source.id && link.toNodeId === existing.id);
                    const persisted = await persistMediaNodes([existing], links, {});
                    if (!persisted.get(existing.id)) throw new Error("超清或补帧结果尚未保存，请稍后查询");
                    return [existing];
                }
            }
            const columns = Math.min(3, Math.ceil(Math.sqrt(nodes.length)));
            const dx = Math.max(...nodes.map((n) => n.width)) + 32;
            const dy = Math.max(...nodes.map((n) => n.height)) + 56;
            nodes.forEach((n, i) => {
                n.position = { x: source.position.x + source.width + 96 + (i % columns) * dx, y: source.position.y + Math.floor(i / columns) * dy };
            });
            const outputs = layout ? layout(nodes, results, source, nodesRef.current) : placeNewResultGroup(nodesRef.current, nodes);
            const links = outputs.filter((n) => n.type !== CanvasNodeType.Frame).map((item) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: item.id }));
            nodesRef.current = [...nodesRef.current, ...outputs];
            connectionsRef.current = [...connectionsRef.current, ...links];
            setNodes(nodesRef.current);
            setConnections(connectionsRef.current);
            pageUi.getState().setSelectedNodeIds(new Set(outputs.map((item) => item.id)));
            pageUi.getState().setSelectedConnectionId(null);
            // Script nodes use normal document persistence and have no media-library asset.
            if (results[0].createBoard) return outputs;
            const saved = await persistMediaNodes(outputs, links, {});
            if (outputs.some((item) => !saved.get(item.id))) throw new Error("结果已添加到画布，但尚未确认保存，请检查保存状态");
            check();
            return outputs;
        },
        [projectId, projectIdRef, nodesRef, connectionsRef, pageUi, setNodes, setConnections, persistMediaNodes],
    );
}
