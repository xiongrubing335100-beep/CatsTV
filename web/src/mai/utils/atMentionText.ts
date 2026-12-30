/** 定位光标前未结束的 @ 片段（从最近的 @ 到光标，不吞掉光标后的正文） */
export function findActiveAtMentionRange(
    text: string,
    cursorPos: number,
): { start: number; end: number } | null {
    const pos = Math.max(0, Math.min(cursorPos, text.length));
    let i = pos - 1;
    while (i >= 0) {
        const ch = text[i];
        if (ch === '@') {
            return { start: i, end: pos };
        }
        if (/\s/.test(ch)) break;
        i -= 1;
    }
    return null;
}

/** 光标紧挨在 @ 之后：应弹出素材库（含句中插入，如「人物@站位」） */
export function isBareAtMentionTrigger(text: string, cursorPos: number): boolean {
    const pos = Math.max(0, Math.min(cursorPos, text.length));
    return pos > 0 && text[pos - 1] === '@';
}

export function removeActiveAtMentionFromText(
    text: string,
    cursorPos: number,
): { text: string; cursor: number } {
    const range = findActiveAtMentionRange(text, cursorPos);
    if (!range) return { text, cursor: cursorPos };
    return {
        text: text.slice(0, range.start) + text.slice(range.end),
        cursor: range.start,
    };
}
