import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Minimap } from "@/components/canvas/canvas-mini-map";
import { canvasThemes } from "@/lib/canvas-theme";
import { getActiveUserScope, scopedStorageKey, setActiveUserScope } from "@/lib/user-scope";
import { useCanvasBehaviorStore } from "@/stores/canvas/use-canvas-behavior-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

describe("canvas minimap", () => {
    test("reads the legacy preference and restores changes only in its workspace", () => {
        const previousWindow = globalThis.window;
        const previousScope = getActiveUserScope();
        const firstWorkspace = "minimap-first-workspace";
        const secondWorkspace = "minimap-second-workspace";
        const storage = new Map([[scopedStorageKey("canvas:minimap", firstWorkspace), "1"]]);
        globalThis.window = { localStorage: {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
            removeItem: (key: string) => storage.delete(key),
        } } as unknown as Window & typeof globalThis;

        try {
            setActiveUserScope(firstWorkspace);
            expect(useCanvasBehaviorStore.getState().settings.minimapOpen).toBe(true);
            useCanvasBehaviorStore.getState().update({ minimapOpen: false });

            setActiveUserScope(secondWorkspace);
            expect(useCanvasBehaviorStore.getState().settings.minimapOpen).toBe(false);
            useCanvasBehaviorStore.getState().update({ minimapOpen: true });

            setActiveUserScope(firstWorkspace);
            expect(useCanvasBehaviorStore.getState().settings.minimapOpen).toBe(false);
            setActiveUserScope(secondWorkspace);
            expect(useCanvasBehaviorStore.getState().settings.minimapOpen).toBe(true);
        } finally {
            globalThis.window = previousWindow;
            setActiveUserScope(previousScope);
        }
    });

    test("renders an accessible minimap surface using the active theme border", () => {
        const markup = renderToStaticMarkup(createElement(Minimap, {
            nodes: [],
            viewport: { x: 0, y: 0, k: 1 },
            viewportSize: { width: 800, height: 600 },
            onViewportChange: () => {},
        }));
        const { border } = canvasThemes[useThemeStore.getState().theme].toolbar;
        expect(markup).toContain("data-canvas-minimap");
        expect(markup).toContain('role="dialog"');
        expect(markup).toContain('aria-label="画布小地图"');
        expect(markup).toContain(`border-color:${border}`);
    });

    test("reveals dense node labels on hover instead of covering the minimap", () => {
        const node: CanvasNodeData = {
            id: "minimap-label-node",
            type: CanvasNodeType.Text,
            title: "文本节点 1",
            position: { x: 0, y: 0 },
            width: 200,
            height: 100,
            metadata: {},
        };
        const markup = renderToStaticMarkup(createElement(Minimap, {
            nodes: [node],
            viewport: { x: 0, y: 0, k: 1 },
            viewportSize: { width: 800, height: 600 },
            onViewportChange: () => {},
        }));
        expect(markup).toContain('class="group absolute rounded-[1px]"');
        expect(markup).toContain("opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100");
        expect(markup).toContain('aria-label="文本节点 1"');
    });
});
