import { expect, test } from "bun:test";

import { hasCanvasTextSelection } from "../src/pages/canvas/use-canvas-keyboard";

test("Canvas copy shortcut yields to a real browser text selection", () => {
    expect(hasCanvasTextSelection(null)).toBe(false);
    expect(hasCanvasTextSelection({ isCollapsed: true, rangeCount: 1, toString: () => "Agent 文本" })).toBe(false);
    expect(hasCanvasTextSelection({ isCollapsed: false, rangeCount: 0, toString: () => "Agent 文本" })).toBe(false);
    expect(hasCanvasTextSelection({ isCollapsed: false, rangeCount: 1, toString: () => "" })).toBe(false);
    expect(hasCanvasTextSelection({ isCollapsed: false, rangeCount: 1, toString: () => "Agent 文本" })).toBe(true);
});

test("Canvas keyboard keeps node copy as the fallback when no text is selected", async () => {
    const source = await Bun.file(new URL("../src/pages/canvas/use-canvas-keyboard.ts", import.meta.url)).text();
    expect(source).toContain("if (hasCanvasTextSelection(window.getSelection())) return;");
    expect(source).toContain("event.preventDefault();\n                copySelectedNodes();");
});

test("Canvas delete prioritizes an explicitly selected connection over a stale node selection", async () => {
    const source = await Bun.file(new URL("../src/pages/canvas/use-canvas-keyboard.ts", import.meta.url)).text();
    expect(source).toContain("if (selectedConnectionId) deleteConnection(selectedConnectionId);");
    expect(source).toContain("else if (selectedNodeIdsRef.current.size) deleteNodes(new Set(selectedNodeIdsRef.current));");
});

test("Canvas duplicate shortcut is wired to the advertised node duplication action", async () => {
    const keyboard = await Bun.file(new URL("../src/pages/canvas/use-canvas-keyboard.ts", import.meta.url)).text();
    const actions = await Bun.file(new URL("../src/pages/canvas/use-canvas-project-actions.tsx", import.meta.url)).text();
    expect(keyboard).toContain('onDuplicateSelectedNodes && isModifierShortcut && !event.altKey && !event.shiftKey && key === "d"');
    expect(actions).toContain("if (ids.length === 1) duplicateNode(ids[0]);");
    expect(actions).toContain("else if (ids.length > 1) duplicateNodesByDelta(ids, { x: 36, y: 36 });");
});
