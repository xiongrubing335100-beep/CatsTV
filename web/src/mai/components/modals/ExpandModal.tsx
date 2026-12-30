import React, { useEffect, useState, useRef, useCallback } from "react";
import { ArrowUp, X, Loader2 } from "lucide-react";
import { App } from "antd";
import { tUi } from "../../i18n/uiLanguage";
import type { ImageToolProps } from "../../ImageTools";
import { ImageToolControls, useToolParams } from "../nodes/inputImage/ImageToolControls";
import { ExpandRatioBar } from "./expand/ExpandRatioBar";
import { ExpandFrame } from "./expand/ExpandFrame";
import { useImageFrame } from "./expand/useImageFrame";
const EXPAND_TOOLBAR_NODE_ID = "expand-toolbar";
export function ExpandModal(props: ImageToolProps & { image: HTMLImageElement; isDark: boolean }) {
    const { image, node, run, close: onClose, isDark } = props;
    const { message } = App.useApp();

    const {
        controlsTop,
        frameCenterX,
        frameCenterY,
        transform,
        frameW,
        frameH,
        baseWidth,
        baseHeight,
        clampedSubjectOffset,
        naturalScale,
        isFrameInteracting,
        stageRef,
        onSubjectMouseDown,
        onHandleMouseDown,
        expandScale,
        aspectPreset,
        maxOffsetX,
        maxOffsetY,
        hasExpansion,
        applyExpandScale,
        applyExpandAspect,
    } = useImageFrame(props, 1.5);
    const [prompt, setPrompt] = useState("");
    const [activeDropdown, setActiveDropdown] = useState<{ nodeId: string; type: string } | null>(null);
    const [loading, setLoading] = useState(false);
    const submissionInFlightRef = useRef(false);
    const isScaleDropdownOpen = activeDropdown?.nodeId === EXPAND_TOOLBAR_NODE_ID && activeDropdown?.type === "expand_scale";
    const params = useToolParams("expand", Math.round(frameW), Math.round(frameH));
    useEffect(() => {
        const escape = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || loading) return;
            if (activeDropdown) setActiveDropdown(null);
            else if (params.activeDropdown) params.setActiveDropdown(null);
            else onClose();
        };
        document.addEventListener("keydown", escape, true);
        return () => document.removeEventListener("keydown", escape, true);
    }, [onClose, loading, activeDropdown, params.activeDropdown, params.setActiveDropdown]);
    const stopWheelPropagation = useCallback((e: React.WheelEvent) => {
        e.stopPropagation();
    }, []);

    const handleConfirm = async () => {
        if (!hasExpansion || submissionInFlightRef.current) return;
        if (!params.route || !params.id) {
            message.warning("没有可用的扩图模型，请在设置中接入图片模型");
            return;
        }
        setLoading(true);
        submissionInFlightRef.current = true;
        try {
            await run(
                node,
                {
                    width: Math.round(frameW),
                    height: Math.round(frameH),
                    left: Math.round(maxOffsetX + clampedSubjectOffset.x),
                    top: Math.round(maxOffsetY + clampedSubjectOffset.y),
                    action: "expand",
                    prompt: prompt.trim(),
                    engine: params.id,
                    route: params.route,
                    marks: [],
                    limit: 1,
                    resolution: 0,
                },
                () => {},
            );
            onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : String(error));
        } finally {
            submissionInFlightRef.current = false;
            setLoading(false);
        }
    };
    const toolbarBarClass = `flex w-max max-w-[calc(100vw-32px)] items-center overflow-visible rounded-full border shadow-2xl backdrop-blur-xl ${
        isDark ? "border-white/10 bg-[#171717]/95 text-zinc-100" : "border-zinc-200 bg-white/95 text-zinc-800 shadow-md"
    }`;

    return (
        <div
            data-mai-ui=""
            role="dialog"
            aria-modal="true"
            aria-label="智能扩图"
            data-expand-editor
            data-canvas-keyboard-scope
            className="fixed inset-0 z-[2400] flex flex-col items-center bg-black/20 overflow-y-auto"
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={stopWheelPropagation}
        >
            <div ref={stageRef} className="absolute inset-0 min-h-[340px]" onMouseDown={() => setActiveDropdown(null)}>
                <div className="absolute" style={{ left: frameCenterX, top: frameCenterY, transform }}>
                    <ExpandFrame
                        width={frameW * naturalScale}
                        height={frameH * naturalScale}
                        baseWidth={baseWidth * naturalScale}
                        baseHeight={baseHeight * naturalScale}
                        imageUrl={image.src}
                        imageOffset={{ x: clampedSubjectOffset.x * naturalScale, y: clampedSubjectOffset.y * naturalScale }}
                        resolving={false}
                        showGrid={isFrameInteracting}
                        onImageMouseDown={onSubjectMouseDown}
                        onImageError={() => message.error("无法加载原图")}
                        onHandleMouseDown={onHandleMouseDown}
                    />
                </div>
            </div>
            <div
                style={{ top: controlsTop }}
                className="absolute z-[130] flex max-w-[calc(100vw-32px)] flex-col items-center pb-3"
                data-model-select-area
            >
                <div
                    className={`${toolbarBarClass} expand-toolbar-row relative mb-2 min-h-[40px] shrink-0 flex-wrap justify-start gap-1.5 px-2.5 py-1.5`}
                    data-model-select-area
                >
                    <button
                        aria-label="关闭智能扩图"
                        disabled={loading}
                        type="button"
                        onClick={onClose}
                        className={`h-8 w-8 inline-flex shrink-0 items-center justify-center rounded-full ${
                            isDark ? "hover:bg-white/10 text-zinc-300" : "hover:bg-black/5 text-zinc-700"
                        }`}
                    >
                        <X size={16} />
                    </button>
                    <div className={`mx-0.5 h-5 w-px shrink-0 ${isDark ? "bg-white/15" : "bg-zinc-300"}`} />

                    <ExpandRatioBar
                        aspect={aspectPreset}
                        scale={expandScale}
                        baseWidth={baseWidth}
                        baseHeight={baseHeight}
                        isDark={isDark}
                        scaleMenuOpen={isScaleDropdownOpen}
                        onToggleScaleMenu={() => {
                            setActiveDropdown(isScaleDropdownOpen ? null : { nodeId: EXPAND_TOOLBAR_NODE_ID, type: "expand_scale" });
                        }}
                        onSelectScale={(v) => {
                            applyExpandScale(v);
                            setActiveDropdown(null);
                        }}
                        onSelectAspect={(v) => {
                            applyExpandAspect(v);
                            setActiveDropdown(null);
                        }}
                    />
                    <div className={`mx-0.5 h-5 w-px shrink-0 ${isDark ? "bg-white/15" : "bg-zinc-300"}`} />

                    <ImageToolControls params={params} isDark={isDark} label="扩图模型" disabled={loading} />
                </div>
                <div
                    data-expand-composer
                    style={{ width: "min(840px, calc(100vw - 32px))" }}
                    className={`${toolbarBarClass} min-h-[48px] gap-2 px-4 py-2`}
                >
                    <input
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                                event.preventDefault();
                                handleConfirm();
                            }
                        }}
                        placeholder={tUi("描述你想如何扩展画面，不填将基于原图生成")}
                        aria-label={tUi("扩图描述输入")}
                        className={`h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none ${
                            isDark ? "text-zinc-100 placeholder:text-zinc-500" : "text-zinc-800 placeholder:text-zinc-400"
                        }`}
                    />
                    <button
                        type="button"
                        disabled={loading || !hasExpansion}
                        title={hasExpansion ? tUi("开始扩图") : tUi("请先扩展至少一条边")}
                        onClick={handleConfirm}
                        aria-label={tUi("开始扩图")}
                        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-transform hover:scale-105 disabled:cursor-not-allowed disabled:opacity-40 ${
                            isDark ? "bg-white text-black hover:bg-zinc-200" : "bg-zinc-900 text-white hover:bg-black"
                        }`}
                    >
                        {loading ? <Loader2 size={16} className="animate-spin" /> : <ArrowUp size={16} strokeWidth={2.4} />}
                    </button>
                </div>
            </div>
        </div>
    );
}
