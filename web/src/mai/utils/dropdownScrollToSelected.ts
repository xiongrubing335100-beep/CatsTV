/** 下拉菜单打开时滚动到当前选中项（用于 node-dropdown-menu 等可滚动列表） */
export const DROPDOWN_OPTION_SELECTED_ATTR = 'data-dropdown-option-selected';
export const DROPDOWN_OPTION_KEY_ATTR = 'data-dropdown-option-key';

/** GPT Image 2 系列：下拉中应成组滚动，避免选中 -All / -Fal 时与主模型被 scroll 截断 */
export const GPT_IMAGE_2_MODEL_FAMILY_IDS = [
    'gpt-image-2',
    'gpt-image-2.5-sunburst',
    'gpt-image-2.5-flare',
    'gpt-image-2.6-sunburst',
    'gpt-image-2.6-flare',
    'gpt-image-2.6-soon',
    'gpt-image-2.6-1k-soon',
    'gpt-image-2.5-1k-soon',
    'gpt-image-2-all',
    'gpt-image-2-fal',
    'gpt-image-2.5-sunburst-fal',
    'gpt-image-2.5-flare-fal',
    'gpt-image-2.6-sunburst-fal',
    'gpt-image-2.6-flare-fal',
] as const;

const DROPDOWN_MENU_LABEL_FONT = '500 12px ui-sans-serif, system-ui, sans-serif';

export type ScrollDropdownMenuOptions = {
    selector?: string;
    /** 同族模型 ID；选中项属于该族时滚到列表中第一个族成员 */
    familyIds?: readonly string[];
    /** 下拉选项顺序（与 DOM 一致） */
    orderedOptionKeys?: readonly string[];
    selectedKey?: string;
    /** 横向滚动对齐；比例长条等场景用 center 使当前选中项居中 */
    scrollInline?: ScrollLogicalPosition;
};

/** 按最长 label 估算下拉菜单最小宽度（px） */
export function measureDropdownMenuMinWidth(
    labels: Array<string | undefined | null>,
    { minPx = 192, padPx = 32, maxPx }: { minPx?: number; padPx?: number; maxPx?: number } = {},
): number {
    if (typeof document === 'undefined') return minPx;
    const cap = maxPx ?? (typeof window !== 'undefined' ? window.innerWidth - 16 : 480);
    const texts = labels.map((l) => String(l || '').trim()).filter(Boolean);
    if (!texts.length) return Math.min(minPx, cap);

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return Math.min(minPx, cap);
    ctx.font = DROPDOWN_MENU_LABEL_FONT;
    const longest = texts.reduce((max, t) => Math.max(max, ctx.measureText(t).width), 0);
    return Math.min(Math.max(minPx, Math.ceil(longest) + padPx), cap);
}

/** 估算底栏多个按钮文案总宽（含内边距与间距），用于为模型区预留空间 */
export function sumToolbarButtonLabelsWidth(
    labels: Array<string | undefined | null>,
    { gapPx = 2, padPx = 16 }: { gapPx?: number; padPx?: number } = {},
): number {
    if (typeof document === 'undefined') return labels.filter(Boolean).length * 48;
    const texts = labels.map((l) => String(l || '').trim()).filter(Boolean);
    if (!texts.length) return 0;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return texts.length * 48;
    ctx.font = DROPDOWN_MENU_LABEL_FONT;
    let total = 0;
    for (const t of texts) {
        total += Math.ceil(ctx.measureText(t).width) + padPx;
    }
    total += gapPx * Math.max(0, texts.length - 1);
    return total;
}

function resolveVerticalScroller(from: HTMLElement): HTMLElement {
    if (typeof document === 'undefined') return from;
    const nested = from.querySelector<HTMLElement>('[data-dropdown-list-scroll]');
    if (nested) {
        const nestedOverflow = window.getComputedStyle(nested).overflowY;
        if (nestedOverflow === 'auto' || nestedOverflow === 'scroll') return nested;
    }
    let node: HTMLElement | null = from;
    while (node && node !== document.body && node !== document.documentElement) {
        const overflowY = window.getComputedStyle(node).overflowY;
        if (overflowY === 'auto' || overflowY === 'scroll') return node;
        node = node.parentElement;
    }
    return from;
}

export function scrollDropdownMenuToSelected(
    menu: HTMLElement | null,
    optionsOrSelector?: ScrollDropdownMenuOptions | string,
): void {
    const options: ScrollDropdownMenuOptions =
        typeof optionsOrSelector === 'string' ? { selector: optionsOrSelector } : (optionsOrSelector ?? {});

    if (!menu) return;

    const { familyIds, orderedOptionKeys, selectedKey, scrollInline = 'nearest' } = options;
    let el: HTMLElement | null = null;
    let block: ScrollLogicalPosition = 'nearest';

    if (selectedKey && familyIds?.includes(selectedKey) && orderedOptionKeys?.length) {
        const firstFamilyKey = orderedOptionKeys.find((k) => familyIds.includes(k));
        if (firstFamilyKey) {
            el = menu.querySelector<HTMLElement>(`[${DROPDOWN_OPTION_KEY_ATTR}="${firstFamilyKey}"]`);
            block = 'start';
        }
    }

    if (!el && selectedKey) {
        el = menu.querySelector<HTMLElement>(`[${DROPDOWN_OPTION_KEY_ATTR}="${selectedKey}"]`);
    }

    if (!el) {
        const selector = options.selector ?? `[${DROPDOWN_OPTION_SELECTED_ATTR}="true"]`;
        el = menu.querySelector<HTMLElement>(selector);
    }

    if (!el) return;

    const scroller = resolveVerticalScroller(menu);
    const scrollerRect = scroller.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const pad = 4;
    if (block === 'start') {
        scroller.scrollTop += elRect.top - scrollerRect.top - pad;
    } else if (elRect.top < scrollerRect.top + pad) {
        scroller.scrollTop += elRect.top - scrollerRect.top - pad;
    } else if (elRect.bottom > scrollerRect.bottom - pad) {
        scroller.scrollTop += elRect.bottom - scrollerRect.bottom + pad;
    }

    if (scrollInline === 'center' && scroller.scrollWidth > scroller.clientWidth + 1) {
        scroller.scrollLeft += elRect.left + elRect.width / 2 - (scrollerRect.left + scrollerRect.width / 2);
    } else if (scrollInline === 'start' && scroller.scrollWidth > scroller.clientWidth + 1) {
        scroller.scrollLeft += elRect.left - scrollerRect.left - pad;
    }
}
