import { useEffect, useState, useRef } from "react";
import { App } from "antd";
import { Loader2 } from "lucide-react";
import type { ImageToolProps } from "../../../ImageTools";
import type { CanvasNodeData } from "@/types/canvas";
import { resolveImageUrl } from "@/services/image-storage";
import { redrawRequest } from "@/lib/canvas/image-edit";
import { CropSelectOverlay, type CropSelection } from "../CropSelectOverlay";
import { ExpandFrameShell } from "../../modals/expand/ExpandFrame";
import { useImageFrame } from "../../modals/expand/useImageFrame";
import { InputImageEditBottomPanel } from "./InputImageEditBottomPanel";
import { useToolParams } from "./ImageToolControls";
import { EditImageLayersPanel } from "./layerPanel/EditImageLayersPanel";
import { EditImageLayerStack } from "./editWorkspace/EditImageLayerStack";
import { EditImageLayerMoveSurface, EditImageLayerEraserMask } from "./inputImageEditImagePrimitives";
import { useEditLayers } from "./editWorkspace/useEditLayers";
import { selectionMask, composite } from "./editWorkspace/imageComposition";

type Props = ImageToolProps & { image: HTMLImageElement; isDark: boolean; onSave: (url: string) => Promise<void> };
type Picker = ((n: CanvasNodeData) => void) | null;
export function EditImageCanvasWorkspace(props: Props) {
    const { image, isDark, close, node, onSave, run, sources } = props;
    const { message } = App.useApp();
    const [mode, setMode] = useState<"region" | "whole">("whole");
    const [box, setBox] = useState<CropSelection | null>(null);
    const [eraser, erase] = useState(false),
        [move, moving] = useState(false);
    const [width, brush] = useState(36),
        [opacity, alpha] = useState(100),
        [feather, soften] = useState(0);
    const [ready, markReady] = useState<string | null>(null);
    const [preview, movePreview] = useState<CropSelection | null>(null);
    const [panelOpen, openPanel] = useState(false);
    const [error, fail] = useState<string | null>(null),
        [busy, processing] = useState(false);
    const [progress, report] = useState("");
    const [zoom, zoomTo] = useState(1);
    const [picker, pick] = useState<Picker>(null);
    const file = useRef<HTMLInputElement>(null);
    const artboard = useRef<HTMLDivElement>(null);
    const frame = useImageFrame(props, 1, !!picker);
    const {
        baseWidth,
        baseHeight,
        canvasZoom,
        naturalScale,
        frameW,
        frameH,
        clampedSubjectOffset: offset,
        frameCenterX,
        frameCenterY,
        controlsTop,
        transform,
    } = frame;
    const output = { width: Math.round(frameW), height: Math.round(frameH), x: offset.x, y: offset.y, zoom };
    const layer = useEditLayers(image);
    const { active, panel, state } = layer;
    const params = useToolParams(mode === "region" ? "mask" : "redraw", output.width, output.height);
    const region = mode === "region" && !move && !eraser;
    const inFlight = useRef(false);
    const isCurrent = useRef(true);
    const drag = !busy && !region && !eraser && !move;
    const panelWidth = Math.min(860, Math.max(520, frameW * canvasZoom + 80));
    const layout = {
        nodeWidth: baseWidth * naturalScale,
        nodeHeight: baseHeight * naturalScale,
        naturalWidth: baseWidth,
        naturalHeight: baseHeight,
    };
    const [eraserKey, reset] = useState(0);
    const [savingStroke, setSavingStroke] = useState(false);
    const strokeVersion = useRef(0);
    const pendingStroke = useRef(false);
    const prepareSave = () => {
        const version = ++strokeVersion.current;
        const target = active;
        setSavingStroke(true);
        pendingStroke.current = true;
        const done = () => {
            if (!isCurrent.current || strokeVersion.current !== version) return false;
            setSavingStroke(false);
            pendingStroke.current = false;
            return true;
        };
        return {
            save: async (blob: Blob) => {
                if (done() && target) layer.update(target.id, { content: layer.createUrl(blob) });
            },
            fail: (error: unknown) => {
                if (done()) fail(error instanceof Error ? error.message : "保存图层失败");
            },
        };
    };
    useEffect(() => {
        isCurrent.current = true;
        return () => {
            isCurrent.current = false;
        };
    }, []);
    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                if (picker) pick(null);
                else if (eraser || move) {
                    erase(false);
                    moving(false);
                } else if (!busy) close();
            } else if (
                (e.metaKey || e.ctrlKey) &&
                e.key.toLowerCase() === "z" &&
                !(e.target as Element)?.closest?.("input,textarea,[contenteditable]")
            ) {
                e.preventDefault();
                e.stopPropagation();
                if (!pendingStroke.current) {
                    if (e.shiftKey) panel.onRedo();
                    else panel.onUndo();
                }
            }
        };
        document.addEventListener("keydown", key, true);
        return () => document.removeEventListener("keydown", key, true);
    }, [close, panel, picker, eraser, move, busy]);
    useEffect(() => {
        if (!picker) return;
        const capture = (e: MouseEvent) => {
            const id = (e.target as HTMLElement)?.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
            e.preventDefault();
            e.stopPropagation();
            if (e.type !== "click") return;
            const target = sources.find((n) => n.id === id);
            if (target) picker(target);
            else message.info("请选择有图片的节点");
            pick(null);
        };
        const events = ["pointerdown", "mousedown", "click"] as const;
        for (const type of events) document.addEventListener(type, capture, true);
        return () => {
            for (const type of events) document.removeEventListener(type, capture, true);
        };
    }, [picker, sources, message]);
    useEffect(() => {
        if (!active) {
            erase(false);
            moving(false);
        }
    }, [active]);
    const perform = async (task: () => Promise<void>) => {
        if (inFlight.current || pendingStroke.current) return;
        inFlight.current = true;
        processing(true);
        fail(null);
        report("");
        try {
            await task();
        } catch (e) {
            fail(e instanceof Error ? e.message : String(e));
        } finally {
            processing(false);
            inFlight.current = false;
        }
    };
    const merge = () =>
        perform(async () => {
            const blob = await composite(image, state, output);
            const url = URL.createObjectURL(blob);
            try {
                await onSave(url);
            } finally {
                URL.revokeObjectURL(url);
            }
        });
    const generate = (prompt: string, refs: Blob[]) =>
        perform(async () => {
            if (!prompt.trim()) throw Error("请输入改图要求");
            if (!params.route || !params.id) throw Error("请选择可用的改图模型");
            if (region && !box) throw Error("请在图片上拖出选区");
            const adjusted = state.layers.length || state.opacity !== 100 || zoom !== 1 || frame.hasExpansion;
            const source = adjusted ? await composite(image, state, output) : undefined;
            if (!isCurrent.current) return;
            const mask =
                region && box
                    ? selectionMask(output.width, output.height, {
                          x: output.width / 2 + offset.x + (box.x - baseWidth / 2) * zoom,
                          y: output.height / 2 + offset.y + (box.y - baseHeight / 2) * zoom,
                          width: box.width * zoom,
                          height: box.height * zoom,
                      })
                    : undefined;
            const request = redrawRequest(prompt.trim(), !!mask, params.id, params.route);
            request.workspace = { source, references: refs };
            const results = await run(node, request, report, undefined, mask);
            for (const result of results) {
                if (!isCurrent.current) return;
                const url = await resolveImageUrl(result.metadata?.storageKey, result.metadata?.content, { renderable: true, cacheMiss: true });
                await layer.add(url, result.title || "改图结果");
            }
            openPanel(true);
            setBox(null);
            setMode("whole");
        });
    return (
        <div
            data-edit-image-workspace="true"
            data-canvas-keyboard-scope
            data-mai-ui=""
            role="dialog"
            aria-modal="true"
            aria-label="智能改图"
            className={
                "fixed inset-0 z-[2400] flex flex-col items-center overflow-y-auto " + (picker ? "pointer-events-none opacity-0" : "bg-black/20")
            }
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
        >
            <div className="absolute inset-0 min-h-[486px]" ref={frame.stageRef}>
                <div
                    data-edit-image-workspace-shell="true"
                    aria-label="画布智能改图工作区"
                    className="absolute"
                    style={{ left: frameCenterX, top: frameCenterY, transform }}
                >
                    <ExpandFrameShell
                        width={frameW * naturalScale}
                        height={frameH * naturalScale}
                        showGrid={frame.isFrameInteracting}
                        onHandleMouseDown={frame.onHandleMouseDown}
                        elevated={false}
                    >
                        <div className="absolute inset-0 overflow-hidden">
                            <div
                                ref={artboard}
                                data-edit-image-artboard="true"
                                className={"absolute left-1/2 top-1/2 overflow-hidden " + (drag ? "cursor-move" : "")}
                                style={{
                                    width: layout.nodeWidth,
                                    height: layout.nodeHeight,
                                    transform:
                                        "translate(-50%, -50%) translate(" +
                                        offset.x * naturalScale +
                                        "px," +
                                        offset.y * naturalScale +
                                        "px) scale(" +
                                        zoom +
                                        ")",
                                }}
                                onMouseDown={drag ? frame.onSubjectMouseDown : undefined}
                                onWheel={(e) => {
                                    if (drag) zoomTo((k) => Math.min(5, Math.max(0.2, k * (e.deltaY < 0 ? 1.1 : 0.9))));
                                }}
                            >
                                <img
                                    src={image.src}
                                    style={{ opacity: state.opacity / 100 }}
                                    className="pointer-events-none absolute inset-0 w-full h-full object-contain"
                                    alt="原图"
                                    draggable={false}
                                />
                                <EditImageLayerStack
                                    {...layout}
                                    canvasNodeId={node.id}
                                    layers={state.layers}
                                    activeLayerId={active?.id}
                                    erasing={eraser}
                                    readyLayerKey={ready}
                                    preview={preview && active ? { layerId: active.id, bounds: preview } : null}
                                />
                                {region && (
                                    <CropSelectOverlay
                                        containerRef={artboard}
                                        imgNaturalWidth={baseWidth}
                                        imgNaturalHeight={baseHeight}
                                        containerWidth={layout.nodeWidth}
                                        containerHeight={layout.nodeHeight}
                                        selection={box}
                                        isDark={isDark}
                                        objectFit="contain"
                                        disabled={busy}
                                        onSelectionChange={setBox}
                                        showShapeToolbar={false}
                                    />
                                )}
                                {active && move && (
                                    <EditImageLayerMoveSurface
                                        {...layout}
                                        containerRef={artboard}
                                        bounds={active.bounds}
                                        onPreviewBounds={movePreview}
                                        onCommitBounds={(b) => layer.update(active.id, { bounds: b })}
                                    />
                                )}
                                {active && eraser && (
                                    <EditImageLayerEraserMask
                                        {...layout}
                                        key={active.id + eraserKey}
                                        layer={active}
                                        isDark={isDark}
                                        onClose={() => erase(false)}
                                        eraserBrushWidth={width}
                                        eraserBrushFeather={feather}
                                        eraserBrushOpacity={opacity}
                                        onReady={() => markReady(active.id + ":" + active.content)}
                                        prepareSave={prepareSave}
                                    />
                                )}
                            </div>
                        </div>
                        {busy && (
                            <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/50 text-white text-xs">
                                <Loader2 size={16} className="animate-spin mr-1" />
                                {progress}
                            </div>
                        )}
                    </ExpandFrameShell>
                </div>
                <div
                    className="absolute z-[130] max-h-[85%] max-w-[calc(100vw-32px)] overflow-y-auto"
                    style={{
                        width: panelOpen ? 224 : 44,
                        left: Math.max(12, frameCenterX - (frameW * canvasZoom) / 2 - (panelOpen ? 224 : 44) - 12),
                        top: Math.max(12, frameCenterY - (frameH * canvasZoom) / 2),
                    }}
                >
                    <input
                        type="file"
                        accept="image/*"
                        hidden
                        ref={file}
                        onChange={(e) => {
                            const blob = e.target.files?.[0];
                            e.target.value = "";
                            if (blob)
                                void perform(async () => {
                                    await layer.add(layer.createUrl(blob), blob.name);
                                    openPanel(true);
                                });
                        }}
                    />
                    <EditImageLayersPanel
                        {...panel}
                        isDark={isDark}
                        useEditImageCanvasWorkspace
                        editImageLayersPanelOpen={panelOpen}
                        setEditImageLayersPanelOpen={openPanel}
                        base={{ src: image.src, name: node.title, width: baseWidth, height: baseHeight, opacity: state.opacity }}
                        onMerge={merge}
                        isMergingEditLayers={busy || savingStroke}
                        onUpload={() => file.current?.click()}
                    />
                </div>
            </div>
            <div style={{ top: controlsTop, width: panelWidth, maxWidth: "calc(100vw - 32px)" }} className="absolute shrink-0 pb-7">
                <InputImageEditBottomPanel
                    sources={sources}
                    onPick={(cb) => pick(() => cb)}
                    isDark={isDark}
                    closeEditImageTool={() => {
                        if (!busy) close();
                    }}
                    editImageMode={mode}
                    setEditImageMode={(v) => {
                        setMode(v);
                        erase(false);
                        moving(false);
                        setBox(null);
                    }}
                    editImageRegionConfirmed={!!box}
                    setEditImageRegionConfirmed={(v) => {
                        if (!v) setBox(null);
                    }}
                    isEditImageEraserPainting={eraser}
                    setIsEditImageEraserPainting={erase}
                    isEditImageLayerMoveMode={move}
                    setIsEditImageLayerMoveMode={moving}
                    editLayersCanUndo={panel.editLayersCanUndo}
                    editLayersCanRedo={panel.editLayersCanRedo}
                    undoEditImageLayers={panel.onUndo}
                    redoEditImageLayers={panel.onRedo}
                    editImageExtraLayers={state.layers}
                    editImageError={error}
                    setEditImageError={fail}
                    isEditingImage={busy || savingStroke}
                    params={params}
                    onSubmit={generate}
                    eraserBrushWidth={width}
                    editImageEraserOpacity={opacity}
                    editImageEraserFeather={feather}
                    setEraserBrushWidth={brush}
                    setEditImageEraserOpacity={alpha}
                    setEditImageEraserFeather={soften}
                    resetLayer={() => {
                        strokeVersion.current++;
                        pendingStroke.current = false;
                        setSavingStroke(false);
                        layer.resetLayer();
                        reset((n) => n + 1);
                    }}
                />
            </div>
        </div>
    );
}
