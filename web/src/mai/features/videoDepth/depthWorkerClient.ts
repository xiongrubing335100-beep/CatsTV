import { copyImageBitmapPixels, describeLocalInferenceFailure } from '../../utils/originCleanImage';

type DepthBeginResult = { backend: 'webgpu' | 'wasm' | string };
type DepthFrameResult = { rgba: Uint8ClampedArray<ArrayBuffer>; width: number; height: number };
type Pending = {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    onProgress?: (current: number, total: number) => void;
};

let worker: Worker | null = null;
let sessionReady = false;
const pendingRequests = new Map<string, Pending>();

export function isDepthSessionReady(): boolean {
    return sessionReady && !!worker;
}

function ensureWorker(): Worker {
    if (worker) return worker;
    worker = new Worker(new URL('./depth-video-engine.js', import.meta.url), { type: 'module' });
    worker.addEventListener('message', handleWorkerMessage);
    worker.addEventListener('error', handleWorkerFailure);
    worker.addEventListener('messageerror', handleWorkerFailure);
    return worker;
}

function handleWorkerMessage(e: MessageEvent) {
    const { type, id, current, total, rgba, width, height, backend, message } = e.data || {};
    const pending = pendingRequests.get(id);
    if (!pending) return;

    if (type === 'progress') {
        pending.onProgress?.(Number(current) || 0, Number(total) || 0);
        return;
    }
    if (type === 'frame_done') {
        pendingRequests.delete(id);
        pending.resolve({ rgba, width, height });
        return;
    }
    if (type === 'begin_done') {
        pendingRequests.delete(id);
        pending.resolve({ backend });
        return;
    }
    if (type === 'end_done') {
        pendingRequests.delete(id);
        pending.resolve(undefined);
        return;
    }
    if (type === 'error') {
        pendingRequests.delete(id);
        pending.reject(Error(message || '深度估计失败'));
    }
}

function handleWorkerFailure(e: Event) {
    const err = Error((e as ErrorEvent)?.message || '深度估计 Worker 异常退出');
    for (const item of pendingRequests.values()) item.reject(err);
    pendingRequests.clear();
    if (worker) {
        worker.removeEventListener('message', handleWorkerMessage);
        worker.removeEventListener('error', handleWorkerFailure);
        worker.removeEventListener('messageerror', handleWorkerFailure);
        worker.terminate();
        worker = null;
    }
    sessionReady = false;
}

function callDepthWorker(
    type: string,
    payload: Record<string, unknown> = {},
    onProgress?: (current: number, total: number) => void,
    transfer: Transferable[] = [],
): Promise<unknown> {
    return new Promise((resolve, reject) => {
        const id = crypto.randomUUID();
        pendingRequests.set(id, { resolve, reject, onProgress });
        ensureWorker().postMessage({ type, id, ...payload }, transfer);
    });
}

export async function beginDepthJob(
    options: { invert?: boolean; smooth?: boolean },
    onProgress?: (current: number, total: number) => void,
    model?: { bytes: Uint8Array; backend: string },
): Promise<DepthBeginResult> {
    const reuse = sessionReady && !!worker;
    const bytes = reuse ? undefined : model?.bytes;
    const transfer: Transferable[] = bytes?.buffer ? [bytes.buffer] : [];
    try {
        const result = (await callDepthWorker(
            'begin',
            {
                options,
                modelBytes: bytes,
                preferredBackend: model?.backend || 'wasm',
            },
            onProgress,
            transfer,
        )) as DepthBeginResult;
        sessionReady = true;
        return result;
    } catch (err) {
        sessionReady = false;
        throw err;
    }
}

export function estimateDepthPixels(image: ImageData): Promise<DepthFrameResult> {
    return callDepthWorker(
        'frame',
        { image: { data: image.data, width: image.width, height: image.height } },
        undefined,
        [image.data.buffer],
    ) as Promise<DepthFrameResult>;
}

export function estimateDepthFrame(bitmap: ImageBitmap): Promise<DepthFrameResult> {
    let image: ImageData;
    try {
        image = copyImageBitmapPixels(bitmap);
    } catch (error) {
        bitmap.close();
        throw new Error(describeLocalInferenceFailure(error, '源画面无法交给本地模型处理，请重试'));
    }
    bitmap.close();
    return estimateDepthPixels(image);
}

export function endDepthJob(): Promise<void> {
    return callDepthWorker('end') as Promise<void>;
}
