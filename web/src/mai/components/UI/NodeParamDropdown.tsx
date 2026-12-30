/**
 * 节点参数下拉（与 VideoModelDropdown / 视觉反推一致：Portal + 默认向下展开）
 */
import React, { useRef, useCallback, useLayoutEffect, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, X } from 'lucide-react';
import { scrollDropdownMenuToSelected, DROPDOWN_OPTION_SELECTED_ATTR } from '../../utils/dropdownScrollToSelected';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


const BUBBLE_VISIBLE_COUNT = 4;
const BUBBLE_EDGE_FADE = 48;

function applyBubbleWindow(menu: HTMLElement, track: HTMLElement) {
    const buttons = [...track.querySelectorAll<HTMLButtonElement>(':scope > button')];
    if (buttons.length <= BUBBLE_VISIBLE_COUNT) {
        menu.style.width = '';
        menu.style.maxWidth = 'min(520px, calc(100vw - 16px))';
        return;
    }
    const padLeft = Number.parseFloat(getComputedStyle(track).paddingLeft) || 0;
    const first = buttons[0].getBoundingClientRect();
    const fourth = buttons[BUBBLE_VISIBLE_COUNT - 1].getBoundingClientRect();
    const width = Math.ceil(padLeft + (fourth.right - first.left) + BUBBLE_EDGE_FADE);
    menu.style.width = `${width}px`;
    menu.style.maxWidth = `min(${width}px, calc(100vw - 16px))`;
}

function syncBubbleFade(menu: HTMLElement, track: HTMLElement) {
    const overflowLeft = track.scrollLeft > 1;
    const overflowRight = track.scrollWidth - track.clientWidth - track.scrollLeft > 1;
    track.dataset.bubbleScrollable = String(overflowLeft || overflowRight);
    menu.style.setProperty('--bubble-fade-left', overflowLeft ? `${BUBBLE_EDGE_FADE}px` : '0px');
    menu.style.setProperty('--bubble-fade-right', overflowRight ? `${BUBBLE_EDGE_FADE}px` : '0px');
}

function revealSelectedBubble(track: HTMLElement) {
    const selected = track.querySelector<HTMLElement>(`button[${DROPDOWN_OPTION_SELECTED_ATTR}="true"]`);
    if (!selected || track.scrollWidth <= track.clientWidth + 1) return;
    const view = track.getBoundingClientRect();
    const item = selected.getBoundingClientRect();
    if (item.left < view.left + BUBBLE_EDGE_FADE) track.scrollLeft += item.left - view.left - BUBBLE_EDGE_FADE;
    else if (item.right > view.right - BUBBLE_EDGE_FADE) track.scrollLeft += item.right - view.right + BUBBLE_EDGE_FADE;
}

export type NodeDropdownActive = { nodeId: string; type: string } | null;

export interface NodeParamOption {
    value: string;
    label: string;
    disabled?: boolean;
}

export interface NodeParamDropdownProps {
    id?: string;
    scopeId: string;
    dropdownType: string;
    value: string;
    /** Shown when value is not in options, instead of falling back to the first row. */
    unmatchedLabel?: string;
    options: NodeParamOption[];
    /** Session names and other user-authored options are data, not interface labels. */
    translateLabels?: boolean;
    isDark: boolean;
    activeDropdown: NodeDropdownActive;
    setActiveDropdown: React.Dispatch<React.SetStateAction<NodeDropdownActive>>;
    onSelect: (value: string) => void;
    /** Removes a row from this menu only; the caller decides what data survives. */
    onOptionDismiss?: (value: string) => void;
    disabled?: boolean;
    className?: string;
    ariaLabel?: string;
    /** below：始终向下；above：始终向上；auto：空间不足时向上翻转 */
    menuPlacement?: 'below' | 'above' | 'auto';
    menuAlign?: 'start' | 'end';
    /** 气泡在所属菜单外横向展开，空间不足时回退到触发器附近。 */
    menuLayout?: 'list' | 'bubbles';
    /** Canvas anchors can move with transforms; stationary panels only need layout events. */
    trackAnchorAnimation?: boolean;
    minMenuWidth?: number;
    menuZIndex?: number;
    /** 菜单最大高度（px）；未设时仅受视口空间限制 */
    maxMenuHeight?: number;
    menuClassName?: string;
    /** bare：无框文字触发器（情绪调节工具条） */
    buttonVariant?: 'default' | 'bare';
    buttonClassName?: string;
    buttonTitle?: string;
    captureEscape?: boolean;
}

export function NodeParamDropdown({
    id,
    scopeId,
    dropdownType,
    value,
    unmatchedLabel,
    options,
    translateLabels = true,
    isDark,
    activeDropdown,
    setActiveDropdown,
    onSelect,
    onOptionDismiss,
    disabled = false,
    className = '',
    ariaLabel,
    menuPlacement = 'below',
    menuAlign = 'start',
    menuLayout = 'list',
    trackAnchorAnimation = true,
    minMenuWidth = 88,
    menuZIndex,
    maxMenuHeight,
    menuClassName = '',
    buttonVariant = 'default',
    buttonClassName = '',
    buttonTitle,
    captureEscape = false,
}: NodeParamDropdownProps) {
    useUiLanguage();
    const resolvedMenuZIndex = menuZIndex ?? 11000;
    const isOpen = activeDropdown?.nodeId === scopeId && activeDropdown.type === dropdownType;
    const selected = options.find((o) => o.value === value);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const bubbleTrackRef = useRef<HTMLDivElement>(null);
    const revealedBubbleRef = useRef(false);
    const focusMenuOnOpen = useRef(false);
    const placementRef = useRef<'below' | 'above'>('below');
    const menuMinWidthRef = useRef(minMenuWidth);

    const getAnchorRect = useCallback(() => {
        const button = buttonRef.current!;
        const parent = menuLayout === 'bubbles' ? button.closest('.node-dropdown-menu, .harness-picker') : null;
        const rect = (parent || button).getBoundingClientRect();
        return parent && rect.top < 68 && window.innerHeight - rect.bottom < 68
            ? button.getBoundingClientRect() : rect;
    }, [menuLayout]);

    const lockPlacement = useCallback(() => {
        const btn = buttonRef.current;
        if (!btn || typeof window === 'undefined') return;
        const rect = getAnchorRect();
        const gap = 4;
        const viewportPad = 8;
        const estimatedMenuHeight = menuLayout === 'bubbles' ? 60 : Math.max(options.length, 1) * 34 + 16;
        const spaceBelow = window.innerHeight - rect.bottom - gap - viewportPad;
        const spaceAbove = rect.top - gap - viewportPad;
        if (menuLayout === 'bubbles') {
            placementRef.current = spaceAbove >= estimatedMenuHeight || spaceAbove >= spaceBelow ? 'above' : 'below';
        } else if (menuPlacement === 'below') {
            placementRef.current = 'below';
        } else if (menuPlacement === 'above') {
            placementRef.current = 'above';
        } else {
            placementRef.current =
                spaceBelow >= estimatedMenuHeight || spaceBelow >= spaceAbove ? 'below' : 'above';
        }
        menuMinWidthRef.current = menuLayout === 'bubbles' ? 0 : Math.max(rect.width, minMenuWidth);
    }, [options.length, menuPlacement, minMenuWidth, menuLayout, getAnchorRect]);

    const syncMenuPosition = useCallback(() => {
        const btn = buttonRef.current;
        const menu = menuRef.current;
        if (!btn || !menu || typeof window === 'undefined') return;
        const rect = getAnchorRect();
        const gap = 4;
        const viewportPad = 8;
        const openBelow = placementRef.current === 'below';
        menu.style.position = 'fixed';
        menu.style.left = `${rect.left}px`;
        menu.style.minWidth = `${menuMinWidthRef.current}px`;
        if (menuLayout === 'bubbles' && bubbleTrackRef.current) applyBubbleWindow(menu, bubbleTrackRef.current);
        else menu.style.maxWidth = 'calc(100vw - 16px)';
        let menuLayer = resolvedMenuZIndex;
        for (let parent = btn.parentElement; parent; parent = parent.parentElement) {
            const layer = Number.parseInt(getComputedStyle(parent).zIndex, 10);
            if (Number.isFinite(layer)) menuLayer = Math.max(menuLayer, layer + 1);
        }
        menu.style.zIndex = String(menuLayer);
        menu.style.visibility = 'visible';
        const cap =
            typeof maxMenuHeight === 'number' && maxMenuHeight > 0 ? maxMenuHeight : Number.POSITIVE_INFINITY;
        if (openBelow) {
            menu.style.top = `${rect.bottom + gap}px`;
            menu.style.bottom = '';
            menu.style.maxHeight = `${Math.min(Math.max(window.innerHeight - rect.bottom - gap - viewportPad, 120), cap)}px`;
        } else {
            menu.style.top = '';
            menu.style.bottom = `${window.innerHeight - rect.top + gap}px`;
            menu.style.maxHeight = `${Math.min(Math.max(rect.top - gap - viewportPad, 120), cap)}px`;
        }
        if (menuLayout === 'bubbles' && bubbleTrackRef.current) syncBubbleFade(menu, bubbleTrackRef.current);
        const width = menu.getBoundingClientRect().width;
        const left = menuLayout === 'bubbles' ? rect.left + (rect.width - width) / 2 : menuAlign === 'end' ? rect.right - width : rect.left;
        menu.style.left = `${Math.max(viewportPad, Math.min(left, window.innerWidth - width - viewportPad))}px`;
    }, [resolvedMenuZIndex, maxMenuHeight, menuAlign, menuLayout, getAnchorRect]);

    useEffect(() => {
        const menu = menuRef.current;
        const track = bubbleTrackRef.current;
        if (!isOpen || menuLayout !== 'bubbles' || !menu || !track) return;
        const syncEdgeFade = () => syncBubbleFade(menu, track);
        syncEdgeFade();
        const observer = new ResizeObserver(syncEdgeFade);
        observer.observe(track);
        track.addEventListener('scroll', syncEdgeFade);
        const scroll = (event: WheelEvent) => {
            if (event.ctrlKey || track.scrollWidth <= track.clientWidth) return;
            event.preventDefault();
            event.stopPropagation();
            track.scrollLeft += Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        };
        let drag: { pointerId: number; x: number; scrollLeft: number } | null = null;
        let suppressClick = false;
        const startDrag = (event: PointerEvent) => {
            suppressClick = false;
            if (event.pointerType !== 'mouse' || event.button !== 0 || track.scrollWidth <= track.clientWidth) return;
            event.preventDefault();
            drag = { pointerId: event.pointerId, x: event.clientX, scrollLeft: track.scrollLeft };
        };
        const moveDrag = (event: PointerEvent) => {
            if (!drag || event.pointerId !== drag.pointerId) return;
            const delta = event.clientX - drag.x;
            if (!suppressClick && Math.abs(delta) < 6) return;
            if (!suppressClick) {
                track.setPointerCapture(event.pointerId);
                track.dataset.bubbleDragging = 'true';
                suppressClick = true;
            }
            event.preventDefault();
            track.scrollLeft = drag.scrollLeft - delta;
        };
        const endDrag = (event: PointerEvent) => {
            if (!drag || event.pointerId !== drag.pointerId) return;
            if (track.hasPointerCapture(event.pointerId)) track.releasePointerCapture(event.pointerId);
            drag = null;
            delete track.dataset.bubbleDragging;
            if (event.type === 'pointercancel') suppressClick = false;
        };
        const cancelDragClick = (event: MouseEvent) => {
            if (!suppressClick) return;
            suppressClick = false;
            event.preventDefault();
            event.stopPropagation();
        };
        track.addEventListener('wheel', scroll, { capture: true, passive: false });
        track.addEventListener('pointerdown', startDrag);
        window.addEventListener('pointermove', moveDrag);
        window.addEventListener('pointerup', endDrag);
        window.addEventListener('pointercancel', endDrag);
        track.addEventListener('click', cancelDragClick, true);
        return () => {
            track.removeEventListener('wheel', scroll, true);
            track.removeEventListener('pointerdown', startDrag);
            window.removeEventListener('pointermove', moveDrag);
            window.removeEventListener('pointerup', endDrag);
            window.removeEventListener('pointercancel', endDrag);
            track.removeEventListener('click', cancelDragClick, true);
            track.removeEventListener('scroll', syncEdgeFade);
            observer.disconnect();
        };
    }, [isOpen, menuLayout, options.length]);

    useLayoutEffect(() => {
        if (!isOpen) {
            revealedBubbleRef.current = false;
            return;
        }
        lockPlacement();
        syncMenuPosition();
        if (menuLayout === 'bubbles' && menuRef.current && bubbleTrackRef.current && !revealedBubbleRef.current) {
            revealSelectedBubble(bubbleTrackRef.current);
            revealedBubbleRef.current = true;
            syncBubbleFade(menuRef.current, bubbleTrackRef.current);
        }
        scrollDropdownMenuToSelected(menuRef.current);
        if (focusMenuOnOpen.current) {
            (menuRef.current?.querySelector<HTMLButtonElement>(`button[${DROPDOWN_OPTION_SELECTED_ATTR}="true"]:not(:disabled)`) ?? menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus({ preventScroll: true });
            focusMenuOnOpen.current = false;
        }
        // Nested portal menus can move with the canvas without resize or scroll events.
        if (!trackAnchorAnimation && !buttonRef.current?.closest('.node-dropdown-menu')) {
            const observer = new ResizeObserver(syncMenuPosition);
            if (buttonRef.current) observer.observe(buttonRef.current);
            if (menuRef.current) observer.observe(menuRef.current);
            window.addEventListener('resize', syncMenuPosition);
            window.addEventListener('scroll', syncMenuPosition, true);
            return () => {
                observer.disconnect();
                window.removeEventListener('resize', syncMenuPosition);
                window.removeEventListener('scroll', syncMenuPosition, true);
            };
        }
        let rafId = 0;
        const tick = () => {
            syncMenuPosition();
            rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(rafId);
    }, [isOpen, lockPlacement, syncMenuPosition, value, options.length, trackAnchorAnimation, menuLayout]);

    useEffect(() => {
        if (!isOpen) return;
        const handlePointerDownOutside = (event: MouseEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (buttonRef.current?.contains(target)) return;
            if (menuRef.current?.contains(target)) return;
            setActiveDropdown(null);
        };
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            setActiveDropdown(null);
            buttonRef.current?.focus({ preventScroll: true });
        };
        document.addEventListener('mousedown', handlePointerDownOutside, true);
        document.addEventListener('keydown', handleEscape, captureEscape || menuLayout === 'bubbles');
        return () => {
            document.removeEventListener('mousedown', handlePointerDownOutside, true);
            document.removeEventListener('keydown', handleEscape, captureEscape || menuLayout === 'bubbles');
        };
    }, [isOpen, setActiveDropdown, menuLayout, captureEscape]);

    const displayLabel = selected?.label ?? unmatchedLabel ?? options[0]?.label ?? value;

    const optionRows = options.length === 0 ? (
        <div className={`px-2 py-1.5 text-xs rounded-lg whitespace-nowrap ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>
            {tUi("无选项")}</div>
    ) : options.map((opt, index) => {
        const selected = value === opt.value;
        const rowClass = `w-full flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-left text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
            isDark ? 'hover:bg-zinc-800 text-zinc-300' : 'hover:bg-zinc-100 text-zinc-700'
        } ${selected ? (isDark ? 'bg-zinc-800 text-white' : 'bg-zinc-100 text-zinc-900') : ''}`;
        const choose = (event: React.MouseEvent) => {
            event.stopPropagation();
            onSelect(opt.value);
            setActiveDropdown(null);
            buttonRef.current?.focus({ preventScroll: true });
        };
        const label = <>
            <span className="font-medium whitespace-nowrap">{!translateLabels ? opt.label : tUi(opt.label)}</span>
        </>;
        if (!onOptionDismiss) return <button key={opt.value} data-dropdown-option-key={opt.value} type="button" disabled={opt.disabled} style={menuLayout === 'bubbles' ? { animationDelay: `${Math.min(index, 6) * 22}ms` } : undefined} {...(selected ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})} onClick={choose} className={rowClass}>{label}</button>;
        return <div key={opt.value} className={rowClass} {...(selected ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}>
            <button type="button" disabled={opt.disabled} className="flex min-w-0 flex-1 items-center gap-1.5 text-left disabled:opacity-40 disabled:cursor-not-allowed" onClick={choose}>{label}</button>
            <button type="button" className="sg-page-dismiss" aria-label={tUi("从列表移除 {0}", opt.label)} title={tUi("只从列表移除，已生成的作品仍保留")} onClick={(event) => { event.stopPropagation(); onOptionDismiss(opt.value); }}><X size={12} /></button>
        </div>;
    });

    const menuContent = isOpen ? (
        <div
            data-mai-popover data-mai-ui="" data-canvas-keyboard-scope data-canvas-wheel-scroll data-canvas-no-zoom
            ref={menuRef}
            data-model-select-area={menuLayout === 'bubbles' ? 'true' : undefined}
            className={`node-dropdown-menu text-node-chat-model-menu rounded-xl shadow-xl p-1.5 border overflow-y-auto scrollbar-hide ${
                isDark ? 'border-zinc-700' : 'border-zinc-200'
            } ${isDark ? 'is-dark' : ''} ${menuClassName}`}
            style={{
                position: 'fixed',
                visibility: 'hidden',
                zIndex: resolvedMenuZIndex,
                backgroundColor: isDark ? '#1f1f1f' : '#ffffff',
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
        >
            {menuLayout === 'bubbles' ? <div ref={bubbleTrackRef} className="model-source-bubbles-track nowheel">{optionRows}</div> : optionRows}
        </div>
    ) : null;

    return (
        <div className={`relative overflow-visible shrink-0 ${className}`} data-model-select-area
            onBlur={(event) => {
                if (isOpen && (!event.relatedTarget || (!event.currentTarget.contains(event.relatedTarget) && !menuRef.current?.contains(event.relatedTarget)))) setActiveDropdown(null);
            }}
            onKeyDown={(event) => {
                if ((['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || (menuLayout === 'bubbles' && ['ArrowLeft', 'ArrowRight'].includes(event.key))) && !disabled) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (!isOpen) {
                        focusMenuOnOpen.current = true;
                        setActiveDropdown({ nodeId: scopeId, type: dropdownType });
                        return;
                    }
                    const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
                    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : current < 0 ? 0 : (current + (event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
                    buttons[next]?.focus();
                    return;
                }
                if (event.key !== 'Escape' || !isOpen) return;
                event.preventDefault();
                event.stopPropagation();
                setActiveDropdown(null);
                buttonRef.current?.focus();
            }}>
            <button
                id={id}
                ref={buttonRef}
                type="button"
                disabled={disabled}
                title={buttonTitle ?? (!translateLabels ? displayLabel : tUi(displayLabel))}
                aria-label={ariaLabel ? tUi(ariaLabel) : undefined}
                aria-expanded={isOpen}
                aria-haspopup="true"
                onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (disabled) return;
                    focusMenuOnOpen.current = !isOpen && e.detail === 0;
                    setActiveDropdown(isOpen ? null : { nodeId: scopeId, type: dropdownType });
                }}
                onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                }}
                className={`node-dropdown-button w-full min-w-0 flex items-center justify-between gap-1 text-xs outline-none transition-colors text-node-chat-select ${
                    buttonVariant === 'bare'
                        ? 'border-0 bg-transparent px-1 py-1'
                        : 'rounded border px-2 py-1'
                } ${
                    disabled
                        ? isDark
                            ? 'opacity-50 cursor-not-allowed bg-transparent text-white/50 border-transparent'
                            : 'opacity-50 cursor-not-allowed bg-zinc-100 text-zinc-400 border-zinc-200'
                        : buttonVariant === 'bare'
                          ? isDark
                            ? 'text-white/75 hover:text-white cursor-pointer'
                            : 'text-zinc-700 hover:text-zinc-900 cursor-pointer'
                          : isDark
                            ? 'bg-transparent hover:bg-white/5 text-white border-white/30 cursor-pointer'
                            : 'bg-white border-zinc-300 text-zinc-800 cursor-pointer'
                } ${buttonClassName}`}
            >
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                    <span className="truncate min-w-0">{!translateLabels ? displayLabel : tUi(displayLabel)}</span>
                </span>
                <ChevronDown size={14} className={`shrink-0 opacity-70 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
            </button>
            {menuContent && typeof document !== 'undefined' ? createPortal(menuContent, buttonRef.current?.closest('dialog') || document.body) : null}
        </div>
    );
}
