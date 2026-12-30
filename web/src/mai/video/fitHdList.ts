/** Keep an inline menu inside the visible workspace even when its node is zoomed. */
export function fitHdList(list: HTMLDivElement | null) {
    const field = list?.parentElement;
    if (!field || !list) return;
    const fit = () => {
        const bounds = field.getBoundingClientRect();
        const scale = bounds.height / field.offsetHeight;
        if (!scale || !Number.isFinite(scale)) return;
        const above = bounds.top - 12;
        const below = window.innerHeight - bounds.bottom - 12;
        const max = list.dataset.hdList === "runninghub" ? 260 : 192;
        const needed = Math.min(list.scrollHeight + 2, max) * scale;
        const upwards = below < needed && above > below;
        list.style.top = upwards ? "auto" : "100%";
        list.style.bottom = upwards ? "100%" : "auto";
        list.style.marginBlock = upwards ? "0 4px" : "4px 0";
        list.style.maxHeight = Math.max(36, Math.min(max, (upwards ? above : below) / scale)) + "px";
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(field);
    const sheet = field.closest('[role="dialog"]');
    if (sheet) observer.observe(sheet);
    window.addEventListener("resize", fit);
    return () => {
        observer.disconnect();
        window.removeEventListener("resize", fit);
    };
}
