import React, { useLayoutEffect, useState, useRef, useCallback } from "react";
import type { ImageToolProps } from "../../../ImageTools";
import { clampExpandScale, getExpandPresetScales, type ExpandAspectPreset, type ExpandHandle } from "./expandGeometry";

export function useImageFrame(
    { containerRef, node, image }: ImageToolProps & { image: HTMLImageElement },
    initialScale: number,
    picking = false,
) {
    // The editable surface replaces the source image during the session.
    // Keep the underlying node in the graph, at its original world position.
    useLayoutEffect(() => {
        if (picking) return;
        const el = containerRef.current?.querySelector<HTMLElement>('[data-node-id="' + CSS.escape(node.id) + '"]');
        if (!el) return;
        el.setAttribute("data-mai-editing", "");
        return () => el.removeAttribute("data-mai-editing");
    }, [containerRef, node.id, picking]);
    const baseWidth = image.naturalWidth,
        baseHeight = image.naturalHeight;
    const [scaleW, setScaleW] = useState(initialScale);
    const [scaleH, setScaleH] = useState(initialScale);
    const [expandScale, setExpandScale] = useState(initialScale);
    const [subjectOffset, setSubjectOffset] = useState({ x: 0, y: 0 });
    const [frameOffset, setFrameOffset] = useState({ x: 0, y: 0 });
    const [aspectPreset, setAspectPreset] = useState<ExpandAspectPreset>("original");
    const [isFrameInteracting, setIsFrameInteracting] = useState(false);
    const dragRef = useRef<{
        handle: ExpandHandle;
        startX: number;
        startY: number;
        startW: number;
        startH: number;
        previewScale: number;
        startFrameOffset: { x: number; y: number };
        startSubjectOffset: { x: number; y: number };
    } | null>(null);
    const subjectDragRef = useRef<{ startX: number; startY: number; startOffsetX: number; startOffsetY: number } | null>(null);
    const frameW = baseWidth * scaleW;
    const frameH = baseHeight * scaleH;
    const maxOffsetX = Math.max(0, (frameW - baseWidth) / 2);
    const maxOffsetY = Math.max(0, (frameH - baseHeight) / 2);
    const clampedSubjectOffset = {
        x: Math.max(-maxOffsetX, Math.min(maxOffsetX, subjectOffset.x)),
        y: Math.max(-maxOffsetY, Math.min(maxOffsetY, subjectOffset.y)),
    };

    const stageRef = useRef<HTMLDivElement>(null);
    const [area, setArea] = useState({ width: window.innerWidth, height: window.innerHeight });
    const clearDrag = useRef<() => void>(() => {});
    useLayoutEffect(() => {
        const observer = new ResizeObserver(([e]) => setArea({ width: e.contentRect.width, height: e.contentRect.height }));
        observer.observe(stageRef.current!);
        return () => {
            observer.disconnect();
            clearDrag.current();
        };
    }, []);
    const toolbarH = initialScale === 1 ? 290 : 158;
    const naturalScale = 250 / Math.min(baseWidth, baseHeight);
    const canvasZoom =
        dragRef.current?.previewScale ??
        Math.min(
            naturalScale,
            Math.max(1, area.width - 48) / (frameW + 2 * Math.abs(frameOffset.x)),
            Math.max(1, area.height - toolbarH - 48) / (frameH + 2 * Math.abs(frameOffset.y)),
        );
    const frameCenterY = (area.height - toolbarH) / 2 + frameOffset.y * canvasZoom + 12;
    const frameCenterX = area.width / 2 + frameOffset.x * canvasZoom;
    const controlsTop = frameCenterY + (frameH * canvasZoom) / 2 + (initialScale === 1 ? 14 : 20);
    const transform = "translate(-50%, -50%) scale(" + canvasZoom / naturalScale + ")";
    const hasExpansion = scaleW > 1.001 || scaleH > 1.001;
    const onHandleMouseDown = useCallback(
        (e: React.MouseEvent, handle: ExpandHandle) => {
            e.preventDefault();
            e.stopPropagation();
            setIsFrameInteracting(true);
            setAspectPreset("custom");
            dragRef.current = {
                handle,
                startX: e.clientX,
                startY: e.clientY,
                startW: scaleW,
                startH: scaleH,
                previewScale: canvasZoom,
                startFrameOffset: frameOffset,
                startSubjectOffset: subjectOffset,
            };
            const onMove = (ev: MouseEvent) => {
                const d = dragRef.current;
                if (!d) return;
                const { dx: screenDx, dy: screenDy } = { dx: (ev.clientX - d.startX) / canvasZoom, dy: (ev.clientY - d.startY) / canvasZoom };
                const dx = screenDx / Math.max(baseWidth, 1);
                const dy = screenDy / Math.max(baseHeight, 1);
                let nextW = d.startW;
                let nextH = d.startH;
                if (d.handle.includes("right")) nextW = clampExpandScale(d.startW + dx);
                if (d.handle.includes("left")) nextW = clampExpandScale(d.startW - dx);
                if (d.handle.includes("bottom")) nextH = clampExpandScale(d.startH + dy);
                if (d.handle.includes("top")) nextH = clampExpandScale(d.startH - dy);
                if (d.handle === "left" || d.handle === "right") nextH = d.startH;
                if (d.handle === "top" || d.handle === "bottom") nextW = d.startW;

                const widthDelta = (nextW - d.startW) * baseWidth;
                const heightDelta = (nextH - d.startH) * baseHeight;
                const nextFrameOffset = { ...d.startFrameOffset };
                const nextSubjectOffset = { ...d.startSubjectOffset };
                if (d.handle.includes("right")) {
                    nextFrameOffset.x += widthDelta / 2;
                    nextSubjectOffset.x -= widthDelta / 2;
                }
                if (d.handle.includes("left")) {
                    nextFrameOffset.x -= widthDelta / 2;
                    nextSubjectOffset.x += widthDelta / 2;
                }
                if (d.handle.includes("bottom")) {
                    nextFrameOffset.y += heightDelta / 2;
                    nextSubjectOffset.y -= heightDelta / 2;
                }
                if (d.handle.includes("top")) {
                    nextFrameOffset.y -= heightDelta / 2;
                    nextSubjectOffset.y += heightDelta / 2;
                }
                setScaleW(nextW);
                setScaleH(nextH);
                setFrameOffset(nextFrameOffset);
                setSubjectOffset(nextSubjectOffset);
            };
            const onUp = () => {
                dragRef.current = null;
                setIsFrameInteracting(false);
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
            };
            clearDrag.current = () => {
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
            };
            window.addEventListener("mousemove", onMove);
            window.addEventListener("mouseup", onUp);
        },
        [baseWidth, baseHeight, canvasZoom, scaleW, scaleH, frameOffset, subjectOffset],
    );

    const applyExpandAspect = useCallback(
        (preset: ExpandAspectPreset) => {
            setAspectPreset(preset);
            const next = getExpandPresetScales(baseWidth, baseHeight, preset, expandScale);
            setScaleW(next.scaleW);
            setScaleH(next.scaleH);
            setFrameOffset({ x: 0, y: 0 });
            setSubjectOffset({ x: 0, y: 0 });
        },
        [baseWidth, baseHeight, expandScale],
    );

    const applyExpandScale = useCallback(
        (nextScale: number) => {
            const safeScale = clampExpandScale(nextScale);
            setExpandScale(safeScale);
            setAspectPreset("original");
            const next = getExpandPresetScales(baseWidth, baseHeight, "original", safeScale);
            setScaleW(next.scaleW);
            setScaleH(next.scaleH);
            setFrameOffset({ x: 0, y: 0 });
            setSubjectOffset({ x: 0, y: 0 });
        },
        [baseWidth, baseHeight],
    );

    const onSubjectMouseDown = useCallback(
        (e: React.MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            setIsFrameInteracting(true);
            subjectDragRef.current = { startX: e.clientX, startY: e.clientY, startOffsetX: subjectOffset.x, startOffsetY: subjectOffset.y };
            const onMove = (ev: MouseEvent) => {
                const d = subjectDragRef.current;
                if (!d) return;
                const { dx, dy } = { dx: (ev.clientX - d.startX) / canvasZoom, dy: (ev.clientY - d.startY) / canvasZoom };
                setSubjectOffset({
                    x: d.startOffsetX + dx,
                    y: d.startOffsetY + dy,
                });
            };
            const onUp = () => {
                subjectDragRef.current = null;
                setIsFrameInteracting(false);
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
            };
            clearDrag.current = () => {
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
            };
            window.addEventListener("mousemove", onMove);
            window.addEventListener("mouseup", onUp);
        },
        [canvasZoom, subjectOffset.x, subjectOffset.y],
    );

    return {
        controlsTop,
        frameCenterX,
        frameCenterY,
        transform,
        frameW,
        frameH,
        baseWidth,
        baseHeight,
        clampedSubjectOffset,
        frameOffset,
        canvasZoom,
        naturalScale,
        isFrameInteracting,
        stageRef,
        onSubjectMouseDown,
        onHandleMouseDown,
        expandScale,
        aspectPreset,
        maxOffsetX,
        maxOffsetY,
        hasExpansion,
        applyExpandScale,
        applyExpandAspect,
    };
}
