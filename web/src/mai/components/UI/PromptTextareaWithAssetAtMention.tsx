/**
 * 普通 textarea + 输入 @ 弹出「我的资产库」（与 AI 视频节点 PromptInputWithTags 行为一致）
 */
import React, { useRef, useState, useMemo, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Folder } from 'lucide-react';
import { removeActiveAtMentionFromText } from '../../utils/atMentionText';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


export const ASSET_AT_MENTION_DROPDOWN_SELECTOR = '[data-asset-at-mention-dropdown]';
export const REF_AT_MENTION_DROPDOWN_SELECTOR = '[data-ref-at-mention-dropdown]';
export const REF_PILL_SWITCH_POPOVER_SELECTOR = '[data-ref-pill-switch-popover]';
export const REF_PILL_HOVER_CLOSE_SELECTOR = '[data-ref-pill-hover-close]';

export function isAssetAtMentionFloatingTarget(target: EventTarget | null): boolean {
    if (!target || !(target instanceof Element)) return false;
    return !!(
        target.closest(ASSET_AT_MENTION_DROPDOWN_SELECTOR) ||
        target.closest(REF_AT_MENTION_DROPDOWN_SELECTOR)
    );
}

/** @ pill 切换面板 / 悬停叉叉等提示词区 portal 浮层 */
export function isGenPromptRefFloatingTarget(target: EventTarget | null): boolean {
    if (!target || !(target instanceof Element)) return false;
    return !!(
        isAssetAtMentionFloatingTarget(target) ||
        target.closest(REF_PILL_SWITCH_POPOVER_SELECTOR) ||
        target.closest(REF_PILL_HOVER_CLOSE_SELECTOR)
    );
}

export type AssetAtMentionItem = {
    id: string;
    name: string;
    category: string;
    thumbnailUrl: string;
    materialAsset?: unknown;
    fromCanvas?: boolean;
    sourceCanvasNodeId?: string;
    canvasSourceNodeType?: 'input-image' | 'gen-image' | 'gen-video';
    canvasMediaKind?: 'image' | 'video';
};

const ASSET_DROPDOWN_WIDTH = 340;
const ASSET_DROPDOWN_HEIGHT = 360;

export interface PromptTextareaWithAssetAtMentionProps
    extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> {
    value: string;
    onChange: (value: string) => void;
    isDark: boolean;
    items: AssetAtMentionItem[];
    categories: string[];
    onSelectAsset: (item: AssetAtMentionItem) => void | Promise<void>;
    /** 无素材库数据时不启用 @ */
    enableAssetAtMention?: boolean;
    /** 镜头/节点参考图：有图时输入 @ 弹出 @1 @2…（图片1/图片2） */
    referenceImages?: string[];
    /** 为 true 时输入 @ 优先打开「我的资产库」（智能改图等场景） */
    atMentionPreferAssetLibrary?: boolean;
    /** 与内部 textarea 同步，供外部插入 @N 等 */
    inputRef?: React.Ref<HTMLTextAreaElement | null>;
    wrapperClassName?: string;
}

const REF_AT_DROPDOWN_MAX_H = 192;

export const PromptTextareaWithAssetAtMention: React.FC<PromptTextareaWithAssetAtMentionProps> = ({
    value,
    onChange,
    isDark,
    items,
    categories,
    onSelectAsset,
    enableAssetAtMention = true,
    referenceImages = [],
    atMentionPreferAssetLibrary = false,
    inputRef: externalInputRef,
    wrapperClassName = '',
    className = '',
    onKeyDown,
    onFocus,
    onBlur,
    ...textareaProps
}) => {
    useUiLanguage();
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const anchorRef = useRef<HTMLDivElement>(null);
    const assetDropdownRef = useRef<HTMLDivElement>(null);
    const refDropdownRef = useRef<HTMLDivElement>(null);
    const atCursorRef = useRef(0);
    const suppressBlurCloseRef = useRef(false);
    const [showAssetAtDropdown, setShowAssetAtDropdown] = useState(false);
    const [showRefAtDropdown, setShowRefAtDropdown] = useState(false);
    const [refDropdownRect, setRefDropdownRect] = useState<{ left: number; bottom: number; width: number } | null>(
        null
    );
    const [assetAtCategoryFilter, setAssetAtCategoryFilter] = useState<string>('all');
    const [assetCategoryView, setAssetCategoryView] = useState<string | null>(null);
    const [assetDropdownPos, setAssetDropdownPos] = useState({ x: 24, y: 120 });

    const resolvedCategories = useMemo(
        () => ['from-canvas', 'all', ...categories],
        [categories]
    );

    const resolvedItems = useMemo(() => {
        const list = items || [];
        if (assetAtCategoryFilter === 'all') return list;
        if (assetAtCategoryFilter === 'from-canvas') return list.filter((i) => i.fromCanvas);
        return list.filter((i) => i.category === assetAtCategoryFilter);
    }, [items, assetAtCategoryFilter]);

    const openAssetAtDropdownNearCaret = useCallback(() => {
        if (!enableAssetAtMention) return;
        const inputRect = anchorRef.current?.getBoundingClientRect();
        const textarea = textareaRef.current;
        const viewportW = window.innerWidth || 1280;
        const viewportH = window.innerHeight || 720;
        let anchorX = (inputRect?.left ?? 24) + 6;
        let anchorY = (inputRect?.top ?? 120) - ASSET_DROPDOWN_HEIGHT - 8;
        if (textarea && typeof textarea.selectionStart === 'number') {
            const style = window.getComputedStyle(textarea);
            const lineHeight = parseFloat(style.lineHeight) || 18;
            const paddingTop = parseFloat(style.paddingTop) || 0;
            const paddingLeft = parseFloat(style.paddingLeft) || 0;
            const lines = value.slice(0, textarea.selectionStart).split('\n');
            const lineIndex = Math.max(0, lines.length - 1);
            anchorY =
                (inputRect?.top ?? 120) +
                paddingTop +
                lineIndex * lineHeight -
                ASSET_DROPDOWN_HEIGHT -
                8;
            anchorX = (inputRect?.left ?? 24) + paddingLeft + 6;
        }
        const nextX = Math.max(8, Math.min(anchorX, Math.max(8, viewportW - ASSET_DROPDOWN_WIDTH - 8)));
        const nextY = Math.max(8, Math.min(anchorY, Math.max(8, viewportH - ASSET_DROPDOWN_HEIGHT - 8)));
        setAssetDropdownPos({ x: nextX, y: nextY });
        setAssetCategoryView(null);
        setAssetAtCategoryFilter('all');
        setShowAssetAtDropdown(true);
    }, [enableAssetAtMention, value]);

    const closeAssetDropdown = useCallback(() => {
        setShowAssetAtDropdown(false);
        setAssetCategoryView(null);
        setAssetAtCategoryFilter('all');
    }, []);

    const closeRefDropdown = useCallback(() => {
        setShowRefAtDropdown(false);
        setRefDropdownRect(null);
    }, []);

    const syncRefDropdownRect = useCallback(() => {
        const inputRect = anchorRef.current?.getBoundingClientRect();
        if (!inputRect || typeof window === 'undefined') return;
        setRefDropdownRect({
            left: inputRect.left,
            bottom: window.innerHeight - inputRect.top + 8,
            width: Math.max(inputRect.width, 200),
        });
    }, []);

    const handleAssetDropdownPointerDown = useCallback((e: React.PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        suppressBlurCloseRef.current = true;
    }, []);

    const handleSelectAssetItem = useCallback(
        (item: AssetAtMentionItem) => {
            const ta = textareaRef.current;
            const cursor = ta?.selectionStart ?? value.length;
            const { text: nextText, cursor: newCursor } = removeActiveAtMentionFromText(value, cursor);
            if (nextText !== value) onChange(nextText);
            void Promise.resolve(onSelectAsset(item));
            closeAssetDropdown();
            requestAnimationFrame(() => {
                if (!ta) return;
                ta.focus({ preventScroll: true });
                ta.setSelectionRange(newCursor, newCursor);
            });
        },
        [value, onChange, onSelectAsset, closeAssetDropdown],
    );

    const insertRefTag = useCallback(
        (refNum: number) => {
            const insertPos = atCursorRef.current;
            const tag = `@${refNum}`;
            const next = value.slice(0, insertPos) + tag + value.slice(insertPos);
            onChange(next);
            closeRefDropdown();
            const newPos = insertPos + tag.length;
            requestAnimationFrame(() => {
                const el = textareaRef.current;
                if (el) {
                    el.focus();
                    el.setSelectionRange(newPos, newPos);
                }
            });
        },
        [value, onChange, closeRefDropdown]
    );

    const syncAtTokenClose = useCallback(
        (text: string, cursorPos: number) => {
            if (!showAssetAtDropdown) return;
            let i = cursorPos - 1;
            while (i >= 0) {
                const ch = text[i];
                if (ch === '@') {
                    const token = text.slice(i, cursorPos);
                    if (token.length > 1) closeAssetDropdown();
                    return;
                }
                if (/\s/.test(ch)) break;
                i -= 1;
            }
        },
        [showAssetAtDropdown, closeAssetDropdown]
    );

    const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        const next = e.target.value;
        const cursorPos = e.target.selectionStart ?? next.length;
        onChange(next);
        syncAtTokenClose(next, cursorPos);
    };

    const handleTextKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        onKeyDown?.(e);
        if (e.key === '@') {
            if (enableAssetAtMention && atMentionPreferAssetLibrary) {
                atCursorRef.current = e.currentTarget.selectionStart ?? 0;
                closeRefDropdown();
                requestAnimationFrame(() => openAssetAtDropdownNearCaret());
                return;
            }
            if (referenceImages.length > 0) {
                e.preventDefault();
                atCursorRef.current = e.currentTarget.selectionStart ?? 0;
                closeAssetDropdown();
                setShowRefAtDropdown(true);
                requestAnimationFrame(syncRefDropdownRect);
                return;
            }
            if (enableAssetAtMention) {
                atCursorRef.current = e.currentTarget.selectionStart ?? 0;
                requestAnimationFrame(() => openAssetAtDropdownNearCaret());
            }
            return;
        }
        if (e.key === 'Escape') {
            if (showRefAtDropdown) {
                e.preventDefault();
                closeRefDropdown();
                return;
            }
            if (showAssetAtDropdown) {
                e.preventDefault();
                closeAssetDropdown();
            }
        }
    };

    useEffect(() => {
        if (!showAssetAtDropdown && !showRefAtDropdown) return;
        const handlePointerDownOutside = (ev: PointerEvent) => {
            const target = ev.target;
            if (!target || !(target instanceof Element)) return;
            if (isAssetAtMentionFloatingTarget(target)) return;
            if (anchorRef.current?.contains(target)) return;
            closeAssetDropdown();
            closeRefDropdown();
        };
        window.addEventListener('pointerdown', handlePointerDownOutside, true);
        return () => window.removeEventListener('pointerdown', handlePointerDownOutside, true);
    }, [showAssetAtDropdown, showRefAtDropdown, closeAssetDropdown, closeRefDropdown]);

    useEffect(() => {
        if (!showRefAtDropdown) return;
        syncRefDropdownRect();
        const onResize = () => syncRefDropdownRect();
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, [showRefAtDropdown, syncRefDropdownRect]);

    const syncDropdownPosition = useCallback(() => {
        const inputRect = anchorRef.current?.getBoundingClientRect();
        if (!inputRect) return;
        const viewportW = window.innerWidth || 1280;
        const viewportH = window.innerHeight || 720;
        const anchorX = inputRect.left + 6;
        const anchorY = inputRect.top - ASSET_DROPDOWN_HEIGHT - 8;
        const nextX = Math.max(8, Math.min(anchorX, Math.max(8, viewportW - ASSET_DROPDOWN_WIDTH - 8)));
        const nextY = Math.max(8, Math.min(anchorY, Math.max(8, viewportH - ASSET_DROPDOWN_HEIGHT - 8)));
        setAssetDropdownPos((prev) => {
            if (Math.abs(prev.x - nextX) < 0.5 && Math.abs(prev.y - nextY) < 0.5) return prev;
            return { x: nextX, y: nextY };
        });
    }, []);

    useEffect(() => {
        if (!showAssetAtDropdown) return;
        let stopped = false;
        let followRafRef = 0;
        const tick = () => {
            if (stopped) return;
            syncDropdownPosition();
            followRafRef = window.requestAnimationFrame(tick);
        };
        followRafRef = window.requestAnimationFrame(tick);
        return () => {
            stopped = true;
            window.cancelAnimationFrame(followRafRef);
        };
    }, [showAssetAtDropdown, syncDropdownPosition]);

    const dropdownPortal =
        showAssetAtDropdown && enableAssetAtMention
            ? createPortal(
                  <div
                      ref={assetDropdownRef}
                      data-asset-at-mention-dropdown
                      className={`fixed rounded-2xl border z-[9999] overflow-hidden shadow-xl ${
                          isDark ? 'bg-zinc-900 border-zinc-700 text-zinc-100' : 'bg-white border-zinc-200 text-zinc-900'
                      }`}
                      style={{
                          left: `${assetDropdownPos.x}px`,
                          top: `${assetDropdownPos.y}px`,
                          width: `${ASSET_DROPDOWN_WIDTH}px`,
                          height: `${ASSET_DROPDOWN_HEIGHT}px`,
                          maxWidth: 'calc(100vw - 16px)',
                      }}
                      onPointerDown={handleAssetDropdownPointerDown}
                      onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                      }}
                  >
                      <div
                          className={`px-3 py-2 text-sm border-b font-medium ${isDark ? 'border-zinc-700' : 'border-zinc-200'}`}
                      >
                          {tUi("我的资产库")}</div>
                      {assetCategoryView === null ? (
                          <div className="h-[300px] overflow-y-auto rh-scroll-minimal p-2 space-y-1">
                              {resolvedCategories
                                  .filter((x) => x !== 'all')
                                  .map((category) => {
                                      const count = items.filter((i) =>
                                          category === 'from-canvas' ? !!i.fromCanvas : i.category === category
                                      ).length;
                                      const label = category === 'from-canvas' ? '从画布上选择' : category;
                                      return (
                                          <button
                                              key={category}
                                              type="button"
                                              onClick={() => {
                                                  setAssetAtCategoryFilter(category);
                                                  setAssetCategoryView(category);
                                              }}
                                              className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left ${
                                                  isDark ? 'hover:bg-zinc-800' : 'hover:bg-zinc-100'
                                              }`}
                                          >
                                              <Folder
                                                  size={16}
                                                  className={`shrink-0 ${isDark ? 'text-zinc-300' : 'text-zinc-500'}`}
                                              />
                                              <span className="text-sm flex-1 truncate">{label}</span>
                                              <span
                                                  className={`text-[11px] shrink-0 ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}
                                              >
                                                  {count}
                                              </span>
                                              <ChevronRight
                                                  size={14}
                                                  className={`shrink-0 ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}
                                              />
                                          </button>
                                      );
                                  })}
                          </div>
                      ) : (
                          <div>
                              <div className={`px-2 py-2 border-b ${isDark ? 'border-zinc-800' : 'border-zinc-100'}`}>
                                  <button
                                      type="button"
                                      onClick={() => {
                                          setAssetCategoryView(null);
                                          setAssetAtCategoryFilter('all');
                                      }}
                                      className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded ${
                                          isDark ? 'hover:bg-zinc-800' : 'hover:bg-zinc-100'
                                      }`}
                                  >
                                      <ChevronLeft size={13} />
                                      {tUi("返回分类")}</button>
                              </div>
                              <div className="h-[260px] overflow-y-auto rh-scroll-minimal">
                                  {resolvedItems.filter((i) =>
                                      assetCategoryView === 'from-canvas'
                                          ? !!i.fromCanvas
                                          : i.category === assetCategoryView
                                  ).length === 0 ? (
                                      <div
                                          className={`px-3 py-6 text-xs text-center ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}
                                      >
                                          {tUi("当前分类暂无素材")}</div>
                                  ) : (
                                      resolvedItems
                                          .filter((i) =>
                                              assetCategoryView === 'from-canvas'
                                                  ? !!i.fromCanvas
                                                  : i.category === assetCategoryView
                                          )
                                          .slice(0, 120)
                                          .map((item, idx) => (
                                              <button
                                                  key={item.id}
                                                  type="button"
                                                  onClick={() => handleSelectAssetItem(item)}
                                                  className={`w-full flex items-center gap-2 px-3 py-2 text-left ${
                                                      isDark
                                                          ? 'hover:bg-zinc-800 text-zinc-200'
                                                          : 'hover:bg-zinc-50 text-zinc-800'
                                                  }`}
                                              >
                                                  {item.canvasMediaKind === 'video' ? (
                                                      <video
                                                          src={item.thumbnailUrl}
                                                          muted
                                                          playsInline
                                                          preload="metadata"
                                                          className="w-10 h-10 rounded object-cover shrink-0 bg-black/40"
                                                      />
                                                  ) : (
                                                      <img
                                                          src={item.thumbnailUrl}
                                                          alt={item.name}
                                                          className="w-10 h-10 rounded object-cover shrink-0"
                                                      />
                                                  )}
                                                  <div className="min-w-0 flex-1">
                                                      <div className="text-xs truncate">{tUi("素材 ")}{idx + 1}</div>
                                                      <div
                                                          className={`text-[10px] truncate ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}
                                                      >
                                                          {item.fromCanvas
                                                              ? item.canvasSourceNodeType === 'gen-video'
                                                                  ? tUi("画布 · AI 视频")
                                                                  : item.canvasSourceNodeType === 'gen-image'
                                                                    ? tUi("画布 · AI 绘画")
                                                                    : tUi("来自画布")
                                                              : item.materialAsset
                                                                ? item.category
                                                                : ''}
                                                      </div>
                                                  </div>
                                              </button>
                                          ))
                                  )}
                              </div>
                          </div>
                      )}
                  </div>,
                  document.body
              )
            : null;

    const wrapperHasPositionClass = /\b(?:static|fixed|absolute|relative|sticky)\b/.test(wrapperClassName);
    const wrapperResolvedClassName = `${wrapperHasPositionClass ? '' : 'relative'} min-w-0 ${wrapperClassName}`.trim();

    return (
        <div ref={anchorRef} className={wrapperResolvedClassName}>
            <textarea
                ref={(el) => {
                    (textareaRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
                    if (typeof externalInputRef === 'function') {
                        externalInputRef(el);
                    } else if (externalInputRef) {
                        (externalInputRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
                    }
                }}
                {...textareaProps}
                value={value}
                onChange={handleTextChange}
                onKeyDown={handleTextKeyDown}
                onFocus={(e) => {
                    onFocus?.(e);
                }}
                onBlur={(e) => {
                    if (suppressBlurCloseRef.current) {
                        suppressBlurCloseRef.current = false;
                        requestAnimationFrame(() => {
                            textareaRef.current?.focus({ preventScroll: true });
                        });
                        return;
                    }
                    const related = e.relatedTarget;
                    if (related instanceof Element && isAssetAtMentionFloatingTarget(related)) {
                        requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
                        return;
                    }
                    window.setTimeout(() => {
                        if (isAssetAtMentionFloatingTarget(document.activeElement)) return;
                        onBlur?.(e);
                        closeAssetDropdown();
                        closeRefDropdown();
                    }, 0);
                }}
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                className={`${className} caret-blue-400`}
                style={{
                    caretColor: isDark ? '#60a5fa' : '#2563eb',
                    ...(textareaProps.style || {}),
                }}
            />
            {dropdownPortal}
            {showRefAtDropdown &&
                referenceImages.length > 0 &&
                refDropdownRect &&
                typeof document !== 'undefined' &&
                createPortal(
                    <div
                        ref={refDropdownRef}
                        data-ref-at-mention-dropdown
                        className={`fixed z-[9999] rounded-lg border shadow-xl overflow-hidden max-h-48 overflow-y-auto rh-scroll-minimal ${
                            isDark ? 'bg-zinc-800 border-zinc-600' : 'bg-white border-zinc-200'
                        }`}
                        style={{
                            left: refDropdownRect.left,
                            bottom: refDropdownRect.bottom,
                            width: refDropdownRect.width,
                            maxHeight: REF_AT_DROPDOWN_MAX_H,
                        }}
                        onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                        }}
                    >
                        {referenceImages.map((url, i) => (
                                <button
                                    key={`${i}-${url.slice(0, 24)}`}
                                    type="button"
                                    className={`w-full flex items-center gap-2 px-3 py-2 text-left text-xs ${
                                        isDark
                                            ? 'hover:bg-zinc-700 text-zinc-200'
                                            : 'hover:bg-zinc-100 text-zinc-800'
                                    }`}
                                    onClick={() => insertRefTag(i + 1)}
                                >
                                    <img
                                        src={url}
                                        alt={tUi("图片{0}", i + 1)}
                                        className="w-10 h-10 rounded object-cover shrink-0 bg-black/20"
                                    />
                                    <span className="flex-1">{tUi("图片")}{i + 1}</span>
                                </button>
                        ))}
                    </div>,
                    document.body
                )}
        </div>
    );
};
