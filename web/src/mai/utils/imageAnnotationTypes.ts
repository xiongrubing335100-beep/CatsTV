export type ImageAnnotationTool = 'brush' | 'rectangle' | 'eraser' | 'text';

export type ImageAnnotationPoint = {
    x: number;
    y: number;
};

type ImageAnnotationElementBase = {
    id: string;
    color: string;
};

export type ImageAnnotationStroke = ImageAnnotationElementBase & {
    type: 'stroke';
    points: ImageAnnotationPoint[];
    width: number;
};

export type ImageAnnotationRectangle = ImageAnnotationElementBase & {
    type: 'rectangle';
    x: number;
    y: number;
    width: number;
    height: number;
    strokeWidth: number;
    dash: number;
};

export type ImageAnnotationText = ImageAnnotationElementBase & {
    type: 'text';
    x: number;
    y: number;
    text: string;
    fontSize: number;
};

export type ImageAnnotationElement =
    | ImageAnnotationStroke
    | ImageAnnotationRectangle
    | ImageAnnotationText;

export type ImageAnnotationDocument = {
    version: 1;
    sourceWidth: number;
    sourceHeight: number;
    elements: ImageAnnotationElement[];
};
