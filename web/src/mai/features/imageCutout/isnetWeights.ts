// Same pinned ISNet model and manifest used by atelier-tools-runtime/local_matting.py.
const base = "https://staticimgly.com/@imgly/background-removal-data/1.7.0/dist/";
const manifestDigest = "4e2a359d0436f1e55cb0e4e29a1c943f5d86d639ba4f4b5ea874a699b1f742d3";
const cacheName = "catstv-image-models-v1";

export type ModelChunk = { name: string; hash: string; offsets: [number, number] };
export function modelSize(chunks: ModelChunk[]) {
    let offset = 0;
    for (const {
        name,
        hash,
        offsets: [start, end],
    } of chunks) {
        if (
            !/^[0-9a-f]{64}$/.test(name) ||
            hash !== name ||
            !Number.isSafeInteger(end) ||
            start !== offset ||
            end <= start ||
            end - start > 4194304 ||
            end > 128 * 1024 * 1024
        )
            throw Error("ISNet 模型清单无效");
        offset = end;
    }
    if (!offset) throw Error("未找到 ISNet 模型");
    return offset;
}
const hexHash = async (bytes: ArrayBuffer) =>
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
const openCache = async () => globalThis.caches?.open(cacheName).catch(() => undefined);

export async function hasCachedCutoutModel() {
    const cache = await openCache();
    if (!cache) return false;
    const manifest = await cache.match(base + "resources.json");
    if (!manifest) return false;
    const chunks: ModelChunk[] = (await manifest.json())["/models/isnet_fp16"].chunks;
    const keys = new Set((await cache.keys()).map((item) => item.url));
    return chunks.length > 0 && chunks.every((chunk) => keys.has(base + chunk.name));
}

export async function loadIsnetWeights(onProgress: (percent: number) => void) {
    const cache = await openCache();
    async function load(name: string, digest: string) {
        const url = base + name;
        const cached = await cache?.match(url);
        if (cached) {
            const bytes = await cached.arrayBuffer();
            if ((await hexHash(bytes)) === digest) return bytes;
        }
        const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
        if (!response.ok) throw Error("ISNet 模型下载失败，请检查网络后重试");
        const bytes = await response.arrayBuffer();
        if ((await hexHash(bytes)) !== digest) throw Error("ISNet 模型文件校验失败，请重新下载");
        await cache?.put(url, new Response(bytes)).catch(() => undefined);
        return bytes;
    }
    const manifest = await load("resources.json", manifestDigest);
    const chunks: ModelChunk[] = JSON.parse(new TextDecoder().decode(manifest))["/models/isnet_fp16"].chunks;
    const model = new Uint8Array(modelSize(chunks));
    let cursor = 0,
        received = 0;
    async function loadNext() {
        while (cursor < chunks.length) {
            const {
                name,
                offsets: [start, end],
            } = chunks[cursor++];
            const bytes = await load(name, name);
            if (bytes.byteLength !== end - start) throw Error("ISNet 模型分片不完整");
            model.set(new Uint8Array(bytes), start);
            received += bytes.byteLength;
            onProgress(Math.round((received / model.byteLength) * 100));
        }
    }
    await Promise.all([loadNext(), loadNext(), loadNext()]);
    return model;
}
