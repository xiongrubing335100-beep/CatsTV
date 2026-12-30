import { useCallback, useLayoutEffect, useRef } from 'react';
import type { ColorAdjustParams } from '../../../utils/colorAdjustProcessor';
import { importColorAdjustXmp } from '../../../utils/colorAdjustXmp';

type Options = {
    imageContent: string;
    applyXmp: (params: ColorAdjustParams) => void;
    applyCube: (name: string, text: string) => void;
    onError: (message: string) => void;
};

/** 文件读取属于当前图片的编辑会话；后一次导入取代尚未完成的前一次导入。 */
export function useColorAdjustFileImport({ imageContent, applyXmp, applyCube, onError }: Options) {
    const requestRef = useRef(0);
    useLayoutEffect(() => () => { requestRef.current++; }, [imageContent]);

    const handleImportXmp = useCallback(async (file: File) => {
        const request = ++requestRef.current;
        try {
            const text = await file.text();
            if (request !== requestRef.current) return;
            applyXmp(importColorAdjustXmp(text));
        } catch {
            if (request === requestRef.current) onError('XMP 导入失败');
        }
    }, [applyXmp, onError]);

    const handleUploadCube = useCallback(async (file: File) => {
        const request = ++requestRef.current;
        try {
            const text = await file.text();
            if (request !== requestRef.current) return;
            const { parseCubeFile } = await import('../../../utils/lutCubeParser');
            if (request !== requestRef.current) return;
            parseCubeFile(text);
            applyCube(file.name, text);
        } catch {
            if (request === requestRef.current) onError('cube 解析失败');
        }
    }, [applyCube, onError]);

    return { handleImportXmp, handleUploadCube };
}
