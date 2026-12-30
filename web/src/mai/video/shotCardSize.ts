// Atelier's default frame card fixes the short side and preserves the source aspect.
export function shotCardSize(width: number, height: number) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw Error("分镜素材尺寸无效");
    const scale = 250 / Math.min(width, height);
    return { width: Math.round(width * scale), height: Math.round(height * scale) };
}
