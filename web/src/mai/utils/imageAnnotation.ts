import type {
    ImageAnnotationElement,
    ImageAnnotationPoint,
} from './imageAnnotationTypes';

export const QIAODOUMAYI_ANNOTATION_COLORS = [
    { name: '琥珀金', value: '#ffbe0b' },
    { name: '烈焰橙', value: '#fb5607' },
    { name: '霓虹粉', value: '#ff006e' },
    { name: '红色', value: '#ff0000' },
    { name: '蓝紫色', value: '#8338ec' },
    { name: '天蓝色', value: '#3a86ff' },
    { name: '白色', value: '#ffffff' },
] as const;

export const DEFAULT_ANNOTATION_COLOR = '#ff0000';
export const DEFAULT_ANNOTATION_BRUSH_SIZE = 4;

function drawSmoothStroke(
    ctx: CanvasRenderingContext2D,
    points: ImageAnnotationPoint[],
): void {
    if (points.length === 0) return;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    if (points.length === 1) {
        ctx.lineTo(points[0].x + 0.01, points[0].y + 0.01);
        ctx.stroke();
        return;
    }
    for (let i = 1; i < points.length - 1; i += 1) {
        const current = points[i];
        const next = points[i + 1];
        ctx.quadraticCurveTo(
            current.x,
            current.y,
            (current.x + next.x) / 2,
            (current.y + next.y) / 2,
        );
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
}

export function renderImageAnnotations(
    ctx: CanvasRenderingContext2D,
    elements: ImageAnnotationElement[],
): void {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const element of elements) {
        ctx.strokeStyle = element.color;
        ctx.fillStyle = element.color;
        if (element.type === 'stroke') {
            ctx.setLineDash([]);
            ctx.lineWidth = Math.max(0.5, element.width);
            drawSmoothStroke(ctx, element.points);
            continue;
        }
        if (element.type === 'rectangle') {
            ctx.lineWidth = Math.max(0.5, element.strokeWidth);
            ctx.setLineDash([element.dash, element.dash]);
            ctx.strokeRect(element.x, element.y, element.width, element.height);
            continue;
        }
        ctx.setLineDash([]);
        ctx.font = `${Math.max(8, element.fontSize)}px Inter, "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textBaseline = 'middle';
        const lineHeight = element.fontSize * 1.2;
        element.text.split('\n').forEach((line, index) => {
            ctx.fillText(line, element.x, element.y + index * lineHeight);
        });
    }
    ctx.restore();
}

function distanceToSegment(
    p: ImageAnnotationPoint,
    a: ImageAnnotationPoint,
    b: ImageAnnotationPoint,
): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (dx === 0 && dy === 0) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function annotationElementHitTest(
    element: ImageAnnotationElement,
    point: ImageAnnotationPoint,
    radius: number,
): boolean {
    if (element.type === 'stroke') {
        const threshold = radius + element.width / 2;
        if (element.points.length === 1) {
            return Math.hypot(point.x - element.points[0].x, point.y - element.points[0].y) <= threshold;
        }
        for (let i = 1; i < element.points.length; i += 1) {
            if (distanceToSegment(point, element.points[i - 1], element.points[i]) <= threshold) {
                return true;
            }
        }
        return false;
    }

    if (element.type === 'rectangle') {
        const x2 = element.x + element.width;
        const y2 = element.y + element.height;
        const threshold = radius + element.strokeWidth / 2;
        const top = distanceToSegment(point, { x: element.x, y: element.y }, { x: x2, y: element.y });
        const right = distanceToSegment(point, { x: x2, y: element.y }, { x: x2, y: y2 });
        const bottom = distanceToSegment(point, { x: x2, y: y2 }, { x: element.x, y: y2 });
        const left = distanceToSegment(point, { x: element.x, y: y2 }, { x: element.x, y: element.y });
        return Math.min(top, right, bottom, left) <= threshold;
    }

    const lines = element.text.split('\n');
    const estimatedWidth = Math.max(
        element.fontSize * 0.7,
        ...lines.map((line) => line.length * element.fontSize * 0.62),
    );
    const bottom = element.y + (lines.length - 1) * element.fontSize * 1.2 + element.fontSize / 2;
    return (
        point.x >= element.x - radius &&
        point.x <= element.x + estimatedWidth + radius &&
        point.y >= element.y - element.fontSize / 2 - radius &&
        point.y <= bottom + radius
    );
}

export function eraseAnnotationElementsAtPoint(
    elements: ImageAnnotationElement[],
    point: ImageAnnotationPoint,
    radius: number,
): ImageAnnotationElement[] {
    return elements.filter((element) => !annotationElementHitTest(element, point, radius));
}

export function imageAnnotationDocumentsEqual(
    a: ImageAnnotationElement[],
    b: ImageAnnotationElement[],
): boolean {
    if (a === b) return true;
    if (a.length !== b.length) return false;
    return JSON.stringify(a) === JSON.stringify(b);
}
