import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";

import { projectPreviewMedia, projectPreviewMediaCandidates } from "@/components/canvas/canvas-project-card";
import * as workspaceProject from "@/lib/canvas/canvas-workspace-project";
import { HomeDashboard } from "@/pages/home/home-dashboard";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { readStyleSheet } from "./helpers/app-styles";

const node = (id: string, type: CanvasNodeType, metadata: CanvasNodeData["metadata"] = {}): CanvasNodeData => ({
    id,
    type,
    title: id,
    position: { x: 0, y: 0 },
    width: 100,
    height: 100,
    metadata,
});

describe("project library covers", () => {
    test("finds media beyond the fourth node and inside another canvas of the same project", () => {
        const rootNodes = Array.from({ length: 5 }, (_, index) => node(`text-${index}`, CanvasNodeType.Text));
        const childImage = node("child-image", CanvasNodeType.Image, { content: "https://example.com/image.png" });
        const projects = [
            { id: "root", workspaceProjectId: "root", createdAt: "2026-01-01", updatedAt: "2026-01-01", nodes: rootNodes },
            { id: "child", workspaceProjectId: "root", createdAt: "2026-01-02", updatedAt: "2026-01-02", nodes: [childImage] },
        ];
        expect(typeof workspaceProject.previewNodesForWorkspaceProject).toBe("function");
        expect(workspaceProject.previewNodesForWorkspaceProject(projects, "root")).toEqual([childImage]);
    });

    test("uses a persisted image key even when its transient URL is absent", () => {
        const image = node("image", CanvasNodeType.Image, { storageKey: "image:example" });
        expect(projectPreviewMedia([image])?.node.id).toBe("image");
    });

    test("keeps a node's original image after a stale preview address", () => {
        const image = node("image", CanvasNodeType.Image, { previewContent: "https://example.com/broken.png", content: "https://example.com/working.png" });
        expect(projectPreviewMediaCandidates([image]).map((media) => media.url)).toEqual(["https://example.com/broken.png", "https://example.com/working.png"]);
    });

    test("uses a persisted video poster storageKey even when poster content is absent", () => {
        const video = node("video", CanvasNodeType.Video, {
            storageKey: "video:clip-1",
            videoPreview: { storageKey: "image:poster-only" },
        });
        const candidates = projectPreviewMediaCandidates([video]);
        expect(candidates[0]).toMatchObject({ kind: "image", storageKey: "image:poster-only" });
    });

    test("empty cover contains only the centered icon", () => {
        const component = readFileSync(new URL("../src/components/canvas/canvas-project-card.tsx", import.meta.url), "utf8");
        const css = readStyleSheet("../src/styles/workspace-product.css");
        expect(component).not.toContain('<span className="canvas-project-empty-image" aria-hidden="true" />');
        expect(css).not.toContain(".canvas-project-empty-image { width: 64px; height: 48px;");
    });

    test("home resume links to the recently edited canvas inside its project", () => {
        const date = "2026-01-02";
        const home = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(HomeDashboard, {
            loading: false,
            projects: [{
                id: "child", workspaceProjectId: "root", title: "码头", createdAt: date, updatedAt: date, revision: 1,
                nodeCount: 1, previewNodes: [node("镜头", CanvasNodeType.Text)],
            }],
        })));
        expect(home).toContain('aria-label="打开码头"');
        expect(home.match(/href="\/canvas\/child"/g)).toHaveLength(2);
        expect(home).toContain("上次那张画布");
    });
});
