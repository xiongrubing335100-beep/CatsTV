export type EditImageLayerRecord = {
    id: string;
    name: string;
    content: string;
    bounds: { x: number; y: number; width: number; height: number };
    resultWidth?: number;
    resultHeight?: number;
    opacity: number;
    visible?: boolean;
};

export const EDIT_IMAGE_MAX_REFERENCES = 5;
