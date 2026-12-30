import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CanvasNodeData } from "@/types/canvas";
import { resolveImageUrl } from "@/services/image-storage";
import type { ImageEdit } from "@/lib/canvas/image-edit";
import { NodeToolDock, type DockTarget } from "./NodeToolDock";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { buildPortraitTexturePrompt } from "./utils/portraitTexture";
import { DEFAULT_LIGHTING_SETTINGS } from "./components/UI/lightControl/utils";
import type { CropSelection } from "./components/nodes/CropSelectOverlay";
import { buildWaveSpeedMultiAngleFallbackPrompt } from "./utils/qwenMultiangleCamera";
import "./image-tools.css";

const SmartEdit = lazy(() =>
    import("./components/nodes/inputImage/EditImageCanvasWorkspace").then((m) => ({ default: m.EditImageCanvasWorkspace })),
);
const Result = lazy(() => import("./components/nodes/ImageResultTools").then((m) => ({ default: m.ImageResultTools })));
const Expand = lazy(() => import("./components/modals/ExpandModal").then((m) => ({ default: m.ExpandModal })));
const Angle = lazy(() => import("./components/nodes/MultiAngleController").then(({ AngleTool }) => ({ default: AngleTool })));
const Eraser = lazy(() =>
    import("./components/nodes/inputImage/InputImageEraserToolPanel").then((m) => ({ default: m.InputImageEraserToolPanel })),
);
const Layers = lazy(() => import("./components/nodes/layerSplit/LayerSplitPanel").then((m) => ({ default: m.LayerSplitPanel })));
const Cutout = lazy(() => import("./features/imageCutout/ImageCutoutHost").then((m) => ({ default: m.ImageCutoutHost })));
const Depth = lazy(() => import("./features/videoDepth/ImageDepthProgressPanel").then((m) => ({ default: m.ImageDepthProgressPanel })));
const Mood = lazy(() => import("./components/UI/MoodAdjustPanel").then((m) => ({ default: m.MoodAdjustPanel })));
const Retouch = lazy(() => import("./features/faceRetouch/FaceRetouchDialog").then((m) => ({ default: m.FaceRetouchDialog })));
const Color = lazy(() => import("./components/UI/ColorAdjustPanel").then((m) => ({ default: m.ColorAdjustPanel })));
const Lut = lazy(() => import("./components/UI/LutColorPanel").then((m) => ({ default: m.LutColorPanel })));
const Panorama = lazy(() => import("./components/UI/PanoramaPanel").then((m) => ({ default: m.PanoramaPanel })));
const Annotate = lazy(() => import("./components/UI/ImageAnnotationEditor").then((m) => ({ default: m.ImageAnnotationEditor })));
const Aspect = lazy(() => import("./features/videoAspectCrop/ImageAspectCropHost").then((m) => ({ default: m.ImageAspectCropHost })));
const FreeSplit = lazy(() => import("./components/modals/FreeSplitModal").then((m) => ({ default: m.FreeSplitModal })));
const Crop = lazy(() => import("./components/UI/CropSelectFullscreenEditor").then((m) => ({ default: m.CropSelectFullscreenEditor })));
const Light = lazy(() => import("./components/UI/LightControlPanel").then((m) => ({ default: m.LightControlPanel })));
const Texture = lazy(() => import("./components/UI/PortraitTexturePanel").then((m) => ({ default: m.PortraitTexturePanel })));

export type ImageAction =
    | "深度提取"
    | "画幅裁切"
    | "橡皮擦"
    | "标注工具"
    | "重打光"
    | "人像质感调节"
    | "人像精修"
    | "情绪调节"
    | "调色编辑"
    | "LUT 调色"
    | "360 全景"
    | "自由裁切"
    | "图层分解"
    | "智能扩图"
    | "智能抠图"
    | "去除背景"
    | "角度调整"
    | "框选裁剪区域"
    | "智能改图"
    | "高清放大";
export type ImageToolProps = DockTarget & {
    node: CanvasNodeData;
    sources: CanvasNodeData[];
    action: ImageAction;
    startCrop: (node:CanvasNodeData, rect:CropSelection, width:number, height:number) => void;
    close: () => void;
    upscale: (node: CanvasNodeData, settings: import("@/lib/canvas/canvas-upscale").CanvasUpscaleSettings) => Promise<void>;
    draft: (node: CanvasNodeData, title: string, prompt: string) => void;
    save: (node: CanvasNodeData, url: string, title: string) => Promise<void>;
    run: (node: CanvasNodeData, request: ImageEdit, progress: (s: string) => void, resume?: string, mask?: string) => Promise<CanvasNodeData[]>;
};
function ToolPending({ error, close }: { error: string; close: () => void }) {
    const [show, setShow] = useState(false);
    useEffect(() => {
        const timer = window.setTimeout(() => setShow(true), 240);
        const key = (e: KeyboardEvent) => {
            if (e.key === "Escape") close();
        };
        document.addEventListener("keydown", key);
        return () => {
            clearTimeout(timer);
            document.removeEventListener("keydown", key);
        };
    }, [close]);
    if (!show && !error) return null;
    return (
        <div
            data-mai-ui=""
            role={error ? "alert" : "status"}
            className="fixed bottom-8 left-1/2 z-[10050] flex -translate-x-1/2 items-center gap-3 rounded-full bg-[#202022] px-4 py-2 text-xs text-white shadow-lg"
        >
            {error || "正在打开原图…"}
            <button aria-label="关闭工具" onClick={close}>
                ✕
            </button>
        </div>
    );
}
function cropImage(img: HTMLImageElement, r: CropSelection) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(r.width));
    c.height = Math.max(1, Math.round(r.height));
    const g = c.getContext("2d")!;
    if (r.shape === "circle") {
        g.ellipse(c.width / 2, c.height / 2, c.width / 2, c.height / 2, 0, 0, Math.PI * 2);
        g.clip();
    }
    if (r.shape === "pen" && r.penPath?.length) {
        for (const p of r.penPath) g.lineTo(p.x - r.x, p.y - r.y);
        g.closePath();
        g.clip();
    }
    g.drawImage(img, -r.x, -r.y);
    return c.toDataURL();
}
export default function ImageTools(props: ImageToolProps) {
    const { node, action, save, close } = props;
    const [light, setLight] = useState(DEFAULT_LIGHTING_SETTINGS);
    const draft = (prompt: string) => {
        if (!live.current) return;
        props.draft(node, action, prompt);
        cancel();
    };
    const isDark = useActiveTheme() !== "light";
    const [img, set] = useState<HTMLImageElement>();
    const [error, fail] = useState("");
    const [selection, select] = useState<CropSelection | null>(null);
    const live = useRef(true);
    useEffect(() => {
        live.current = true;
        let active = true;
        const image = new Image();
        image.crossOrigin = "anonymous";
        resolveImageUrl(node.metadata?.storageKey, node.metadata?.content, { renderable: true, cacheMiss: true })
            .then(async (url) => {
                image.src = url;
                await image.decode();
                if (active) set(image);
            })
            .catch(() => {
                if (active) fail("原图读取失败，请重新打开。");
            });
        return () => {
            live.current = false;
            active = false;
        };
    }, [node]);
    const output = async (url: string) => {
        if (!live.current) return;
        await save(node, url, action);
        close();
    };
    const cancel = () => {
        live.current = false;
        close();
    };
    const loading = <ToolPending error={error} close={cancel} />;
    function editor(image: HTMLImageElement) {
        const url = image.src;
        switch (action) {
            case "去除背景":
            case "高清放大":
                return <Result {...props} isDark={isDark} image={image} onSave={output} />;
            case "智能扩图":
                return <Expand {...props} image={image} isDark={isDark} />;
            case "画幅裁切":
                return <Aspect {...props} image={image} onSave={output} onClose={cancel} isDark={isDark} />;
            case "人像精修":
                return <Retouch isDark={isDark} imageUrl={url} onClose={cancel} onExport={output} />;
            case "调色编辑":
                return <Color isDark={isDark} imageContent={url} onClose={cancel} onApply={(_, u) => output(u)} />;
            case "LUT 调色":
                return <Lut isDark={isDark} imageUrls={[url]} onClose={cancel} onApply={(_, u) => output(u)} />;
            case "360 全景":
                return (
                    <Panorama
                        isDark={isDark}
                        imageUrl={url}
                        naturalW={image.width}
                        naturalH={image.height}
                        onClose={cancel}
                        onExportFrame={output}
                    />
                );
            case "标注工具":
                return (
                    <Annotate
                        isDark={isDark}
                        imageUrl={url}
                        imageName={node.title}
                        onCancel={cancel}
                        onSave={async (blob) => {
                            const u = URL.createObjectURL(blob);
                            try {
                                await output(u);
                            } finally {
                                URL.revokeObjectURL(u);
                            }
                        }}
                    />
                );
            case "橡皮擦":
                return <Eraser {...props} image={image} isDark={isDark} />;
            case "图层分解":
                return <Layers {...props} image={image} isDark={isDark} />;
            case "智能抠图":
                return (
                    <NodeToolDock {...props} image={image} title={action}>
                        <Cutout node={node} isDark={isDark} onSave={output} onClose={cancel} />
                    </NodeToolDock>
                );
            case "深度提取":
                return (
                    <NodeToolDock {...props} image={image} title={action}>
                        <Depth image={image} onSave={output} onClose={cancel} />
                    </NodeToolDock>
                );
            case "角度调整":
                return (
                    <NodeToolDock {...props} image={image} title={action}>
                        <Angle
                            previewImageUrl={url}
                            isDark={isDark}
                            onClose={cancel}
                            onConfirm={(v) => draft(buildWaveSpeedMultiAngleFallbackPrompt(v))}
                        />
                    </NodeToolDock>
                );
            case "重打光":
                return (
                    <NodeToolDock {...props} image={image} title={action}>
                        <Light
                            settings={light}
                            isDark={isDark}
                            nodeId={node.id}
                            previewImageUrl={url}
                            onChange={setLight}
                            onClose={cancel}
                            onApply={draft}
                        />
                    </NodeToolDock>
                );
            case "人像质感调节":
                return (
                    <NodeToolDock {...props} image={image} title={action}>
                        <Texture
                            previewImageUrl={url}
                            isDark={isDark}
                            onClose={cancel}
                            onGenerate={(settings) => draft(buildPortraitTexturePrompt(settings))}
                        />
                    </NodeToolDock>
                );
            case "情绪调节":
                return <Mood {...props} image={image} isDark={isDark} onClose={cancel} onGenerate={draft} />;
            case "自由裁切":
                return (
                    <FreeSplit
                        isOpen
                        isDark={isDark}
                        imageUrl={url}
                        onClose={cancel}
                        onConfirm={async (regions) => {
                            for (const [index, region] of regions.entries()) {
                                if (!live.current) return;
                                const result = cropImage(image, { x: region.x, y: region.y, width: region.w, height: region.h });
                                await save(node, result, regions.length === 1 ? action : action + " " + (index + 1));
                            }
                        }}
                    />
                );
            case "框选裁剪区域":
                return (
                    <Crop
                        imageUrl={url}
                        imageName={node.title}
                        selection={selection}
                        onSelectionChange={select}
                        onClose={cancel}
                        onConfirmDownstreamInpaintCrop={() => {
                            if (selection) {
                                props.startCrop(node,selection,image.naturalWidth,image.naturalHeight);
                                cancel();
                            }
                        }}
                    />
                );
            case "智能改图":
                return <SmartEdit {...props} image={image} isDark={isDark} onSave={output} />;
        }
    }
    return createPortal(
        <div
            data-mai-image-tool={action}
            data-canvas-keyboard-scope
            data-canvas-no-zoom
            data-canvas-wheel-scroll
            onKeyDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
        >
            <Suspense fallback={loading}>{img ? editor(img) : loading}</Suspense>
        </div>,
        document.body,
    );
}
