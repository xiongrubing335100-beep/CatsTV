import React, { useCallback, useEffect, useRef, useState } from 'react';
import './moodPad.css';
import { applyMoodPoint, MOOD_AXES, MOOD_PAD_STEPS, moodToExpression } from '../../../utils/moodAdjust';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';


export type MoodPadValue = { x: number; y: number; presetName?: string | null };

type Phase = 'idle' | 'drag' | 'coast' | 'spring';

function padPercent(value: number, invert = false): string {
    const n = invert ? -value : value;
    return `${50 + n * 28}%`;
}

function clampPad(value: number): number {
    return Math.max(-1, Math.min(1, value));
}

function nearestStep(value: number): number {
    return MOOD_PAD_STEPS.reduce((best, step) =>
        Math.abs(step - value) < Math.abs(best - value) ? step : best,
    );
}

function snapPad(x: number, y: number): { x: number; y: number } {
    return { x: nearestStep(x), y: nearestStep(y) };
}

export function MoodPad({
    value = { x: 0, y: 0, presetName: null },
    onChange,
    size = 220,
    disabled,
    busy,
    isDark = true,
}: {
    value?: MoodPadValue;
    onChange?: (next: MoodPadValue & { expression: string }) => void;
    size?: number;
    disabled?: boolean;
    busy?: boolean;
    isDark?: boolean;
}) {
    useUiLanguage();
    const hostRef = useRef<HTMLDivElement>(null);
    const onChangeRef = useRef(onChange);
    const liveRef = useRef({ x: value.x, y: value.y });
    const velRef = useRef({ x: 0, y: 0 });
    const phaseRef = useRef<Phase>('idle');
    const targetRef = useRef({ x: value.x, y: value.y });
    const lastPtrRef = useRef({ t: 0, x: 0, y: 0 });
    const rafRef = useRef(0);
    const lastFrameRef = useRef(0);
    const [live, setLive] = useState({ x: value.x, y: value.y });
    const [phase, setPhase] = useState<Phase>('idle');
    const [tickKey, setTickKey] = useState('');

    onChangeRef.current = onChange;

    const publish = useCallback((x: number, y: number) => {
        const nx = clampPad(x);
        const ny = clampPad(y);
        liveRef.current = { x: nx, y: ny };
        setLive({ x: nx, y: ny });
        const point = applyMoodPoint(nx, ny);
        onChangeRef.current?.({
            ...point,
            presetName: point.presetName || null,
            expression: moodToExpression(point.x, point.y),
        });
    }, []);

    const pointFromEvent = useCallback((event: PointerEvent | React.PointerEvent) => {
        const host = hostRef.current;
        if (!host) return liveRef.current;
        const rect = host.getBoundingClientRect();
        const inset = 0.22;
        const nx = (event.clientX - rect.left) / rect.width;
        const ny = (event.clientY - rect.top) / rect.height;
        return {
            x: clampPad(((nx - inset) / (1 - inset * 2)) * 2 - 1),
            y: clampPad(-(((ny - inset) / (1 - inset * 2)) * 2 - 1)),
        };
    }, []);

    const stopLoop = useCallback(() => {
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
        lastFrameRef.current = 0;
    }, []);

    const finishSnap = useCallback((x: number, y: number) => {
        const snapped = snapPad(x, y);
        phaseRef.current = 'idle';
        velRef.current = { x: 0, y: 0 };
        setPhase('idle');
        publish(snapped.x, snapped.y);
        setTickKey(`${snapped.x}:${snapped.y}:${performance.now()}`);
        stopLoop();
    }, [publish, stopLoop]);

    const stepAnim = useCallback((now: number) => {
        const prev = lastFrameRef.current || now;
        lastFrameRef.current = now;
        const dt = Math.min(0.032, Math.max(0.008, (now - prev) / 1000));
        let { x, y } = liveRef.current;
        let { x: vx, y: vy } = velRef.current;

        if (phaseRef.current === 'coast') {
            const drag = Math.exp(-5.8 * dt);
            vx *= drag;
            vy *= drag;
            x = clampPad(x + vx * dt);
            y = clampPad(y + vy * dt);
            velRef.current = { x: vx, y: vy };
            publish(x, y);
            if (vx * vx + vy * vy < 0.35) {
                const snapped = snapPad(x, y);
                targetRef.current = snapped;
                phaseRef.current = 'spring';
                setPhase('spring');
            }
        } else if (phaseRef.current === 'spring') {
            const { x: tx, y: ty } = targetRef.current;
            const stiffness = 210;
            const damping = 22;
            vx += (stiffness * (tx - x) - damping * vx) * dt;
            vy += (stiffness * (ty - y) - damping * vy) * dt;
            x += vx * dt;
            y += vy * dt;
            velRef.current = { x: vx, y: vy };
            publish(x, y);
            if (Math.hypot(tx - x, ty - y) < 0.012 && Math.hypot(vx, vy) < 0.18) {
                finishSnap(tx, ty);
                return;
            }
        } else {
            stopLoop();
            return;
        }

        rafRef.current = requestAnimationFrame(stepAnim);
    }, [finishSnap, publish, stopLoop]);

    const startLoop = useCallback(() => {
        if (rafRef.current) return;
        lastFrameRef.current = 0;
        rafRef.current = requestAnimationFrame(stepAnim);
    }, [stepAnim]);

    useEffect(() => () => stopLoop(), [stopLoop]);

    useEffect(() => {
        if (phaseRef.current !== 'idle') return;
        liveRef.current = { x: value.x, y: value.y };
        setLive({ x: value.x, y: value.y });
    }, [value.x, value.y]);

    const beginDrag = (event: React.PointerEvent) => {
        if (disabled) return;
        stopLoop();
        phaseRef.current = 'drag';
        setPhase('drag');
        event.currentTarget.setPointerCapture(event.pointerId);
        const next = pointFromEvent(event);
        lastPtrRef.current = { t: performance.now(), x: next.x, y: next.y };
        velRef.current = { x: 0, y: 0 };
        publish(next.x, next.y);
    };

    const moveDrag = (event: React.PointerEvent) => {
        if (phaseRef.current !== 'drag') return;
        const next = pointFromEvent(event);
        const now = performance.now();
        const dt = Math.max(8, now - lastPtrRef.current.t) / 1000;
        velRef.current = {
            x: (next.x - lastPtrRef.current.x) / dt,
            y: (next.y - lastPtrRef.current.y) / dt,
        };
        lastPtrRef.current = { t: now, x: next.x, y: next.y };
        publish(next.x, next.y);
    };

    const endDrag = () => {
        if (phaseRef.current !== 'drag') return;
        const speed = Math.hypot(velRef.current.x, velRef.current.y);
        if (speed > 1.1) {
            phaseRef.current = 'coast';
            setPhase('coast');
            startLoop();
            return;
        }
        const snapped = snapPad(liveRef.current.x, liveRef.current.y);
        targetRef.current = snapped;
        phaseRef.current = 'spring';
        setPhase('spring');
        startLoop();
    };

    return (
        <div
            ref={hostRef}
            className={`mood-pad${isDark ? '' : ' mood-pad--light'}${disabled ? ' is-disabled' : ''}${busy ? ' is-busy' : ''}${
                phase === 'drag' ? ' is-dragging' : ''
            }${phase === 'coast' || phase === 'spring' ? ' is-coasting' : ''}`}
            style={{ ['--mp-size' as string]: `${size}px` }}
            tabIndex={disabled ? -1 : 0}
            role="slider"
            aria-label={tUi("情绪定位")}
            aria-valuemin={-1}
            aria-valuemax={1}
            aria-valuetext={moodToExpression(live.x, live.y)}
            onPointerDown={beginDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={() => {
                stopLoop();
                phaseRef.current = 'idle';
                setPhase('idle');
                publish(0, 0);
                setTickKey(`0:0:${performance.now()}`);
            }}
            onKeyDown={(event) => {
                if (event.key === 'ArrowUp') finishSnap(live.x, clampPad(live.y + 0.5));
                if (event.key === 'ArrowDown') finishSnap(live.x, clampPad(live.y - 0.5));
                if (event.key === 'ArrowLeft') finishSnap(clampPad(live.x - 0.5), live.y);
                if (event.key === 'ArrowRight') finishSnap(clampPad(live.x + 0.5), live.y);
                if (event.key === 'Enter' || event.key === ' ') finishSnap(0, 0);
            }}
        >
            <span className="mood-pad__axis mood-pad__axis--top">{tUi(MOOD_AXES.excited)}</span>
            <span className="mood-pad__axis mood-pad__axis--bottom">{tUi(MOOD_AXES.low)}</span>
            <span className="mood-pad__axis mood-pad__axis--left">{tUi(MOOD_AXES.restrained)}</span>
            <span className="mood-pad__axis mood-pad__axis--right">{tUi(MOOD_AXES.expressive)}</span>
            {MOOD_PAD_STEPS.flatMap((gx) =>
                MOOD_PAD_STEPS.map((gy) => {
                    const dist = Math.hypot(gx - live.x, gy - live.y);
                    const near = Math.max(0, 1 - dist / 0.72);
                    const isOrigin = gx === 0 && gy === 0;
                    const selected = dist < 0.18;
                    const px = selected ? 16 : 4.5 + near * 9;
                    const key = `${gx}:${gy}`;
                    return (
                        <span
                            key={key}
                            className={`mood-pad__dot${isOrigin ? ' is-origin' : ''}${
                                selected && tickKey.startsWith(`${key}:`) ? ' is-tick' : ''
                            }`}
                            style={{
                                left: padPercent(gx),
                                top: padPercent(gy, true),
                                width: isOrigin && !selected ? 10 : px,
                                height: isOrigin && !selected ? 10 : px,
                                margin: `${-((isOrigin && !selected ? 10 : px) / 2)}px 0 0 ${-((isOrigin && !selected ? 10 : px) / 2)}px`,
                                opacity: 0.28 + near * 0.72,
                            }}
                        />
                    );
                }),
            )}
            <div
                className="mood-pad__handle"
                aria-hidden
                style={{ left: padPercent(live.x), top: padPercent(live.y, true) }}
            />
        </div>
    );
}
