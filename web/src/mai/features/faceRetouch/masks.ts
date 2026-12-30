import { faceFrame, toLocal, toPixel, type AxisFrame, type FaceHit } from './warp';

export const MASK_SIZE = 384;

const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
const LIP_OUTER = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
const LIP_INNER = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];
const EYE_L = [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7];
const EYE_R = [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249];
const BROW_L = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
const BROW_R = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];
const TONE_POINTS = [205, 425, 151];
const IRISES: Array<[number, number[]]> = [[468, [469, 470, 471, 472]], [473, [474, 475, 476, 477]]];

export type PreparedFace = {
    points: Float32Array;
    frame: AxisFrame;
    region: { x: number; y: number; width: number; height: number };
    tone: [number, number, number];
    iris: Array<{ x: number; y: number; radius: number }>;
    maskA: Uint8Array;
    maskB: Uint8Array;
};

/** 两次横竖盒式模糊，边缘钳制。半径按脸宽比例传入。 */
export function soften(source: Float32Array, size: number, radius: number): Float32Array {
    const r = Math.round(radius);
    if (r < 1) return source;
    let current = source;
    const clamp = (index: number) => Math.min(size - 1, Math.max(0, index));
    for (let pass = 0; pass < 2; pass++) {
        const horizontal = new Float32Array(size * size);
        const vertical = new Float32Array(size * size);
        const inv = 1 / (r * 2 + 1);
        for (let y = 0; y < size; y++) {
            const row = y * size;
            let sum = 0;
            for (let k = -r; k <= r; k++) sum += current[row + clamp(k)];
            for (let x = 0; x < size; x++) {
                horizontal[row + x] = sum * inv;
                sum += current[row + clamp(x + r + 1)] - current[row + clamp(x - r)];
            }
        }
        for (let x = 0; x < size; x++) {
            let sum = 0;
            for (let k = -r; k <= r; k++) sum += horizontal[clamp(k) * size + x];
            for (let y = 0; y < size; y++) {
                vertical[y * size + x] = sum * inv;
                sum += horizontal[clamp(y + r + 1) * size + x] - horizontal[clamp(y - r) * size + x];
            }
        }
        current = vertical;
    }
    return current;
}

function pack(channels: Array<Float32Array | null>): Uint8Array {
    const out = new Uint8Array(MASK_SIZE * MASK_SIZE * 4);
    channels.forEach((channel, slot) => {
        if (!channel) return;
        for (let i = 0; i < channel.length; i++) out[i * 4 + slot] = Math.round(Math.min(1, Math.max(0, channel[i])) * 255);
    });
    return out;
}

export function prepareFace(image: CanvasImageSource & { width: number; height: number }, face: FaceHit): PreparedFace {
    const { points } = face;
    const frame = faceFrame(points);
    const side = Math.max(frame.w, frame.h) * 1.9;
    const [cx, cy] = toPixel(frame, 0, -0.04);
    const region = { x: cx - side / 2, y: cy - side / 2, width: side, height: side };
    const canvas = document.createElement('canvas');
    canvas.width = MASK_SIZE;
    canvas.height = MASK_SIZE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('无法创建蒙版画布');
    ctx.lineJoin = 'round';

    const maskPoint = (index: number): [number, number] => {
        const px = points[index * 2];
        const py = points[index * 2 + 1];
        return [((px - region.x) / region.width) * MASK_SIZE, ((py - region.y) / region.height) * MASK_SIZE];
    };
    const faceWidth = (frame.w / region.width) * MASK_SIZE;

    const trace = (indexes: number[]) => {
        ctx.beginPath();
        indexes.forEach((index, order) => {
            const [x, y] = maskPoint(index);
            if (order) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
        });
        ctx.closePath();
    };
    const fillLoops = (loops: number[][], width = 0) => {
        for (const loop of loops) trace(loop);
        ctx.fill();
        if (width > 0) {
            ctx.lineWidth = width * 2;
            ctx.stroke();
        }
    };
    const stamp = (draw: () => void, blur: number) => {
        ctx.globalCompositeOperation = 'source-over';
        ctx.clearRect(0, 0, MASK_SIZE, MASK_SIZE);
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#fff';
        draw();
        const pixels = ctx.getImageData(0, 0, MASK_SIZE, MASK_SIZE).data;
        const alpha = new Float32Array(MASK_SIZE * MASK_SIZE);
        for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3] / 255;
        return soften(alpha, MASK_SIZE, blur);
    };
    const ellipse = (lx: number, ly: number, rx: number, ry: number) => {
        ctx.beginPath();
        for (let i = 0; i < 28; i++) {
            const angle = (i / 28) * Math.PI * 2;
            const [px, py] = toPixel(frame, lx + Math.cos(angle) * rx, ly + Math.sin(angle) * ry);
            const x = ((px - region.x) / region.width) * MASK_SIZE;
            const y = ((py - region.y) / region.height) * MASK_SIZE;
            if (i) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
        }
        ctx.closePath();
        ctx.fill();
    };

    const skin = stamp(() => {
        fillLoops([OVAL]);
        ctx.globalCompositeOperation = 'destination-out';
        fillLoops([EYE_L, EYE_R], faceWidth * 0.022);
        fillLoops([BROW_L, BROW_R], faceWidth * 0.012);
        fillLoops([LIP_OUTER], faceWidth * 0.008);
    }, faceWidth * 0.022);
    const lips = stamp(() => {
        fillLoops([LIP_OUTER]);
        ctx.globalCompositeOperation = 'destination-out';
        fillLoops([LIP_INNER]);
    }, faceWidth * 0.008);
    const mouth = stamp(() => fillLoops([LIP_INNER]), faceWidth * 0.006);
    const brows = stamp(() => fillLoops([BROW_L, BROW_R], faceWidth * 0.006), faceWidth * 0.012);
    const eyes = stamp(() => fillLoops([EYE_L, EYE_R], faceWidth * 0.008), faceWidth * 0.008);

    const eyeGeom = [[33, 133], [263, 362]].map(([a, b]) => {
        const pa = toLocal(frame, points[a * 2], points[a * 2 + 1]);
        const pb = toLocal(frame, points[b * 2], points[b * 2 + 1]);
        return { cx: (pa[0] + pb[0]) / 2, cy: (pa[1] + pb[1]) / 2, half: Math.abs(pa[0] - pb[0]) };
    });
    const bags = stamp(() => {
        for (const eye of eyeGeom) ellipse(eye.cx, eye.cy + 0.07, Math.max(0.1, eye.half * 0.62), 0.045);
        ctx.globalCompositeOperation = 'destination-out';
        fillLoops([EYE_L, EYE_R], faceWidth * 0.012);
    }, faceWidth * 0.02);
    const cheeks = stamp(() => {
        for (const index of [205, 425]) {
            const [lx, ly] = toLocal(frame, points[index * 2], points[index * 2 + 1]);
            ellipse(lx, ly - 0.02, 0.15, 0.1);
        }
    }, faceWidth * 0.06);
    const shadow = stamp(() => {
        for (const eye of eyeGeom) ellipse(eye.cx - eye.half * 0.08, eye.cy - 0.04, Math.max(0.1, eye.half * 0.66), 0.06);
        ctx.globalCompositeOperation = 'destination-out';
        fillLoops([EYE_L, EYE_R], faceWidth * 0.004);
    }, faceWidth * 0.014);

    canvas.width = 96;
    canvas.height = 96;
    const small = canvas.getContext('2d', { willReadFrequently: true });
    if (!small) throw new Error('无法采样肤色');
    small.drawImage(image, region.x, region.y, region.width, region.height, 0, 0, 96, 96);
    const sample = small.getImageData(0, 0, 96, 96).data;
    const acc = [0, 0, 0];
    let count = 0;
    for (const index of TONE_POINTS) {
        const sx = Math.round(((points[index * 2] - region.x) / region.width) * 96);
        const sy = Math.round(((points[index * 2 + 1] - region.y) / region.height) * 96);
        for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
                const x = sx + dx;
                const y = sy + dy;
                if (x < 0 || y < 0 || x >= 96 || y >= 96) continue;
                const offset = (y * 96 + x) * 4;
                if (sample[offset + 3] < 128) continue;
                acc[0] += sample[offset];
                acc[1] += sample[offset + 1];
                acc[2] += sample[offset + 2];
                count++;
            }
        }
    }
    const tone: [number, number, number] = count
        ? [acc[0] / count / 255, acc[1] / count / 255, acc[2] / count / 255]
        : [0.78, 0.6, 0.52];
    const iris = IRISES.map(([center, ring]) => {
        const ix = points[center * 2];
        const iy = points[center * 2 + 1];
        const radius = ring.reduce((sum, index) => sum + Math.hypot(points[index * 2] - ix, points[index * 2 + 1] - iy), 0) / ring.length;
        return { x: ix, y: iy, radius };
    });

    return {
        points,
        frame,
        region,
        tone,
        iris,
        maskA: pack([skin, lips, mouth, brows]),
        maskB: pack([eyes, bags, cheeks, shadow]),
    };
}
