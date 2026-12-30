import { BoundedLruCache } from './boundedLruCache';
/**
 * 3D LUT 数据结构、三线性插值、强度混合
 */

export interface Lut3DData {
  size: number;
  /** size³ × 3，按 B→G→R 递增（.cube 标准顺序） */
  data: Float32Array;
}

/** 单个 33³ LUT 约 400KB 以上；只保留最近使用的若干个，避免切换滤镜后长期常驻。 */
const lutCache = new BoundedLruCache<Lut3DData>({ maxEntries: 12 });

export function createLut3D(size: number): Lut3DData {
  return { size, data: new Float32Array(size * size * size * 3) };
}

export function lutCacheKey(id: string): string {
  return id;
}

export function getCachedLut(id: string): Lut3DData | undefined {
  return lutCache.get(id);
}

export function setCachedLut(id: string, lut: Lut3DData): void {
  lutCache.set(id, lut);
}

function lutIndex(size: number, r: number, g: number, b: number, ch: 0 | 1 | 2): number {
  return ((b * size + g) * size + r) * 3 + ch;
}

/** 三线性插值查找 */
export function sampleLut3D(lut: Lut3DData, r: number, g: number, b: number): [number, number, number] {
  const { size, data } = lut;
  const scale = size - 1;
  const rf = Math.max(0, Math.min(1, r)) * scale;
  const gf = Math.max(0, Math.min(1, g)) * scale;
  const bf = Math.max(0, Math.min(1, b)) * scale;

  const r0 = Math.floor(rf);
  const g0 = Math.floor(gf);
  const b0 = Math.floor(bf);
  const r1 = Math.min(r0 + 1, size - 1);
  const g1 = Math.min(g0 + 1, size - 1);
  const b1 = Math.min(b0 + 1, size - 1);

  const dr = rf - r0;
  const dg = gf - g0;
  const db = bf - b0;

  const out: [number, number, number] = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const c = ch as 0 | 1 | 2;
    const c000 = data[lutIndex(size, r0, g0, b0, c)];
    const c100 = data[lutIndex(size, r1, g0, b0, c)];
    const c010 = data[lutIndex(size, r0, g1, b0, c)];
    const c110 = data[lutIndex(size, r1, g1, b0, c)];
    const c001 = data[lutIndex(size, r0, g0, b1, c)];
    const c101 = data[lutIndex(size, r1, g0, b1, c)];
    const c011 = data[lutIndex(size, r0, g1, b1, c)];
    const c111 = data[lutIndex(size, r1, g1, b1, c)];

    const c00 = c000 + (c100 - c000) * dr;
    const c10 = c010 + (c110 - c010) * dr;
    const c01 = c001 + (c101 - c001) * dr;
    const c11 = c011 + (c111 - c011) * dr;
    const c0 = c00 + (c10 - c00) * dg;
    const c1 = c01 + (c11 - c01) * dg;
    out[ch] = c0 + (c1 - c0) * db;
  }
  return out;
}

/** 原图与 LUT 结果按强度线性插值 */
export function blendLutResult(
  origR: number,
  origG: number,
  origB: number,
  lutR: number,
  lutG: number,
  lutB: number,
  strength: number,
): [number, number, number] {
  const t = Math.max(0, Math.min(1, strength));
  return [
    origR + (lutR - origR) * t,
    origG + (lutG - origG) * t,
    origB + (lutB - origB) * t,
  ];
}

export type LutTransformFn = (r: number, g: number, b: number) => [number, number, number];

/** 从 RGB 变换函数烘焙 3D LUT */
export function bakeLutFromTransform(size: number, fn: LutTransformFn): Lut3DData {
  const lut = createLut3D(size);
  const { data } = lut;
  let idx = 0;
  for (let bi = 0; bi < size; bi++) {
    for (let gi = 0; gi < size; gi++) {
      for (let ri = 0; ri < size; ri++) {
        const r = ri / (size - 1);
        const g = gi / (size - 1);
        const b = bi / (size - 1);
        const [nr, ng, nb] = fn(r, g, b);
        data[idx++] = Math.max(0, Math.min(1, nr));
        data[idx++] = Math.max(0, Math.min(1, ng));
        data[idx++] = Math.max(0, Math.min(1, nb));
      }
    }
  }
  return lut;
}

export function createIdentityLut(size = 33): Lut3DData {
  return bakeLutFromTransform(size, (r, g, b) => [r, g, b]);
}
