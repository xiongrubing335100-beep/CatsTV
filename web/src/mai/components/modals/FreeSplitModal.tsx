import type React from 'react';
import { tUi } from '../../i18n/uiLanguage';
import { useFreeSplit, type CropRect, type FreeSplitModalProps } from './useFreeSplit';
import { createPortal } from 'react-dom';
import {
    X,
    Check,
    Trash2,
    ChevronDown,
    ChevronUp,
    RotateCcw,
    RotateCw,
    FlipHorizontal,
    FlipVertical,
    ZoomIn,
    ZoomOut,
    RefreshCw,
} from 'lucide-react';
import { inputImageToolBtnPrimary } from '../../utils/inputImageToolButtonStyles';
/** 裁切框白色手柄（视觉） */
const CROP_HANDLE_POSITIONS = [
    'left-0 top-0 -translate-x-1/2 -translate-y-1/2',
    'left-1/2 top-0 -translate-x-1/2 -translate-y-1/2',
    'right-0 top-0 translate-x-1/2 -translate-y-1/2',
    'right-0 top-1/2 translate-x-1/2 -translate-y-1/2',
    'right-0 bottom-0 translate-x-1/2 translate-y-1/2',
    'left-1/2 bottom-0 -translate-x-1/2 translate-y-1/2',
    'left-0 bottom-0 -translate-x-1/2 translate-y-1/2',
    'left-0 top-1/2 -translate-x-1/2 -translate-y-1/2',
] as const;


export function FreeSplitModal(props: FreeSplitModalProps) {
    const { isDark, imageUrl } = props;
    const {
        handlePreviewImageError, rememberRatio, imgSize, regions,
        currentRect, drawing, isConfirming, selectedIndex,
        resizing, dragging, tempRect, aspectRatio,
        setAspectRatio, ratioMenuOpen, setRatioMenuOpen, ratioMenuRef,
        toolbarRef, containerRef, imageWrapRef, imgRef,
        imageInteractiveRef, innerDisplaySize, setPan, panRef,
        setIsPanning, panStartRef, panRafIdRef, displayRect,
        onMouseDown, removeRegion, handleConfirm, handleClose,
        onImageLoad, aspectPresets, aspectLabel, handleRotateCW,
        handleRotateCCW, handleFlipH, handleFlipV, handleResetView,
        zoomByFactor, imageViewTransform, getCursorStyle,
    } = useFreeSplit(props);
    if (!props.isOpen) return null;
    const toolbarShell = isDark
        ? 'border-zinc-700/80 bg-[#1a1a1e] shadow-2xl'
        : 'border-zinc-200 bg-white shadow-md';
    const toolbarBtn = isDark
        ? 'flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white'
        : 'flex h-8 w-8 items-center justify-center rounded-lg text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900';
    const toolbarDivider = isDark ? 'mx-1 h-5 w-px bg-zinc-700/80' : 'mx-1 h-5 w-px bg-zinc-200';
    const ratioBtnClass = isDark
        ? ratioMenuOpen
            ? 'border-zinc-600 bg-[#232326] text-zinc-100'
            : 'border-zinc-700/80 bg-zinc-900/60 text-zinc-200 hover:bg-zinc-800/80'
        : ratioMenuOpen
          ? 'border-zinc-300 bg-zinc-100 text-zinc-900'
          : 'border-zinc-200 bg-zinc-50 text-zinc-800 hover:bg-zinc-100';
    const ratioMenuShell = isDark
        ? 'border-zinc-600/90 bg-[#232326] shadow-[0_12px_40px_rgba(0,0,0,0.55)]'
        : 'border-zinc-200 bg-white shadow-md';
    const ratioMenuHeader = isDark
        ? 'border-b border-zinc-700/80 text-zinc-400'
        : 'border-b border-zinc-100 text-zinc-500';
    const ratioMenuItem = (selected: boolean) =>
        selected
            ? isDark
                ? 'bg-white text-zinc-900'
                : 'bg-zinc-900 text-white'
            : isDark
              ? 'text-zinc-200 hover:bg-zinc-700/60'
              : 'text-zinc-700 hover:bg-zinc-100';
    const closeBtnClass = isDark
        ? 'border-white/15 bg-black/45 text-white/90 hover:bg-black/65'
        : 'border-zinc-300 bg-white/90 text-zinc-800 hover:bg-zinc-100';
    const labelMuted = 'text-zinc-500';
    const labelValue = isDark ? 'text-white' : 'text-zinc-900';

    const focusRect = (() => {
        if (drawing && currentRect && currentRect.w >= 2 && currentRect.h >= 2) return currentRect;
        if (selectedIndex !== null && regions[selectedIndex]) {
            const isEditing = resizing?.index === selectedIndex || dragging?.index === selectedIndex;
            return isEditing && tempRect ? tempRect : regions[selectedIndex];
        }
        return null;
    })();

    const showCropMask = Boolean(focusRect && focusRect.w >= 4 && focusRect.h >= 4);

    const renderCropBox = (rect: CropRect, key: string | number, opts: {
        isSelected: boolean;
        showHandles: boolean;
        showMask: boolean;
        index?: number;
    }) => (
        <div
            key={key}
            className="absolute"
            style={{
                left: `${(rect.x / imgSize!.w) * 100}%`,
                top: `${(rect.y / imgSize!.h) * 100}%`,
                width: `${(rect.w / imgSize!.w) * 100}%`,
                height: `${(rect.h / imgSize!.h) * 100}%`,
                border: opts.isSelected ? '1px solid rgba(255,255,255,0.95)' : '1px solid rgba(255,255,255,0.45)',
                boxShadow: opts.showMask ? '0 0 0 100vmax rgba(0,0,0,0.62)' : undefined,
            }}
        >
            {opts.index != null && (
                <>
                    <span className="absolute left-1 top-1 rounded bg-black/50 px-1 py-0.5 text-[10px] font-medium leading-none text-white/90">
                        {opts.index + 1}
                    </span>
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            removeRegion(opts.index!);
                        }}
                        className="pointer-events-auto absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded bg-black/50 text-white/80 hover:bg-red-500/80 hover:text-white"
                        title={tUi("删除")}
                    >
                        <Trash2 size={10} />
                    </button>
                </>
            )}
            {opts.showHandles && (
                <>
                    {CROP_HANDLE_POSITIONS.map((pos, idx) => (
                        <div
                            key={idx}
                            className={`absolute ${pos} h-2 w-2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.35)]`}
                        />
                    ))}
                </>
            )}
        </div>
    );

    const panel = (
        <div
            ref={containerRef}
            className="canvas-fullscreen-tool-modal fixed inset-0 z-[10050] select-none"
            data-free-split-modal data-mai-ui="" data-canvas-keyboard-scope data-canvas-wheel-scroll data-canvas-no-zoom
            role="dialog" aria-modal="true" aria-label="自由裁切"
            onClick={handleClose}
            onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
            }}
            onContextMenu={(e) => e.preventDefault()}
        >
            {/* 背景模糊 + 底色 */}
            <div
                className="absolute inset-0 bg-[#0a0a0c]/92 backdrop-blur-[20px] saturate-110"
                aria-hidden
            />

            {/* 关闭 */}
            <button
                type="button"
                onClick={(e) => {
                    e.stopPropagation();
                    handleClose();
                }}
                className={`fixed right-5 top-5 z-[10054] flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${closeBtnClass}`}
                title={tUi("关闭")}
            >
                <X size={18} strokeWidth={1.75} />
            </button>

            {/* 全屏图片区（仅用于测量布局） */}
            <div
                ref={imageWrapRef}
                className="fixed inset-0 z-[10051] flex items-center justify-center px-6 pb-28 pt-14"
                onClick={(e) => e.stopPropagation()}
                onMouseDown={onMouseDown}
                onContextMenu={(e) => e.preventDefault()}
            >
                {imageUrl && (
                    <img
                        ref={imgRef}
                        src={imageUrl}
                        alt=""
                        className="pointer-events-none absolute h-0 w-0 opacity-0"
                        draggable={false}
                        onLoad={onImageLoad}
                        onError={handlePreviewImageError}
                    />
                )}
            </div>

            {/* 交互裁切层 */}
            {imgSize && displayRect && innerDisplaySize && (
                <div
                    ref={imageInteractiveRef}
                    className="fixed z-[10053] select-none overflow-visible"
                    style={{
                        left: displayRect.left,
                        top: displayRect.top,
                        width: displayRect.width,
                        height: displayRect.height,
                        transformOrigin: '0 0',
                        cursor: getCursorStyle(),
                    }}
                    onMouseDown={onMouseDown}
                    onMouseLeave={() => {
                        if (!panStartRef.current) return;
                        if (panRafIdRef.current != null) {
                            cancelAnimationFrame(panRafIdRef.current);
                            panRafIdRef.current = null;
                        }
                        setPan(panRef.current);
                        panStartRef.current = null;
                        setIsPanning(false);
                    }}
                    onContextMenu={(e) => e.preventDefault()}
                    onClick={(e) => e.stopPropagation()}
                    aria-hidden
                >
                    <div
                        className="absolute left-1/2 top-1/2"
                        style={{
                            width: innerDisplaySize.width,
                            height: innerDisplaySize.height,
                            marginLeft: -innerDisplaySize.width / 2,
                            marginTop: -innerDisplaySize.height / 2,
                            transform: imageViewTransform,
                            transformOrigin: 'center center',
                        }}
                    >
                        {imageUrl && (
                            <img
                                src={imageUrl}
                                alt={tUi("裁切源")}
                                className="block h-full w-full object-contain pointer-events-none select-none"
                                draggable={false}
                                onError={handlePreviewImageError}
                            />
                        )}
                        <div className="absolute inset-0 pointer-events-none">
                            {regions.map((r, i) => {
                                const isSelected = selectedIndex === i;
                                const isEditing = isSelected && (resizing?.index === i || dragging?.index === i);
                                const rect = isEditing && tempRect ? tempRect : r;
                                const isFocus = Boolean(
                                    focusRect &&
                                        (focusRect === rect ||
                                            (rect.x === focusRect.x &&
                                                rect.y === focusRect.y &&
                                                rect.w === focusRect.w &&
                                                rect.h === focusRect.h)),
                                );
                                return renderCropBox(rect, i, {
                                    isSelected,
                                    showHandles: isSelected && !isEditing,
                                    showMask: isFocus && showCropMask,
                                    index: i,
                                });
                            })}
                            {currentRect &&
                                currentRect.w >= 2 &&
                                currentRect.h >= 2 &&
                                renderCropBox(currentRect, 'drawing', {
                                    isSelected: true,
                                    showHandles: false,
                                    showMask: showCropMask,
                                })}
                        </div>
                    </div>
                </div>
            )}

            {/* 底部工具栏 */}
            <div
                ref={toolbarRef}
                className={`fixed bottom-6 left-1/2 z-[10054] flex w-max max-w-[calc(100vw-2rem)] flex-wrap justify-center whitespace-nowrap -translate-x-1/2 items-center gap-2 overflow-visible rounded-2xl border px-3 py-2 ${toolbarShell}`}
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
            >
                {/* 裁剪比例 */}
                <div ref={ratioMenuRef} className="relative z-[110]">
                    <button
                        type="button"
                        onClick={() => setRatioMenuOpen((o) => !o)}
                        className={`flex h-9 items-center gap-2 rounded-xl border px-3 text-xs transition-colors ${ratioBtnClass}`}
                    >
                        <span className={labelMuted}>{tUi("裁剪比例")}</span>
                        <span className={`font-medium ${labelValue}`}>{tUi(aspectLabel)}</span>
                        {ratioMenuOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>
                    {ratioMenuOpen && (
                        <div className={`absolute bottom-full left-0 z-[110] mb-2 w-52 overflow-hidden rounded-xl border py-1 ${ratioMenuShell}`}>
                            <div className={`px-3 py-2 text-[11px] font-medium ${ratioMenuHeader}`}>
                                {tUi("裁剪比例")}</div>
                            {aspectPresets.map((preset) => {
                                const selected = aspectRatio === preset.value;
                                return (
                                    <button
                                        key={tUi(preset.label)}
                                        type="button"
                                        onClick={() => {
                                            rememberRatio(preset.value);
                                            setAspectRatio(preset.value);
                                            setRatioMenuOpen(false);
                                        }}
                                        className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors ${ratioMenuItem(selected)}`}
                                    >
                                        <span>{tUi(preset.label)}</span>
                                        {selected && <Check size={14} />}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>

                <div className={toolbarDivider} />

                {/* 调整 */}
                <div className="flex items-center gap-0.5">
                    <span className={`mr-1 text-[11px] ${labelMuted}`}>{tUi("调整")}</span>
                    <button type="button" className={toolbarBtn} onClick={() => zoomByFactor(0.85)} title={tUi("缩小")}>
                        <ZoomOut size={16} strokeWidth={1.5} />
                    </button>
                    <button type="button" className={toolbarBtn} onClick={() => zoomByFactor(1.15)} title={tUi("放大")}>
                        <ZoomIn size={16} strokeWidth={1.5} />
                    </button>
                    <button type="button" className={toolbarBtn} onClick={handleRotateCCW} title={tUi("逆时针旋转")}>
                        <RotateCcw size={16} strokeWidth={1.5} />
                    </button>
                    <button type="button" className={toolbarBtn} onClick={handleFlipV} title={tUi("垂直翻转")}>
                        <FlipVertical size={16} strokeWidth={1.5} />
                    </button>
                    <button type="button" className={toolbarBtn} onClick={handleRotateCW} title={tUi("顺时针旋转")}>
                        <RotateCw size={16} strokeWidth={1.5} />
                    </button>
                    <button type="button" className={toolbarBtn} onClick={handleFlipH} title={tUi("水平翻转")}>
                        <FlipHorizontal size={16} strokeWidth={1.5} />
                    </button>
                    <button type="button" className={toolbarBtn} onClick={handleResetView} title={tUi("重置")}>
                        <RefreshCw size={15} strokeWidth={1.5} />
                    </button>
                </div>

                <div className={toolbarDivider} />

                {/* 确认 */}
                <button
                    type="button"
                    onClick={handleConfirm}
                    disabled={regions.length === 0 || isConfirming}
                    className={`flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-4 text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-40 ${inputImageToolBtnPrimary(isDark)}`}
                >
                    <Check size={14} />
                    {isConfirming ? tUi("处理中…") : regions.length > 0 ? tUi("确认修改 ({0})", regions.length) : tUi("确认修改")}
                </button>
            </div>
        </div>
    );

    return createPortal(panel, document.body);
}
