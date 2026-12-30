import type {
    ImageAnnotationElement,
    ImageAnnotationPoint,
    ImageAnnotationText,
    ImageAnnotationTool,
} from '../../utils/imageAnnotationTypes';
import { annotationElementHitTest } from '../../utils/imageAnnotation';


export type PointerSession =
    | { type: 'stroke'; pointerId: number; points: ImageAnnotationPoint[] }
    | { type: 'rectangle'; pointerId: number; start: ImageAnnotationPoint }
    | { type: 'erase'; pointerId: number; before: ImageAnnotationElement[] }
    | {
          type: 'moveText';
          pointerId: number;
          id: string;
          start: ImageAnnotationPoint;
          origin: ImageAnnotationPoint;
          before: ImageAnnotationElement[];
          moved: boolean;
      }
    | {
          type: 'scaleText';
          pointerId: number;
          id: string;
          corner: TextScaleCorner;
          origin: ImageAnnotationPoint;
          startFontSize: number;
          startWidth: number;
          startHeight: number;
          before: ImageAnnotationElement[];
          scaled: boolean;
      };

export type TextScaleCorner = 'nw' | 'ne' | 'sw' | 'se';

export type TextEditSession = {
    element: ImageAnnotationText;
    /** null 表示尚未写入文档的新文字，Escape 时可直接丢弃。 */
    original: ImageAnnotationText | null;
};

export const makeId = () => `annotation-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function applyTextEditSession(
    elements: ImageAnnotationElement[],
    session: TextEditSession | null,
): ImageAnnotationElement[] {
    if (!session) return elements;
    const text = session.element.text;
    const index = elements.findIndex((element) => element.id === session.element.id);
    if (!text.trim()) {
        return index < 0 ? elements : elements.filter((element) => element.id !== session.element.id);
    }
    if (index < 0) return [...elements, session.element];
    const next = [...elements];
    next[index] = session.element;
    return next;
}

export function findTextAtPoint(
    elements: ImageAnnotationElement[],
    point: ImageAnnotationPoint,
    radius: number,
): ImageAnnotationText | null {
    for (let index = elements.length - 1; index >= 0; index -= 1) {
        const element = elements[index];
        if (element.type === 'text' && annotationElementHitTest(element, point, radius)) {
            return element;
        }
    }
    return null;
}

export function textCaretOffset(element: ImageAnnotationText, point: ImageAnnotationPoint): number {
    const lines = element.text.split('\n');
    const lineHeight = element.fontSize * 1.2;
    const lineIndex = Math.max(
        0,
        Math.min(lines.length - 1, Math.round((point.y - element.y) / lineHeight)),
    );
    const prefixLength = lines.slice(0, lineIndex).reduce((sum, line) => sum + line.length + 1, 0);
    const line = lines[lineIndex] ?? '';
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return prefixLength + line.length;
    context.font = `${Math.max(8, element.fontSize)}px Inter, "PingFang SC", "Microsoft YaHei", sans-serif`;
    const targetX = Math.max(0, point.x - element.x);
    let previousWidth = 0;
    for (let index = 1; index <= line.length; index += 1) {
        const width = context.measureText(line.slice(0, index)).width;
        if (targetX < (previousWidth + width) / 2) return prefixLength + index - 1;
        previousWidth = width;
    }
    return prefixLength + line.length;
}

export function measureTextBoxLayout(
    element: ImageAnnotationText,
    sourceSize: { width: number; height: number },
    displaySize: { width: number; height: number },
) {
    const scaleX = displaySize.width / Math.max(1, sourceSize.width);
    const scaleY = displaySize.height / Math.max(1, sourceSize.height);
    const scale = Math.min(scaleX, scaleY);
    const fontSize = Math.max(8, element.fontSize * scale);
    const lines = element.text.split('\n');
    const measureCanvas = document.createElement('canvas');
    const context = measureCanvas.getContext('2d');
    if (context) {
        context.font = `${fontSize}px Inter, "PingFang SC", "Microsoft YaHei", sans-serif`;
    }
    const measuredWidth = Math.max(
        ...lines.map((line) => context?.measureText(line || ' ').width ?? fontSize * 0.62),
    );
    return {
        left: element.x * scaleX,
        top: element.y * scaleY - fontSize / 2,
        width: Math.max(32, Math.ceil(measuredWidth + 4)),
        height: Math.max(fontSize * 1.2, lines.length * fontSize * 1.2),
        fontSize,
    };
}

export function measureTextSourceSize(element: ImageAnnotationText) {
    const fontSize = Math.max(8, element.fontSize);
    const lines = element.text.split('\n');
    const measureCanvas = document.createElement('canvas');
    const context = measureCanvas.getContext('2d');
    if (context) {
        context.font = `${fontSize}px Inter, "PingFang SC", "Microsoft YaHei", sans-serif`;
    }
    const width = Math.max(
        ...lines.map((line) => context?.measureText(line || ' ').width ?? fontSize * 0.62),
        fontSize,
    );
    const height = Math.max(fontSize * 1.2, lines.length * fontSize * 1.2);
    return { width, height, fontSize };
}

function textScaleFixedPoint(
    corner: TextScaleCorner,
    origin: ImageAnnotationPoint,
    fontSize: number,
    width: number,
    height: number,
): ImageAnnotationPoint {
    const left = origin.x;
    const top = origin.y - fontSize / 2;
    if (corner === 'nw') return { x: left + width, y: top + height };
    if (corner === 'ne') return { x: left, y: top + height };
    if (corner === 'sw') return { x: left + width, y: top };
    return { x: left, y: top };
}

function textScaleHandlePoint(
    corner: TextScaleCorner,
    origin: ImageAnnotationPoint,
    fontSize: number,
    width: number,
    height: number,
): ImageAnnotationPoint {
    const left = origin.x;
    const top = origin.y - fontSize / 2;
    if (corner === 'nw') return { x: left, y: top };
    if (corner === 'ne') return { x: left + width, y: top };
    if (corner === 'sw') return { x: left, y: top + height };
    return { x: left + width, y: top + height };
}

export const TEXT_SCALE_CORNERS: Array<{
    corner: TextScaleCorner;
    className: string;
    cursor: string;
}> = [
    { corner: 'nw', className: '-left-1 -top-1', cursor: 'nwse-resize' },
    { corner: 'ne', className: '-right-1 -top-1', cursor: 'nesw-resize' },
    { corner: 'sw', className: '-left-1 -bottom-1', cursor: 'nesw-resize' },
    { corner: 'se', className: '-right-1 -bottom-1', cursor: 'nwse-resize' },
];

export function toolLabel(tool: ImageAnnotationTool): string {
    if (tool === 'brush') return '画笔';
    if (tool === 'rectangle') return '矩形标注';
    if (tool === 'eraser') return '橡皮擦';
    return '文字';
}


export function resizeAnnotationText(session:Extract<PointerSession, { type: 'scaleText' }>, point:ImageAnnotationPoint,sourceWidth:number){
    const startHandle = textScaleHandlePoint(
        session.corner,
        session.origin,
        session.startFontSize,
        session.startWidth,
        session.startHeight,
    );
    const fixed = textScaleFixedPoint(
        session.corner,
        session.origin,
        session.startFontSize,
        session.startWidth,
        session.startHeight,
    );
    const startDist = Math.max(1, Math.hypot(startHandle.x - fixed.x, startHandle.y - fixed.y));
    const nextDist = Math.hypot(point.x - fixed.x, point.y - fixed.y);
    const scale = Math.max(0.12, nextDist / startDist);
    const nextFontSize = Math.max(
        8,
        Math.min(sourceWidth * 0.65, session.startFontSize * scale),
    );
    if (Math.abs(nextFontSize - session.startFontSize) < 0.4 && !session.scaled) return;
    session.scaled = true;
    const ratio = nextFontSize / session.startFontSize;
    const nextWidth = session.startWidth * ratio;
    const nextHeight = session.startHeight * ratio;
    let left = session.origin.x;
    let top = session.origin.y - session.startFontSize / 2;
    if (session.corner === 'nw') {
        left = fixed.x - nextWidth;
        top = fixed.y - nextHeight;
    } else if (session.corner === 'ne') {
        left = fixed.x;
        top = fixed.y - nextHeight;
    } else if (session.corner === 'sw') {
        left = fixed.x - nextWidth;
        top = fixed.y;
    } else {
        left = fixed.x;
        top = fixed.y;
    }
    const nextX = left;
    const nextY = top + nextFontSize / 2;
    return {nextX,nextY,nextFontSize};
}
