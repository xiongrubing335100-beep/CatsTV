import { nanoid } from "nanoid";
import { mediaConversionSourceFingerprint } from "@/lib/canvas/media-conversion-fingerprint";
import { type ImageEdit } from "@/lib/canvas/image-edit";
import { scopedStorageKey } from "@/lib/user-scope";
import type { CanvasNodeData } from "@/types/canvas";
import { ApiError } from "./api/request";

// Only store a tab-local pointer. The job and media stay with the local backend.
// Reloading may read an existing job, never submit its prompt again.
type Pointer = Pick<ImageEdit, "limit" | "action" | "engine" | "route" | "width" | "height" | "left" | "top"> & { id: string; nodeId: string; source: string; maskId?: string; compositeId?: string };
const keyFor = (canvasId: string) => scopedStorageKey("image-edit:" + canvasId);
const active = new Set<string>();
function read(canvasId: string): Pointer[] {
    try {
        const data = JSON.parse(sessionStorage.getItem(keyFor(canvasId)) || "[]");
        return Array.isArray(data) ? data.filter((item) => item && typeof item.id === "string" && typeof item.nodeId === "string") : [];
    } catch {
        return [];
    }
}
export function imageEditMask(canvasId: string, id: string, maskId?: string, key: "maskId" | "compositeId" = "maskId") {
    const pending = read(canvasId);
    const pointer = pending.find(item => item.id === id);
    if (pointer && maskId) {
        pointer[key] = maskId;
        sessionStorage.setItem(keyFor(canvasId), JSON.stringify(pending));
    }
    return pointer?.[key];
}

function forget(canvasId: string, id: string) {
    const others = read(canvasId).filter((item) => item.id !== id);
    if (others.length) sessionStorage.setItem(keyFor(canvasId), JSON.stringify(others));
    else sessionStorage.removeItem(keyFor(canvasId));
}

export function interruptedEdits(canvasId: string, nodes: CanvasNodeData[]) {
    return read(canvasId).flatMap((item) => {
        if (active.has(item.id)) return [];
        const node = nodes.find((n) => n.id === item.nodeId);
        if (!node) return [];
        if (mediaConversionSourceFingerprint(node) !== item.source || nodes.some((n) => n.metadata?.imageEditJobId === item.id)) {
            forget(canvasId, item.id);
            return [];
        }
        const edit: ImageEdit = { engine: item.engine, action: item.action, limit: item.limit, route: item.route, width: item.width ?? 0, height: item.height ?? 0, left: item.left ?? 0, top: item.top ?? 0, resolution: 0, marks: [], prompt: "" };
        return [{ node, edit, id: item.id }];
    });
}

export async function trackImageEdit<T>(canvasId: string, node: CanvasNodeData, edit: ImageEdit, signal: AbortSignal, execute: (id?: string) => Promise<T>, resumeId?: string) {
    if (!edit.route && !resumeId) return execute();
    const id = resumeId || nanoid();
    const pending = read(canvasId);
    if (active.has(id) || pending.some((item) => item.nodeId === node.id && item.id !== id)) throw Error("原图已有任务，完成后将自动回填。");
    if (!resumeId) {
        const { action, engine, limit, route, width, height, left, top } = edit;
        pending.push({ id, nodeId: node.id, source: mediaConversionSourceFingerprint(node), action, engine, limit, route, width, height, left, top });
        sessionStorage.setItem(keyFor(canvasId), JSON.stringify(pending));
    }
    active.add(id);
    try {
        const result = await execute(id);
        forget(canvasId, id);
        return result;
    } catch (error) {
        if (!signal.aborted && !(error instanceof ApiError && error.retryable)) forget(canvasId, id);
        throw error;
    } finally {
        active.delete(id);
    }
}
