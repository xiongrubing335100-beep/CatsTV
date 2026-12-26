import { expect, test } from "bun:test";
import { formatShortcutLabel, isApplePlatform, shortcutModifier } from "../src/lib/keyboard-shortcuts";

test("Apple platforms keep the familiar command glyphs", () => {
    expect(isApplePlatform("MacIntel")).toBe(true);
    expect(isApplePlatform("iPad")).toBe(true);
    expect(shortcutModifier(true)).toBe("⌘");
    expect(formatShortcutLabel("⇧⌘Z", true)).toBe("⇧⌘Z");
});

test("Windows and Linux labels use Ctrl and a stable modifier order", () => {
    expect(isApplePlatform("Win32")).toBe(false);
    expect(isApplePlatform("Linux x86_64")).toBe(false);
    expect(shortcutModifier(false)).toBe("Ctrl");
    expect(formatShortcutLabel("⌘J", false)).toBe("Ctrl+J");
    expect(formatShortcutLabel("⇧⌘Z", false)).toBe("Ctrl+Shift+Z");
    expect(formatShortcutLabel("⌃⇧⌘A", false)).toBe("Ctrl+Shift+A");
});

test("plain shortcut labels pass through unchanged", () => {
    expect(formatShortcutLabel("Shift+V", false)).toBe("Shift+V");
    expect(formatShortcutLabel("Ctrl+P", false)).toBe("Ctrl+P");
});

