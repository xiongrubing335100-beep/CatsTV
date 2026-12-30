import { Button, Modal } from "antd";
import { useEffect, useRef, useState, useContext } from "react";
import { CanvasNodeType, type BoardLayer, type CanvasNodeData } from "@/types/canvas";
import { imageMetadata } from "@/lib/canvas/canvas-generation-task-sync";
import { resolveImageUrl, uploadImage } from "@/services/image-storage";
import { useCanvasNodeActions } from "./canvas-node-action-context";
import { CanvasNodeGraphContext, useUpstreamNodes } from "./canvas-node-graph-context";

async function load(node: CanvasNodeData) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = await resolveImageUrl(node.metadata?.storageKey, node.metadata?.content);
    await img.decode();
    return img;
}
export default function ImageWorkspace({ node, readOnly }: { node: CanvasNodeData; readOnly?: boolean }) {
    const upstream = useUpstreamNodes(node.id);
    const { getNode } = useContext(CanvasNodeGraphContext);
    const sources = [
        ...new Map(
            upstream
                .flatMap((n) => {
                    const children = n.metadata?.batchChildIds?.map((id) => getNode?.(id)).filter((c): c is CanvasNodeData => !!c?.metadata?.content);
                    return children?.length ? children : [n];
                })
                .filter((n) => n.type === CanvasNodeType.Image && n.metadata?.content)
                .map((n) => [n.id, n]),
        ).values(),
    ];
    const [editing, setEditing] = useState(false);
    const [url, setUrl] = useState("");
    const m = node.metadata;
    useEffect(() => {
        let live = true;
        resolveImageUrl(m?.storageKey, m?.content)
            .then((u) => {
                if (live) setUrl(u);
            })
            .catch(() => {
                if (live) setUrl("");
            });
        return () => {
            live = false;
        };
    }, [m?.storageKey, m?.content]);
    const label = m?.imageWorkspace === "layers" ? "编辑图层" : "多图预览";
    return (
        <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
            {url ? <img className="size-full object-contain" draggable={false} src={url} /> : <span className="opacity-60">连接图片后{label}</span>}
            {!readOnly && (
                <button
                    className="absolute bottom-3 cursor-pointer rounded-full bg-black/75 px-4 py-2 text-sm text-white hover:bg-black"
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                        e.stopPropagation();
                        setEditing(true);
                    }}
                >
                    {label} · {sources.length}
                </button>
            )}
            {editing && <Editor node={node} inputs={sources} close={() => setEditing(false)} />}
        </div>
    );
}

function Editor({ node, inputs, close }: { node: CanvasNodeData; inputs: CanvasNodeData[]; close: () => void }) {
    const { updateMetadata } = useCanvasNodeActions();
    const board = node.metadata?.imageWorkspace === "layers";
    const [sources] = useState(inputs);
    const [layers, setLayers] = useState<BoardLayer[]>(() => {
        const saved = node.metadata?.boardLayers?.filter((l) => sources.some((n) => n.id === l.id)) ?? [];
        return [...saved, ...sources.filter((n) => !saved.some((l) => l.id === n.id)).map((n) => ({ id: n.id, x: 0, y: 0, scale: 1, opacity: 1, hidden: false, locked: false }))];
    });
    const [selected, select] = useState(layers.find((l) => l.id === node.metadata?.resultSelection)?.id ?? layers.at(-1)?.id);
    const [images, setImages] = useState(new Map<string, HTMLImageElement>());
    const [error, fail] = useState("");
    const [busy, setBusy] = useState(false);
    const canvas = useRef<HTMLCanvasElement>(null);
    const drag = useRef<{ x: number; y: number } | null>(null);
    const current = layers.find((l) => l.id === selected);
    const index = layers.findIndex((l) => l.id === selected);
    const patch = (p: Partial<BoardLayer>) => setLayers((old) => old.map((l) => (l.id === selected ? { ...l, ...p } : l)));
    useEffect(() => {
        let live = true;
        Promise.allSettled(sources.map(async (n) => [n.id, await load(n)] as const)).then((rows) => {
            if (live) {
                setImages(new Map(rows.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []))));
                if (rows.some((r) => r.status === "rejected")) fail("部分图片读取失败，请检查来源。");
            }
        });
        return () => {
            live = false;
        };
    }, [sources]);
    useEffect(() => {
        const c = canvas.current;
        const base = images.get(sources[0]?.id);
        if (!board || !c || !base) return;
        c.width = base.naturalWidth;
        c.height = base.naturalHeight;
        const ctx = c.getContext("2d")!;
        for (const layer of layers) {
            const img = images.get(layer.id);
            if (!img || layer.hidden) continue;
            const ratio = Math.min(c.width / img.width, c.height / img.height) * layer.scale;
            const w = img.width * ratio,
                h = img.height * ratio;
            ctx.globalAlpha = layer.opacity;
            ctx.drawImage(img, (c.width - w) / 2 + layer.x, (c.height - h) / 2 + layer.y, w, h);
        }
    }, [layers, images, board, sources]);
    async function save() {
        if (!updateMetadata || busy || !current) return;
        setBusy(true);
        try {
            const src = sources.find((n) => n.id === selected)!.metadata!;
            const output = board
                ? imageMetadata(await uploadImage(await new Promise<Blob>((resolve, reject) => canvas.current!.toBlob((b) => (b ? resolve(b) : reject()), "image/png"))))
                : { content: src.content, storageKey: src.storageKey, mimeType: src.mimeType, naturalWidth: src.naturalWidth, naturalHeight: src.naturalHeight, bytes: src.bytes, status: "success" as const };
            updateMetadata(node.id, { ...output, boardLayers: board ? layers : undefined, resultSelection: selected });
            close();
        } catch {
            fail("保存失败，已保留当前编辑，请重试。");
            setBusy(false);
        }
    }
    return (
        <div onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
            <Modal
                open
                centered
                width={960}
                title={board ? "图层画板" : "多图预览与结果集"}
                onCancel={() => !busy && close()}
                cancelText="取消"
                okText={board ? "保存合成图" : "设为输出"}
                onOk={save}
                confirmLoading={busy}
                okButtonProps={{ disabled: !current || !images.has(current.id) || (board && (images.size !== layers.length || layers.every((l) => l.hidden || !l.opacity))) }}
            >
                <div className="flex gap-5 py-4" style={{ height: "min(62vh,590px)", pointerEvents: busy ? "none" : "auto" }}>
                    <div className="flex min-w-0 flex-1 items-center justify-center rounded-xl bg-neutral-500/10">
                        {board ? (
                            <canvas
                                ref={canvas}
                                className="max-h-full max-w-full touch-none"
                                style={{ cursor: current?.locked ? "default" : "move" }}
                                onPointerDown={(e) => {
                                    if (!current || current.locked || current.hidden) return;
                                    const c = e.currentTarget;
                                    c.setPointerCapture(e.pointerId);
                                    drag.current = { x: (e.clientX * c.width) / c.clientWidth - current.x, y: (e.clientY * c.height) / c.clientHeight - current.y };
                                }}
                                onLostPointerCapture={() => (drag.current = null)}
                                onPointerMove={(e) => {
                                    if (!drag.current || !e.buttons) return;
                                    const c = e.currentTarget;
                                    patch({ x: Math.round((e.clientX * c.width) / c.clientWidth - drag.current.x), y: Math.round((e.clientY * c.height) / c.clientHeight - drag.current.y) });
                                }}
                            />
                        ) : (
                            selected && images.has(selected) && <img className="max-h-full max-w-full" src={images.get(selected)?.src} />
                        )}
                    </div>
                    <div className="w-64 overflow-y-auto">
                        {!layers.length && "请从图片节点连线到左侧输入端。"}
                        <div className={board ? "grid gap-2" : "grid grid-cols-2 gap-2"}>
                            {(board ? [...layers].reverse() : layers).map((l) => (
                                <button
                                    key={l.id}
                                    className="cursor-pointer overflow-hidden rounded-lg border p-2 text-left"
                                    style={{ borderColor: selected === l.id ? "currentColor" : "transparent", background: "rgba(128,128,128,.1)" }}
                                    onClick={() => select(l.id)}
                                >
                                    {images.has(l.id) && <img className={board ? "mr-2 inline size-9 object-contain" : "h-20 w-full object-contain"} src={images.get(l.id)?.src} />}
                                    {sources.find((n) => n.id === l.id)?.title}
                                    {l.hidden ? " · 隐藏" : ""}
                                    {l.locked ? " · 锁定" : ""}
                                    {!board && node.metadata?.resultSelection === l.id ? " · 当前输出" : ""}
                                </button>
                            ))}
                        </div>
                        {board && current && (
                            <div className="mt-5 grid gap-4">
                                <div className="flex gap-2">
                                    {[1, -1].map((d) => (
                                        <Button
                                            key={d}
                                            disabled={current.locked || !layers[index + d] || layers[index + d].locked}
                                            onClick={() => {
                                                const next = layers.slice();
                                                next.splice(index, 1);
                                                next.splice(index + d, 0, current);
                                                setLayers(next);
                                            }}
                                        >
                                            {d === 1 ? "上移" : "下移"}
                                        </Button>
                                    ))}
                                </div>
                                <div className="flex gap-4">
                                    <label>
                                        <input type="checkbox" checked={!current.hidden} disabled={current.locked} onChange={() => patch({ hidden: !current.hidden })} /> 显示
                                    </label>
                                    <label>
                                        <input type="checkbox" checked={current.locked} onChange={() => patch({ locked: !current.locked })} /> 锁定
                                    </label>
                                </div>
                                {(["scale", "opacity"] as const).map((k) => (
                                    <label key={k}>
                                        {k === "scale" ? "缩放" : "不透明度"} · {Math.round(current[k] * 100)}%
                                        <input
                                            className="w-full"
                                            type="range"
                                            disabled={current.locked}
                                            min={k === "scale" ? 5 : 0}
                                            max={k === "scale" ? 300 : 100}
                                            value={Math.round(current[k] * 100)}
                                            onChange={(e) => patch({ [k]: Number(e.target.value) / 100 })}
                                        />
                                    </label>
                                ))}
                                <Button disabled={current.locked} onClick={() => patch({ x: 0, y: 0, scale: 1, opacity: 1, hidden: false })}>
                                    重置位置与效果
                                </Button>
                                <span className="opacity-60">拖动画面移动所选层，按首张输入的尺寸合成。</span>
                            </div>
                        )}
                    </div>
                </div>
                {error && <span role="alert">{error}</span>}
            </Modal>
        </div>
    );
}
