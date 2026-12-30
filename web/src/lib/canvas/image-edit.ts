export type EditPoint = [number, number];
export type MotionMark = {
    scope: "object" | "area" | "lasso";
    at: EditPoint;
    to: EditPoint;
    angle: number;
    radius: number;
    path?: EditPoint[];
    instruction: string;
};
export type EditFrame = { width: number; height: number; left: number; top: number };
export type ImageTool = "智能抠图" | "动点做图" | "自动分层" | "AI 扩图";
export type EditRoute = {
    /** Older motion jobs without this discriminator used a video receipt. */
    motionKind?: "image" | "video";
    label: string;
    nativeMask?: boolean;
    ratio?: string;
    resolution?: string;
    quality?: string;
    duration?: number;
    effort?: string;
};
export type ImageEdit = {
    // Ephemeral pixels from the image editor. Never copied into node metadata or session storage.
    workspace?: { source?: Blob; references: Blob[] };
    route?: EditRoute;
    action: "cutout" | "animate" | "edit" | "layers" | "expand" | "resize" | "redraw" | "mask";
    engine: string;
    marks: MotionMark[];
    prompt: string;
    resolution: number;
    limit: number;
} & EditFrame;

export function redrawRequest(prompt: string, masked: boolean, engine: string, route: EditRoute): ImageEdit {
    return { action: masked ? "mask" : "redraw", engine, route, prompt, marks: [], limit: 1, resolution: 0, width: 0, height: 0, left: 0, top: 0 };
}

export type LocalResize = "resize2x" | "realesrgan";
export function resizeRequest(engine: LocalResize, width: number, height: number): ImageEdit {
    return { action: "resize", engine, width, height, left: 0, top: 0, limit: 6, resolution: 768, marks: [], prompt: "" };
}

export const engines: Record<string, string> = {
    edge: "纯色背景 · 离线",
    resize2x: "像素放大 · 离线",
    realesrgan: "Real-ESRGAN 2× · 本机",
    isnet: "ISNet · 本机",
    birefnet: "BiRefNet · 本机",
    "birefnet-layers": "BiRefNet + LaMa · 本机",
    banana: "Nano Banana 3 · Gemini 网页",
    codex: "Codex · image_gen",
    separate: "ISNet + LaMa · 本机",
};

// Keep historic provider names for reopening edits made before the unified catalog.
export const toolEngines: Record<ImageTool, string[]> = {
    智能抠图: ["birefnet", "isnet", "edge"],
    动点做图: ["banana", "codex"],
    自动分层: ["birefnet-layers", "separate", "banana"],
    "AI 扩图": [],
};

export function availableEditEngines(tool: ImageTool, installed: readonly string[]) {
    return toolEngines[tool].filter(key => key === "edge" || (key !== "banana" && key !== "codex" && installed.includes(key)));
}

export function expansionFrame(width: number, height: number, ratio = width / height, scale = 1.22): EditFrame {
    const w = Math.max(width, Math.round(Math.max(width, height * ratio) * scale));
    const h = Math.max(height, Math.round(Math.max(height, width / ratio) * scale));
    return { width: w, height: h, left: Math.floor((w - width) / 2), top: Math.floor((h - height) / 2) };
}

export function defaultMark(at: EditPoint, scope: MotionMark["scope"]): MotionMark {
    return { at, scope, to: [...at], angle: 0, radius: 0.12, instruction: "" };
}

function location([x, y]: EditPoint) {
    return `(${Math.round(x * 100)}%, ${Math.round(y * 100)}%)`;
}

export function editPrompt(edit: ImageEdit) {
    if (edit.action === "layers") {
        return `Decompose the layers in this image. Return 2 to ${edit.limit} separate aligned PNG images. First a reconstructed empty background, then each isolated foreground object on true RGBA transparency at its original position. No composite, labels or grid. ${edit.prompt}`.trim();
    }
    const marks = edit.marks.map((mark) => {
        const target =
            mark.scope === "object"
                ? "the object"
                : mark.scope === "area"
                  ? `the region of radius ${Math.round(mark.radius * 100)}%`
                  : "the outlined area " +
                    mark.path
                        ?.filter((_, i, all) => i % Math.ceil(all.length / 8) === 0)
                        .map(location)
                        .join(" ");
        const offset = Math.hypot(mark.at[0] - mark.to[0], mark.at[1] - mark.to[1]);
        const direction = offset > 0.005 ? `, towards ${location(mark.to)}` : "";
        const rotation = mark.angle ? `, rotating ${mark.angle} degrees clockwise` : "";
        return `${target} at ${location(mark.at)}${direction}${rotation}. ${mark.instruction}`;
    });
    return [
        edit.action === "animate" && edit.route?.motionKind === "image" ? [
            "Edit the supplied image into ONE full-size still, the other key pose of a subtle looping animation. Return just this edited image.",
            "Read the subject's materials, forces and support points. Choose one physically plausible, reversible movement that suits this scene.",
            "Render the furthest natural pose of that movement (roughly 2–5% of the image width at the moving tip), not the return to rest.",
            "Keep supports fixed, bend or pivot only what can move. Keep rigid shapes intact. Preserve the background, camera, framing, light, identity, aspect ratio and every unrelated pixel.",
            "Do not draw a storyboard, grid, collage, multiple exposures, arrows, labels or motion blur. No new objects or camera motion.",
            "The original is already the first pose. For any multi-step direction below, depict only the peak of the action.",
        ].join(" ") : edit.action === "animate" ? [
            "Use this exact photograph or artwork as the first frame of one continuous, seamless looping shot.",
            "Infer the subject, materials, support points and forces from the image before choosing a visibly readable, physically plausible motion.",
            "Keep rigid elements anchored. For flexible elements use their real joint or stem with a slight follow-through at the tip.",
            "If nothing can move by itself, use natural changes in the existing light or background atmosphere.",
            "Preserve composition, proportions, texture, identity and lighting. Locked camera. No cuts, zoom, floating cutouts, text or new objects.",
            "Ease back through a full cycle to the original pose and velocity at the end. No freeze or abrupt reset.",
        ].join(" ") : "Edit the marked subject in the reference image. Preserve identity, lighting and all unrelated content.",
        marks.length ? "Only affect the marked regions and their physically linked shadows or reflections. Coordinates are from top left." : "",
        ...marks, edit.prompt,
    ].filter(Boolean).join(" ");
}
