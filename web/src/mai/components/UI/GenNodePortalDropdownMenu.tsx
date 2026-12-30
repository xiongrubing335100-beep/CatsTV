/**
 * 生成节点底栏下拉：Portal 挂 body + fixed，避免 absolute 展开撑高滚动容器或穿透节点 UI
 */
import React, { useRef, useCallback, useLayoutEffect, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { scrollDropdownMenuToSelected } from '../../utils/dropdownScrollToSelected';
import { bindVerticalEdgeFade } from '../../utils/scrollEdgeFade';
const MODEL_CHANNEL_RAIL_WIDTH = 108;

function roundPx(n: number): number {
    return Math.round(n);
}

export const GenNodePortalDropdownMenu: React.FC<{
    open: boolean;
    anchorRef: React.RefObject<HTMLElement | null>;
    isDark: boolean;
    className?: string;
    minWidth?: number;
    /** 固定菜单宽度（px）；设置后不再随锚点按钮宽度变化 */
    menuWidth?: number;
    maxHeight?: number;
    placement?: 'above' | 'auto';
    /** 水平对齐锚点：center 使菜单以触发钮中心为基准（比例长条等） */
    align?: 'left' | 'center';
    scrollToSelectedKey?: string | number;
    /** 打开时横向滚到选中项的对齐方式；比例长条用 center */
    scrollInline?: ScrollLogicalPosition;
    /** 同族模型 ID（如 GPT Image 2 系列），选中时滚到族内首项以保持整组可见 */
    scrollFamilyIds?: readonly string[];
    /** 下拉选项顺序，与 DOM 一致 */
    orderedOptionKeys?: readonly string[];
    onWheel?: (e: React.WheelEvent) => void;
    /** 固定在列表上方，不随选项滚动；列表在其下裁切 */
    header?: React.ReactNode;
    /** 固定在列表下方，不随选项滚动（如模型面板底部 API 路由/传图脚注） */
    footer?: React.ReactNode;
    /** 固定在左侧的渠道竖栏（双栏联动模式） */
    sidebar?: React.ReactNode;
    /** 叠在另一层浮层上时抬高，默认与模型菜单相同 */
    zIndex?: number;
    children: React.ReactNode;
}> = ({
    open,
    anchorRef,
    isDark,
    className = '',
    minWidth = 192,
    menuWidth,
    maxHeight = 256,
    placement = 'above',
    align = 'left',
    scrollToSelectedKey,
    scrollInline,
    scrollFamilyIds,
    orderedOptionKeys,
    onWheel,
    header,
    footer,
    sidebar,
    zIndex = 10200,
    children,
}) => {
    const menuRef = useRef<HTMLDivElement>(null);
    const placementRef = useRef<'above' | 'below'>('above');
    const lastBoxKeyRef = useRef('');
    const scrollingRef = useRef(false);
    const scrollIdleTimerRef = useRef(0);
    const didScrollToSelectedRef = useRef(false);
    const scrollOptsRef = useRef({
        scrollToSelectedKey,
        scrollInline,
        scrollFamilyIds,
        orderedOptionKeys,
    });
    scrollOptsRef.current = {
        scrollToSelectedKey,
        scrollInline,
        scrollFamilyIds,
        orderedOptionKeys,
    };

    const lockPlacement = useCallback(() => {
        const anchor = anchorRef.current;
        if (!anchor || typeof window === 'undefined') return;
        const rect = anchor.getBoundingClientRect();
        const gap = (className || '').includes('qiaodoumayi-gen-video-settings-panel') ? 14 : 4;
        const viewportPad = 8;
        const spaceBelow = window.innerHeight - rect.bottom - gap - viewportPad;
        const spaceAbove = rect.top - gap - viewportPad;
        if (placement === 'above') {
            placementRef.current = 'above';
        } else {
            placementRef.current =
                spaceAbove >= maxHeight || spaceAbove >= spaceBelow ? 'above' : 'below';
        }
    }, [anchorRef, className, maxHeight, placement]);

    const syncPosition = useCallback(() => {
        const anchor = anchorRef.current;
        const menu = menuRef.current;
        if (!anchor || !menu || !open || typeof window === 'undefined') return;
        if (scrollingRef.current) return;

        const rect = anchor.getBoundingClientRect();
        const gap = (className || '').includes('qiaodoumayi-gen-video-settings-panel') ? 14 : 4;
        const viewportPad = 8;
        const spaceBelow = window.innerHeight - rect.bottom - gap - viewportPad;
        const spaceAbove = rect.top - gap - viewportPad;
        const openAbove = placementRef.current === 'above';
        const nextMaxHeight = roundPx(
            Math.min(Math.max(openAbove ? spaceAbove : spaceBelow, 120), maxHeight),
        );
        const viewportWidth = document.documentElement.clientWidth;
        const availableWidth = Math.max(0, viewportWidth - viewportPad * 2);
        const resolvedMenuWidth = sidebar != null
            ? Math.max(menuWidth ?? 260, 388)
            : menuWidth;
        const fixedWidth = resolvedMenuWidth == null ? '' : `${Math.min(resolvedMenuWidth, availableWidth)}px`;
        const nextMinWidth = fixedWidth || `${Math.min(Math.max(rect.width, minWidth), availableWidth)}px`;
        const nextMaxWidth = fixedWidth || `${availableWidth}px`;
        if (menu.style.position !== 'fixed') menu.style.position = 'fixed';
        if (menu.style.width !== fixedWidth) menu.style.width = fixedWidth;
        if (menu.style.minWidth !== nextMinWidth) menu.style.minWidth = nextMinWidth;
        if (menu.style.maxWidth !== nextMaxWidth) menu.style.maxWidth = nextMaxWidth;
        const renderedWidth = menu.getBoundingClientRect().width;
        const centerOffset = align === 'center' ? renderedWidth / 2 : 0;
        const preferredLeft = align === 'center'
            ? rect.left + rect.width / 2
            : rect.left - (sidebar != null ? MODEL_CHANNEL_RAIL_WIDTH : 0);
        const nextLeft = roundPx(Math.max(viewportPad + centerOffset,
            Math.min(preferredLeft, viewportWidth - viewportPad - renderedWidth + centerOffset)));
        const nextEdge = roundPx(
            openAbove ? window.innerHeight - rect.top + gap : rect.bottom + gap,
        );
        const boxKey = [
            nextLeft,
            nextEdge,
            nextMaxHeight,
            menuWidth ?? roundPx(Math.max(rect.width, minWidth)),
            openAbove ? 'a' : 'b',
            align,
            renderedWidth,
        ].join('|');
        if (lastBoxKeyRef.current === boxKey) return;
        lastBoxKeyRef.current = boxKey;

        if (align === 'center') {
            menu.style.left = `${nextLeft}px`;
            menu.style.transform = 'translateX(-50%)';
        } else {
            menu.style.left = `${nextLeft}px`;
            menu.style.transform = '';
        }
        menu.style.zIndex = String(zIndex);
        menu.style.maxHeight = `${nextMaxHeight}px`;

        if (openAbove) {
            menu.style.top = '';
            menu.style.bottom = `${nextEdge}px`;
        } else {
            menu.style.bottom = '';
            menu.style.top = `${nextEdge}px`;
        }
    }, [align, anchorRef, className, maxHeight, menuWidth, minWidth, open, sidebar, zIndex]);

    useLayoutEffect(() => {
        if (!open) {
            lastBoxKeyRef.current = '';
            didScrollToSelectedRef.current = false;
            scrollingRef.current = false;
            return;
        }
        lockPlacement();
        lastBoxKeyRef.current = '';
        syncPosition();
        if (!didScrollToSelectedRef.current) {
            const opts = scrollOptsRef.current;
            scrollDropdownMenuToSelected(menuRef.current, {
                selectedKey:
                    opts.scrollToSelectedKey != null ? String(opts.scrollToSelectedKey) : undefined,
                familyIds: opts.scrollFamilyIds,
                orderedOptionKeys: opts.orderedOptionKeys,
                scrollInline: opts.scrollInline,
            });
            didScrollToSelectedRef.current = true;
        }
        let rafId = 0;
        const tick = () => {
            syncPosition();
            rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(rafId);
    }, [open, lockPlacement, syncPosition]);

    useEffect(() => {
        if (!open) return;
        const menu = menuRef.current;
        if (!menu) return;
        const markScrolling = () => {
            scrollingRef.current = true;
            window.clearTimeout(scrollIdleTimerRef.current);
            scrollIdleTimerRef.current = window.setTimeout(() => {
                scrollingRef.current = false;
            }, 160);
        };
        const onWheelNative = (e: WheelEvent) => {
            markScrolling();
            const t = e.target;
            // 时长滚轮/横向渠道胶囊条自己处理；capture 里 stop 会导致子级收不到 wheel
            if (
                t instanceof Element &&
                t.closest('.qiaodoumayi-gen-video-duration-pills, .qiaodoumayi-gen-sliding-wheel, .model-channel-pills-strip')
            ) {
                return;
            }
            e.stopPropagation();
        };
        const scroller = menu.querySelector<HTMLElement>('[data-dropdown-list-scroll]') ?? menu;
        const unbindFade = scroller !== menu ? bindVerticalEdgeFade(scroller, 24) : null;
        menu.addEventListener('wheel', onWheelNative, { capture: true, passive: true });
        scroller.addEventListener('scroll', markScrolling, { passive: true });
        return () => {
            unbindFade?.();
            menu.removeEventListener('wheel', onWheelNative, true);
            scroller.removeEventListener('scroll', markScrolling);
            window.clearTimeout(scrollIdleTimerRef.current);
        };
    }, [open]);

    if (!open || typeof document === 'undefined') return null;

    const hasHeader = header != null;
    const hasFooter = footer != null;
    const hasSidebar = sidebar != null;
    const useScrollWrapper = hasHeader || hasFooter;
    return createPortal(
        <div
            ref={menuRef}
            data-gen-node-portal-dropdown="true" data-mai-ui="" data-mai-popover data-canvas-keyboard-scope data-canvas-wheel-scroll data-canvas-no-zoom
            data-scrollable={useScrollWrapper || hasSidebar ? undefined : 'true'}
            className={`node-dropdown-menu rounded-lg shadow-xl p-1 border overscroll-contain scrollbar-hide ${
                hasSidebar
                    ? 'model-channel-menu model-channel-split'
                    : useScrollWrapper
                        ? 'flex min-h-0 flex-col overflow-hidden'
                        : 'overflow-y-auto'
            } ${
                isDark ? 'bg-[#1f1f1f] border-zinc-700 is-dark' : 'bg-white border-zinc-200'
            } ${className}`}
            style={{ overscrollBehavior: 'contain' }}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onWheel={(e) => {
                e.stopPropagation();
                onWheel?.(e);
            }}
        >
            {hasSidebar ? (
                <>
                    {sidebar}
                    <div className="model-channel-main">
                        {hasHeader ? <div className="shrink-0">{header}</div> : null}
                        <div
                            data-dropdown-list-scroll
                            data-scrollable="true"
                            className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-hide"
                            style={{ overscrollBehavior: 'contain' }}
                        >
                            {children}
                        </div>
                        {hasFooter ? <div className="shrink-0">{footer}</div> : null}
                    </div>
                </>
            ) : (
                <>
                    {hasHeader ? <div className="shrink-0">{header}</div> : null}
                    {useScrollWrapper ? (
                        <div
                            data-dropdown-list-scroll
                            data-scrollable="true"
                            className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-hide"
                            style={{ overscrollBehavior: 'contain' }}
                        >
                            {children}
                        </div>
                    ) : (
                        children
                    )}
                    {hasFooter ? <div className="shrink-0">{footer}</div> : null}
                </>
            )}
        </div>,
        anchorRef.current?.closest('dialog') || document.body,
    );
};
