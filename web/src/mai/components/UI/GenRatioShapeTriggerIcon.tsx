import {useUiLanguage} from '../../i18n/uiLanguage';
function parseRatioParts(ratio: string): [number, number] | null {
    const t = String(ratio || '').trim();
    if (!t || t === 'Auto' || t === '自适应' || t === '自定义' || t === 'custom') return null;
    const m = t.match(/^(\d+(?:\.\d+)?)\s*[:/x×]\s*(\d+(?:\.\d+)?)$/i);
    if (!m) return null;
    const w = Number(m[1]);
    const h = Number(m[2]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
    return [w, h];
}

/** 触发条左侧比例线框图标 */
export function GenRatioShapeTriggerIcon({
    ratio,
}: {
    ratio: string;
    isDark: boolean;
}) {
    useUiLanguage();
    const parts = parseRatioParts(ratio);
    const stroke = 'currentColor';
    if (!parts) {
        return (
            <svg
                width="12"
                height="12"
                viewBox="0 0 16 14"
                fill="none"
                className="shrink-0 opacity-90"
                aria-hidden
            >
                <path
                    d="M1.5 4.2V2.4c0-.5.4-.9.9-.9H4.4M11.6 1.5h2c.5 0 .9.4.9.9v1.8M14.5 9.8v1.8c0 .5-.4.9-.9.9h-2M4.4 12.5H2.4c-.5 0-.9-.4-.9-.9V9.8"
                    stroke={stroke}
                    strokeWidth="1.55"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
                <rect
                    x="5"
                    y="4"
                    width="6"
                    height="6"
                    rx="0.8"
                    stroke={stroke}
                    strokeWidth="1.55"
                />
            </svg>
        );
    }
    const [rw, rh] = parts;
    const maxW = 12;
    const maxH = 12;
    let w = maxW;
    let h = (rh / rw) * maxW;
    if (h > maxH) {
        h = maxH;
        w = (rw / rh) * maxH;
    }
    return (
        <span
            className="shrink-0 inline-flex items-center justify-center"
            style={{ width: 14, height: 14 }}
            aria-hidden
        >
            <span
                className="box-border rounded-[1.5px]"
                style={{
                    width: Math.max(5, w),
                    height: Math.max(5, h),
                    border: `1.5px solid ${stroke}`,
                }}
            />
        </span>
    );
}
