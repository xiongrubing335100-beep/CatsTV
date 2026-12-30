import { useEffect, useRef, useState } from "react";
import type { EditImageLayerRecord } from "../inputImageEditImagePrimitives";
import { readImage, reorderLayers, type ImageComposite } from "./imageComposition";

export function useEditLayers(image: HTMLImageElement) {
    const [history, setHistory] = useState<{ past: ImageComposite[]; next: ImageComposite[]; state: ImageComposite }>({
        past: [],
        next: [],
        state: { layers: [], opacity: 100 },
    });
    const originals = useRef(new Map<string, string>());
    const urls = useRef(new Set<string>());
    const [selectedId, select] = useState("");
    const active = history.state.layers.find((layer) => layer.id === selectedId) ?? history.state.layers.at(-1);
    const gesture = useRef(false);
    const initialGesture = useRef(false);
    const commit = (edit: (state: ImageComposite) => ImageComposite) => {
        const skip = gesture.current && !initialGesture.current;
        initialGesture.current = false;
        setHistory((h) => ({ state: edit(h.state), past: skip ? h.past : [...h.past.slice(-23), h.state], next: [] }));
    };
    const update = (id: string, patch: Partial<EditImageLayerRecord>) =>
        commit((state) => ({ ...state, layers: state.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
    const undo = () => setHistory((h) => (h.past.length ? { past: h.past.slice(0, -1), state: h.past.at(-1)!, next: [h.state, ...h.next] } : h));
    const redo = () => setHistory((h) => (h.next.length ? { past: [...h.past, h.state], state: h.next[0], next: h.next.slice(1) } : h));
    const createUrl = (blob: Blob) => {
        const url = URL.createObjectURL(blob);
        urls.current.add(url);
        return url;
    };
    const add = async (content: string, name: string) => {
        const pixels = await readImage(content);
        const k = Math.min(image.naturalWidth / pixels.naturalWidth, image.naturalHeight / pixels.naturalHeight);
        const width = pixels.naturalWidth * k,
            height = pixels.naturalHeight * k;
        const layer = {
            id: crypto.randomUUID(),
            content,
            name,
            opacity: 100,
            resultWidth: pixels.naturalWidth,
            resultHeight: pixels.naturalHeight,
            bounds: { width, height, x: (image.naturalWidth - width) / 2, y: (image.naturalHeight - height) / 2 },
        };
        originals.current.set(layer.id, content);
        commit((state) => ({ ...state, layers: [...state.layers, layer] }));
        select(layer.id);
    };
    useEffect(
        () => () => {
            urls.current.forEach((url) => URL.revokeObjectURL(url));
            urls.current.clear();
        },
        [],
    );
    useEffect(() => {
        // The reset action still needs the original after the oldest undo record expires.
        const layers = [...history.past, ...history.next, history.state].flatMap((s) => s.layers);
        const ids = new Set(layers.map((l) => l.id));
        const keep = new Set(layers.map((l) => l.content));
        for (const [id, url] of originals.current) {
            if (ids.has(id)) keep.add(url);
            else originals.current.delete(id);
        }
        for (const url of urls.current)
            if (!keep.has(url)) {
                URL.revokeObjectURL(url);
                urls.current.delete(url);
            }
    }, [history]);
    const panel = {
        layers: history.state.layers,
        selectedId: active?.id,
        editLayersCanUndo: history.past.length > 0,
        editLayersCanRedo: history.next.length > 0,
        onSelect: select,
        onUndo: undo,
        onRedo: redo,
        onOpacity: (id: string, opacity: number) => update(id, { opacity }),
        onBaseOpacity: (opacity: number) => commit((state) => ({ ...state, opacity })),
        onReorder: (from: string, to: string) => commit((state) => ({ ...state, layers: reorderLayers(state.layers, from, to) })),
        beginOpacityGesture: () => {
            gesture.current = true;
            initialGesture.current = true;
        },
        endOpacityGesture: () => {
            gesture.current = false;
        },
    };
    const resetLayer = () => {
        const content = active && originals.current.get(active.id);
        if (content && active.content !== content) update(active.id, { content });
    };
    return { panel, state: history.state, active, update, add, createUrl, resetLayer };
}
