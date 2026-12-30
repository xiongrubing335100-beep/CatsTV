import React, { useLayoutEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
    clientPointToImagePixel,
    normalizePickBBox,
    pixelBBoxToDisplayRect,
    type MoodBBox,
    type MoodFace,
} from '../../utils/moodAdjust';
export const MOOD_ANALYZE_STATUS = { detecting: '正在识别人物...' };
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


export function MoodFaceBoxOverlay({
    faces,
    selectedFaceId,
    imageWidth,
    imageHeight,
    analyzing = false,
    picking = false,
    objectFit = 'cover',
    onSelectFace,
    onPickBox,
}: {
    faces: MoodFace[];
    selectedFaceId: string;
    imageWidth: number;
    imageHeight: number;
    analyzing?: boolean;
    picking?: boolean;
    objectFit?: 'cover' | 'contain';
    onSelectFace: (faceId: string) => void;
    onPickBox?: (bbox: MoodBBox, imageSize: { width: number; height: number }) => void;
}) {
    useUiLanguage();
    const hostRef = useRef<HTMLDivElement | null>(null);
    const startRef = useRef<{ x: number; y: number } | null>(null);
    const [ghost, setGhost] = useState<MoodBBox | null>(null);
    const [hostSize, setHostSize] = useState({ w: 0, h: 0 });
    const [natural, setNatural] = useState({ w: 0, h: 0 });
    const iw = imageWidth > 1 ? imageWidth : natural.w;
    const ih = imageHeight > 1 ? imageHeight : natural.h;
    const ready = iw > 1 && ih > 1 && hostSize.w > 0 && hostSize.h > 0;

    useLayoutEffect(() => {
        const el = hostRef.current;
        if (!el) return;
        const measure = () => setHostSize({ w: el.clientWidth, h: el.clientHeight });
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    useLayoutEffect(() => {
        const host = hostRef.current;
        if (!host) return;
        const img = host.parentElement?.querySelector('img');
        if (!img) return;
        const apply = () => {
            if (img.naturalWidth > 1) setNatural({ w: img.naturalWidth, h: img.naturalHeight });
        };
        apply();
        img.addEventListener('load', apply);
        return () => img.removeEventListener('load', apply);
    }, []);

    const boxed = faces.filter((face) => face.bbox);

    const toPixel = (event: React.PointerEvent) => {
        const rect = hostRef.current?.getBoundingClientRect();
        if (!rect || !ready) return null;
        return clientPointToImagePixel(event.clientX, event.clientY, rect, iw, ih, objectFit);
    };

    return (
        <div
            ref={hostRef}
            data-mood-face-overlay=""
            className="absolute inset-0 z-20"
            style={{
                pointerEvents: picking || analyzing ? 'auto' : 'none',
                cursor: picking ? 'crosshair' : 'default',
            }}
            onPointerDown={(event) => {
                if (!picking) return;
                event.stopPropagation();
                event.currentTarget.setPointerCapture(event.pointerId);
                startRef.current = toPixel(event);
                setGhost(startRef.current ? { ...startRef.current, w: 0, h: 0 } : null);
            }}
            onPointerMove={(event) => {
                if (!picking || !startRef.current) return;
                const point = toPixel(event);
                if (point) setGhost(normalizePickBBox(startRef.current, point));
            }}
            onPointerUp={(event) => {
                if (!picking || !startRef.current) return;
                event.stopPropagation();
                const point = toPixel(event);
                const bbox = point ? normalizePickBBox(startRef.current, point) : null;
                startRef.current = null;
                setGhost(null);
                if (bbox && bbox.w >= 8 && bbox.h >= 8) onPickBox?.(bbox, { width: iw, height: ih });
            }}
        >
            {ready
                ? boxed.map((face) => {
                      const box = pixelBBoxToDisplayRect(face.bbox!, iw, ih, hostSize.w, hostSize.h, objectFit);
                      const selected = face.id === selectedFaceId;
                      return (
                          <button
                              key={face.id}
                              type="button"
                              title={face.name}
                              className="absolute text-left"
                              style={{
                                  left: box.left,
                                  top: box.top,
                                  width: box.width,
                                  height: box.height,
                                  pointerEvents: picking ? 'none' : 'auto',
                                  borderRadius: 8,
                                  border: selected ? '2px solid #4dabf7' : '1.5px dashed rgba(255,255,255,0.88)',
                                  background: selected ? 'rgba(77,171,247,0.14)' : 'transparent',
                                  boxShadow: selected ? '0 0 0 3px rgba(77,171,247,0.28)' : 'none',
                              }}
                              onClick={(event) => {
                                  event.stopPropagation();
                                  onSelectFace(face.id);
                              }}
                          >
                              <span className="absolute left-1 top-1 rounded bg-black/55 px-1 text-[10px] leading-4 text-white">
                                  {face.name}
                              </span>
                          </button>
                      );
                  })
                : null}
            {ghost && ready ? (
                <div
                    className="absolute border border-dashed border-white/80 bg-white/10"
                    style={pixelBBoxToDisplayRect(ghost, iw, ih, hostSize.w, hostSize.h, objectFit)}
                />
            ) : null}
            {analyzing ? (
                <div className="absolute inset-0 flex items-center justify-center bg-black/45 text-[12px] text-white">
                    <Loader2 size={16} className="mr-1.5 animate-spin" />
                    {tUi(MOOD_ANALYZE_STATUS.detecting)}
                </div>
            ) : null}
        </div>
    );
}
