/**
 * 竖向滚动容器动态上下边缘渐隐：
 * - 顶部滚出内容时平滑启用 --scroll-fade-top（未滚动时为 0px，首项保持清晰不裁切）
 * - 底部尚有内容时平滑启用 --scroll-fade-bottom（滚到底部时恢复 0px，末项清晰可读）
 */

export function syncVerticalEdgeFade(el: HTMLElement, maxFadePx = 24): void {
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const topFade = maxScroll > 2 && el.scrollTop > 1
        ? Math.min(maxFadePx, el.scrollTop + 6)
        : 0;
    const bottomRemain = maxScroll - el.scrollTop;
    const bottomFade = maxScroll > 2 && bottomRemain > 1
        ? Math.min(maxFadePx, bottomRemain + 6)
        : 0;
    el.style.setProperty('--scroll-fade-top', `${Math.round(topFade)}px`);
    el.style.setProperty('--scroll-fade-bottom', `${Math.round(bottomFade)}px`);
}

export function bindVerticalEdgeFade(el: HTMLElement, maxFadePx = 24): () => void {
    const update = () => syncVerticalEdgeFade(el, maxFadePx);
    update();
    const rafId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(update) : 0;
    el.addEventListener('scroll', update, { passive: true });
    const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    resizeObserver?.observe(el);
    const mutationObserver = typeof MutationObserver === 'function' ? new MutationObserver(update) : null;
    mutationObserver?.observe(el, { childList: true, subtree: true });

    return () => {
        if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
        el.removeEventListener('scroll', update);
        resizeObserver?.disconnect();
        mutationObserver?.disconnect();
    };
}
