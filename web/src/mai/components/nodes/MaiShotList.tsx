// Adapted from Atelier-Canvas StoryboardNodeInline / ShotItem.
import { PromptTextareaWithAssetAtMention } from "../UI/PromptTextareaWithAssetAtMention";
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { LayoutGrid, Plus, Play, Trash2, Loader2, X, FolderOpen, Video, Image as ImageIcon, Send, Maximize2, Minimize2 } from "lucide-react";
import type { ScriptNodeProps } from "@/components/canvas/canvas-script-node";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { tUi } from "../../i18n/uiLanguage";
import type { CanvasNodeData, StoryboardRow } from "@/types/canvas";
import { resolveMediaUrl } from "@/services/file-storage";

type Form = NonNullable<StoryboardRow["boardSettings"]> & { durationSeconds?: number };
type Props = ScriptNodeProps & { insertShot: (idx: number) => void; channels: unknown; parameters: (value: Form, change: (v: Form) => void) => React.ReactNode; pick: string; startPick: (id: string) => void };
export function MaiShotList(props: Props) {
    const isDark = useActiveTheme() === "dark";
    return (
        <div className="flex-1 overflow-y-auto minimal-scrollbar p-3 min-h-0 space-y-2.5" onWheel={(e) => e.stopPropagation()}>
            {props.node.metadata?.storyboard?.rows.map((row, idx) => (
                <div key={row.id} className="group/item">
                    <ShotItem {...props} row={row} idx={idx} />
                    {/* 插入空白镜头按钮 - hover 时轻盈出现 */}
                    <div className="relative -mt-1" onMouseDown={(e) => e.stopPropagation()}>
                        <button
                            type="button"
                            onClick={() => props.insertShot(idx)}
                            className={`w-full py-1 rounded-lg border border-dashed text-[11px] flex items-center justify-center gap-1 transition-all opacity-0 group-hover/item:opacity-100 ${
                                isDark ? "bg-transparent border-white/[0.14] text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200" : "border-zinc-300 text-zinc-400 hover:border-zinc-400 hover:text-zinc-700 hover:bg-zinc-50"
                            }`}
                            onMouseDown={(e) => e.stopPropagation()}
                            title={tUi("在此处插入空白镜头")}
                        >
                            <Plus size={11} />
                            <span>{tUi("插入空白镜头")}</span>
                        </button>
                    </div>
                </div>
            ))}
        </div>
    );
}
function getShotRefImageGridCols(imageCount: number) {
    if (imageCount <= 1) return 1;
    if (imageCount <= 4) return 2;
    if (imageCount <= 9) return 3;
    return 4;
}
function useMedia(nodes: CanvasNodeData[]) {
    const [urls, setUrls] = useState<Record<string, string>>({});
    const sources = JSON.stringify(nodes.map((n) => [n.id, n.metadata?.storageKey, n.metadata?.content]));
    useEffect(() => {
        let active = true;
        const items: [string, string?, string?][] = JSON.parse(sources);
        void Promise.all(items.map(async ([id, key, content]) => [id, await resolveMediaUrl(key, content, { renderable: true }).catch(() => "")])).then((pairs) => {
            if (active) setUrls(Object.fromEntries(pairs));
        });
        return () => {
            active = false;
        };
    }, [sources]);
    return urls;
}
function ShotItem(props: Props & { row: StoryboardRow; idx: number }) {
    const {
        row,
        idx,
        nodes,
        node: { id: nodeId },
        parameters,
    } = props;
    const isDark = useActiveTheme() === "dark";
    const [promptEditorExpanded, setPromptEditorExpanded] = useState(false);
    const [draggedShotImageIndex, setDraggedShotImageIndex] = useState<number | null>(null);
    const [showClip, setShowClip] = useState(false);
    const get = (id?: string) => nodes.find((n) => n.id === id);
    const video = get(row.videoNodeId),
        clip = get(row.sourceClipId);
    const images = [get(row.imageNodeId), ...row.assetBindings.map((b) => get(b.nodeId))].filter((n): n is CanvasNodeData => n?.type === "image" && !!(n.metadata?.storageKey || n.metadata?.content));
    const urls = useMedia([...images, video, clip].filter((n): n is CanvasNodeData => !!n));
    const visible = images.filter((n) => urls[n.id]);
    const imageUrls = visible.map((n) => urls[n.id]);
    const isGeneratingSequence = get(row.imageNodeId)?.metadata?.status === "loading";
    const shot = {
        id: row.id,
        video_url: showClip && clip ? urls[clip.id] : video && urls[video.id],
        status: video?.metadata?.status === "loading" ? "generating" : row.status,
        description: row.imageGenerationPrompt,
        prompt: row.videoMotionPrompt,
        tags: [row.shotSize, row.emotion].filter(Boolean),
        camera: row.camera,
        time_range: row.sourceStartSec != null && row.sourceEndSec != null ? row.sourceStartSec + "s - " + row.sourceEndSec + "s" : "",
    };
    const patch = (v: Partial<StoryboardRow>) => props.onUpdateRow(row.id, v);
    const maxShotRefImages = 14;
    const activeStoryboardCanvasPickKind = props.pick === row.id ? "ref" : "";
    const upload = (files: FileList | null) =>
        Array.from(files ?? [])
            .filter((f) => f.type.startsWith("image/"))
            .slice(0, Math.max(0, maxShotRefImages - images.length))
            .forEach((file) => props.onUploadImage?.(row.id, file));
    const handleShotPaste = (e: React.ClipboardEvent) => {
        if (e.clipboardData.files.length) {
            e.preventDefault();
            e.stopPropagation();
            upload(e.clipboardData.files);
        }
    };
    const handleShotDrop = (e: React.DragEvent) => {
        e.stopPropagation();
        e.preventDefault();
        upload(e.dataTransfer.files);
    };
    const handleShotImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        upload(e.target.files);
        e.target.value = "";
    };
    const removeImage = (i: number) => {
        const id = visible[i].id;
        if (id === row.imageNodeId) patch({ imageNodeId: undefined });
        else patch({ assetBindings: row.assetBindings.filter((b) => b.nodeId !== id) });
    };
    const handleReorderShotImages = (from: number, to: number) => {
        const bindings = row.assetBindings.slice();
        const a = bindings.findIndex((b) => b.nodeId === visible[from]?.id),
            b = bindings.findIndex((b) => b.nodeId === visible[to]?.id);
        if (a < 0 || b < 0) return;
        bindings.splice(b, 0, ...bindings.splice(a, 1));
        patch({ assetBindings: bindings.map((item, index) => ({ ...item, priority: index + 1 })) });
    };
    const [preview, setPreview] = useState("");
    const items = props.mentionReferences
        .filter((r) => r.kind === "image" && get(r.nodeId)?.type === "image")
        .map((r) => ({ id: r.nodeId, name: r.title || r.label, category: "画布", thumbnailUrl: r.previewUrl || urls[r.nodeId] || "", fromCanvas: true, sourceCanvasNodeId: r.nodeId }));
    const mentionProps = {
        isDark,
        items,
        categories: ["画布"],
        referenceImages: imageUrls,
        enableAssetAtMention: items.length > 0,
        onSelectAsset: ({ id }: { id: string }) => {
            if (images.length < maxShotRefImages && !images.some((n) => n.id === id)) patch({ assetBindings: [...row.assetBindings, { nodeId: id, role: "style", priority: row.assetBindings.length + 1 }] });
        },
    };
    return (
        <div
            data-shot-id={shot.id as string}
            tabIndex={0}
            onPaste={handleShotPaste}
            className={`flex gap-3 p-3 rounded-xl border transition-colors group/shot cursor-pointer outline-none ${promptEditorExpanded ? "items-stretch min-h-[18rem]" : ""} ${
                isDark ? "bg-white/[0.025] border-white/[0.07] hover:border-white/[0.13] focus-within:border-white/[0.22]" : "bg-zinc-50/70 border-zinc-200/80 hover:border-zinc-300 focus-within:bg-white focus-within:border-zinc-400"
            }`}
            onClick={(e) => {
                if (!(e.target as HTMLElement).closest("button,textarea,input,video")) e.currentTarget.focus();
            }}
        >
            {preview &&
                createPortal(
                    <dialog
                        ref={(el) => {
                            if (el && !el.open) el.showModal();
                        }}
                        className="m-auto bg-transparent p-0 backdrop:bg-black/80"
                        onClose={() => setPreview("")}
                        onClick={(e) => {
                            e.stopPropagation();
                            setPreview("");
                        }}
                    >
                        <img className="max-h-[90vh] max-w-[90vw] object-contain" src={preview} alt="参考图预览" />
                    </dialog>,
                    document.body,
                )}
            {/* Index */}
            <div className={`text-[11px] font-medium tabular-nums w-5 shrink-0 flex items-start pt-1 select-none ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{String(idx + 1).padStart(2, "0")}</div>

            {/* Video/Image Preview */}
            <div hidden={promptEditorExpanded} className="min-w-[184px] w-52 shrink-0 transition-colors">
                <div
                    className={`w-full rounded-lg border relative group ${
                        imageUrls.length > 0 && !(shot.video_url as string) ? "min-h-[11rem] max-h-[22rem] aspect-auto overflow-visible" : "aspect-video overflow-hidden"
                    } ${isDark ? "bg-white/[0.03] border-white/[0.07]" : "bg-zinc-100/80 border-zinc-200/80"}`}
                    onDrop={handleShotDrop}
                    onDragOver={(e) => e.preventDefault()}
                >
                    {clip && (
                        <button type="button" className="absolute top-1 right-1 z-10 text-[10px] px-1.5 py-0.5 rounded-md bg-black/65 text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => setShowClip((v) => !v)}>
                            {showClip ? "返回画面" : "动态参考"}
                        </button>
                    )}
                    {(shot.video_url as string) ? (
                        <>
                            <video controls playsInline src={shot.video_url} className="w-full h-full object-contain" />
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (showClip) setShowClip(false);
                                    else patch({ videoNodeId: undefined });
                                }}
                                className={`absolute top-1 right-1 p-1 rounded opacity-0 group-hover:opacity-100 transition-opacity ${isDark ? "bg-black/60 hover:bg-red-600 text-white" : "bg-white/80 hover:bg-red-500 text-zinc-600 hover:text-white"}`}
                                title={tUi("清除视频")}
                            >
                                <X size={10} />
                            </button>
                        </>
                    ) : (shot.status as string) === "generating" ? (
                        <div className={`w-full h-full min-h-[10rem] ${isDark ? "bg-[#1f1f1f]" : "bg-zinc-100"}`} aria-hidden />
                    ) : (
                        (() => {
                            const gridCols = getShotRefImageGridCols(imageUrls.length);
                            if (imageUrls.length > 0) {
                                return (
                                    <div
                                        className="w-full h-full min-h-[10rem] grid gap-1.5 pt-2.5 pl-2.5 pr-1.5 pb-1.5 overflow-y-auto overflow-x-visible rh-scroll-minimal content-start auto-rows-min"
                                        style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}
                                        onDragOver={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            e.dataTransfer.dropEffect = "move";
                                        }}
                                    >
                                        {imageUrls.map((url, imgIdx) => (
                                            <div
                                                key={`${imgIdx}-${url.length}-${url.slice(0, 12)}`}
                                                data-shot-image-reorder-thumb
                                                draggable
                                                className={`relative aspect-square rounded border group/img cursor-grab active:cursor-grabbing touch-none select-none overflow-visible ${
                                                    draggedShotImageIndex === imgIdx ? "opacity-60 scale-95" : ""
                                                } ${isDark ? "border-zinc-700 bg-[#1f1f1f]" : "border-zinc-300 bg-white"}`}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                onDragStart={(e) => {
                                                    if ((e.target as HTMLElement).closest("button")) {
                                                        e.preventDefault();
                                                        return;
                                                    }
                                                    e.dataTransfer.setData("text/plain", String(imgIdx));
                                                    e.dataTransfer.effectAllowed = "move";
                                                    e.stopPropagation();
                                                    setDraggedShotImageIndex(imgIdx);
                                                }}
                                                onDragEnd={(e) => {
                                                    e.stopPropagation();
                                                    setDraggedShotImageIndex(null);
                                                }}
                                                onDragEnter={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                }}
                                                onDragOver={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    e.dataTransfer.dropEffect = "move";
                                                }}
                                                onDrop={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    if (e.dataTransfer.files.length) return handleShotDrop(e);
                                                    const from = draggedShotImageIndex ?? NaN;
                                                    if (!Number.isNaN(from) && from !== imgIdx) {
                                                        handleReorderShotImages(from, imgIdx);
                                                    }
                                                }}
                                            >
                                                <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
                                                    <img
                                                        onDoubleClick={(e) => {
                                                            e.stopPropagation();
                                                            setPreview(url);
                                                        }}
                                                        src={url}
                                                        alt={visible[imgIdx].id === row.imageNodeId ? "分镜图" : "参考图" + (imgIdx + 1)}
                                                        className="h-full w-full object-cover"
                                                        draggable={false}
                                                    />
                                                </div>
                                                <span
                                                    className={`pointer-events-none absolute left-0 top-0 z-[5] flex h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border text-[8px] font-semibold leading-none shadow-sm ${
                                                        isDark ? "border-zinc-500/80 bg-[#1f1f1f] text-white" : "border-zinc-300 bg-zinc-100 text-zinc-800"
                                                    }`}
                                                >
                                                    {imgIdx + 1}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        removeImage(imgIdx);
                                                    }}
                                                    className={`absolute right-0 top-0 z-[6] flex h-3.5 w-3.5 translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full opacity-0 group-hover/img:opacity-100 transition-opacity ${
                                                        isDark ? "bg-red-600/90 hover:bg-red-600 text-white" : "bg-red-500/90 hover:bg-red-500 text-white"
                                                    }`}
                                                    title={tUi("删除图片")}
                                                >
                                                    <X size={10} />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                );
                            }
                            return (
                                <div className={`w-full h-full flex flex-col items-center justify-center text-[10px] gap-1 ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                                    <ImageIcon size={15} className="opacity-80" />
                                    <span>{tUi("点击粘贴/拖入")}</span>
                                    <span className="text-[9px] opacity-75">
                                        {tUi("支持1-")}
                                        {maxShotRefImages}
                                        {tUi("张参考图（与视频节点一致）")}
                                    </span>
                                </div>
                            );
                        })()
                    )}

                    {/* Hover Overlay for Upload */}
                    {!(shot.video_url as string) && imageUrls.length === 0 && (shot.status as string) !== "generating" && (
                        <label
                            className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white text-xs transition-opacity cursor-pointer"
                            onClick={(e) => e.stopPropagation()}
                            onMouseDown={(e) => e.stopPropagation()}
                        >
                            <span className="flex flex-col items-center gap-1 pointer-events-none">
                                <FolderOpen size={14} />
                                {tUi("选择图片")}
                            </span>
                            <input type="file" className="hidden" accept="image/*,.jpg,.jpeg,.png,.gif,.webp,.bmp,.svg" multiple onChange={handleShotImageUpload} onClick={(e) => e.stopPropagation()} />
                        </label>
                    )}

                    {/* 右下角：从画布选择参考图 + 本地上传补充 */}
                    {!(shot.video_url as string) && (shot.status as string) !== "generating" && imageUrls.length < maxShotRefImages && (
                        <div className="absolute bottom-1 right-1 z-20 flex flex-wrap items-center justify-end gap-1 max-w-[min(100%,11rem)]">
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    props.startPick(row.id);
                                }}
                                onMouseDown={(e) => e.stopPropagation()}
                                title={activeStoryboardCanvasPickKind === "ref" ? tUi("请点击画布上的「图片输入」或「AI绘画」节点") : tUi("从画布上的图片输入、AI绘画节点选取图片")}
                                className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium leading-tight transition-colors ${
                                    activeStoryboardCanvasPickKind === "ref"
                                        ? isDark
                                            ? "border border-amber-500/80 bg-amber-500/20 text-amber-200"
                                            : "border border-amber-500 bg-amber-50 text-amber-900"
                                        : isDark
                                          ? "bg-white/[0.09] text-zinc-200 hover:bg-white/[0.15]"
                                          : "border border-zinc-200/80 bg-white/90 text-zinc-700 hover:bg-white shadow-sm"
                                }`}
                                style={activeStoryboardCanvasPickKind === "ref" ? { cursor: `crosshair` } : undefined}
                            >
                                {activeStoryboardCanvasPickKind === "ref" ? tUi("点击画布节点…") : tUi("从画布上选择")}
                            </button>
                            {imageUrls.length > 0 && (
                                <label
                                    className={`shrink-0 p-1 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer ${
                                        isDark ? "bg-black/60 hover:bg-blue-600 text-white" : "bg-white/80 hover:bg-blue-500 text-zinc-600 hover:text-white"
                                    }`}
                                    onClick={(e) => e.stopPropagation()}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    title={tUi("添加更多图片")}
                                >
                                    <Plus size={12} />
                                    <input type="file" className="hidden" accept="image/*,.jpg,.jpeg,.png,.gif,.webp,.bmp,.svg" multiple onChange={handleShotImageUpload} onClick={(e) => e.stopPropagation()} />
                                </label>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* Content */}
            <div className={`flex-1 min-w-0 flex flex-col gap-2 relative ${promptEditorExpanded ? "min-h-[16rem]" : "min-h-[8rem]"}`}>
                {/* Control Bar：轻量自动换行参数条，避免窄宽下遮挡与横向滚动条 */}
                <div className="qiaodoumayi-aux-gen-toolbar flex flex-wrap items-center gap-1 max-w-full overflow-visible pb-0.5 shrink-0 min-h-[26px]" onWheel={(e) => e.stopPropagation()}>
                    <div className="qiaodoumayi-aux-gen-params flex min-w-0 flex-1 flex-wrap items-center gap-1">
                        {parameters({ ...row.boardSettings, durationSeconds: row.durationSeconds }, ({ durationSeconds, ...boardSettings }) => patch({ boardSettings, durationSeconds: durationSeconds || row.durationSeconds }))}
                        <button
                            type="button"
                            title={promptEditorExpanded ? tUi("收起提示词编辑") : tUi("展开提示词（占满当前镜头编辑区）")}
                            aria-label={promptEditorExpanded ? tUi("收起提示词") : tUi("展开提示词")}
                            onClick={(e) => {
                                e.stopPropagation();
                                setPromptEditorExpanded((v) => !v);
                            }}
                            onMouseDown={(e) => e.stopPropagation()}
                            className="ml-auto shrink-0 inline-flex items-center justify-center !px-1.5"
                        >
                            {promptEditorExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                        </button>
                    </div>
                </div>

                {/* 画面描述 / 提示词（展开：占满当前镜头内容区，仅编辑提示词） */}
                <div className={`relative flex-1 flex flex-col gap-1 min-w-0 min-h-0 ${promptEditorExpanded ? "" : "min-h-[5.5rem]"}`}>
                    {promptEditorExpanded ? (
                        <div
                            className={`flex flex-1 flex-col gap-1.5 min-h-[14rem] rounded-xl border px-3 py-2.5 box-border transition-colors ${
                                isDark ? "bg-white/[0.03] border-white/[0.08] focus-within:border-white/[0.18]" : "bg-white border-zinc-200/80 focus-within:border-zinc-400"
                            }`}
                            onMouseDown={(e) => e.stopPropagation()}
                        >
                            <span className={`text-[10px] font-medium shrink-0 select-none ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{tUi("提示词")}</span>
                            <PromptTextareaWithAssetAtMention
                                {...mentionProps}
                                aria-label="视频提示词"
                                className="flex-1 w-full resize-none bg-transparent text-[13px] outline-none"
                                value={row.videoMotionPrompt}
                                onChange={(videoMotionPrompt) => patch({ videoMotionPrompt })}
                            />
                        </div>
                    ) : (
                        <>
                            <textarea
                                data-node-type="storyboard"
                                data-node-id={nodeId}
                                data-shot-id={shot.id}
                                data-scrollable="true"
                                className={`text-[13px] leading-[1.55] outline-none resize-none bg-transparent transition-all h-12 ${isDark ? "text-zinc-200 placeholder:text-zinc-500/80" : "text-zinc-800 placeholder:text-zinc-400"}`}
                                value={(shot.description as string) || ""}
                                placeholder={tUi("画面描述...")}
                                aria-label="图片提示词"
                                onChange={(e) => patch({ imageGenerationPrompt: e.target.value })}
                                onClick={(e) => e.stopPropagation()}
                                onMouseDown={(e) => e.stopPropagation()}
                            />

                            <div className={`px-2.5 py-2 rounded-lg border transition-colors ${isDark ? "bg-white/[0.03] border-white/[0.06] focus-within:border-white/[0.16]" : "bg-white border-zinc-200/80 focus-within:border-zinc-300"}`}>
                                <PromptTextareaWithAssetAtMention
                                    {...mentionProps}
                                    aria-label="视频提示词"
                                    data-node-type="storyboard-prompt"
                                    data-node-id={nodeId}
                                    data-shot-id={shot.id}
                                    data-scrollable="true"
                                    className={`w-full text-[12px] leading-[1.6] outline-none resize-none bg-transparent h-16 ${isDark ? "text-zinc-300 placeholder:text-zinc-500/80" : "text-zinc-700 placeholder:text-zinc-400"}`}
                                    value={(shot.prompt as string) || ""}
                                    placeholder="等待生成提示词… 输入 @ 打开资产库"
                                    onChange={(videoMotionPrompt) => patch({ videoMotionPrompt })}
                                />
                            </div>

                            {/* 标签和时间范围 */}
                            <div className="flex gap-1 items-center mt-0.5 min-w-0 whitespace-nowrap">
                                {((shot.tags as string[]) || []).map((tag, tagIdx) => (
                                    <span key={tagIdx} className={`px-1.5 py-0.5 text-[10px] rounded-md ${isDark ? "bg-white/[0.06] text-zinc-400" : "bg-zinc-200/60 text-zinc-600"}`}>
                                        {tag}
                                    </span>
                                ))}
                                {(shot.camera as string) && (
                                    <span className={`px-1.5 py-0.5 text-[10px] rounded-md flex items-center min-w-0 gap-1 ${isDark ? "bg-white/[0.06] text-zinc-400" : "bg-zinc-200/60 text-zinc-600"}`}>
                                        <Video size={9} className="opacity-80 shrink-0" />
                                        <span className="truncate" title={shot.camera}>
                                            {shot.camera}
                                        </span>
                                    </span>
                                )}
                                {(shot.time_range as string) && (
                                    <span className={`text-[10px] ml-auto font-mono tabular-nums px-1.5 py-0.5 rounded-md ${isDark ? "bg-white/[0.05] text-zinc-400" : "bg-zinc-100 text-zinc-500"}`}>{shot.time_range as string}</span>
                                )}
                            </div>
                        </>
                    )}
                </div>
            </div>

            {/* Actions：极简无框图标操作栏 */}
            <div className={`flex flex-col gap-1 justify-center border-l pl-2 shrink-0 relative ${isDark ? "border-white/[0.07]" : "border-zinc-200/80"}`}>
                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        props.onGenerateVideos([row.id]);
                    }}
                    className={`p-1.5 rounded-md transition-colors active:scale-95 ${
                        (shot.status as string) === "generating"
                            ? isDark
                                ? "cursor-not-allowed text-zinc-600"
                                : "cursor-not-allowed text-zinc-300"
                            : isDark
                              ? "text-zinc-300 hover:bg-white/[0.09] hover:text-white"
                              : "text-zinc-700 hover:bg-zinc-200/70 hover:text-zinc-900"
                    }`}
                    onMouseDown={(e) => e.stopPropagation()}
                    title={tUi("生成视频")}
                    disabled={(shot.status as string) === "generating"}
                >
                    {(shot.status as string) === "generating" ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} fill="currentColor" />}
                </button>
                {/* 发送到 AI 视频节点 */}
                {props.onSendVideo && (
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            props.onSendVideo?.(row.id);
                        }}
                        className={`p-1.5 rounded-md transition-colors ${isDark ? "text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100" : "text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900"}`}
                        onMouseDown={(e) => e.stopPropagation()}
                        title={tUi("发送到 AI 视频节点")}
                    >
                        <Send size={13} />
                    </button>
                )}
                {/* 生成分镜图按钮 */}
                {
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            props.onGenerateImages([row.id]);
                        }}
                        disabled={isGeneratingSequence}
                        className={`p-1.5 rounded-md transition-colors ${
                            isGeneratingSequence
                                ? isDark
                                    ? "cursor-not-allowed text-zinc-600"
                                    : "cursor-not-allowed text-zinc-300"
                                : isDark
                                  ? "text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100"
                                  : "text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900"
                        }`}
                        onMouseDown={(e) => e.stopPropagation()}
                        title={tUi("生成分镜图")}
                    >
                        {isGeneratingSequence ? <Loader2 size={13} className="animate-spin" /> : <LayoutGrid size={13} />}
                    </button>
                }
                <button
                    type="button"
                    onClick={() => props.onRemoveRow(row.id)}
                    className={`p-1.5 rounded-md transition-colors ${isDark ? "text-zinc-500 hover:bg-white/[0.08] hover:text-red-400" : "text-zinc-400 hover:bg-red-50 hover:text-red-600"}`}
                    onMouseDown={(e) => e.stopPropagation()}
                    title={tUi("删除镜头")}
                >
                    <Trash2 size={13} />
                </button>
            </div>
        </div>
    );
}
