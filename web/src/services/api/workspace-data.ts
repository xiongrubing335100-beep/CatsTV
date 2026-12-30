import type { Asset } from "@/stores/use-asset-store";
import type { CanvasProject } from "@/stores/canvas/use-canvas-store";
import { ApiError, getTransportFailureKind, http, type HttpRequestConfig } from "@/services/api/request";

export type AssetFolder = {
    id: string;
    name: string;
    position: number;
    createdAt: string;
    updatedAt: string;
};

export type CanvasLibrarySummary = Pick<CanvasProject, "summaryCover" | "summaryPendingCreations" | "id" | "workspaceProjectId" | "projectId" | "folderId" | "title" | "canvasTitle" | "revision" | "createdAt" | "updatedAt"> & {
    nodeCount: number;
    previewNodes: CanvasProject["nodes"];
    localMediaKeys?: string[];
};

export function listAssetFolders(config?: HttpRequestConfig) {
    return http.get<{ folders: AssetFolder[] }>("/asset-folders", config);
}

export function createAssetFolder(name: string, config?: HttpRequestConfig) {
    return http.post<{ folder: AssetFolder }>("/asset-folders", { name }, config);
}

export function updateAssetFolder(id: string, name: string, config?: HttpRequestConfig) {
    return http.patch<{ folder: AssetFolder }>(`/asset-folders/${encodeURIComponent(id)}`, { name }, config);
}

export function deleteAssetFolder(id: string, config?: HttpRequestConfig) {
    return http.delete<{ id: string }>(`/asset-folders/${encodeURIComponent(id)}`, config);
}

export type CanvasLibraryFolderRecord = {
    id: string;
    name: string;
    coverResourceId?: string;
    createdAt: string;
    updatedAt: string;
};

export type CanvasDrawingRenderRecord = {
    resourceId?: string;
    pageId?: string;
    width?: number;
    height?: number;
    mimeType?: string;
    background?: "white";
    storageKey?: string;
};

export type CanvasDrawingRecord = {
    drawingId: string;
    engine: "excalidraw";
    revision: number;
    snapshot?: unknown;
    shapeCount: number;
    pageCount: number;
    previewResourceId?: string;
    render?: CanvasDrawingRenderRecord;
    createdAt: string;
    updatedAt: string;
};

export function listCanvasLibraryFolders(config?: HttpRequestConfig) {
    return http.get<{ folders: CanvasLibraryFolderRecord[] }>("/canvas-folders", config);
}

export function putCanvasLibraryFolder(id: string, folder: { id: string; name: string; coverResourceId?: string; createdAt?: string; updatedAt?: string }, config?: HttpRequestConfig) {
    return http.put<{ folder: CanvasLibraryFolderRecord }>(`/canvas-folders/${encodeURIComponent(id)}`, { folder }, config);
}

export function deleteCanvasLibraryFolder(id: string, config?: HttpRequestConfig) {
    return http.delete<{ id: string }>(`/canvas-folders/${encodeURIComponent(id)}`, config);
}

export function getCanvasDrawing(canvasId: string, drawingId: string, config?: HttpRequestConfig) {
    return http.get<{ drawing: CanvasDrawingRecord }>(`/canvas-projects/${encodeURIComponent(canvasId)}/drawings/${encodeURIComponent(drawingId)}`, config);
}

export function putCanvasDrawing(canvasId: string, drawingId: string, drawing: {
    drawingId: string;
    engine: "excalidraw";
    revision: number;
    snapshot: unknown;
    shapeCount: number;
    pageCount: number;
    previewResourceId?: string;
    render?: CanvasDrawingRenderRecord;
}, config?: HttpRequestConfig) {
    return http.put<{ drawing: CanvasDrawingRecord }>(`/canvas-projects/${encodeURIComponent(canvasId)}/drawings/${encodeURIComponent(drawingId)}`, { drawing }, config);
}

export function deleteCanvasDrawing(canvasId: string, drawingId: string, config?: HttpRequestConfig) {
    return http.delete<{ id: string }>(`/canvas-projects/${encodeURIComponent(canvasId)}/drawings/${encodeURIComponent(drawingId)}`, config);
}

export function moveAssetsToFolder(assetIds: string[], folderId = "", config?: HttpRequestConfig) {
    return http.patch<{ assetIds: string[]; folderId: string }>("/assets/folder", { assetIds, folderId }, config);
}

export function getWorkspaceAsset(id: string, signal?: AbortSignal, config?: HttpRequestConfig) {
    return http.get<{ asset: Asset }>(`/assets/${encodeURIComponent(id)}`, { signal, ...config });
}

export type WorkspaceAssetSummary = {
    id: string;
    folderId?: string;
    kind?: string;
    category?: string;
    status?: string;
    title: string;
    createdAt: string;
    updatedAt: string;
};

export function putWorkspaceAsset(id: string, asset: Asset, config?: HttpRequestConfig) {
    return http.put<{ asset: WorkspaceAssetSummary }>(`/assets/${encodeURIComponent(id)}`, { asset }, config);
}

export function deleteWorkspaceAssetRecord(id: string, config?: HttpRequestConfig) {
    return http.delete<{ id: string }>(`/assets/${encodeURIComponent(id)}`, config);
}

export type CanvasHistoryEntry = {
    id: string;
    canvasId: string;
    revision: number;
    title: string;
    nodeCount: number;
    connectionCount: number;
    payloadBytes: number;
    reason: "automatic" | "before_restore";
    createdAt: string;
    contentUpdatedAt: string;
};

// 大画布和版本记录可能在桌面端排队。仅重试一次无响应的读取，不重发恢复或保存。
async function readCanvasData<T>(url: string, subject: string, signal?: AbortSignal): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        signal?.throwIfAborted();
        try {
            const result = await http.get<T>(url, { timeout: attempt ? 20_000 : 12_000, signal });
            signal?.throwIfAborted();
            return result;
        } catch (error) {
            signal?.throwIfAborted();
            const kind = getTransportFailureKind(error);
            if (!kind) throw error;
            if (attempt === 0) {
                // Switching canvases can close a WebKit socket while its next
                // GET is being dispatched. Give the new connection a turn.
                if (kind === "network") await new Promise(resolve => setTimeout(resolve, 120));
                continue;
            }
            const message = kind === "timeout" ? `${subject}读取超时，请重新加载。` : `暂时无法连接本地服务，请稍后重新加载${subject}。`;
            throw new ApiError(message, { cause: error instanceof ApiError ? error.cause : error, retryable: true });
        }
    }
}

export function getCanvasProjectDocument(id: string, signal?: AbortSignal) {
    return readCanvasData<{ project: CanvasProject }>(`/canvas-projects/${encodeURIComponent(id)}`, "画布", signal);
}

export function listCanvasHistory(id: string, signal?: AbortSignal) {
    return readCanvasData<{ snapshots: CanvasHistoryEntry[]; currentRevision: number }>(`/canvas-projects/${encodeURIComponent(id)}/history`, "历史版本列表", signal);
}

export function getCanvasHistoryEntry(id: string, snapshotId: string, signal?: AbortSignal) {
    return readCanvasData<{ snapshot: CanvasHistoryEntry; project: CanvasProject }>(`/canvas-projects/${encodeURIComponent(id)}/history/${encodeURIComponent(snapshotId)}`, "历史版本", signal);
}

export type CanvasHistoryRestoreSummary = Pick<CanvasProject, "id" | "title" | "createdAt" | "updatedAt"> & {
    revision: number;
};

export function restoreCanvasHistory(id: string, snapshotId: string, revision: number, config?: HttpRequestConfig) {
    return http.post<{ project: CanvasHistoryRestoreSummary }>(
        `/canvas-projects/${encodeURIComponent(id)}/history/${encodeURIComponent(snapshotId)}/restore`,
        { revision },
        config,
    );
}
