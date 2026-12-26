import { expect, test } from "bun:test";
import { assistantCaptureShortcutLabel, matchesAssistantCaptureShortcut } from "../src/lib/assistant-capture-shortcuts";

test("assistant capture keeps its existing Apple shortcut", () => {
    expect(assistantCaptureShortcutLabel("screenshot", true)).toBe("⌃⇧⌘A");
    expect(assistantCaptureShortcutLabel("recording", true)).toBe("⌃⇧⌘R");
    expect(matchesAssistantCaptureShortcut({ metaKey: true, ctrlKey: true, shiftKey: true, altKey: false }, true)).toBe(true);
});

test("Windows assistant capture avoids browser-reserved chords", () => {
    expect(assistantCaptureShortcutLabel("screenshot", false)).toBe("Ctrl+Alt+A");
    expect(assistantCaptureShortcutLabel("recording", false)).toBe("Ctrl+Alt+R");
    expect(matchesAssistantCaptureShortcut({ metaKey: false, ctrlKey: true, shiftKey: false, altKey: true }, false)).toBe(true);
    expect(matchesAssistantCaptureShortcut({ metaKey: false, ctrlKey: true, shiftKey: true, altKey: false }, false)).toBe(false);
});
