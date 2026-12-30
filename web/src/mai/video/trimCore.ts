export const FINE_STEP = 1 / 30;
export const COARSE_STEP = 1;
export const NUDGE_STEP = 0.1;
export const NUDGE_STEP_BIG = 1;
export const SNAP_PX = 6;
export const MOVE_DEADZONE_PX = 4;
export const THUMB_HEIGHT = 56;
export const DEFAULT_MAX_DURATION = 60;
export const DEFAULT_MIN_DURATION = 1;
export const THUMB_MIN = 8;
export const THUMB_MAX = 24;

export type TrimRange = { start: number; end: number };
export type TrimState = TrimRange & {
    total: number;
    minDuration: number;
    maxDuration: number;
};
export type RulerTick = {
    key: number;
    left: number;
    major: boolean;
    label: string;
    seconds: number;
};

export function clamp(v: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, v));
}

const pad2 = (v: number) => String(v).padStart(2, "0");

export function formatTimecode(seconds: number): string {
    let s = seconds;
    if (!Number.isFinite(s) || s < 0) s = 0;
    const whole = Math.floor(s + 1e-6);
    const cs = clamp(Math.floor((s - whole) * 100 + 1e-4), 0, 99);
    const h = Math.floor(whole / 3600);
    const m = Math.floor((whole % 3600) / 60);
    const sec = whole % 60;
    const body = `${pad2(m)}:${pad2(sec)}.${pad2(cs)}`;
    return h > 0 ? `${h}:${body}` : body;
}

export function formatRulerLabel(seconds: number, withFraction: boolean): string {
    const m = Math.floor(seconds / 60);
    const r = seconds - m * 60;
    return withFraction ? `${m}:${r.toFixed(1).padStart(4, "0")}` : `${m}:${pad2(Math.floor(r))}`;
}

export function formatSeconds(seconds: number): string {
    if (!Number.isFinite(seconds)) return "—";
    const v = Math.round(seconds * 10) / 10;
    return `${Number.isInteger(v) ? v : v.toFixed(1)} 秒`;
}

export function parseTimecode(input: unknown): number | null {
    const t = String(input ?? "").trim();
    if (!t) return null;
    if (/^\d+(\.\d+)?$/.test(t)) return parseFloat(t);
    const parts = t.split(":");
    if (parts.length < 2 || parts.length > 3) return null;
    if (parts.some((p) => p === "" || Number.isNaN(Number(p)))) return null;
    const nums = parts.map(Number);
    return nums.length === 3 ? nums[0] * 3600 + nums[1] * 60 + nums[2] : nums[0] * 60 + nums[1];
}

export function readDurationFromEl(el: HTMLVideoElement | null | undefined): number {
    if (!el) return 0;
    const d = el.duration;
    if (Number.isFinite(d) && d > 0) return d;
    if (el.seekable && el.seekable.length > 0) {
        const t = el.seekable.end(el.seekable.length - 1);
        if (Number.isFinite(t) && t > 0) return t;
    }
    return 0;
}

export function buildRulerTicks(totalSeconds: number, trackWidthPx: number): RulerTick[] {
    const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    if (!(totalSeconds > 0) || !(trackWidthPx > 0)) return [];
    const pxPerSec = trackWidthPx / totalSeconds;
    const major = STEPS.find((s) => s * pxPerSec >= 64) || STEPS[STEPS.length - 1];
    const base = major / 4;
    const dense = base * pxPerSec >= 8;
    const step = dense ? base : major;
    const count = Math.floor(totalSeconds / step + 1e-6);
    const out: RulerTick[] = [];
    for (let i = 0; i <= count; i++) {
        const t = i * step;
        if (t > totalSeconds + 1e-6) break;
        const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
        if (!isMajor && !dense) continue;
        const ratio = t / totalSeconds;
        out.push({
            key: i,
            left: ratio * 100,
            major: isMajor,
            label: isMajor && ratio <= 0.95 ? formatRulerLabel(t, major < 1) : "",
            seconds: t,
        });
    }
    return out;
}

export function toPercent(seconds: number, totalSeconds: number): number {
    return totalSeconds > 0 ? clamp((seconds / totalSeconds) * 100, 0, 100) : 0;
}

export function setStart(next: number, s: TrimState): TrimRange {
    const start = clamp(next, 0, Math.max(0, s.end - s.minDuration));
    let end = s.end;
    if (end - start > s.maxDuration) end = start + s.maxDuration;
    return { start, end };
}

export function setEnd(next: number, s: TrimState): TrimRange {
    let end = clamp(next, Math.min(s.start + s.minDuration, s.total), s.total);
    let start = s.start;
    if (end - start > s.maxDuration) start = end - s.maxDuration;
    return { start, end };
}

export function fitDuration(requested: number, s: TrimState): TrimRange {
    const cap = Math.min(s.maxDuration, s.total);
    const dur = clamp(requested, Math.min(s.minDuration, cap), cap);
    let start = s.start;
    let end = start + dur;
    if (end > s.total) {
        end = s.total;
        start = Math.max(0, end - dur);
    }
    return { start, end };
}

export function keepFromStart(s: TrimState): TrimRange {
    return { start: 0, end: Math.min(Math.min(s.maxDuration, s.total), s.total) };
}

export function keepToEnd(s: TrimState): TrimRange {
    const cap = Math.min(s.maxDuration, s.total);
    return { start: Math.max(0, s.total - cap), end: s.total };
}

export function durationOf(range: TrimRange): number {
    return Math.max(0, range.end - range.start);
}

export function isRangeValid(duration: number, minDuration: number, maxDuration: number): boolean {
    return duration >= minDuration - 0.001 && duration <= maxDuration + 0.001;
}

export function rangeHint(duration: number, minDuration: number, maxDuration: number): string {
    if (duration < minDuration - 0.001) return `至少保留 ${formatSeconds(minDuration)}`;
    if (duration > maxDuration + 0.001) return `最多保留 ${formatSeconds(maxDuration)}`;
    return "";
}

export function isOutsideRange(playhead: number, range: TrimRange): boolean {
    return playhead < range.start - 0.001 || playhead > range.end + 0.001;
}

export function snapTime(time: number, trackWidthPx: number, totalSeconds: number, candidates: number[], altKey: boolean, thresholdPx = SNAP_PX): number {
    if (altKey || !(totalSeconds > 0)) return time;
    const pxPerSec = trackWidthPx / totalSeconds;
    for (const c of candidates) {
        if (Math.abs(c - time) * pxPerSec <= thresholdPx) return c;
    }
    return time;
}

export function dragDeltaToTime(deltaPx: number, trackWidthPx: number, totalSeconds: number): number {
    if (!(trackWidthPx > 0)) return 0;
    return (deltaPx / trackWidthPx) * totalSeconds;
}

export function thumbCount(trackWidthPx: number, videoRatio: number): number {
    const w = trackWidthPx || 720;
    const r = videoRatio || 16 / 9;
    return clamp(Math.round(w / (THUMB_HEIGHT * r)), THUMB_MIN, THUMB_MAX);
}

export function thumbCanvasSize(videoWidth: number, videoHeight: number): { width: number; height: number } {
    const scale = (THUMB_HEIGHT * 2) / videoHeight;
    return {
        width: Math.max(1, Math.round(videoWidth * scale)),
        height: THUMB_HEIGHT * 2,
    };
}

export function thumbTimestamps(count: number, totalSeconds: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < count; i++) out.push(((i + 0.5) / count) * totalSeconds);
    return out;
}
