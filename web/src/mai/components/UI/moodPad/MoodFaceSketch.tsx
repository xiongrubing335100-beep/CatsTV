import React from 'react';

const ORANGE = '#D97757';
const ORANGE_DARK = '#B85C3E';
const INK = '#1f1a17';
const BLUSH = '#F2A58E';
const CURVE = [3, 1.2, 0, 1.2, 3];
const MOUTH_X = [22, 27, 32, 37, 42];

function clamp(v: number): number {
    return Math.max(-1, Math.min(1, v));
}

/** Claude 风格像素机器人：眼睛/眉毛/嘴巴随拨盘 x/y 变化 */
export function MoodFaceSketch({
    x = 0,
    y = 0,
}: {
    x?: number;
    y?: number;
    isDark?: boolean;
    label?: string;
}) {
    const nx = clamp(x);
    const ny = clamp(y);
    const smile = clamp(ny * 0.7 - nx * 0.3);
    const eyeH = Math.max(2, Math.round(7 + ny * 4));
    const eyeGap = 9 + Math.max(0, nx) * 2;
    const eyeY = 29 - eyeH / 2;
    const browTilt = clamp(ny * 0.6 + nx * 0.9) * 3;
    const browY = 22 - Math.max(0, ny) * 2;
    const mouthBase = 42;
    const points = MOUTH_X.map((px, i) => `${px},${(mouthBase - smile * CURVE[i]).toFixed(1)}`).join(' ');
    const openMouth = ny > 0.75;
    const blush = nx < -0.4 ? Math.min(0.9, -nx) : 0;
    const tear = ny < -0.55;
    const lidH = ny < -0.3 ? Math.min(eyeH * 0.45, -ny * 3) : 0;

    return (
        <div className="flex h-full w-full items-center justify-center">
            <svg viewBox="0 0 64 56" className="w-[170px]" shapeRendering="crispEdges" aria-hidden>
                <rect x="31" y="3" width="2" height="6" fill={ORANGE_DARK} />
                <rect x="29" y="1" width="6" height="3" fill={ORANGE} />
                <rect x="8" y="22" width="4" height="12" fill={ORANGE_DARK} />
                <rect x="52" y="22" width="4" height="12" fill={ORANGE_DARK} />
                <rect x="12" y="9" width="40" height="38" rx="4" fill={ORANGE} />
                <rect x="12" y="43" width="40" height="4" fill={ORANGE_DARK} opacity=".55" />
                <rect x={32 - eyeGap - 4} y={browY - browTilt * 0.5} width="8" height="2" fill={INK} />
                <rect x={32 + eyeGap - 4} y={browY + browTilt * 0.5} width="8" height="2" fill={INK} />
                <rect x={32 - eyeGap - 3} y={eyeY} width="6" height={eyeH} fill={INK} />
                <rect x={32 + eyeGap - 3} y={eyeY} width="6" height={eyeH} fill={INK} />
                {lidH > 0.3 ? (
                    <>
                        <rect x={32 - eyeGap - 3} y={eyeY} width="6" height={lidH} fill={ORANGE} />
                        <rect x={32 + eyeGap - 3} y={eyeY} width="6" height={lidH} fill={ORANGE} />
                    </>
                ) : null}
                {openMouth ? (
                    <rect x="28" y="39" width="8" height="6" fill={INK} />
                ) : (
                    <polyline points={points} fill="none" stroke={INK} strokeWidth="2" strokeLinecap="square" strokeLinejoin="miter" />
                )}
                {blush > 0 ? (
                    <>
                        <rect x="15" y="34" width="5" height="3" fill={BLUSH} opacity={blush} />
                        <rect x="44" y="34" width="5" height="3" fill={BLUSH} opacity={blush} />
                    </>
                ) : null}
                {tear ? <rect x={32 + eyeGap - 1} y={eyeY + eyeH + 1} width="2" height="5" fill="#8ec5ff" /> : null}
            </svg>
        </div>
    );
}
