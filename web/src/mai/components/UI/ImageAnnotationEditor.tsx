import React, {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
    Brush,
    Eraser,
    Redo2,
    RectangleHorizontal,
    Type,
    Undo2,
    X,
} from 'lucide-react';
import type {
    ImageAnnotationDocument,
    ImageAnnotationElement,
    ImageAnnotationPoint,
    ImageAnnotationText,
    ImageAnnotationTool,
} from '../../utils/imageAnnotationTypes';
import {
    DEFAULT_ANNOTATION_BRUSH_SIZE,
    DEFAULT_ANNOTATION_COLOR,
    QIAODOUMAYI_ANNOTATION_COLORS,
    eraseAnnotationElementsAtPoint,
    imageAnnotationDocumentsEqual,
    renderImageAnnotations,
} from '../../utils/imageAnnotation';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


import {
    type PointerSession,
    type TextScaleCorner,
    type TextEditSession,
    makeId,
    applyTextEditSession,
    findTextAtPoint,
    textCaretOffset,
    measureTextBoxLayout,
    measureTextSourceSize,
    TEXT_SCALE_CORNERS,
    toolLabel,
    resizeAnnotationText,
} from './imageAnnotationText';
type ImageAnnotationEditorProps = {
    imageUrl: string;
    imageName?: string;
    initialDocument?: ImageAnnotationDocument | null;
    onCancel: () => void;
    onSave: (blob: Blob, document: ImageAnnotationDocument) => void | Promise<void>;
    isDark?: boolean;
};

export function ImageAnnotationEditor({
    imageUrl,
    imageName = '图片',
    initialDocument,
    onCancel,
    onSave,
    isDark = true,
}: ImageAnnotationEditorProps) {
    useUiLanguage();
    const imageRef = useRef<HTMLImageElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textInputRef = useRef<HTMLTextAreaElement | null>(null);
    const pointerSessionRef = useRef<PointerSession | null>(null);
    const textEditSessionRef = useRef<TextEditSession | null>(null);
    const objectUrlRef = useRef<string | null>(null);
    const [safeImageUrl, setSafeImageUrl] = useState(imageUrl);
    const [sourceSize, setSourceSize] = useState({ width: 1, height: 1 });
    const [displaySize, setDisplaySize] = useState({ width: 1, height: 1 });
    const [tool, setTool] = useState<ImageAnnotationTool>('brush');
    const [color, setColor] = useState(DEFAULT_ANNOTATION_COLOR);
    const [brushSize, setBrushSize] = useState(DEFAULT_ANNOTATION_BRUSH_SIZE);
    const [colorOpen, setColorOpen] = useState(false);
    const [elements, setElements] = useState<ImageAnnotationElement[]>(
        initialDocument?.elements ?? [],
    );
    const [undoStack, setUndoStack] = useState<ImageAnnotationElement[][]>([]);
    const [redoStack, setRedoStack] = useState<ImageAnnotationElement[][]>([]);
    const [draft, setDraft] = useState<ImageAnnotationElement | null>(null);
    const [textEditSession, setTextEditSession] = useState<TextEditSession | null>(null);
    const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
    const [hoveredTextId, setHoveredTextId] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        let cancelled = false;
        setSafeImageUrl(imageUrl);
        void (async () => {
            try {
                const response = await fetch(imageUrl, { cache: 'no-store' });
                if (!response.ok) return;
                const blob = await response.blob();
                if (cancelled || !blob.size) return;
                const next = URL.createObjectURL(blob);
                if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
                objectUrlRef.current = next;
                setSafeImageUrl(next);
            } catch {
                // 部分跨域图只能由 img 展示；导出时会给出明确提示。
            }
        })();
        return () => {
            cancelled = true;
            if (objectUrlRef.current) {
                URL.revokeObjectURL(objectUrlRef.current);
                objectUrlRef.current = null;
            }
        };
    }, [imageUrl]);

    useLayoutEffect(() => {
        const image = imageRef.current;
        if (!image) return;
        const sync = () => {
            const rect = image.getBoundingClientRect();
            setDisplaySize({ width: Math.max(1, rect.width), height: Math.max(1, rect.height) });
        };
        sync();
        const observer = new ResizeObserver(sync);
        observer.observe(image);
        return () => observer.disconnect();
    }, [safeImageUrl]);

    const paint = useCallback(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const width = Math.max(1, Math.round(sourceSize.width));
        const height = Math.max(1, Math.round(sourceSize.height));
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, width, height);
        const visibleElements = textEditSession
            ? elements.filter((element) => element.id !== textEditSession.element.id)
            : elements;
        renderImageAnnotations(ctx, draft ? [...visibleElements, draft] : visibleElements);
    }, [draft, elements, sourceSize.height, sourceSize.width, textEditSession]);

    useLayoutEffect(paint, [paint, displaySize.width, displaySize.height]);

    const pushElements = useCallback((next: ImageAnnotationElement[]) => {
        setElements((current) => {
            if (imageAnnotationDocumentsEqual(current, next)) return current;
            setUndoStack((undo) => [...undo, current]);
            setRedoStack([]);
            return next;
        });
    }, []);

    const setActiveTextEdit = useCallback((session: TextEditSession | null) => {
        textEditSessionRef.current = session;
        setTextEditSession(session);
    }, []);

    const commitTextEdit = useCallback(() => {
        const session = textEditSessionRef.current;
        if (!session) return;
        setSelectedTextId(session.element.text.trim() ? session.element.id : null);
        setElements((current) => {
            const next = applyTextEditSession(current, session);
            if (imageAnnotationDocumentsEqual(current, next)) return current;
            setUndoStack((undo) => [...undo, current]);
            setRedoStack([]);
            return next;
        });
        setActiveTextEdit(null);
    }, [setActiveTextEdit]);

    const cancelTextEdit = useCallback(() => {
        const session = textEditSessionRef.current;
        setSelectedTextId(session?.original?.id ?? null);
        setActiveTextEdit(null);
    }, [setActiveTextEdit]);

    const updateTextEdit = useCallback(
        (changes: Partial<ImageAnnotationText>) => {
            const current = textEditSessionRef.current;
            if (!current) return;
            setActiveTextEdit({
                ...current,
                element: { ...current.element, ...changes },
            });
        },
        [setActiveTextEdit],
    );

    const beginTextEdit = useCallback(
        (
            element: ImageAnnotationText,
            original: ImageAnnotationText | null,
            selection: 'all' | number,
        ) => {
            const session = { element, original } satisfies TextEditSession;
            setActiveTextEdit(session);
            requestAnimationFrame(() => {
                const input = textInputRef.current;
                if (!input) return;
                input.focus({ preventScroll: true });
                if (selection === 'all') input.select();
                else input.setSelectionRange(selection, selection);
            });
        },
        [setActiveTextEdit],
    );

    const selectTool = useCallback(
        (nextTool: ImageAnnotationTool) => {
            if (nextTool !== 'text') commitTextEdit();
            setColorOpen(false);
            setTool(nextTool);
            if (nextTool !== 'text') {
                setSelectedTextId(null);
                setHoveredTextId(null);
            }
        },
        [commitTextEdit],
    );

    const pointFromEvent = useCallback(
        (event: React.PointerEvent<HTMLCanvasElement>): ImageAnnotationPoint => {
            const rect = event.currentTarget.getBoundingClientRect();
            return {
                x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * sourceSize.width,
                y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * sourceSize.height,
            };
        },
        [sourceSize.height, sourceSize.width],
    );

    const pointFromClient = useCallback(
        (clientX: number, clientY: number): ImageAnnotationPoint => {
            const canvas = canvasRef.current;
            if (!canvas) return { x: 0, y: 0 };
            const rect = canvas.getBoundingClientRect();
            return {
                x: ((clientX - rect.left) / Math.max(1, rect.width)) * sourceSize.width,
                y: ((clientY - rect.top) / Math.max(1, rect.height)) * sourceSize.height,
            };
        },
        [sourceSize.height, sourceSize.width],
    );

    const normalizedBrushWidth = useMemo(
        () => Math.max(1, brushSize * (sourceSize.width / Math.max(1, displaySize.width))),
        [brushSize, displaySize.width, sourceSize.width],
    );

    const createTextAtPoint = useCallback(
        (point: ImageAnnotationPoint) => {
            commitTextEdit();
            const element: ImageAnnotationText = {
                id: makeId(),
                type: 'text',
                x: point.x,
                y: point.y,
                text: '我的文本',
                color,
                fontSize: Math.max(normalizedBrushWidth * 7, sourceSize.width * 0.03),
            };
            setSelectedTextId(element.id);
            setHoveredTextId(element.id);
            setElements((current) => {
                const next = [...current, element];
                setUndoStack((undo) => [...undo, current]);
                setRedoStack([]);
                return next;
            });
        },
        [color, commitTextEdit, normalizedBrushWidth, sourceSize.width],
    );

    const handleTextToolClick = useCallback(() => {
        selectTool('text');
        const existing = applyTextEditSession(elements, textEditSessionRef.current).filter(
            (element) => element.type === 'text',
        ).length;
        const step = Math.max(sourceSize.width * 0.045, 28);
        createTextAtPoint({
            x: sourceSize.width * 0.42 + (existing % 5) * step,
            y: sourceSize.height * 0.36 + Math.floor(existing / 5) * step,
        });
    }, [createTextAtPoint, elements, selectTool, sourceSize.height, sourceSize.width]);

    const textEditorLayout = useMemo(() => {
        if (!textEditSession) return null;
        return measureTextBoxLayout(textEditSession.element, sourceSize, displaySize);
    }, [displaySize.height, displaySize.width, sourceSize.height, sourceSize.width, textEditSession]);

    const selectedText = useMemo(() => {
        const element = elements.find((candidate) => candidate.id === selectedTextId);
        return element?.type === 'text' ? element : null;
    }, [elements, selectedTextId]);

    const selectedTextLayout = useMemo(
        () => (selectedText ? measureTextBoxLayout(selectedText, sourceSize, displaySize) : null),
        [displaySize, selectedText, sourceSize],
    );

    const eraseAt = useCallback(
        (point: ImageAnnotationPoint) => {
            const radius = Math.max(normalizedBrushWidth * 1.8, sourceSize.width * 0.012);
            setElements((current) => eraseAnnotationElementsAtPoint(current, point, radius));
        },
        [normalizedBrushWidth, sourceSize.width],
    );

    const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
        if (event.button !== 0 || isSaving) return;
        event.preventDefault();
        event.stopPropagation();
        const point = pointFromEvent(event);
        if (tool === 'text') {
            const workingElements = applyTextEditSession(elements, textEditSessionRef.current);
            if (textEditSessionRef.current) commitTextEdit();
            const hitRadius = Math.max(
                normalizedBrushWidth * 1.5,
                (sourceSize.width / Math.max(1, displaySize.width)) * 6,
            );
            const hit = findTextAtPoint(workingElements, point, hitRadius);
            if (hit) {
                setSelectedTextId(hit.id);
                setHoveredTextId(hit.id);
                event.currentTarget.setPointerCapture(event.pointerId);
                pointerSessionRef.current = {
                    type: 'moveText',
                    pointerId: event.pointerId,
                    id: hit.id,
                    start: point,
                    origin: { x: hit.x, y: hit.y },
                    before: workingElements,
                    moved: false,
                };
            } else {
                setSelectedTextId(null);
                setHoveredTextId(null);
            }
            return;
        }
        commitTextEdit();
        event.currentTarget.setPointerCapture(event.pointerId);
        if (tool === 'eraser') {
            pointerSessionRef.current = { type: 'erase', pointerId: event.pointerId, before: elements };
            eraseAt(point);
            return;
        }
        if (tool === 'rectangle') {
            pointerSessionRef.current = { type: 'rectangle', pointerId: event.pointerId, start: point };
            setDraft({
                id: makeId(),
                type: 'rectangle',
                x: point.x,
                y: point.y,
                width: 0,
                height: 0,
                color,
                strokeWidth: normalizedBrushWidth,
                dash: Math.max(normalizedBrushWidth * 1.4, sourceSize.width * 0.004),
            });
            return;
        }
        const points = [point];
        pointerSessionRef.current = { type: 'stroke', pointerId: event.pointerId, points };
        setDraft({
            id: makeId(),
            type: 'stroke',
            points,
            color,
            width: normalizedBrushWidth,
        });
    };

    const applyTextScale = useCallback(
        (session: Extract<PointerSession, { type: 'scaleText' }>, point: ImageAnnotationPoint) => {
            const resized=resizeAnnotationText(session,point,sourceSize.width);
            if(!resized)return;
            const {nextX,nextY,nextFontSize}=resized;
            setElements((current) =>
                current.map((element) =>
                    element.id === session.id && element.type === 'text'
                        ? { ...element, x: nextX, y: nextY, fontSize: nextFontSize }
                        : element,
                ),
            );
            const brush = nextFontSize / 7 / (sourceSize.width / Math.max(1, displaySize.width));
            setBrushSize(Math.max(1, Math.min(100, brush)));
        },
        [displaySize.width, sourceSize.width],
    );

    const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
        const session = pointerSessionRef.current;
        if (!session) {
            if (tool === 'text') {
                const point = pointFromEvent(event);
                const hitRadius = Math.max(
                    normalizedBrushWidth * 1.5,
                    (sourceSize.width / Math.max(1, displaySize.width)) * 6,
                );
                setHoveredTextId(findTextAtPoint(elements, point, hitRadius)?.id ?? null);
            }
            return;
        }
        if (session.pointerId !== event.pointerId) return;
        event.preventDefault();
        const point = pointFromEvent(event);
        if (session.type === 'moveText') {
            const dx = point.x - session.start.x;
            const dy = point.y - session.start.y;
            const threshold = (sourceSize.width / Math.max(1, displaySize.width)) * 2;
            if (!session.moved && Math.hypot(dx, dy) < threshold) return;
            session.moved = true;
            setElements((current) =>
                current.map((element) =>
                    element.id === session.id && element.type === 'text'
                        ? { ...element, x: session.origin.x + dx, y: session.origin.y + dy }
                        : element,
                ),
            );
            return;
        }
        if (session.type === 'scaleText') {
            applyTextScale(session, point);
            return;
        }
        if (session.type === 'erase') {
            eraseAt(point);
            return;
        }
        if (session.type === 'rectangle') {
            const x = Math.min(session.start.x, point.x);
            const y = Math.min(session.start.y, point.y);
            setDraft((current) =>
                current?.type === 'rectangle'
                    ? {
                          ...current,
                          x,
                          y,
                          width: Math.abs(point.x - session.start.x),
                          height: Math.abs(point.y - session.start.y),
                      }
                    : current,
            );
            return;
        }
        session.points.push(point);
        setDraft((current) =>
            current?.type === 'stroke' ? { ...current, points: [...session.points] } : current,
        );
    };

    const finishPointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
        const session = pointerSessionRef.current;
        if (!session || session.pointerId !== event.pointerId) return;
        event.preventDefault();
        pointerSessionRef.current = null;
        try {
            event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
            /* ignore */
        }
        if (session.type === 'erase') {
            setElements((current) => {
                if (!imageAnnotationDocumentsEqual(session.before, current)) {
                    setUndoStack((undo) => [...undo, session.before]);
                    setRedoStack([]);
                }
                return current;
            });
            return;
        }
        if (session.type === 'moveText' || session.type === 'scaleText') {
            if ((session.type === 'moveText' && session.moved) || (session.type === 'scaleText' && session.scaled)) {
                setUndoStack((undo) => [...undo, session.before]);
                setRedoStack([]);
            }
            return;
        }
        if (draft) pushElements([...elements, draft]);
        setDraft(null);
    };

    const handleDoubleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
        if (tool !== 'text' || isSaving) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        const point = {
            x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * sourceSize.width,
            y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * sourceSize.height,
        };
        const hitRadius = Math.max(
            normalizedBrushWidth * 1.5,
            (sourceSize.width / Math.max(1, displaySize.width)) * 6,
        );
        const hit = findTextAtPoint(elements, point, hitRadius);
        if (!hit) return;
        setSelectedTextId(hit.id);
        beginTextEdit(hit, hit, textCaretOffset(hit, point));
    };

    const handleTextCornerPointerDown = (
        event: React.PointerEvent<HTMLButtonElement>,
        corner: TextScaleCorner,
    ) => {
        if (!selectedText || isSaving) return;
        event.preventDefault();
        event.stopPropagation();
        const size = measureTextSourceSize(selectedText);
        event.currentTarget.setPointerCapture(event.pointerId);
        pointerSessionRef.current = {
            type: 'scaleText',
            pointerId: event.pointerId,
            id: selectedText.id,
            corner,
            origin: { x: selectedText.x, y: selectedText.y },
            startFontSize: selectedText.fontSize,
            startWidth: size.width,
            startHeight: size.height,
            before: elements,
            scaled: false,
        };
    };

    const handleTextCornerPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
        const session = pointerSessionRef.current;
        if (!session || session.type !== 'scaleText' || session.pointerId !== event.pointerId) return;
        event.preventDefault();
        applyTextScale(session, pointFromClient(event.clientX, event.clientY));
    };

    const handleTextCornerPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
        const session = pointerSessionRef.current;
        if (!session || session.type !== 'scaleText' || session.pointerId !== event.pointerId) return;
        event.preventDefault();
        pointerSessionRef.current = null;
        try {
            event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
            /* ignore */
        }
        if (session.scaled) {
            setUndoStack((undo) => [...undo, session.before]);
            setRedoStack([]);
        }
    };

    const undo = useCallback(() => {
        setUndoStack((undo) => {
            const previous = undo[undo.length - 1];
            if (!previous) return undo;
            setElements((current) => {
                setRedoStack((redo) => [...redo, current]);
                return previous;
            });
            return undo.slice(0, -1);
        });
    }, []);

    const redo = useCallback(() => {
        setRedoStack((redo) => {
            const next = redo[redo.length - 1];
            if (!next) return redo;
            setElements((current) => {
                setUndoStack((undo) => [...undo, current]);
                return next;
            });
            return redo.slice(0, -1);
        });
    }, []);

    const deleteSelectedText = useCallback(() => {
        const session = textEditSessionRef.current;
        const targetId = session?.element.id ?? selectedTextId;
        if (!targetId) return false;
        setActiveTextEdit(null);
        setSelectedTextId(null);
        setHoveredTextId(null);
        setElements((current) => {
            const next = current.filter((element) => element.id !== targetId);
            if (next.length === current.length) return current;
            setUndoStack((undo) => [...undo, current]);
            setRedoStack([]);
            return next;
        });
        return true;
    }, [selectedTextId, setActiveTextEdit]);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const isDeleteKey =
                event.key === 'Delete' ||
                event.key === 'Del' ||
                event.code === 'Delete' ||
                event.key === 'Backspace' ||
                event.code === 'Backspace';
            if (isDeleteKey) {
                const target = event.target;
                const inField =
                    target instanceof HTMLInputElement ||
                    target instanceof HTMLTextAreaElement ||
                    (target instanceof HTMLElement && target.isContentEditable);
                if (inField) {
                    event.stopPropagation();
                    return;
                }
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
                deleteSelectedText();
                return;
            }
            const target = event.target;
            if (
                target instanceof HTMLInputElement ||
                target instanceof HTMLTextAreaElement ||
                (target instanceof HTMLElement && target.isContentEditable)
            ) {
                return;
            }
            const modifier = event.ctrlKey || event.metaKey;
            if (!modifier || event.key.toLowerCase() !== 'z') return;
            event.preventDefault();
            if (event.shiftKey) redo();
            else undo();
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [deleteSelectedText, redo, undo]);

    const handleSave = useCallback(async () => {
        if (isSaving) return;
        const image = imageRef.current;
        if (!image || image.naturalWidth <= 0 || image.naturalHeight <= 0) return;
        const savingElements = applyTextEditSession(elements, textEditSessionRef.current);
        if (textEditSessionRef.current) commitTextEdit();
        setIsSaving(true);
        try {
            const output = document.createElement('canvas');
            output.width = image.naturalWidth;
            output.height = image.naturalHeight;
            const ctx = output.getContext('2d');
            if (!ctx) throw new Error('无法创建标注画布');
            ctx.drawImage(image, 0, 0, output.width, output.height);
            const scaleX = output.width / Math.max(1, sourceSize.width);
            const scaleY = output.height / Math.max(1, sourceSize.height);
            ctx.save();
            ctx.scale(scaleX, scaleY);
            renderImageAnnotations(ctx, savingElements);
            ctx.restore();
            const blob = await new Promise<Blob>((resolve, reject) => {
                output.toBlob(
                    (result) => (result ? resolve(result) : reject(new Error('标注图片导出失败'))),
                    'image/png',
                );
            });
            await onSave(blob, {
                version: 1,
                sourceWidth: sourceSize.width,
                sourceHeight: sourceSize.height,
                elements: savingElements,
            });
        } catch (error) {
            alert(error instanceof Error ? tUi(error.message) : tUi("标注图片导出失败"));
        } finally {
            setIsSaving(false);
        }
    }, [commitTextEdit, elements, isSaving, onSave, sourceSize.height, sourceSize.width]);

    const toolButtonClass = (id: ImageAnnotationTool) =>
        `flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
            tool === id
                ? isDark
                    ? 'bg-white/16 text-white'
                    : 'bg-[#18181b] text-white'
                : isDark
                  ? 'text-zinc-200 hover:bg-white/10 hover:text-white'
                  : 'text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900'
        }`;

    return createPortal(
        <div data-mai-ui="" data-canvas-keyboard-scope data-canvas-no-zoom data-canvas-wheel-scroll role="dialog" aria-modal="true" aria-label="标注工具"
            className={`fixed inset-0 z-[10050] overflow-hidden backdrop-blur-[1px] ${
                isDark ? 'bg-black/55' : 'bg-zinc-300/45'
            }`}
            data-image-annotation-editor
            onContextMenu={(event) => event.preventDefault()}
        >
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-16 pb-10 pt-28">
                <div className="pointer-events-auto relative max-h-full max-w-full">
                    <div
                        className={`absolute bottom-full left-1/2 z-20 mb-4 flex -translate-x-1/2 items-center gap-1 rounded-full border p-2 ${
                            isDark
                                ? 'border-white/10 bg-[#262626]/95 text-zinc-100 backdrop-blur-xl'
                                : 'border-black/10 bg-white text-zinc-800'
                        }`}
                    >
                        <button
                            type="button"
                            className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                                isDark
                                    ? 'text-zinc-400 hover:bg-white/10 hover:text-white'
                                    : 'text-zinc-400 hover:bg-zinc-200 hover:text-zinc-900'
                            }`}
                            aria-label={tUi("退出标注")}
                            title={tUi("退出标注")}
                            onClick={onCancel}
                        >
                            <X size={18} />
                        </button>
                        <div className={`mx-1 h-6 w-px ${isDark ? 'bg-white/10' : 'bg-black/10'}`} />
                        <div className={`flex items-center gap-1 rounded-full p-1 ${isDark ? 'bg-black/25' : 'bg-zinc-100'}`}>
                            <button type="button" className={toolButtonClass('brush')} aria-label={tUi("画笔")} title={tUi("画笔")} onClick={() => selectTool('brush')}>
                                <Brush size={18} />
                            </button>
                            <button type="button" className={toolButtonClass('rectangle')} aria-label={tUi("矩形标注")} title={tUi("矩形标注")} onClick={() => selectTool('rectangle')}>
                                <RectangleHorizontal size={18} />
                            </button>
                            <button type="button" className={toolButtonClass('eraser')} aria-label={tUi("橡皮擦")} title={tUi("橡皮擦")} onClick={() => selectTool('eraser')}>
                                <Eraser size={18} />
                            </button>
                        </div>
                        <button type="button" className={toolButtonClass('text')} aria-label={tUi("文字")} title={tUi("点击创建文字")} onClick={handleTextToolClick}>
                            <Type size={18} />
                        </button>
                        <div className={`mx-1 h-6 w-px ${isDark ? 'bg-white/10' : 'bg-black/10'}`} />
                        <div className="relative flex items-center px-1">
                            <button
                                type="button"
                                data-preserve-text-edit
                                className={`h-5 w-5 rounded-full border ${isDark ? 'border-white/35' : 'border-black/20'}`}
                                style={{ backgroundColor: color }}
                                aria-label={tUi("标注颜色")}
                                title={tUi("标注颜色")}
                                onClick={() => setColorOpen((open) => !open)}
                            />
                            {colorOpen ? (
                                <div
                                    className={`absolute left-1/2 top-full mt-4 flex -translate-x-1/2 flex-col gap-2 rounded-full border p-2 ${
                                        isDark
                                            ? 'border-white/10 bg-[#262626]/95'
                                            : 'border-black/10 bg-white'
                                    }`}
                                >
                                    {QIAODOUMAYI_ANNOTATION_COLORS.map((swatch) => (
                                        <button
                                            key={swatch.value}
                                            type="button"
                                            data-preserve-text-edit
                                            className={`h-6 w-6 rounded-full border transition-transform hover:scale-110 ${
                                                color === swatch.value
                                                    ? isDark
                                                        ? 'border-white ring-2 ring-white/30'
                                                        : 'border-zinc-900 ring-2 ring-zinc-900/20'
                                                    : isDark
                                                      ? 'border-white/20'
                                                      : 'border-black/15'
                                            }`}
                                            style={{ backgroundColor: swatch.value }}
                                            aria-label={tUi(swatch.name)}
                                            title={tUi(swatch.name)}
                                            onClick={() => {
                                                setColor(swatch.value);
                                                updateTextEdit({ color: swatch.value });
                                                setColorOpen(false);
                                                requestAnimationFrame(() => {
                                                    textInputRef.current?.focus({ preventScroll: true });
                                                });
                                            }}
                                        />
                                    ))}
                                </div>
                            ) : null}
                        </div>
                        <div className="flex h-8 w-24 items-center gap-2 px-1">
                            <span className={`text-xs ${isDark ? 'text-zinc-400' : 'text-zinc-400'}`}>〰</span>
                            <input
                                type="range"
                                data-preserve-text-edit
                                min={1}
                                max={100}
                                value={brushSize}
                                aria-label={tool === 'text' ? tUi("文字大小") : tUi("画笔粗细")}
                                className={`annotation-range min-w-0 flex-1 ${isDark ? 'accent-white' : 'accent-zinc-800'}`}
                                onChange={(event) => {
                                    const value = Number(event.currentTarget.value);
                                    setBrushSize(value);
                                    if (tool === 'text') {
                                        updateTextEdit({
                                            fontSize: Math.max(
                                                value * 7 * (sourceSize.width / Math.max(1, displaySize.width)),
                                                sourceSize.width * 0.03,
                                            ),
                                        });
                                    }
                                }}
                                onPointerUp={() => {
                                    if (textEditSessionRef.current) {
                                        requestAnimationFrame(() => {
                                            textInputRef.current?.focus({ preventScroll: true });
                                        });
                                    }
                                }}
                            />
                        </div>
                        <div className={`mx-1 h-6 w-px ${isDark ? 'bg-white/10' : 'bg-black/10'}`} />
                        <button
                            type="button"
                            className={`flex h-8 w-8 items-center justify-center rounded-full ${
                                isDark
                                    ? 'text-zinc-200 hover:bg-white/10 disabled:text-zinc-600'
                                    : 'text-zinc-600 hover:bg-zinc-200 disabled:text-zinc-300'
                            }`}
                            aria-label={tUi("撤销")}
                            title={tUi("撤销 Ctrl+Z")}
                            disabled={undoStack.length === 0}
                            onClick={undo}
                        >
                            <Undo2 size={18} />
                        </button>
                        <button
                            type="button"
                            className={`flex h-8 w-8 items-center justify-center rounded-full ${
                                isDark
                                    ? 'text-zinc-200 hover:bg-white/10 disabled:text-zinc-600'
                                    : 'text-zinc-600 hover:bg-zinc-200 disabled:text-zinc-300'
                            }`}
                            aria-label={tUi("重做")}
                            title={tUi("重做 Ctrl+Shift+Z")}
                            disabled={redoStack.length === 0}
                            onClick={redo}
                        >
                            <Redo2 size={18} />
                        </button>
                        <button
                            type="button"
                            className={`ml-1 flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-4 text-xs font-medium transition-colors disabled:cursor-wait disabled:opacity-60 ${
                                isDark
                                    ? 'bg-white text-zinc-900 hover:bg-zinc-200'
                                    : 'bg-[#18181b] text-white hover:bg-black'
                            }`}
                            disabled={isSaving}
                            onClick={() => void handleSave()}
                        >
                            {isSaving ? tUi("保存中") : tUi("保存")}
                        </button>
                    </div>

                    <div
                        className={`relative max-h-[72vh] max-w-[78vw] overflow-hidden rounded-[30px] border border-cyan-500/45 ${
                            isDark ? 'bg-zinc-900' : 'bg-white'
                        }`}
                    >
                        <img
                            ref={imageRef}
                            src={safeImageUrl}
                            alt={imageName}
                            draggable={false}
                            crossOrigin={safeImageUrl.startsWith('http') ? 'anonymous' : undefined}
                            className="block max-h-[72vh] max-w-[78vw] select-none object-contain"
                            onLoad={(event) => {
                                const image = event.currentTarget;
                                setSourceSize({
                                    width: Math.max(1, initialDocument?.sourceWidth || image.naturalWidth),
                                    height: Math.max(1, initialDocument?.sourceHeight || image.naturalHeight),
                                });
                            }}
                        />
                        <canvas
                            ref={canvasRef}
                            tabIndex={-1}
                            className="absolute inset-0 h-full w-full touch-none select-none"
                            style={{
                                cursor:
                                    tool === 'text'
                                        ? hoveredTextId || selectedTextId
                                            ? 'move'
                                            : 'default'
                                        : tool === 'eraser'
                                          ? 'cell'
                                          : 'crosshair',
                            }}
                            aria-label={tUi("{0}标注画布", toolLabel(tool))}
                            onPointerDown={handlePointerDown}
                            onPointerMove={handlePointerMove}
                            onPointerUp={finishPointer}
                            onPointerCancel={finishPointer}
                            onPointerLeave={() => {
                                if (!pointerSessionRef.current) setHoveredTextId(null);
                            }}
                            onDoubleClick={handleDoubleClick}
                        />
                        {tool === 'text' && selectedText && selectedTextLayout && !textEditSession ? (
                            <div
                                data-annotation-text-selection
                                className="pointer-events-none absolute z-[5] border border-[#9fc5e8]"
                                style={{
                                    left: selectedTextLayout.left - 4,
                                    top: selectedTextLayout.top - 3,
                                    width: selectedTextLayout.width + 8,
                                    height: selectedTextLayout.height + 6,
                                }}
                            >
                                <div className="absolute bottom-full left-1/2 h-7 w-px -translate-x-1/2 bg-[#9fc5e8]" />
                                <div className="absolute bottom-[calc(100%+25px)] left-1/2 h-2 w-2 -translate-x-1/2 rounded-[1px] border border-[#9fc5e8] bg-[#f4e58f]" />
                                {[
                                    ['left-1/2 -translate-x-1/2', '-top-1'],
                                    ['-left-1', 'top-1/2 -translate-y-1/2'],
                                    ['-right-1', 'top-1/2 -translate-y-1/2'],
                                    ['left-1/2 -translate-x-1/2', '-bottom-1'],
                                ].map(([horizontal, vertical], index) => (
                                    <div
                                        key={index}
                                        className={`absolute h-2 w-2 rounded-[1px] border border-[#9fc5e8] bg-[#f4e58f] ${horizontal} ${vertical}`}
                                    />
                                ))}
                                {TEXT_SCALE_CORNERS.map(({ corner, className, cursor }) => (
                                    <button
                                        key={corner}
                                        type="button"
                                        aria-label={tUi("拖动四角放大文字")}
                                        title={tUi("拖动四角放大文字")}
                                        className={`pointer-events-auto absolute h-3 w-3 appearance-none p-0 rounded-[1px] border border-[#9fc5e8] bg-[#f4e58f] touch-none ${className}`}
                                        style={{ cursor }}
                                        onPointerDown={(event) => handleTextCornerPointerDown(event, corner)}
                                        onPointerMove={handleTextCornerPointerMove}
                                        onPointerUp={handleTextCornerPointerUp}
                                        onPointerCancel={handleTextCornerPointerUp}
                                        onDoubleClick={(event) => event.stopPropagation()}
                                    />
                                ))}
                            </div>
                        ) : null}
                        {textEditSession && textEditorLayout ? (
                            <textarea
                                ref={textInputRef}
                                value={textEditSession.element.text}
                                aria-label={tUi("编辑标注文字")}
                                spellCheck={false}
                                rows={Math.max(1, textEditSession.element.text.split('\n').length)}
                                className="absolute z-10 m-0 resize-none overflow-hidden border-0 bg-transparent p-0 font-sans font-normal text-left outline-none selection:bg-blue-500/35"
                                style={{
                                    left: textEditorLayout.left,
                                    top: textEditorLayout.top,
                                    width: textEditorLayout.width,
                                    height: textEditorLayout.height,
                                    color: textEditSession.element.color,
                                    caretColor: textEditSession.element.color,
                                    fontSize: textEditorLayout.fontSize,
                                    lineHeight: 1.2,
                                    whiteSpace: 'pre',
                                }}
                                onChange={(event) => updateTextEdit({ text: event.currentTarget.value })}
                                onBlur={(event) => {
                                    const nextTarget = event.relatedTarget;
                                    if (
                                        nextTarget instanceof Element &&
                                        nextTarget.closest('[data-preserve-text-edit]')
                                    ) {
                                        return;
                                    }
                                    commitTextEdit();
                                }}
                                onPointerDown={(event) => event.stopPropagation()}
                                onClick={(event) => event.stopPropagation()}
                                onKeyDown={(event) => {
                                    event.stopPropagation();
                                    if (event.key === 'Escape') {
                                        event.preventDefault();
                                        cancelTextEdit();
                                        canvasRef.current?.focus({ preventScroll: true });
                                        return;
                                    }
                                    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                                        event.preventDefault();
                                        commitTextEdit();
                                        canvasRef.current?.focus({ preventScroll: true });
                                    }
                                }}
                            />
                        ) : null}
                    </div>
                </div>
            </div>
        </div>,
        document.body,
    );
}
