/**
 * 人脸 / 躯干坐标系与形变算子。
 * 输出像素反向去问「该采原图哪里」；权重用 (1-d²)²，边界值和一阶导都是 0，所以没有硬接缝。
 */
import type { GpuParams } from './catalog';

export const LANDMARK_COUNT = 478;
export const FACE_REACH = 1.6;
export const DISPLACE_LIMIT = 0.15;

export type AxisFrame = {
    ox: number;
    oy: number;
    ux: number;
    uy: number;
    w: number;
    h: number;
};

export type WarpOp = {
    cx: number;
    cy: number;
    rx: number;
    ry: number;
    type: 0 | 1 | 2 | 3;
    vx: number;
    vy: number;
    angle: number;
};

export type FaceHit = {
    points: Float32Array;
    box: { x: number; y: number; width: number; height: number; cx: number; cy: number };
};

const num = (params: GpuParams, key: string) => Number(params[key] || 0);
const live = (value: number) => Math.abs(value) > 1e-8;

export function perpendicular(ux: number, uy: number): [number, number] {
    return [-uy, ux];
}

export function toLocal(frame: AxisFrame, x: number, y: number): [number, number] {
    const dx = x - frame.ox;
    const dy = y - frame.oy;
    const [vx, vy] = perpendicular(frame.ux, frame.uy);
    return [(dx * frame.ux + dy * frame.uy) / frame.w, (dx * vx + dy * vy) / frame.h];
}

export function toPixel(frame: AxisFrame, lx: number, ly: number): [number, number] {
    const [vx, vy] = perpendicular(frame.ux, frame.uy);
    return [
        frame.ox + lx * frame.w * frame.ux + ly * frame.h * vx,
        frame.oy + lx * frame.w * frame.uy + ly * frame.h * vy,
    ];
}

export function faceFrame(points: ArrayLike<number>): AxisFrame {
    const x = (i: number) => points[i * 2];
    const y = (i: number) => points[i * 2 + 1];
    let ux = x(263) - x(33);
    let uy = y(263) - y(33);
    const len = Math.hypot(ux, uy) || 1;
    ux /= len;
    uy /= len;
    const [vx, vy] = perpendicular(ux, uy);
    const ox = (x(10) + x(152)) / 2;
    const oy = (y(10) + y(152)) / 2;
    const w = Math.max(8, Math.abs((x(454) - x(234)) * ux + (y(454) - y(234)) * uy));
    const h = Math.max(8, Math.abs((y(152) - y(10)) * vy + (x(152) - x(10)) * vx));
    return { ox, oy, ux, uy, w, h };
}

export function estimateYaw(points: ArrayLike<number>): number {
    const frame = faceFrame(points);
    const at = (i: number) => toLocal(frame, points[i * 2], points[i * 2 + 1])[0];
    const left = at(4) - at(234);
    const right = at(454) - at(4);
    const total = left + right;
    if (total <= 0) return 90;
    return (Math.asin(Math.min(1, Math.abs(left - right) / total / 1.1)) * 180) / Math.PI;
}

const SIDES = [
    { sign: -1, eyeOuter: 33, eyeInner: 133, brow: [70, 105, 107], cheek: 234, jaw: 172, temple: 127, mouth: 61 },
    { sign: 1, eyeOuter: 263, eyeInner: 362, brow: [300, 334, 336], cheek: 454, jaw: 397, temple: 356, mouth: 291 },
];

function midpoint(a: [number, number], b: [number, number]): [number, number] {
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

function average(list: [number, number][]): [number, number] {
    const sum = list.reduce((acc, p) => [acc[0] + p[0], acc[1] + p[1]], [0, 0]);
    return [sum[0] / list.length, sum[1] / list.length];
}

/** 把归一化参数翻译成局部坐标系里的平移 / 缩放 / 旋转。全默认时返回空表，渲染走直通。 */
export function buildFaceOps(points: ArrayLike<number>, params: GpuParams): WarpOp[] {
    const frame = faceFrame(points);
    const at = (index: number): [number, number] => toLocal(frame, points[index * 2], points[index * 2 + 1]);
    const ops: WarpOp[] = [];
    const push = (amount: number, type: 0 | 1 | 2, c: [number, number], r: [number, number], v: [number, number]) => {
        if (!live(amount)) return;
        ops.push({ cx: c[0], cy: c[1], rx: r[0], ry: r[1], type, vx: v[0] * amount, vy: v[1] * amount, angle: 0 });
    };

    push(num(params, 'faceSlim'), 1, [0, 0.14], [0.74, 0.64], [-0.15, 0]);
    push(num(params, 'faceWidth'), 1, [0, 0], [0.82, 0.78], [0.13, 0]);
    push(num(params, 'forehead'), 0, at(10), [0.56, 0.3], [0, -0.06]);
    push(num(params, 'chin'), 0, at(152), [0.38, 0.3], [0, 0.07]);
    push(num(params, 'midFace'), 0, [0, -0.02], [0.62, 0.42], [0, 0.13]);
    push(num(params, 'lowerFace'), 0, [0, 0.3], [0.62, 0.4], [0, 0.13]);
    push(num(params, 'philtrum'), 0, at(0), [0.3, 0.2], [0, 0.04]);

    for (const side of SIDES) {
        const s = side.sign;
        push(num(params, 'vFace'), 0, at(side.jaw), [0.32, 0.3], [-s * 0.055, -0.012]);
        push(num(params, 'cheekbone'), 0, at(side.cheek), [0.26, 0.26], [-s * 0.05, 0]);
        push(num(params, 'jaw'), 0, at(side.jaw), [0.3, 0.28], [-s * 0.055, -0.02]);
        push(num(params, 'temple'), 0, at(side.temple), [0.26, 0.24], [s * 0.045, 0]);

        const outer = at(side.eyeOuter);
        const inner = at(side.eyeInner);
        const eye = midpoint(outer, inner);
        const eyeRadius: [number, number] = [Math.max(0.17, Math.abs(outer[0] - inner[0]) * 0.95), 0.13];
        push(num(params, 'eyeSize'), 1, eye, eyeRadius, [0.2, 0.2]);
        push(num(params, 'eyeWidth'), 1, eye, eyeRadius, [0.2, 0]);
        push(num(params, 'eyeHeight'), 1, eye, eyeRadius, [0, 0.28]);
        push(num(params, 'eyeDistance'), 0, eye, [0.24, 0.18], [s * 0.035, 0]);
        push(num(params, 'eyeLift'), 0, eye, [0.24, 0.18], [0, -0.03]);
        push(num(params, 'eyeTilt'), 2, eye, eyeRadius, [-s * 0.14, 0]);

        const brow = average(side.brow.map(at));
        const browRadius: [number, number] = [0.26, 0.13];
        push(num(params, 'browHeight'), 0, brow, browRadius, [0, -0.04]);
        push(num(params, 'browDistance'), 0, brow, browRadius, [s * 0.04, 0]);
        push(num(params, 'browThick'), 1, brow, browRadius, [0, 0.5]);
        push(num(params, 'browTilt'), 2, brow, browRadius, [-s * 0.18, 0]);
        push(num(params, 'smile'), 0, at(side.mouth), [0.16, 0.14], [s * 0.02, -0.035]);
    }

    const nose = at(4);
    push(num(params, 'noseSize'), 1, nose, [0.24, 0.3], [0.16, 0.16]);
    push(num(params, 'noseWing'), 1, at(2), [0.22, 0.14], [-0.2, 0]);
    push(num(params, 'noseBridge'), 1, at(6), [0.13, 0.22], [-0.2, 0]);
    push(num(params, 'noseRoot'), 0, at(168), [0.14, 0.18], [0, -0.035]);
    push(num(params, 'noseTip'), 0, nose, [0.14, 0.13], [0, -0.035]);
    push(num(params, 'noseLength'), 0, nose, [0.24, 0.28], [0, 0.05]);

    const mouth = midpoint(at(13), at(14));
    const mouthRadius: [number, number] = [0.32, 0.2];
    push(num(params, 'mouthSize'), 1, mouth, mouthRadius, [0.2, 0.2]);
    push(num(params, 'mouthWidth'), 1, mouth, mouthRadius, [0.22, 0]);
    push(num(params, 'mouthLift'), 0, mouth, mouthRadius, [0, -0.045]);
    push(num(params, 'upperLip'), 0, at(0), [0.22, 0.09], [0, -0.025]);
    push(num(params, 'lowerLip'), 0, at(17), [0.22, 0.09], [0, 0.028]);
    return ops;
}

export type PosePoint = { x: number; y: number; visibility: number };

export type BodyModel = {
    frame: AxisFrame;
    bound: [number, number];
    available: string[];
    arms: number[][];
    legs: number[][];
    head: { x: number; y: number; radius: number; top: number } | null;
    stretch: { top: number; hipY: number; ankleY: number } | null;
    points: PosePoint[];
    stylized?: boolean;
};

const SHOULDERS = [11, 12];
const HIPS = [23, 24];
const EARS = [7, 8];
const ANKLES = [27, 28];
const ARM_SEGMENTS = [[11, 13], [13, 15], [12, 14], [14, 16]];
const LEG_SEGMENTS = [[23, 25], [25, 27], [24, 26], [26, 28]];
const VISIBLE = 0.5;

function seen(points: PosePoint[], indexes: number[]) {
    return indexes.every((index) => {
        const point = points[index];
        return point && point.visibility >= VISIBLE && Number.isFinite(point.x) && Number.isFinite(point.y);
    });
}

export function buildBody(points: PosePoint[], imageW: number, imageH: number, faceFrames: AxisFrame[]): BodyModel | null {
    if (!seen(points, SHOULDERS)) return null;
    const mid = (pair: number[]) => ({
        x: (points[pair[0]].x + points[pair[1]].x) / 2,
        y: (points[pair[0]].y + points[pair[1]].y) / 2,
    });
    const span = (pair: number[]) => Math.hypot(points[pair[0]].x - points[pair[1]].x, points[pair[0]].y - points[pair[1]].y);
    const shoulderMid = mid(SHOULDERS);
    const hasHips = seen(points, HIPS);
    let downX: number;
    let downY: number;
    let torso: number;
    if (hasHips) {
        const hipMid = mid(HIPS);
        torso = Math.hypot(hipMid.x - shoulderMid.x, hipMid.y - shoulderMid.y);
        downX = (hipMid.x - shoulderMid.x) / (torso || 1);
        downY = (hipMid.y - shoulderMid.y) / (torso || 1);
    } else {
        const shoulder = span(SHOULDERS) || 1;
        downX = -(points[11].y - points[12].y) / shoulder;
        downY = (points[11].x - points[12].x) / shoulder;
        if (downY < 0) {
            downX = -downX;
            downY = -downY;
        }
        torso = shoulder * 1.45;
    }
    if (torso < imageH * 0.05) return null;

    const acrossX = downY;
    const acrossY = -downX;
    const shoulderProj = Math.abs((points[11].x - points[12].x) * acrossX + (points[11].y - points[12].y) * acrossY);
    const halfW = Math.max(shoulderProj, torso * 0.45);
    const frame: AxisFrame = { ox: shoulderMid.x, oy: shoulderMid.y, ux: acrossX, uy: acrossY, w: halfW, h: torso };

    let head: BodyModel['head'] = null;
    const linked = faceFrames.find((item) => Math.abs(item.ox - shoulderMid.x) < halfW * 0.9 && item.oy < shoulderMid.y);
    if (linked) {
        head = {
            x: linked.ox,
            y: linked.oy,
            radius: Math.max(linked.w, linked.h) * 0.72,
            top: linked.oy - linked.h * 0.95,
        };
    } else if (seen(points, EARS)) {
        const earMid = mid(EARS);
        const earSpan = span(EARS);
        if (earSpan > halfW * 0.12) {
            head = { x: earMid.x, y: earMid.y, radius: earSpan * 0.95, top: earMid.y - earSpan * 1.25 };
        }
    }

    const arms = ARM_SEGMENTS.filter((pair) => seen(points, pair));
    const legs = LEG_SEGMENTS.filter((pair) => seen(points, pair));
    let stretch: BodyModel['stretch'] = null;
    if (hasHips && seen(points, ANKLES) && downY > 0.85) {
        const hipY = mid(HIPS).y;
        const ankleY = Math.min(imageH, mid(ANKLES).y);
        const top = Math.max(0, head ? head.top : shoulderMid.y - torso * 0.75);
        if (ankleY - hipY > torso * 0.5 && top > imageH * 0.02) stretch = { top, hipY, ankleY };
    }

    const available = ['shoulderWidth', 'squareShoulder', 'chest'];
    if (hasHips) available.push('bodySlim', 'waist', 'hip');
    if (arms.length) available.push('armSlim');
    if (legs.length) available.push('legSlim');
    if (stretch) available.push('legLength', 'heighten');
    if (head) available.push('headSmall');

    let boundX = 1.5;
    let boundY = 1.5;
    for (const point of points) {
        if (point.visibility < VISIBLE) continue;
        const [lx, ly] = toLocal(frame, point.x, point.y);
        boundX = Math.max(boundX, Math.abs(lx) + 1);
        boundY = Math.max(boundY, Math.abs(ly) + 1);
    }
    return { frame, bound: [boundX, boundY], available, arms, legs, head, stretch, points };
}

export type RowStretch = { src: [number, number, number, number]; out: [number, number, number, number] };

export function buildBodyOps(body: BodyModel, params: GpuParams): { ops: WarpOp[]; stretch: RowStretch | null } {
    const ops: WarpOp[] = [];
    const gain = (key: string) => (body.available.includes(key) ? num(params, key) : 0);
    const push = (amount: number, type: 0 | 1, c: [number, number], r: [number, number], v: [number, number]) => {
        if (!live(amount)) return;
        ops.push({ cx: c[0], cy: c[1], rx: r[0], ry: r[1], type, vx: v[0] * amount, vy: v[1] * amount, angle: 0 });
    };
    push(gain('bodySlim'), 1, [0, 0.7], [1.1, 1.5], [-0.2, 0]);
    push(gain('waist'), 1, [0, 0.62], [0.8, 0.42], [-0.3, 0]);
    push(gain('hip'), 1, [0, 1.05], [0.9, 0.42], [-0.26, 0]);
    for (const sign of [-1, 1]) push(gain('chest'), 1, [sign * 0.19, 0.3], [0.25, 0.19], [0.3, 0.3]);

    for (const index of SHOULDERS) {
        const local = toLocal(body.frame, body.points[index].x, body.points[index].y);
        const sign = Math.sign(local[0]) || 1;
        push(gain('shoulderWidth'), 0, local, [0.45, 0.4], [sign * 0.1, 0]);
        push(gain('squareShoulder'), 0, local, [0.42, 0.3], [0, -0.07]);
    }

    const pinch = (amount: number, segments: number[][], thickness: number) => {
        if (!live(amount)) return;
        for (const [a, b] of segments) {
            const start = toLocal(body.frame, body.points[a].x, body.points[a].y);
            const end = toLocal(body.frame, body.points[b].x, body.points[b].y);
            const dx = end[0] - start[0];
            const dy = (end[1] - start[1]) * body.frame.h / body.frame.w;
            const length = Math.hypot(dx, dy);
            if (length < 0.08) continue;
            ops.push({
                cx: (start[0] + end[0]) / 2,
                cy: (start[1] + end[1]) / 2,
                rx: thickness,
                ry: length * 0.62,
                type: 3,
                vx: -0.34 * amount,
                vy: 0,
                angle: Math.atan2(dy, dx),
            });
        }
    };
    pinch(gain('armSlim'), body.arms, 0.3);
    pinch(gain('legSlim'), body.legs, 0.42);

    const shrink = gain('headSmall');
    if (live(shrink) && body.head) {
        const center = toLocal(body.frame, body.head.x, body.head.y);
        const radius: [number, number] = [(body.head.radius * 2.3) / body.frame.w, (body.head.radius * 2.3) / body.frame.h];
        push(shrink, 1, center, radius, [-0.2, -0.2]);
        push(shrink, 0, center, radius, [0, (0.2 * 0.69 * body.head.radius) / body.frame.h]);
    }

    let stretch: RowStretch | null = null;
    const leg = gain('legLength');
    const tall = gain('heighten');
    if (body.stretch && (live(leg) || live(tall))) {
        const { top, hipY, ankleY } = body.stretch;
        let legDelta = (leg * 0.16 + tall * 0.08) * (ankleY - hipY);
        let topDelta = tall * 0.08 * (hipY - top);
        const sum = legDelta + topDelta;
        const cap = sum > 0 ? top * 0.6 : top * 1.5;
        if (Math.abs(sum) > cap && sum !== 0) {
            const scale = cap / Math.abs(sum);
            legDelta *= scale;
            topDelta *= scale;
        }
        stretch = {
            src: [0, top, hipY, ankleY],
            out: [0, top - legDelta - topDelta, hipY - legDelta, ankleY],
        };
    }
    return { ops, stretch };
}

function remapRow(y: number, stretch: RowStretch | null): number {
    if (!stretch || y <= stretch.out[0] || y >= stretch.out[3]) return y;
    const [o0, o1, o2, o3] = stretch.out;
    const [s0, s1, s2, s3] = stretch.src;
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    if (y < o1) return mix(s0, s1, (y - o0) / Math.max(o1 - o0, 0.001));
    if (y < o2) return mix(s1, s2, (y - o1) / Math.max(o2 - o1, 0.001));
    return mix(s2, s3, (y - o2) / Math.max(o3 - o2, 0.001));
}

type WarpFrame = { frame: AxisFrame; bound: [number, number]; ops: WarpOp[] };

/** CPU 版反向映射，用来验证「没调 = 原图」和钟形衰减，不参与画面绘制。 */
export function sampleSource(x: number, y: number, frames: WarpFrame[], stretch: RowStretch | null = null): [number, number] {
    let px = x;
    let py = remapRow(y, stretch);
    if (!frames.some((item) => item.ops.length) && !stretch) return [px, py];
    let totalX = 0;
    let totalY = 0;
    for (const item of frames) {
        const { frame, bound, ops } = item;
        const [lx, ly] = toLocal(frame, px, py);
        if (Math.abs(lx) > bound[0] || Math.abs(ly) > bound[1]) continue;
        let dx = 0;
        let dy = 0;
        for (const op of ops) {
            const ex = lx - op.cx;
            const ey = ly - op.cy;
            const isoX = ex;
            const isoY = ey * frame.h / frame.w;
            if (op.type === 3) {
                const axisX = Math.cos(op.angle);
                const axisY = Math.sin(op.angle);
                const sideX = -axisY;
                const sideY = axisX;
                const across = isoX * sideX + isoY * sideY;
                const along = isoX * axisX + isoY * axisY;
                const mx = across / op.rx;
                const my = along / op.ry;
                const m2 = mx * mx + my * my;
                if (m2 >= 1) continue;
                const bell = (1 - m2) * (1 - m2);
                const sx = sideX * across * op.vx * bell;
                const sy = sideY * across * op.vx * bell;
                dx += sx;
                dy += sy * frame.w / frame.h;
                continue;
            }
            const nx = ex / op.rx;
            const ny = ey / op.ry;
            const d2 = nx * nx + ny * ny;
            if (d2 >= 1) continue;
            const weight = (1 - d2) * (1 - d2);
            if (op.type === 0) {
                dx += op.vx * weight;
                dy += op.vy * weight;
            } else if (op.type === 1) {
                dx += ex * op.vx * weight;
                dy += ey * op.vy * weight;
            } else {
                const angle = op.vx * weight;
                const cs = Math.cos(angle);
                const sn = Math.sin(angle);
                const turnedX = isoX * cs - isoY * sn - isoX;
                const turnedY = isoX * sn + isoY * cs - isoY;
                dx += turnedX;
                dy += turnedY * frame.w / frame.h;
            }
        }
        dx = Math.min(DISPLACE_LIMIT, Math.max(-DISPLACE_LIMIT, dx));
        dy = Math.min(DISPLACE_LIMIT, Math.max(-DISPLACE_LIMIT, dy));
        const [vx, vy] = perpendicular(frame.ux, frame.uy);
        totalX += dx * frame.w * frame.ux + dy * frame.h * vx;
        totalY += dx * frame.w * frame.uy + dy * frame.h * vy;
    }
    return [px - totalX, py - totalY];
}

export function bellWeight(distanceSquared: number): number {
    if (distanceSquared >= 1) return 0;
    const falloff = 1 - distanceSquared;
    return falloff * falloff;
}
