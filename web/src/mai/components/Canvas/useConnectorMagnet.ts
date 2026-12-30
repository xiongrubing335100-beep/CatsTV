import { useCallback, useLayoutEffect, useRef } from 'react';
import type { MouseEvent } from 'react';

import {
    FOLLOW_SPRING,
    HARD_FOLLOW_AFTER_MS,
    HANDLE_PROXIMITY,
    RETURN_SPRING,
    connectorFollowOffsetFromClient,
    readConnectorHitRect,
    writeConnectorMagnetTransform,
    type ConnectorHitRect,
    type ProximityRange,
} from '../../utils/canvasNodeConnectorFollow';

/** One port owns one geometry cache and at most one frame; pointer motion never sets React state. */
export function useConnectorMagnet<T extends HTMLElement = HTMLDivElement>(
    zoom: number,
    onLeave: (event: MouseEvent<T>) => void,
    range: ProximityRange = HANDLE_PROXIMITY.right,
) {
    const elementRef = useRef<HTMLDivElement | null>(null);
    const hitRef = useRef<HTMLElement | null>(null);
    const rectRef = useRef<ConnectorHitRect | null>(null);
    const viewRef = useRef({ x: NaN, y: NaN, zoom: NaN });
    const pending = useRef({ x: 0, y: 0 });
    const frame = useRef<number | null>(null);
    const firstFollow = useRef(true);
    const active = useRef(false);
    const springTimer = useRef<number | null>(null);
    const latest = useRef({ zoom, onLeave, range });
    const mounted = useRef(false);
    const followFromClientRef = useRef<(clientX: number, clientY: number) => void>(() => {});

    const onWindowMove = useCallback((event: globalThis.MouseEvent) => {
        followFromClientRef.current(event.clientX, event.clientY);
    }, []);

    useLayoutEffect(() => {
        latest.current = { zoom, onLeave, range };
    });
    useLayoutEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            if (frame.current != null) cancelAnimationFrame(frame.current);
            if (springTimer.current != null) window.clearTimeout(springTimer.current);
            frame.current = null;
            springTimer.current = null;
            rectRef.current = null;
            active.current = false;
            window.removeEventListener('mousemove', onWindowMove);
        };
    }, [onWindowMove]);

    const apply = useCallback((x: number, y: number, transition?: string) => {
        if (!mounted.current) return;
        pending.current = { x, y };
        if (transition !== undefined) {
            writeConnectorMagnetTransform(elementRef.current, x, y, transition);
            return;
        }
        if (frame.current != null) return;
        frame.current = requestAnimationFrame(() => {
            frame.current = null;
            writeConnectorMagnetTransform(elementRef.current, pending.current.x, pending.current.y);
        });
    }, []);

    const followFromClient = useCallback((clientX: number, clientY: number) => {
        if (!mounted.current || !active.current) return;
        const current = latest.current;
        const view = { x: 0, y: 0, zoom: latest.current.zoom };
        let rect = rectRef.current;
        if (!rect || view.x !== viewRef.current.x || view.y !== viewRef.current.y || view.zoom !== viewRef.current.zoom) {
            const hit = hitRef.current;
            if (!hit) return;
            rect = readConnectorHitRect(hit, view.zoom);
            rectRef.current = rect;
            viewRef.current = view;
        }
        const offset = connectorFollowOffsetFromClient(clientX, clientY, rect, current.range);
        if (!offset) {
            apply(0, 0, RETURN_SPRING);
            return;
        }
        if (firstFollow.current) {
            firstFollow.current = false;
            apply(offset.x, offset.y, FOLLOW_SPRING);
            if (springTimer.current != null) window.clearTimeout(springTimer.current);
            springTimer.current = window.setTimeout(() => {
                const el = elementRef.current;
                if (el) el.style.transition = 'none';
            }, HARD_FOLLOW_AFTER_MS);
            return;
        }
        apply(offset.x, offset.y);
    }, [apply]);
    followFromClientRef.current = followFromClient;

    const beginFollow = useCallback((hit: HTMLElement) => {
        if (!mounted.current) return;
        const plus = elementRef.current;
        if (plus) {
            writeConnectorMagnetTransform(plus, 0, 0, 'none');
        }
        hitRef.current = hit;
        viewRef.current = { x: 0, y: 0, zoom: latest.current.zoom };
        rectRef.current = readConnectorHitRect(hit, viewRef.current.zoom);
        firstFollow.current = true;
        active.current = true;
        window.removeEventListener('mousemove', onWindowMove);
        window.addEventListener('mousemove', onWindowMove);
    }, [onWindowMove]);

    const onMouseEnter = useCallback((event: MouseEvent<T>) => {
        if (!mounted.current) return;
        beginFollow(event.currentTarget);
        followFromClient(event.clientX, event.clientY);
    }, [beginFollow, followFromClient]);

    const onMouseMove = useCallback((event: MouseEvent<T>) => {
        if (!mounted.current) return;
        if (!active.current) beginFollow(event.currentTarget);
        followFromClient(event.clientX, event.clientY);
    }, [beginFollow, followFromClient]);

    const onMouseLeave = useCallback((event: MouseEvent<T>) => {
        if (!mounted.current) return;
        active.current = false;
        hitRef.current = null;
        rectRef.current = null;
        firstFollow.current = true;
        window.removeEventListener('mousemove', onWindowMove);
        if (springTimer.current != null) {
            window.clearTimeout(springTimer.current);
            springTimer.current = null;
        }
        apply(0, 0, RETURN_SPRING);
        latest.current.onLeave(event);
    }, [apply, onWindowMove]);

    return { elementRef, onMouseEnter, onMouseMove, onMouseLeave };
}
