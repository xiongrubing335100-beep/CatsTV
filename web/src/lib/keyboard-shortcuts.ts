type ShortcutModifier = "Ctrl" | "Shift" | "Alt";

const APPLE_MODIFIER_MAP: Record<string, ShortcutModifier> = {
    "⌘": "Ctrl",
    "⌃": "Ctrl",
    "⇧": "Shift",
    "⌥": "Alt",
};

const MODIFIER_ORDER: ShortcutModifier[] = ["Ctrl", "Shift", "Alt"];

/** Detect Apple keyboard conventions from the browser platform string. */
export function isApplePlatform(platform = typeof navigator === "undefined" ? "" : navigator.platform): boolean {
    return /Mac|iPhone|iPad|iPod/i.test(platform);
}

/** Primary shortcut modifier shown in the current platform's UI. */
export function shortcutModifier(apple = isApplePlatform()): "⌘" | "Ctrl" {
    return apple ? "⌘" : "Ctrl";
}

/**
 * Convert labels written with Apple modifier glyphs (for example `⇧⌘Z`) into
 * the Windows/Linux convention (`Ctrl+Shift+Z`). Plain labels pass through.
 */
export function formatShortcutLabel(label: string, apple = isApplePlatform()): string {
    if (apple || !label) return label;

    const modifiers = new Set<ShortcutModifier>();
    let index = 0;
    while (index < label.length) {
        const modifier = APPLE_MODIFIER_MAP[label[index]];
        if (!modifier) break;
        modifiers.add(modifier);
        index += 1;
    }
    if (index === 0) return label;

    const key = label.slice(index).trimStart();
    const keys: string[] = MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier));
    if (key) keys.push(key);
    return keys.join("+");
}
