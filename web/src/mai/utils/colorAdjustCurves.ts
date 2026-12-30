/**
 * Photoshop 风格曲线 — 单调三次 Hermite 样条（Fritsch-Carlson 切线限制）
 * 控制点定义色调映射 y = f(x)，曲线平滑且单调无过冲
 */

export type CurvePoint = [number, number];

function sortPoints(points: CurvePoint[]): CurvePoint[] {
  return [...points].sort((a, b) => a[0] - b[0]);
}

/** 计算单调样条各控制点切线 */
function buildMonotoneTangents(points: CurvePoint[]): number[] {
  const n = points.length;
  if (n < 2) return [0];

  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = points[i + 1][0] - points[i][0];
    m.push(dx === 0 ? 0 : (points[i + 1][1] - points[i][1]) / dx);
  }

  const t = new Array<number>(n).fill(0);
  t[0] = m[0];
  t[n - 1] = m[n - 2];

  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) t[i] = 0;
    else t[i] = (m[i - 1] + m[i]) / 2;
  }

  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
    } else {
      const alpha = t[i] / m[i];
      const beta = t[i + 1] / m[i];
      const s = alpha * alpha + beta * beta;
      if (s > 9) {
        const tau = 3 / Math.sqrt(s);
        t[i] = tau * alpha * m[i];
        t[i + 1] = tau * beta * m[i];
      }
    }
  }

  return t;
}

function hermite(
  x: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  t0: number,
  t1: number,
): number {
  const h = x1 - x0;
  if (h === 0) return y0;
  const s = (x - x0) / h;
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * y0 +
    (s3 - 2 * s2 + s) * h * t0 +
    (-2 * s3 + 3 * s2) * y1 +
    (s3 - s2) * h * t1
  );
}

/** 在 x 处求样条曲线 y 值（输入输出均为 0~1） */
export function evaluateCurveSpline(points: CurvePoint[] | undefined, x: number): number {
  if (!points || points.length === 0) return x;
  const pts = sortPoints(points);
  if (pts.length === 1) return pts[0][1];

  const xMin = pts[0][0];
  const xMax = pts[pts.length - 1][0];
  const clampedX = Math.max(xMin, Math.min(xMax, x));

  if (clampedX <= xMin) return pts[0][1];
  if (clampedX >= xMax) return pts[pts.length - 1][1];

  const tangents = buildMonotoneTangents(pts);
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    if (clampedX >= x0 && clampedX <= x1) {
      return hermite(clampedX, x0, x1, y0, y1, tangents[i], tangents[i + 1]);
    }
  }
  return x;
}

/** 沿曲线均匀采样（用于绘制与点击检测） */
export function sampleCurveSpline(points: CurvePoint[], sampleCount = 128): CurvePoint[] {
  const pts = sortPoints(points);
  if (pts.length < 2) return pts;
  const result: CurvePoint[] = [];
  for (let i = 0; i <= sampleCount; i++) {
    const x = i / sampleCount;
    result.push([x, evaluateCurveSpline(pts, x)]);
  }
  return result;
}

/** 生成 SVG 三次贝塞尔路径（真正平滑曲线，非折线近似） */
export function curveSplineToSvgBezierPath(points: CurvePoint[]): string {
  const pts = sortPoints(points);
  if (pts.length < 2) return '';
  
  const tangents = buildMonotoneTangents(pts);
  const sy = (y: number) => (1 - y);
  
  let d = `M ${pts[0][0]} ${sy(pts[0][1])}`;

  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const h = x1 - x0;
    if (h <= 0) continue;
    
    const cp1x = x0 + h / 3;
    const cp1y = y0 + (tangents[i] * h) / 3;
    const cp2x = x1 - h / 3;
    const cp2y = y1 - (tangents[i + 1] * h) / 3;
    
    d += ` C ${cp1x} ${sy(cp1y)}, ${cp2x} ${sy(cp2y)}, ${x1} ${sy(y1)}`;
  }
  return d;
}

/** @deprecated 采样折线路径，仅用于点击检测 */
export function curveSplineToSvgPath(points: CurvePoint[], sampleCount = 128): string {
  const samples = sampleCurveSpline(points, sampleCount);
  if (samples.length === 0) return '';
  return samples
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt[0].toFixed(5)} ${(1 - pt[1]).toFixed(5)}`)
    .join(' ');
}

/** 求曲线上距点击位置最近的点（用于 PS 式「点在线上添加」） */
export function nearestPointOnCurve(
  points: CurvePoint[],
  nx: number,
  ny: number,
): { x: number; y: number; dist: number } {
  const samples = sampleCurveSpline(points, 160);
  let best = { x: nx, y: evaluateCurveSpline(points, nx), dist: Infinity };
  for (const [sx, sy] of samples) {
    const d = Math.hypot(sx - nx, sy - ny);
    if (d < best.dist) best = { x: sx, y: sy, dist: d };
  }
  return best;
}

export function isDefaultCurve(points: CurvePoint[] | undefined): boolean {
  if (!points || points.length !== 2) return !points || points.length === 0;
  const [[x0, y0], [x1, y1]] = sortPoints(points);
  return Math.abs(x0) < 0.001 && Math.abs(y0) < 0.001 && Math.abs(x1 - 1) < 0.001 && Math.abs(y1 - 1) < 0.001;
}

export const DEFAULT_CURVE_POINTS: CurvePoint[] = [
  [0, 0],
  [1, 1],
];
