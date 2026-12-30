/**
 * 解析标准 .cube 3D LUT 文件
 * 支持 LUT_3D_SIZE N 与 RGB 三元组数据行
 */

import type { Lut3DData } from './lut3dCore';
import { createLut3D } from './lut3dCore';

export function parseCubeFile(text: string): Lut3DData {
  const lines = text.split(/\r?\n/);
  let size = 33;
  const values: number[] = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('TITLE')) continue;
    const upper = line.toUpperCase();
    if (upper.startsWith('LUT_3D_SIZE')) {
      const n = parseInt(line.split(/\s+/)[1], 10);
      if (n >= 2 && n <= 65) size = n;
      continue;
    }
    if (upper.startsWith('DOMAIN_')) continue;

    const parts = line.split(/\s+/).map(Number);
    if (parts.length >= 3 && parts.every((v) => Number.isFinite(v))) {
      values.push(
        Math.max(0, Math.min(1, parts[0])),
        Math.max(0, Math.min(1, parts[1])),
        Math.max(0, Math.min(1, parts[2])),
      );
    }
  }

  const expected = size * size * size * 3;
  if (values.length < expected) {
    throw new Error(`LUT 数据不完整：期望 ${expected} 个分量，实际 ${values.length}`);
  }

  const lut = createLut3D(size);
  lut.data.set(values.slice(0, expected));
  return lut;
}

export async function parseCubeBlob(blob: Blob): Promise<Lut3DData> {
  const text = await blob.text();
  return parseCubeFile(text);
}
