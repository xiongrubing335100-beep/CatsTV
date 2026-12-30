import type { Lut3DData } from './lut3dCore';

/** 把内存中的 3D LUT 写成标准 .cube 文本，供 FFmpeg lut3d 使用 */
export function serializeCubeFile(lut: Lut3DData, title = 'qiaodoumayi'): string {
    const size = Math.max(2, Math.min(65, Math.round(lut.size)));
    const expected = size * size * size * 3;
    const lines = [
        `# Created by qiaodoumayi`,
        `TITLE "${title.replace(/"/g, '')}"`,
        `LUT_3D_SIZE ${size}`,
        'DOMAIN_MIN 0.0 0.0 0.0',
        'DOMAIN_MAX 1.0 1.0 1.0',
        '',
    ];
    for (let i = 0; i < expected; i += 3) {
        const r = clamp01(lut.data[i] ?? 0);
        const g = clamp01(lut.data[i + 1] ?? 0);
        const b = clamp01(lut.data[i + 2] ?? 0);
        lines.push(`${fmt(r)} ${fmt(g)} ${fmt(b)}`);
    }
    return `${lines.join('\n')}\n`;
}

function clamp01(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(1, value));
}

function fmt(value: number): string {
    return value.toFixed(6);
}
