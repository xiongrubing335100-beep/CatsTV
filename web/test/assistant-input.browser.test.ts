import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename } from "node:path";
import { execFileSync } from "node:child_process";
import { chromium, type Browser } from "playwright";

let browser: Browser, server: ReturnType<typeof Bun.serve>;
let scratch: string;
const resources = new Map<string, { bytes: Buffer; kind: string; mimeType: string }>();
const chats: Record<string, any>[] = [], supplements: Record<string, any>[] = [];
const externalConnections: Record<string, any>[] = [];
const undoRequests: Record<string, any>[] = [];
let rejectNextUndo = false;
let onSpecialistUndo: ((path: string, body: unknown) => Promise<Response>) | undefined;
let onGoalChat: ((goal: string) => Response) | undefined;
let running = false, cancelled = false, nextId = 0, failNextAsset = false;
let activePermissionMode: string | undefined;
let statusPayload: Record<string, any> = { available: true };
let statusCalls = 0, historyCalls = 0;
let holdHistory: (() => Promise<void>) | null = null;
let pausedTurnReason: string | undefined;
let failHistoryStatus = 0;
let sessionSummaries: { sessionId: string; title: string; updatedAt: string; turnCount: number }[] = [];
const uploadKeys: string[] = [];
const uploadMetadata: { name: string; width: string | null; height: string | null; durationMs: string | null }[] = [];
const registeredAssets: Record<string, any>[] = [];
const turns: Record<string, any>[] = [];
let png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=", "base64");
let wav: Buffer, longWav: Buffer, video: Buffer, jpeg: Buffer;
const mediaRequests: { path: string; token: string | null }[] = [];
let holdFirstPreview = true, releaseFirstPreview: (() => void) | null = null;
let markFirstPreviewStarted!: () => void;
const firstPreviewStarted = new Promise<void>(resolve => { markFirstPreviewStarted = resolve; });
const selectedSkill = { skillId: "story", versionId: "story-v1", contentHash: "a".repeat(64), skillName: "分镜", version: "1.0", status: 1, isAdded: true };
let installedSkills = [selectedSkill];
const skillInstalls: { sourceType: string; isPrivate: string; fileName: string }[] = [];
beforeAll(async () => {
    scratch = mkdtempSync(tmpdir() + "/assistant-input-");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=24000:duration=0.25", scratch + "/beat.wav"]);
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=24000:duration=12", scratch + "/long-beat.wav"]);
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=red:s=64x48:r=24:d=0.25", "-c:v", "libx264", "-pix_fmt", "yuv420p", scratch + "/motion.mp4"]);
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=blue:s=64x48", "-frames:v", "1", "-threads", "1", scratch + "/portrait.png"]);
    png = readFileSync(scratch + "/portrait.png");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=blue:s=64x48", "-frames:v", "1", "-threads", "1", scratch + "/portrait.jpg"]);
    jpeg = readFileSync(scratch + "/portrait.jpg");
    wav = readFileSync(scratch + "/beat.wav"); video = readFileSync(scratch + "/motion.mp4");
    longWav = readFileSync(scratch + "/long-beat.wav");
    const build = await Bun.build({ entrypoints: [import.meta.dir + "/fixtures/assistant-input-harness.tsx"], target: "browser", define: {
        "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.MODE": '"production"', "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"',
        "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"', "process.env.NODE_ENV": '"production"',
    }, plugins: [{ name: "test-source", setup(builder) {
        builder.onResolve({ filter: /^@\/components\/model-logo$/ }, () => ({ path: "model-logo", namespace: "test-icons" }));
        builder.onLoad({ filter: /.*/, namespace: "test-icons" }, () => ({ contents: "export function ModelLogo() { return null; }", loader: "js" }));
        builder.onResolve({ filter: /^@\// }, args => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
    } }] });
    if (!build.success) throw new Error(build.logs.join("\n"));
    const js = await build.outputs.find(output => output.path.endsWith(".js"))!.text(), css = await build.outputs.find(output => output.path.endsWith(".css"))?.text() || "";
    const images = new Map(build.outputs.filter(file => file.type === "image/png").map(file => ["/" + basename(file.path), file]));
    const ok = (data: unknown) => Response.json({ code: 0, data });
    server = Bun.serve({ port: 0, async fetch(req) {
        const pathname = new URL(req.url).pathname;
        if (pathname === "/harness.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
        if (pathname === "/harness.css") return new Response(css, { headers: { "content-type": "text/css" } });
        const image = images.get(pathname);
        if (image) return new Response(image, { headers: { "content-type": image.type } });
        if (pathname === "/api/agent-clients" && req.method === "POST") {
            externalConnections.push(await req.json());
            return ok({ client: { id: "external-fixture", kind: "codex", label: "Codex", mode: "read-write" }, setup: { kind: "codex", title: "Codex", command: "beeftv connect fixture-only" } });
        }
        if (pathname === "/api/resources" && req.method === "POST") {
            uploadKeys.push(req.headers.get("X-Idempotency-Key") || "");
            const form = await req.formData(), file = form.get("file") as File, kind = String(form.get("kind"));
            uploadMetadata.push({ name: file.name, width: form.get("width") as string | null, height: form.get("height") as string | null, durationMs: form.get("durationMs") as string | null });
            const id = "r" + (++nextId); resources.set(id, { bytes: Buffer.from(await file.arrayBuffer()), kind, mimeType: file.type });
            // The real local resource service can omit dimensions/duration in a ready receipt.
            return ok({ resource: { id, status: "ready", kind, mimeType: file.type, size: file.size } });
        }
        if (pathname.startsWith("/api/resources/") && pathname.endsWith("/file")) {
            mediaRequests.push({ path: new URL(req.url).pathname + new URL(req.url).search, token: req.headers.get("X-Desktop-Token") });
            if (req.headers.get("X-Desktop-Token") !== "synthetic-desktop-preview") return Response.json({ code: 403 }, { status: 403 });
            const file = resources.get(pathname.split("/")[3]) || { bytes: png, mimeType: "image/png" };
            if (holdFirstPreview && file.mimeType === "image/jpeg") { holdFirstPreview = false; await new Promise<void>(resolve => { releaseFirstPreview = resolve; markFirstPreviewStarted(); }); }
            return new Response(file.bytes, { headers: { "content-type": file.mimeType } });
        }
        if (/^\/api\/resources\/[^/]+$/.test(pathname)) {
            const id = pathname.split("/")[3], file = resources.get(id);
            return ok({ resource: { id, status: "ready", provider: "local", kind: file?.kind || "video", playbackStatus: file?.kind === "video" ? "ready" : "none" } });
        }
        if (pathname.startsWith("/api/assets/") && req.method === "PUT") {
            if (failNextAsset) { failNextAsset = false; return Response.json({ code: 500, message: "素材登记失败" }, { status: 500 }); }
            const body = await req.json();
            registeredAssets.push(body.asset);
            return ok({ asset: { id: body.asset.id } });
        }
        if (pathname === "/api/assets" && req.method === "GET") {
            const assets = registeredAssets;
            return ok({ assets, page: 1, pageSize: 100, total: assets.length, hasMore: false });
        }
        if (pathname.endsWith("/skills/install")) {
            const form = await req.formData();
            skillInstalls.push({ sourceType: String(form.get("sourceType")), isPrivate: String(form.get("isPrivate")), fileName: (form.get("file") as File).name });
            const skill = { ...selectedSkill, skillId: "coffee", skillName: "咖啡审片", versionId: "coffee-v2", version: "2.0", contentHash: "b".repeat(64) };
            installedSkills = [skill];
            return ok({ skill });
        }
        if (pathname.endsWith("/skills/added")) return ok({ skills: installedSkills });
        if (pathname.endsWith("/assistant/ui-session")) return ok({ token: "synthetic-only", expiresAt: new Date(Date.now() + 1800000).toISOString() });
        if (pathname.endsWith("/assistant/status")) { statusCalls += 1; return ok(statusPayload); }
        if (pathname.endsWith("/assistant/sessions") && req.method === "GET") return ok({ currentSessionId: "s1", sessions: sessionSummaries });
        if (pathname.includes("/assistant/sessions/") && req.method === "DELETE") {
            const deletedId = decodeURIComponent(pathname.split("/").pop() || "");
            sessionSummaries = sessionSummaries.filter(item => item.sessionId !== deletedId);
            return ok({ deleted: true, sessionId: deletedId, currentSessionId: "s1" });
        }
        if (pathname.endsWith("/assistant/history")) {
            historyCalls += 1;
            if (holdHistory) await holdHistory();
            if (failHistoryStatus > 0) {
                return Response.json({ code: failHistoryStatus, reason: "host_unreachable", msg: "host unreachable" }, { status: failHistoryStatus });
            }
            return ok({ sessionId: "s1", turns, ...(pausedTurnReason ? { pausedTurnReason } : {}), active: running && !cancelled ? { turnId: "busy", userText: "继续创作", permissionMode: activePermissionMode, selectedNodeIds: [], attachments: [], skills: [], supplements: [], status: "running", createdAt: "2026-10-08" } : null });
        }
        if (pathname.endsWith("/assistant/steer")) { supplements.push(await req.json()); return ok({ accepted: true }); }
        if (pathname.endsWith("/assistant/cancel")) { cancelled = true; running = false; return ok({ accepted: true }); }
        if (pathname.includes("/specialists/") && pathname.endsWith("/undo") && onSpecialistUndo) {
            return onSpecialistUndo(pathname, await req.json());
        }
        if (pathname.includes("/assistant/turns/") && pathname.endsWith("/undo")) {
            undoRequests.push(await req.json());
            if (rejectNextUndo) { rejectNextUndo = false; return Response.json({ code: 409, reason: "canvas_changed_since_turn" }, { status: 409 }); }
            return ok({ revision: 3 });
        }
        if (pathname.endsWith("/assistant/chat")) {
            const body = await req.json(); chats.push(body);
            if (onGoalChat && body.agentMode === "super") return onGoalChat(body.message);
            const mainChange = { revisionBefore: 1, revisionAfter: 2, createdNodeIds: ["main-new"], updatedNodeIds: [], deletedNodeIds: ["gone"], createdEdgeIds: [], deletedEdgeIds: ["old-edge"] };
            const change = body.message === "改两个画布" ? { ...mainChange, canvasChanges: [
                { ...mainChange, canvasId: "input-canvas", operationIds: ["op1"] },
                { revisionBefore: 4, revisionAfter: 5, createdNodeIds: ["other-new"], updatedNodeIds: [], createdEdgeIds: [], timelineUpdated: true, canvasId: "other-canvas", operationIds: ["op2"] },
            ] } : null;
            const turn = { turnId: "t" + chats.length, userText: body.message, permissionMode: body.permissionMode, selectedNodeIds: [], reply: "已读取提供的参考素材。", attachments: body.attachments, skills: body.skills,
                toolCalls: [], proposals: [], change, error: null, cancelled: false, createdAt: "2026-10-08" };
            turns.push(turn);
            return new Response(JSON.stringify({ type: "turn_end", ...turn }) + "\n", { headers: { "content-type": "application/x-ndjson" } });
        }
        if (pathname.startsWith("/api/")) return ok({});
        return new Response('<html><meta name="viewport" content="width=device-width"><style>:root{--background:#fff;--foreground:#222;--muted:#f4f4f4;--muted-foreground:#666;--border:#ddd;--card:#fff;--fs-body:14px;--shadow-lg:0 0 24px #5556}*{box-sizing:border-box}body{margin:0}</style><link rel="stylesheet" href="/harness.css"><div id="root"></div><script type="module" src="/harness.js"></script></html>', { headers: { "content-type": "text/html" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((item): item is string => Boolean(item && existsSync(item)));
    browser = await chromium.launch({ executablePath, headless: true });
}, 60000);
afterAll(async () => { await browser?.close(); server?.stop(true); if (scratch) rmSync(scratch, { recursive: true, force: true }); });
beforeEach(() => {
    registeredAssets.length = 0;
    statusPayload = { available: true };
    statusCalls = 0;
    historyCalls = 0;
    holdHistory = null;
    pausedTurnReason = undefined;
    failHistoryStatus = 0;
    sessionSummaries = [];
});

test("canvas bottom accepts text before opening the conversation and sends it as a Super Agent goal", async () => {
    const page = await browser.newPage();
    const chatCount = chats.length;
    const turnCount = turns.length;
    try {
        await page.goto(new URL("?inline", server.url.toString().replace("localhost", "127.0.0.1")).toString());
        const inline = page.getByRole("textbox", { name: "输入创作目标", exact: true });
        await page.getByLabel("输入创作目标", { exact: true }).click({ timeout: 4500 });
        expect(await inline.evaluate(element => document.activeElement === element)).toBe(true);
        await inline.fill("整理角色参考 @画布人像");
        await page.locator("[data-canvas-resource-mention-menu]").getByText("画布人像", { exact: true }).click();
        await inline.press("Shift+Enter");
        await inline.press("End");
        await page.keyboard.insertText("保留角色造型");
        expect(await page.getByRole("complementary", { name: "BeefTV Agent" }).count()).toBe(0);
        expect(chats).toHaveLength(0);
        await inline.press("Escape");
        await page.keyboard.press("/");
        expect(await inline.evaluate(element => document.activeElement === element)).toBe(true);
        const posted = page.waitForResponse(response => response.url().endsWith("/assistant/chat"), { timeout: 6000 });
        await inline.press("Enter");
        await posted;
        expect(chats).toHaveLength(1);
        expect(chats[0]).toMatchObject({ agentMode: "super", selectedNodeIds: ["n1"] });
        expect(chats[0].message).toContain("@[node:n1]");
        expect(chats[0].message).toContain("\n保留角色造型");
        await page.getByRole("complementary", { name: "BeefTV Agent" }).getByText("已读取提供的参考素材。").waitFor();
    } finally {
        chats.splice(chatCount);
        turns.splice(turnCount);
        await page.close();
    }
}, 15000);

test("node handoff sends a typed goal for exactly that card without submitting the canvas draft", async () => {
    for (const { label, kind, nodeId, action } of [
        { label: "图片", kind: "image", nodeId: "n1", action: "图片提示词" },
        { label: "视频", kind: "video", nodeId: "n2", action: "视频提示词" },
        { label: "文字", kind: "text", nodeId: "n3", action: "写进这张文字卡" },
        { label: "音频", kind: "audio", nodeId: "n4", action: "配音、音乐或音效" },
    ]) {
        const page = await browser.newPage();
        const chatCount = chats.length;
        const turnCount = turns.length;
        try {
            await page.goto(new URL("?inline&handoff", server.url.toString().replace("localhost", "127.0.0.1")).toString());
            await page.getByRole("textbox", { name: "输入创作目标", exact: true }).fill("单独保留的草稿");
            const posted = page.waitForResponse(response => response.url().endsWith("/assistant/chat"), { timeout: 6000 });
            await page.getByRole("group", { name: label }).getByRole("button", { name: "交给 Agent" }).click();
            await posted;
            expect(chats.slice(chatCount)).toEqual([expect.objectContaining({ agentMode: "super", nodeHandoff: kind, selectedNodeIds: [nodeId],
                message: expect.stringContaining(action) })]);
            expect(chats.at(-1)?.message).not.toContain("单独保留的草稿");
            const main = page.getByRole("complementary", { name: "BeefTV Agent" });
            await main.getByText("已读取提供的参考素材。").waitFor();
            await main.getByRole("button", { name: "关闭 Agent" }).click();
            expect(await page.getByRole("textbox", { name: "输入创作目标", exact: true }).innerText()).toBe("单独保留的草稿");
        } finally {
            chats.splice(chatCount);
            turns.splice(turnCount);
            await page.close();
        }
    }
}, 20000);

test("answering a clarification keeps the original node bound in the main conversation", async () => {
    const page = await browser.newPage();
    const chatCount = chats.length;
    const turnCount = turns.length;
    onGoalChat = message => {
        const turn = { type: "turn_end", turnId: `handoff-${chats.length}`, userText: message, agentMode: "super", nodeHandoff: "text",
            selectedNodeIds: ["n3"], toolCalls: [], proposals: [], error: null, cancelled: false, createdAt: "2026-10-08",
            reply: message === "写港口迎客语" ? "雾灯亮着。" : "很长的内部说明。<user_action>这张卡想写给谁？</user_action>" };
        turns.push(turn);
        return new Response(JSON.stringify(turn) + "\n", { headers: { "content-type": "application/x-ndjson" } });
    };
    try {
        await page.goto(new URL("?inline&handoff", server.url.toString().replace("localhost", "127.0.0.1")).toString());
        await page.getByRole("group", { name: "文字" }).getByRole("button", { name: "交给 Agent" }).click();
        const main = page.getByRole("complementary", { name: "BeefTV Agent" });
        await main.getByText("继续处理「文字」").waitFor();
        await main.getByText("这张卡想写给谁？").waitFor();
        expect(await main.getByText("很长的内部说明。", { exact: false }).count()).toBe(0);
        await main.getByRole("textbox").fill("写港口迎客语");
        await main.getByRole("textbox").press("Enter");
        await main.getByText("雾灯亮着。", { exact: true }).waitFor();
        expect(chats.at(-1)).toMatchObject({ message: "写港口迎客语", selectedNodeIds: ["n3"], nodeHandoff: "text" });
        expect(await main.getByText("继续处理「文字」").count()).toBe(0);
    } finally {
        onGoalChat = undefined;
        chats.splice(chatCount);
        turns.splice(turnCount);
        await page.close();
    }
}, 15000);

test("canvas composer scopes a point mark and an uploaded attachment to the same goal", async () => {
    const page = await browser.newPage();
    const chatCount = chats.length;
    const turnCount = turns.length;
    try {
        await page.goto(new URL("?inline", server.url.toString().replace("localhost", "127.0.0.1")).toString());
        await page.getByRole("button", { name: "圈画给 Agent" }).click();
        await page.mouse.click(180, 150);
        const note = page.getByRole("textbox", { name: "描述标记处" });
        await note.fill("请调暖这个位置");
        await page.getByRole("button", { name: "完成标记" }).click();
        await page.getByRole("button", { name: "移除画布标记" }).waitFor();
        const picker = page.waitForEvent("filechooser");
        await page.getByRole("button", { name: "添加画布对话附件" }).click();
        await (await picker).setFiles(scratch + "/portrait.png");
        await page.getByRole("button", { name: "移除 portrait.png" }).waitFor();
        expect(chats).toHaveLength(chatCount);
        const posted = page.waitForResponse(response => response.url().endsWith("/assistant/chat"));
        await page.getByRole("button", { name: "发送创作目标" }).click();
        await posted;
        expect(chats.at(-1)).toMatchObject({ agentMode: "super", selectedNodeIds: ["n1"], attachments: [{ name: "portrait.png", kind: "image" }] });
        expect(chats.at(-1)?.message).toContain("请调暖这个位置");
        expect(chats.at(-1)?.message).toContain("@[node:n1]");
        await page.getByText("已附画布标记", { exact: true }).waitFor();
        expect(await page.getByText(/画布坐标/).count()).toBe(0);
    } finally {
        chats.splice(chatCount);
        turns.splice(turnCount);
        await page.close();
    }
}, 15000);

test("Tab accepts a selected canvas reference from the empty composer and keeps the caret after it", async () => {
    const page = await browser.newPage();
    try {
        await page.goto(new URL("?inline", server.url.toString().replace("localhost", "127.0.0.1")).toString());
        await page.locator("[data-node-id='n1']").click();
        await page.keyboard.press("/");
        const composer = page.getByRole("textbox", { name: "输入创作目标" });
        await page.getByText("基于 @画布人像", { exact: true }).waitFor();
        await page.keyboard.press("Tab");
        await page.keyboard.insertText("保持原来的姿态");
        expect(await composer.textContent()).toBe("基于 @画布人像 保持原来的姿态");
        await composer.locator("[data-mention-reference-id='node:n1']").waitFor();
    } finally { await page.close(); }
}, 15000);

test("composer expands to show selected references and remembers only retained nodes in the submitted draft", async () => {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const chatCount = chats.length;
    const turnCount = turns.length;
    try {
        await page.goto(new URL("?inline", server.url.toString().replace("localhost", "127.0.0.1")).toString());
        const editor = page.getByRole("textbox", { name: "输入创作目标" });
        await editor.waitFor();
        const form = page.locator(".canvas-assistant-launcher");
        const width = (await form.boundingBox())!.width;
        await page.keyboard.press("/");
        await page.waitForFunction(initial => document.querySelector(".canvas-assistant-launcher")!.getBoundingClientRect().width > initial + 40, width, { timeout: 3000 });
        await page.locator("[data-node-id='n1']").click();
        await page.getByRole("button", { name: "在画布上定位 画布人像" }).waitFor({ timeout: 3000 });
        await page.locator("[data-node-id='n2']").click({ modifiers: ["Shift"] });
        const count = page.getByRole("button", { name: "已引用 2 个节点" });
        expect(await count.getAttribute("aria-expanded")).toBe("false");
        expect(await count.textContent()).toBe("");
        expect(await count.locator("svg").count()).toBe(1);
        await count.hover();
        const portrait = page.getByRole("button", { name: "在画布上定位 画布人像", exact: true });
        const video = page.getByRole("button", { name: "在画布上定位 雨夜片段", exact: true });
        await video.waitFor({ timeout: 3000 });
        const first = (await portrait.boundingBox())!;
        const second = (await video.boundingBox())!;
        expect(second.x).toBeLessThan(first.x + first.width);
        expect(await count.textContent()).toBe("2");
        expect(await video.locator(".canvas-launcher-reference-tile").evaluate(element => getComputedStyle(element).boxShadow)).toBe("none");
        const cards = page.locator(".canvas-launcher-reference-card");
        expect(await page.locator(".canvas-launcher-reference-card[data-active]").count()).toBe(0);
        const videoGlyph = video.locator(".canvas-launcher-reference-glyph");
        const restingGlyph = (await videoGlyph.boundingBox())!;
        const anchor = (await count.boundingBox())!;
        const videoCenter = second.x + second.width / 2;
        await page.mouse.move(videoCenter, anchor.y + anchor.height / 2);
        await page.mouse.move(videoCenter, second.y + second.height / 2, { steps: 12 });
        expect(await count.getAttribute("aria-expanded")).toBe("true");
        await page.waitForFunction(initialY => {
            const preview = document.querySelector("[data-node-id='n2'][data-canvas-assistant-reference-preview]");
            const glyph = document.querySelector("[data-reference-node-id='n2'] .canvas-launcher-reference-glyph");
            return preview && glyph && glyph.getBoundingClientRect().y < initialY - 4;
        }, restingGlyph.y, { timeout: 3000 });
        const activeCard = cards.filter({ has: video });
        expect(await activeCard.locator(".canvas-launcher-reference-name").textContent()).toBe("雨夜片段");
        expect(await activeCard.evaluate(element => getComputedStyle(element).zIndex)).toBe("1");
        const videoRemove = page.getByRole("button", { name: "移除引用 雨夜片段" });
        expect(await videoRemove.evaluate(element => getComputedStyle(element).pointerEvents)).toBe("auto");
        expect(await page.getByRole("button", { name: "移除引用 画布人像" }).evaluate(element => getComputedStyle(element).pointerEvents)).toBe("none");
        await page.mouse.move(15, 60);
        await video.waitFor({ state: "hidden", timeout: 3000 });
        expect(await count.locator("svg").count()).toBe(1);
        expect(await page.locator("[data-canvas-assistant-reference-preview]").count()).toBe(0);
        await count.click();
        await video.click();
        expect(await page.evaluate(() => (window as any).assistantInputFixture.locatedNodes().at(-1))).toEqual(["n2"]);
        await page.getByRole("button", { name: "移除引用 雨夜片段" }).click();
        await page.locator("[data-canvas-viewport]").click({ position: { x: 30, y: 55 } });
        await page.getByRole("button", { name: "在画布上定位 画布人像" }).waitFor({ timeout: 3000 });
        await editor.fill("用保留的人像作参考");
        const posted = page.waitForResponse(response => response.url().endsWith("/assistant/chat"), { timeout: 6000 });
        await editor.press("Enter");
        await posted;
        expect(chats.at(-1)).toMatchObject({ message: "用保留的人像作参考", selectedNodeIds: ["n1"] });
    } finally {
        chats.splice(chatCount);
        turns.splice(turnCount);
        await page.close();
    }
}, 15000);

test("the second Slash opens skill search from the composer and the chosen skill is sent", async () => {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const chatCount = chats.length;
    const turnCount = turns.length;
    const previousSkills = installedSkills;
    const longNameSkill = { ...selectedSkill, skillName: "AI短剧参考图提示词编写" };
    installedSkills = [longNameSkill];
    try {
        await page.goto(new URL("?inline&workbench", server.url.toString().replace("localhost", "127.0.0.1")).toString());
        await page.addStyleTag({ path: import.meta.dir + "/../src/styles/globals/foundation/component-tokens-and-base.css" });
        await page.addStyleTag({ path: import.meta.dir + "/../src/styles/globals/canvas/canvas-node-composer-and-mentions.css" });
        const editor = page.getByRole("textbox", { name: "输入创作目标" });
        await editor.waitFor();
        await page.locator("[data-node-id='n1']").click();
        await page.locator("[data-node-id='n2']").click({ modifiers: ["Shift"] });
        await page.keyboard.press("/");
        await page.keyboard.press("/");
        const search = page.getByRole("searchbox", { name: "搜索已安装技能" });
        await search.waitFor({ timeout: 3000 });
        const menu = page.getByRole("dialog", { name: "选择已安装技能" });
        const skill = menu.getByRole("button", { name: longNameSkill.skillName, exact: true });
        await skill.waitFor({ timeout: 3000 });
        expect(await menu.evaluate(panel => [panel, panel.closest("form")!].map(element => getComputedStyle(element).boxShadow)))
            .toEqual(["none", "none"]);
        const bounds = await menu.evaluate(panel => {
            const form = panel.closest("form")!.getBoundingClientRect();
            const popup = panel.getBoundingClientRect();
            return { left: popup.left - form.left, right: form.right - popup.right, gap: form.top - popup.bottom };
        });
        expect(bounds.left).toBeGreaterThanOrEqual(0);
        expect(bounds.right).toBeGreaterThanOrEqual(0);
        expect(bounds.gap).toBeGreaterThan(0);
        await search.fill("参考图");
        await skill.click();
        const chip = editor.locator(".canvas-resource-inline-mention.is-skill");
        await chip.waitFor();
        const send = page.getByRole("button", { name: "发送创作目标" });
        const shortInput = (await editor.boundingBox())!;
        const chipRect = (await chip.boundingBox())!;
        const inlineSend = (await send.boundingBox())!;
        expect(shortInput.y + shortInput.height - chipRect.y - chipRect.height).toBeGreaterThanOrEqual(2);
        expect(chipRect.y - shortInput.y).toBeGreaterThanOrEqual(2);
        expect(await editor.evaluate(element => element.scrollHeight - element.clientHeight)).toBe(0);
        expect(inlineSend.x).toBeGreaterThan(shortInput.x + shortInput.width);

        await page.keyboard.insertText("做三镜分镜，画面从雾里的码头开始，镜头沿岸慢慢掠过。远处一盏航标灯在夜色里忽明忽暗，请让最后一镜停在天快亮的时候。");
        const longInput = (await editor.boundingBox())!;
        expect(longInput.width).toBeGreaterThan(shortInput.width + 100);
        expect((await send.boundingBox())!.y - longInput.y - longInput.height).toBeGreaterThanOrEqual(4);
        await page.setViewportSize({ width: 390, height: 700 });
        const narrowInput = (await editor.boundingBox())!;
        expect((await send.boundingBox())!.y).toBeGreaterThanOrEqual(narrowInput.y + narrowInput.height);
        expect(await editor.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
        const posted = page.waitForResponse(response => response.url().endsWith("/assistant/chat"), { timeout: 6000 });
        await editor.press("Enter");
        await posted;
        expect(chats.at(-1)).toMatchObject({ selectedNodeIds: ["n1", "n2"], skills: [{ skillId: "story", versionId: "story-v1" }] });
        expect(chats.at(-1)?.message).toContain("做三镜分镜");
    } finally {
        installedSkills = previousSkills;
        chats.splice(chatCount);
        turns.splice(turnCount);
        await page.close();
    }
}, 15000);

test("holding Space transcribes to the draft, tapping or starting a space drag stays on the canvas", async () => {
    const page = await browser.newPage();
    try {
        await page.addInitScript(() => {
            let starts = 0;
            class BrowserSpeechStub {
                onstart?: () => void;
                onresult?: (event: { results: unknown[] }) => void;
                onend?: () => void;
                start() {
                    document.documentElement.dataset.speechStarts = String(++starts);
                    this.onstart?.();
                }
                stop() {
                    const first = { isFinal: true, 0: { transcript: "港口" } };
                    const second = { isFinal: true, 0: { transcript: "亮起来" } };
                    this.onresult?.({ results: [first] });
                    this.onresult?.({ results: [first, second] });
                    this.onend?.();
                }
                abort() { this.onend?.(); }
            }
            Object.defineProperty(window, "SpeechRecognition", { value: BrowserSpeechStub });
        });
        await page.goto(new URL("?inline", server.url.toString().replace("localhost", "127.0.0.1")).toString());
        const composer = page.getByRole("textbox", { name: "输入创作目标" });
        await composer.waitFor();
        await page.keyboard.press("Space");
        await page.keyboard.down("Space");
        await page.mouse.click(180, 150);
        await page.keyboard.up("Space");
        expect(await page.locator("html").getAttribute("data-speech-starts")).toBeNull();
        await page.keyboard.down("Space");
        await page.getByText("正在听写", { exact: true }).waitFor();
        await page.keyboard.up("Space");
        await page.waitForFunction(() => document.querySelector(".canvas-assistant-launcher-input")?.textContent === "港口 亮起来");
        expect(await page.locator("html").getAttribute("data-speech-starts")).toBe("1");
        expect(await page.getByRole("complementary", { name: "BeefTV Agent" }).count()).toBe(0);
    } finally { await page.close(); }
}, 15000);

test("real Sidebar handles file, paste, drop, attachment-only, purpose/range, draft restore and busy supplement", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } }); await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));
    const sessionMenu = page.getByRole("button", { name: "历史对话", exact: true });
    await sessionMenu.click();
    await page.getByRole("radio", { name: "普通对话", exact: true }).click();
    await sessionMenu.click();
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('button[aria-label="添加参考素材"]')?.disabled);
    await page.locator('input[type="file"]').setInputFiles({ name: "portrait.jpg", mimeType: "image/jpeg", buffer: jpeg });
    await page.getByRole("combobox", { name: "portrait.jpg 的用途" }).waitFor();
    await page.getByText("正在读取预览…", { exact: true }).waitFor({ timeout: 3000 }).catch(async error => { throw new Error(error.message + " BODY " + await page.locator("body").innerText() + " MEDIA " + JSON.stringify(mediaRequests)); });
    await firstPreviewStarted;
    expect(releaseFirstPreview).not.toBeNull(); releaseFirstPreview!();
    await page.waitForFunction(() => { const image = document.querySelector<HTMLImageElement>('img[alt="portrait.jpg"]'); return image?.src.startsWith("blob:") && image.complete && image.naturalWidth === 64; });
    expect(mediaRequests.some(item => item.token === "synthetic-desktop-preview" && item.path.includes("proxy=1"))).toBe(true);
    await page.getByRole("combobox", { name: "portrait.jpg 的用途" }).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText("首帧", { exact: true }).waitFor();
    const imagePurposes = await (await page.waitForFunction(() => { const labels = [...document.querySelectorAll(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content")].map(item => item.textContent); return labels.length === 6 ? labels : null; })).jsonValue();
    expect(imagePurposes).toContain("首帧"); expect(imagePurposes).toContain("人物参考");
    expect(imagePurposes).not.toContain("声音参考"); expect(imagePurposes).not.toContain("节奏参考");
    await page.getByRole("combobox", { name: "portrait.jpg 的用途" }).press("Escape");
    await page.getByRole("button", { name: "选择技能", exact: true }).click(); await page.getByRole("button", { name: "分镜 · 1.0", exact: true }).click();
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await page.getByText("已读取提供的参考素材。", { exact: true }).waitFor();
    expect(chats[0]?.message).toBe(""); expect(chats[0]?.attachments[0]?.assetId).toBeDefined();
    expect(chats[0]?.references).toEqual([{ kind: "asset", id: chats[0]?.attachments[0]?.assetId }]);
    expect(chats[0]?.skills).toEqual([{ skillId: "story", versionId: "story-v1", contentHash: "a".repeat(64) }]);
    await page.evaluate(bytes => { const transfer = new DataTransfer(); transfer.items.add(new File([new Uint8Array(bytes)], "paste.png", { type: "image/png" })); document.querySelector('.canvas-assistant-composer')!.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: transfer })); }, [...png]);
    await page.getByRole("combobox", { name: "paste.png 的用途" }).waitFor();
    await page.evaluate(bytes => { const transfer = new DataTransfer(); transfer.items.add(new File([new Uint8Array(bytes)], "motion.mp4", { type: "video/mp4" })); document.querySelector('.canvas-assistant-composer')!.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: transfer })); }, [...video]);
    await page.getByRole("combobox", { name: "motion.mp4 的用途" }).waitFor();
    await page.waitForFunction(() => { const video = document.querySelector<HTMLVideoElement>('video[aria-label="motion.mp4"]'); return video?.src.startsWith("blob:") && video.readyState >= 1 && video.videoWidth === 64; });
    expect(mediaRequests.some(item => item.path.includes("variant=playback") && item.token === "synthetic-desktop-preview")).toBe(true);
    await page.getByRole("combobox", { name: "motion.mp4 的用途" }).click(); await page.locator('.ant-select-item-option-content').getByText("运镜参考", { exact: true }).click();
    await page.getByRole("spinbutton", { name: "motion.mp4 起始秒" }).fill("0"); await page.getByRole("spinbutton", { name: "motion.mp4 结束秒" }).fill("0.2");
    await page.getByRole("spinbutton", { name: "motion.mp4 结束秒" }).press("Tab");
    await page.waitForFunction(async () => (await (window as any).assistantInputFixture.draft())?.attachments.some((item: any) => item.name === "motion.mp4" && item.end === 0.2));
    await page.reload(); await page.getByRole("combobox", { name: "motion.mp4 的用途" }).waitFor();
    expect(await page.getByRole("spinbutton", { name: "motion.mp4 结束秒" }).inputValue()).toBe("0.2");
    await page.getByRole("button", { name: "画布素材", exact: true }).click(); await page.getByRole("button", { name: "画布人像", exact: true }).click();
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('.canvas-assistant-log .canvas-assistant-reply').length === 2);
    expect(chats[1]?.attachments.some((item: any) => item.name === "motion.mp4" && item.purpose === "motion" && item.end === 0.2)).toBe(true);
    expect(chats[1]?.attachments.some((item: any) => item.nodeId === "n1" && item.resourceId === "existing")).toBe(true);
    running = true; await page.reload(); await page.getByRole("button", { name: "停止", exact: true }).waitFor();
    await page.locator('input[type="file"]').setInputFiles({ name: "beat.wav", mimeType: "audio/wav", buffer: wav });
    await page.getByRole("combobox", { name: "beat.wav 的用途" }).waitFor();
    await page.waitForFunction(() => { const audio = document.querySelector<HTMLAudioElement>('audio[aria-label="beat.wav"]'); return audio?.src.startsWith("blob:") && audio.readyState >= 1; });
    expect(mediaRequests.every(item => item.token === "synthetic-desktop-preview")).toBe(true);
    await page.getByRole("combobox", { name: "beat.wav 的用途" }).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText("声音参考", { exact: true }).waitFor();
    const audioPurposes = await (await page.waitForFunction(() => { const labels = [...document.querySelectorAll(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content")].map(item => item.textContent); return labels.length === 3 ? labels : null; })).jsonValue();
    expect(audioPurposes).toEqual(["仅分析", "节奏参考", "声音参考"]);
    expect(audioPurposes).not.toContain("首帧"); expect(audioPurposes).not.toContain("人物参考");
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText("声音参考", { exact: true }).click();
    await page.getByRole("button", { name: /^补\s*充$/ }).click({ timeout: 8000 }).catch(async error => { throw new Error(error.message + " UI " + await page.locator('body').innerText()); }); await page.getByText("助手已收到补充要求。", { exact: true }).waitFor({ timeout: 8000 });
    expect(supplements).toHaveLength(1); expect(supplements[0]?.message).toBe(""); expect(supplements[0]?.attachments[0]?.kind).toBe("audio"); expect(supplements[0]?.attachments[0]?.purpose).toBe("sound");
    expect(chats).toHaveLength(2);
    running = false;
    turns.push({ turnId: "busy", userText: "继续创作", selectedNodeIds: [], reply: "补充的音频已加入本次创作。", attachments: [], skills: [], supplements: [], supplementInputs: supplements.map(item => ({ message: item.message, attachments: item.attachments, skills: item.skills })), toolCalls: [], proposals: [], change: null, error: null, cancelled: false, createdAt: "2026-10-08" });
    await page.getByText("补充的音频已加入本次创作。", { exact: true }).waitFor({ timeout: 8000 });
    expect(await page.getByRole("button", { name: "停止", exact: true }).count()).toBe(0);
    expect(chats).toHaveLength(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: "/tmp/beeftv-assistant-input-ui.png" }); await page.close();
    // 这条用例串了文件、粘贴、拖放和草稿恢复；机器繁忙时 30 秒会不够，超时会被 bun 杀掉
    // 共享浏览器，连累同文件其余用例，所以和其他重用例一样给 60 秒。
}, 60000);

test("asset registration failure remains unsent; explicit upload retry keeps its idempotency key and invalid range blocks send", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('button[aria-label="添加参考素材"]')?.disabled);
    const before = chats.length, firstKey = uploadKeys.length;
    failNextAsset = true;
    await page.locator('input[type="file"]').setInputFiles({ name: "retry.png", mimeType: "image/png", buffer: png });
    await page.getByRole("button", { name: "重试上传", exact: true }).waitFor();
    expect(await page.evaluate(() => (window as any).assistantInputFixture.assets())).toEqual([]);
    expect(await page.evaluate(() => (window as any).assistantInputFixture.libraryInvalidated())).toBe(false);
    expect(await page.getByRole("button", { name: "发送", exact: true }).isDisabled()).toBe(true);
    expect(chats).toHaveLength(before);
    await page.getByRole("button", { name: "重试上传", exact: true }).click();
    await page.getByRole("combobox", { name: "retry.png 的用途" }).waitFor();
    expect(uploadKeys[firstKey]).not.toBe(""); expect(uploadKeys[firstKey + 1]).toBe(uploadKeys[firstKey]);
    await page.locator('input[type="file"]').setInputFiles({ name: "range.wav", mimeType: "audio/wav", buffer: wav });
    await page.getByRole("spinbutton", { name: "range.wav 结束秒" }).fill("3");
    await page.getByText("结束时间超过素材时长", { exact: true }).waitFor();
    expect(await page.getByRole("button", { name: "发送", exact: true }).isDisabled()).toBe(true);
    expect(chats).toHaveLength(before);
    await page.waitForFunction(async () => (await (window as any).assistantInputFixture.draft())?.attachments.some((item: any) => item.name === "range.wav" && item.end === 3));
    await page.evaluate(() => new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open("beeftv-assistant-input");
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
            const database = opening.result, transaction = database.transaction("drafts", "readwrite"), store = transaction.objectStore("drafts");
            const read = store.get("guest:input-canvas");
            read.onsuccess = () => { const draft = read.result; draft.attachments.find((item: { kind: string }) => item.kind === "audio").purpose = "first-frame"; store.put(draft, "guest:input-canvas"); };
            transaction.oncomplete = () => { database.close(); resolve(); };
            transaction.onerror = () => reject(transaction.error);
        };
    }));
    await page.reload();
    const legacy = page.locator('.canvas-assistant-attachment').filter({ hasText: "range.wav" });
    await legacy.locator('.ant-select').getByText("首帧", { exact: true }).waitFor({ timeout: 4000 }).catch(async error => { throw new Error(error.message + " UI " + await page.locator("body").innerText()); });
    expect(await legacy.locator('.ant-select').innerText()).toBe("首帧");
    await page.getByRole("combobox", { name: "range.wav 的用途" }).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText("声音参考", { exact: true }).waitFor();
    expect(await (await page.waitForFunction(() => { const labels = [...document.querySelectorAll(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content")].map(item => item.textContent); return labels.length === 3 ? labels : null; })).jsonValue()).toEqual(["仅分析", "节奏参考", "声音参考"]);
    await page.getByRole("combobox", { name: "range.wav 的用途" }).press("Escape");
    await page.waitForFunction(async () => (await (window as any).assistantInputFixture.draft())?.attachments.some((item: any) => item.name === "range.wav" && item.purpose === "first-frame"));
    expect(await legacy.locator('.ant-select').innerText()).toBe("首帧");
    await page.close();
}, 15000);

test("native-local Sidebar publishes accepted uploads for immediate @ reuse, and removal preserves ownership", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('button[aria-label="添加参考素材"]')?.disabled);
    expect(await page.evaluate(() => (window as any).assistantInputFixture.nativeLocal())).toBe(true);
    await page.locator('input[type="file"]').setInputFiles({ name: "reuse.jpg", mimeType: "image/jpeg", buffer: jpeg });
    await page.getByRole("combobox", { name: "reuse.jpg 的用途" }).waitFor();
    const registered = await page.evaluate(() => (window as any).assistantInputFixture.assets());
    expect(registered).toHaveLength(1);
    expect(registered[0]).toMatchObject({ title: "reuse.jpg", kind: "image" });
    expect(registered[0].data).toMatchObject({ width: 64, height: 48 });
    expect(registeredAssets.find(asset => asset.id === registered[0].id)?.data).toEqual(registered[0].data);
    expect(uploadMetadata.find(upload => upload.name === "reuse.jpg")).toMatchObject({ width: "64", height: "48" });
    expect(await page.evaluate(() => (window as any).assistantInputFixture.libraryInvalidated())).toBe(true);
    await page.getByRole("button", { name: "移除 reuse.jpg", exact: true }).click();
    expect(await page.evaluate(() => (window as any).assistantInputFixture.assets())).toEqual(registered);
    await page.getByRole("textbox", { name: "给助手的消息" }).fill("@reuse");
    await page.locator('.canvas-resource-mention-item').getByText("reuse.jpg", { exact: true }).click();
    const before = chats.length;
    const sent = page.waitForResponse(response => response.url().endsWith("/assistant/chat"));
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await sent;
    await page.getByText("已读取提供的参考素材。", { exact: true }).last().waitFor();
    expect(chats).toHaveLength(before + 1);
    expect(chats[before]?.message).toContain(`@[asset:${registered[0].id}]`);
    expect(chats[before]?.references).toEqual([{ kind: "asset", id: registered[0].id }]);
    expect(chats[before]?.attachments).toBeUndefined();

    await page.close();
}, 15000);

test("missing resource duration is recovered from a real twelve-second WAV for registration, draft and range validation", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('button[aria-label="添加参考素材"]')?.disabled);
    await page.locator('input[type="file"]').setInputFiles({ name: "twelve-seconds.wav", mimeType: "audio/wav", buffer: longWav });
    await page.getByRole("combobox", { name: "twelve-seconds.wav 的用途" }).waitFor();
    await page.waitForFunction(async () => (await (window as any).assistantInputFixture.draft())?.attachments.some((item: any) => item.name === "twelve-seconds.wav" && item.durationMs === 12000));
    expect(uploadMetadata.find(upload => upload.name === "twelve-seconds.wav")?.durationMs).toBe("12000");
    const draft = await page.evaluate(() => (window as any).assistantInputFixture.draft());
    expect(draft.attachments[0].durationMs).toBe(12000);
    expect(registeredAssets.find(asset => asset.title === "twelve-seconds.wav")?.data.durationMs).toBe(12000);
    expect((await page.evaluate(() => (window as any).assistantInputFixture.assets()))[0].data.durationMs).toBe(12000);
    const before = chats.length;
    await page.getByRole("spinbutton", { name: "twelve-seconds.wav 结束秒" }).fill("12.1");
    await page.getByText("结束时间超过素材时长", { exact: true }).waitFor();
    expect(await page.getByRole("button", { name: "发送", exact: true }).isDisabled()).toBe(true);
    expect(chats).toHaveLength(before);
    await page.close();
}, 15000);

test("permission choices persist; trusted active mode locks the turn and supplements cannot elevate it", async () => {
    running = false; cancelled = false;
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));
    const selector = page.getByRole("combobox", { name: "助手权限" });
    await page.waitForFunction(() => !document.querySelector<HTMLInputElement>('input[aria-label="助手权限"]')?.disabled);
    const selectedText = () => selector.locator('xpath=ancestor::div[contains(@class,"ant-select")][1]').innerText();
    expect(await selectedText()).toBe("当前画布");
    await selector.click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText("完全访问", { exact: true }).click();
    await page.getByRole("textbox", { name: "给助手的消息" }).fill("查看全部项目");
    const sent = page.waitForResponse(response => response.url().endsWith("/assistant/chat"));
    await page.getByRole("button", { name: "发送", exact: true }).click(); await sent;
    expect(chats.at(-1)?.permissionMode).toBe("full-access");
    await page.reload();
    await page.waitForFunction(() => !document.querySelector<HTMLInputElement>('input[aria-label="助手权限"]')?.disabled);
    expect(await selectedText()).toBe("完全访问");
    activePermissionMode = "read-only"; running = true;
    await page.reload(); await page.getByRole("button", { name: "停止", exact: true }).waitFor();
    expect(await selector.isDisabled()).toBe(true);
    expect(await selectedText()).toBe("只读");
    await selector.locator('xpath=ancestor::div[contains(@class,"ant-select")][1]').hover();
    await page.getByRole("tooltip").getByText("本轮权限已固定，结束后可更改", { exact: true }).waitFor();
    await page.getByRole("textbox", { name: "给助手的消息" }).fill("继续分析");
    const supplemented = page.waitForResponse(response => response.url().endsWith("/assistant/steer"));
    await page.getByRole("button", { name: /^补\s*充$/ }).click(); await supplemented;
    expect(supplements.at(-1)?.permissionMode).toBeUndefined();
    activePermissionMode = undefined;
    await page.reload(); await page.getByRole("button", { name: "停止", exact: true }).waitFor();
    expect(await selectedText()).toBe("当前画布"); // Legacy active turns keep their original scope.
    expect(await selector.isDisabled()).toBe(true);
    running = false;
    await page.reload();
    await page.waitForFunction(() => !document.querySelector<HTMLInputElement>('input[aria-label="助手权限"]')?.disabled);
    expect(await selectedText()).toBe("完全访问");
    // 助手侧栏有 220ms 的进场位移动画，动画期间页面会短暂比视口宽；这里等它出现并停稳，
    // 断言的是稳定后的布局，不会因为恰好取到动画中间一帧而失败。
    await page.waitForFunction(() => {
        const sidebars = [...document.querySelectorAll(".canvas-assistant-sidebar")];
        return sidebars.length > 0 && sidebars.every(el => el.getAnimations().every(animation => animation.playState !== "running"));
    }, { timeout: 5000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: "/tmp/beeftv-assistant-permissions-390.png" });
    await page.close();
}, 20000);

test("external Agent connection has no permission chooser and submits only the client kind", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(server.url.toString().replace("localhost", "127.0.0.1") + "?externalAgent=1");
    await page.getByRole("button", { name: "连接外部 Agent", exact: true }).click();
    const panel = page.locator(".agent-connect-panel");
    await panel.getByText("连接后可使用 BeefTV 的全部创作工具。每次操作的审批由 Codex 负责。", { exact: true }).waitFor();
    expect(await panel.getByRole("radio").count()).toBe(0);
    const connected = page.waitForResponse(response => response.url().endsWith("/agent-clients"));
    await panel.getByRole("button", { name: "生成连接配置", exact: true }).click(); await connected;
    expect(externalConnections.at(-1)).toEqual({ kind: "codex" });
    await panel.getByRole("status").filter({ hasText: "等待工具连接" }).waitFor();
    await page.screenshot({ path: "/tmp/beeftv-external-agent-connect.png" });
    await page.close();
}, 15000);

test("cross-canvas receipts report every target and one atomic undo refreshes all canvases only after success", async () => {
    running = false;
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));
    await page.waitForFunction(() => !document.querySelector<HTMLInputElement>('input[aria-label="助手权限"]')?.disabled);
    await page.getByRole("combobox", { name: "助手权限" }).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText("完全访问", { exact: true }).click();
    await page.getByRole("textbox", { name: "给助手的消息" }).fill("改两个画布");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await page.getByText("修改了 2 个画布，新建 2 个节点，删除 1 个节点，删除 1 条线，修改时间线", { exact: true }).waitFor();
    await page.getByText("撤销会恢复这 2 个画布本轮的全部改动。", { exact: true }).waitFor();
    expect(await page.evaluate(() => (window as any).assistantInputFixture.changedCanvases())).toEqual(["input-canvas", "other-canvas"]);
    await page.getByRole("button", { name: "在画布上查看", exact: true }).click();
    expect(await page.evaluate(() => (window as any).assistantInputFixture.locatedNodes())).toEqual([["main-new"]]);
    const before = undoRequests.length;
    rejectNextUndo = true;
    await page.getByRole("button", { name: "撤销这一轮", exact: true }).click();
    await page.getByText("其中一个画布后来又改过，这一轮未撤销。", { exact: true }).waitFor();
    expect(undoRequests).toHaveLength(before + 1);
    expect(await page.evaluate(() => (window as any).assistantInputFixture.changedCanvases())).toEqual(["input-canvas", "other-canvas"]);
    await page.getByRole("button", { name: "撤销这一轮", exact: true }).click();
    await page.getByText("已撤销这一轮全部画布改动", { exact: true }).waitFor();
    expect(undoRequests).toHaveLength(before + 2);
    expect(undoRequests.at(-1)).toEqual({ canvasId: "input-canvas" });
    expect(await page.evaluate(() => (window as any).assistantInputFixture.changedCanvases())).toEqual(["input-canvas", "other-canvas", "input-canvas", "other-canvas"]);
    await page.screenshot({ path: "/tmp/beeftv-assistant-cross-canvas-undo.png" });
    await page.close();
}, 15000);

test("a specialist undo targets only the chosen draft and prevents another write while pending", async () => {
    turns.length = 0;
    running = false;
    const first = { id: "layout-first", role: "layout", title: "摆好开场镜头", instruction: "对齐开场", dependsOn: [], status: "completed", version: 2,
        reviewHistory: [{ version: 1, approved: false, feedback: "重新对齐" }] };
    const second = { ...first, id: "layout-two", title: "安排结尾镜头" };
    const reader = { ...first, id: "read-only", role: "writer", title: "核对开场文本" };
    const write = (taskId: string, revision: number, nodeId: string) => ({
        opId: nodeId, actor: { taskId, role: "layout", revision, dependencyVersions: {} }, nodeIds: [nodeId], undone: false, revisionAfter: revision + 30,
    });
    const writes = [write(first.id, 1, "old"), write(first.id, 2, "new"), write(second.id, 2, "other")];
    const requests: { path: string; body: unknown }[] = [];
    let releaseUndo!: () => void;
    const held = new Promise<void>(resolve => { releaseUndo = resolve; });
    let releaseHistory!: () => void;
    const heldHistory = new Promise<void>(resolve => { releaseHistory = resolve; });
    let capturedHistory!: () => void;
    const oldHistoryCaptured = new Promise<void>(resolve => { capturedHistory = resolve; });
    onSpecialistUndo = async (path, body) => {
        requests.push({ path, body });
        await held;
        const specialistWrites = [{ ...writes[0], undone: true }, ...writes.slice(1)];
        turns[0].specialistWrites = specialistWrites;
        return Response.json({ code: 0, data: { revision: 36, restoredNodeIds: ["old"], specialistWrites } });
    };
    onGoalChat = goal => {
        const turn = { turnId: "scoped-layout", userText: goal, agentMode: "super", selectedNodeIds: [], reply: "开场和结尾已整理。",
            goalTeam: { goal, status: "completed", tasks: [first, second, reader] }, specialistWrites: writes,
            toolCalls: [], proposals: [], change: null, error: null, cancelled: false, createdAt: "2026-10-08" };
        turns.push(turn);
        return new Response(JSON.stringify({ type: "turn_end", ...turn }) + "\n", { headers: { "content-type": "application/x-ndjson" } });
    };
    const page = await browser.newPage();
    try {
        await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));
        await page.getByRole("textbox", { name: "给助手的消息" }).fill("整理开场和结尾");
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await page.getByText("查看分工记录", { exact: true }).click();
        const task = (title: string) => page.locator("details[data-goal-discussion-task]").filter({ has: page.locator("summary").getByText(title, { exact: true }) });
        const openTask = (title: string) => task(title).locator("summary").click();
        for (const item of [first, second, reader]) await openTask(item.title);
        const undo = (title: string, revision: number) => task(title).getByRole("button", { name: `撤销第 ${revision} 稿的画布改动`, exact: true });
        expect(await task(reader.title).getByRole("button", { name: /撤销第/ }).count()).toBe(0);
        const sent = page.waitForRequest(request => request.url().includes("/specialists/"), { timeout: 5000 });
        await Promise.all([undo(first.title, 1).click({ timeout: 5000 }), sent]);
        expect(await undo(first.title, 1).isDisabled()).toBe(true);
        expect(await undo(first.title, 2).isDisabled()).toBe(true);
        expect(await undo(second.title, 2).isDisabled()).toBe(true);
        const draft = page.getByRole("textbox", { name: "给助手的消息" });
        await draft.fill("这一句先留在草稿中");
        expect(await page.getByRole("button", { name: "发送", exact: true }).isDisabled()).toBe(true);
        expect(await page.evaluate(() => (window as any).assistantInputFixture.sendIfIdle("s1"))).toBe(false);
        await page.route("**/assistant/history?**", async route => {
            const response = await route.fetch();
            capturedHistory();
            await heldHistory;
            await route.fulfill({ response });
        }, { times: 1 });
        const stale = page.evaluate(() => (window as any).assistantInputFixture.reloadHistory());
        await oldHistoryCaptured;
        releaseUndo();
        await task(first.title).getByText("第 1 稿的画布改动已撤销", { exact: true }).waitFor();
        releaseHistory();
        expect(await stale).toBe(false);
        expect(await undo(first.title, 1).count()).toBe(0);
        expect(await undo(first.title, 2).isEnabled()).toBe(true);
        expect(await undo(second.title, 2).isEnabled()).toBe(true);
        expect(await draft.innerText()).toBe("这一句先留在草稿中");
        expect(await page.getByText("开场和结尾已整理。", { exact: true }).isVisible()).toBe(true);
        expect(await page.evaluate(() => (window as any).assistantInputFixture.changedCanvases())).toEqual(["input-canvas", "input-canvas"]);
        expect(await page.evaluate(() => (window as any).assistantInputFixture.changedNodes())).toEqual([[], ["old"]]);
        expect(requests).toEqual([{ path: "/api/assistant/turns/scoped-layout/specialists/layout-first/undo", body: { canvasId: "input-canvas", revision: 1 } }]);
        await page.reload();
        await page.getByText("查看分工记录", { exact: true }).click();
        await openTask(first.title);
        await task(first.title).getByText("第 1 稿的画布改动已撤销", { exact: true }).waitFor();
    } finally {
        releaseUndo();
        releaseHistory();
        onGoalChat = undefined;
        onSpecialistUndo = undefined;
        turns.length = 0;
        await page.close();
    }
}, 15000);

for (const mode of ["markdown", "zip"] as const) {
    test(`assistant installs ${mode} privately and sends the installed version pin`, async () => {
        running = false; installedSkills = [];
        const page = await browser.newPage();
        await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));
        await page.getByRole("button", { name: "选择技能", exact: true }).click();
        await page.getByText("还没有已安装的技能。", { exact: true }).waitFor();
        await page.getByRole("button", { name: "安装技能", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "安装技能" });
        expect(await dialog.getByText("公开状态", { exact: true }).isVisible()).toBe(false);
        expect(await dialog.getByRole("button", { name: "从空白创建单文件技能" }).count()).toBe(0);
        if (mode === "zip") await dialog.getByText("ZIP 技能包", { exact: true }).click();
        await dialog.locator('input[type="file"]').setInputFiles({ name: mode === "zip" ? "coffee.zip" : "SKILL.md", mimeType: mode === "zip" ? "application/zip" : "text/markdown", buffer: Buffer.from("# Coffee review\nCheck the actual video.") });
        await dialog.getByRole("button", { name: "安装技能", exact: true }).click();
        await dialog.waitFor({ state: "hidden" });
        await page.getByRole("button", { name: "移除技能 咖啡审片", exact: true }).waitFor();
        await page.getByRole("button", { name: "咖啡审片 · 2.0", exact: true }).waitFor();
        expect(skillInstalls.at(-1)).toEqual({ sourceType: mode, isPrivate: "true", fileName: mode === "zip" ? "coffee.zip" : "SKILL.md" });
        await page.getByRole("textbox", { name: "给助手的消息" }).fill("请审查咖啡短片");
        const sent = page.waitForResponse(response => response.url().endsWith("/assistant/chat"));
        await page.getByRole("button", { name: "发送", exact: true }).click(); await sent;
        expect(chats.at(-1)?.skills).toEqual([{ skillId: "coffee", versionId: "coffee-v2", contentHash: "b".repeat(64) }]);
        await page.close();
    }, 20000);
}

test("status polling does not pile up initial history reads and reloads paused turn even when status recovers mid-flight", async () => {
    running = false;
    cancelled = false;
    turns.length = 0;
    turns.push({
        turnId: "paused-1",
        userText: "继续分镜脚本",
        selectedNodeIds: [],
        reply: "",
        attachments: [],
        skills: [],
        toolCalls: [],
        proposals: [],
        change: null,
        error: "上一轮已中断",
        errorReason: "turn_interrupted",
        cancelled: false,
        createdAt: "2026-10-08",
    });
    pausedTurnReason = "model_unavailable_for_resume";
    statusPayload = { available: false, reason: "host_starting" };
    let releaseInitialHistory!: () => void;
    const initialHistoryGate = new Promise<void>(resolve => { releaseInitialHistory = resolve; });
    holdHistory = () => initialHistoryGate;

    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));

    // 1. Wait for at least two 2s host_starting /assistant/status polls while initial /assistant/history is still in flight.
    const pollDeadline = Date.now() + 8000;
    while (statusCalls < 2 && Date.now() < pollDeadline) {
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    expect(statusCalls).toBeGreaterThanOrEqual(2);
    expect(historyCalls).toBe(1);

    // 2. Flip /assistant/status to available WHILE initial /assistant/history (#1) is STILL in flight!
    const statusCallsBeforeAvailable = statusCalls;
    statusPayload = { available: true, model: { channelId: "ch-1", channelName: "Local", id: "restored-model", name: "Restored" } };
    const availableDeadline = Date.now() + 6000;
    while (statusCalls <= statusCallsBeforeAvailable && Date.now() < availableDeadline) {
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    // Give the browser a moment to apply setStatus({ available: true }) while history #1 is still held:
    // historyLoading lock must keep historyCalls === 1 during flight, NOT drop a concurrent duplicate.
    await new Promise(resolve => setTimeout(resolve, 150));
    expect(historyCalls).toBe(1);

    // 3. Now let history #1 finish with pausedTurnReason="model_unavailable_for_resume", and prepare history #2 with the resumed reply:
    // settling history #1 must immediately detect that status recovered mid-flight and trigger history #2!
    holdHistory = async () => {
        if (historyCalls >= 2) {
            pausedTurnReason = undefined;
            turns.splice(0, turns.length, {
                turnId: "paused-1",
                userText: "继续分镜脚本",
                selectedNodeIds: [],
                reply: "模型恢复后已完成续跑。",
                attachments: [],
                skills: [],
                toolCalls: [],
                proposals: [],
                change: null,
                error: null,
                cancelled: false,
                createdAt: "2026-10-08",
            });
        }
    };
    releaseInitialHistory();
    await page.getByText("模型恢复后已完成续跑。", { exact: true }).waitFor({ timeout: 6000 });
    expect(historyCalls).toBe(2);
    await page.close();
}, 20000);

test("cold-start 503 hides false failure banner until ready and deleting non-current session never wedges polling", async () => {
    running = false;
    cancelled = false;
    turns.length = 0;
    failHistoryStatus = 503;
    sessionSummaries = [
        { sessionId: "s1", title: "当前主对话", updatedAt: "2026-10-08", turnCount: 1 },
        { sessionId: "s2", title: "旧支线对话", updatedAt: "2026-10-07", turnCount: 1 },
    ];
    statusPayload = { available: false, reason: "host_starting" };

    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));

    // Cold-start 503 while host_starting must show "正在读取对话…" without flashing "没能读取对话。请重新读取。" or looping!
    await page.getByText("正在读取对话…", { exact: true }).waitFor({ timeout: 5000 });
    const pollDeadline = Date.now() + 6000;
    while (statusCalls < 2 && Date.now() < pollDeadline) {
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(await page.getByText("没能读取对话。请重新读取。").count()).toBe(0);
    expect(historyCalls).toBe(1);

    // Once status becomes model_not_configured (read-only host ready), history reloads (#2) with s1+s2 and paused turn!
    failHistoryStatus = 0;
    pausedTurnReason = "model_unavailable_for_resume";
    turns.push({
        turnId: "busy",
        userText: "首次读取失败后的对话",
        selectedNodeIds: [],
        reply: "",
        attachments: [],
        skills: [],
        toolCalls: [],
        proposals: [],
        change: null,
        error: "上一轮已中断",
        errorReason: "turn_interrupted",
        cancelled: false,
        createdAt: "2026-10-08",
    });
    statusPayload = { available: false, reason: "model_not_configured" };
    await page.getByText("首次读取失败后的对话", { exact: true }).waitFor({ timeout: 6000 });
    expect(historyCalls).toBe(2);

    // Open session dropdown (s1 + s2 loaded), trigger paused-turn reload (#3) via status becoming available,
    // delete non-current session s2 WHILE #3 is held in flight, let #3 return an active turn (2s poll),
    // and verify 2s background poll #4 still fires (proving historyInFlight returned to 0)!
    await page.getByRole("button", { name: "历史对话", exact: true }).click();
    await page.getByRole("button", { name: "删除会话 旧支线对话", exact: true }).waitFor({ timeout: 4000 });
    let releaseThirdRead!: () => void;
    const thirdReadGate = new Promise<void>(resolve => { releaseThirdRead = resolve; });
    let markThirdReadEntered!: () => void;
    const thirdReadEntered = new Promise<void>(resolve => { markThirdReadEntered = resolve; });
    holdHistory = async () => {
        if (historyCalls === 3) {
            markThirdReadEntered();
            await thirdReadGate;
            pausedTurnReason = undefined;
            running = true;
            turns.length = 0;
        } else if (historyCalls >= 4) {
            running = false;
            turns.splice(0, turns.length, {
                turnId: "busy",
                userText: "首次读取失败后的对话",
                selectedNodeIds: [],
                reply: "删除支线会话后自动刷新仍然正常。",
                attachments: [],
                skills: [],
                toolCalls: [],
                proposals: [],
                change: null,
                error: null,
                cancelled: false,
                createdAt: "2026-10-08",
            });
        }
    };
    statusPayload = { available: true, model: { channelId: "ch-1", channelName: "Local", id: "restored-model", name: "Restored" } };
    await thirdReadEntered;
    await page.getByRole("button", { name: "删除会话 旧支线对话", exact: true }).click();
    await new Promise(resolve => setTimeout(resolve, 150));
    releaseThirdRead();

    await page.getByText("删除支线会话后自动刷新仍然正常。", { exact: true }).waitFor({ timeout: 8000 });
    expect(historyCalls).toBe(4);
    expect(await page.getByRole("button", { name: "删除会话 旧支线对话", exact: true }).count()).toBe(0);
    await page.close();
}, 35000);

test("Super Agent sends an explicit goal and shows live handoffs, dependencies and durable results", async () => {
    turns.length = 0;
    running = false;
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    const task = { id: "draft", role: "writer", round: 1, title: "写开场", instruction: "写一个雨天的开场", dependsOn: [], status: "running" };
    const next = { ...task, id: "review", role: "reviewer", title: "审读剧本", instruction: "审读开场", dependsOn: ["draft"], status: "pending" };
    let finish: (() => void) | undefined;
    let submitted = "";
    const rejected = { version: 1, approved: false, feedback: "开场缺少可见的雨景。" };
    const approved = { version: 2, approved: true, feedback: "雨景已经落实。" };
    let advance: ((status: "reviewing" | "revising") => void) | undefined;
    onGoalChat = goal => {
        submitted = goal;
        return new Response(new ReadableStream({
            start(controller) {
                const emit = (event: unknown) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"));
                const goalTeam = { goal, status: "running", tasks: [task, next] };
                emit({ type: "lifecycle", phase: "business", stage: "delegating", toolName: "goal_team_run", goalTeam });
                advance = status => emit({ type: "lifecycle", phase: "business", stage: "delegating", toolName: "goal_team_run",
                    goalTeam: { ...goalTeam, tasks: [{ ...task, status, version: 2, reworkReason: "review_feedback", reviewHistory: [rejected] }, next] } });
                finish = () => {
                    const turn = { turnId: "goal-turn", userText: goal, agentMode: "super", selectedNodeIds: [], reply: "已经汇总剧本和审读意见。",
                        goalTeam: { goal, status: "completed", tasks: [
                            { ...task, status: "completed", version: 2, reviewHistory: [rejected, approved], output: "雨落在空站台的长椅上。" },
                            { ...next, status: "completed", version: 2, reworkReason: "dependency_changed", dependencyVersions: { draft: 2 }, reviewHistory: [{ version: 2, approved: true, feedback: "已核对新版开场。" }], output: "开场与目标一致。" },
                            { ...task, id: "timing", round: 2, role: "editor", title: "核对时长", dependsOn: ["review"], status: "completed", output: "时长足够。" },
                        ] }, toolCalls: [], proposals: [], change: null, error: null, cancelled: false, createdAt: "2026-10-08" };
                    turns.push(turn);
                    emit({ type: "turn_end", ...turn });
                    controller.close();
                };
            },
        }), { headers: { "content-type": "application/x-ndjson" } });
    };
    try {
        await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));
        const sessionMenu = page.getByRole("button", { name: "历史对话", exact: true });
        const chat = page.getByRole("radio", { name: "普通对话", exact: true });
        const superAgent = page.getByRole("radio", { name: "Super Agent", exact: true });
        const input = page.getByRole("textbox", { name: "给助手的消息" });
        const send = page.getByRole("button", { name: "发送", exact: true });
        await sessionMenu.click();
        expect(await superAgent.getAttribute("aria-checked")).toBe("true");
        await sessionMenu.click();
        const example = page.getByRole("button", { name: "试试 30 秒短片方案" });
        await example.waitFor();
        const welcome = page.locator(".canvas-team-welcome");
        expect(await welcome.getByRole("button", { name: /打招呼/ }).count()).toBe(0);
        const idleAvatar = welcome.locator(".canvas-team-avatar[data-state=idle] img");
        expect(await idleAvatar.evaluate(async (avatar: HTMLImageElement) => {
            await avatar.decode();
            return avatar.naturalWidth / avatar.naturalHeight;
        })).toBe(4);
        await example.click();
        const goal = "写一个雨天开场，并交付审读意见";
        await input.fill(goal);
        await page.waitForFunction(async () => (await (window as any).assistantInputFixture.draft())?.agentMode === "super");
        await page.reload();
        await sessionMenu.click();
        expect(await superAgent.getAttribute("aria-checked")).toBe("true");
        await sessionMenu.click();
        await send.click();
        const liveCard = page.getByRole("region", { name: "专员协作进度" });
        const liveDispatch = page.getByText("查看分工进度", { exact: true });
        await liveDispatch.waitFor({ timeout: 5000 });
        expect(await liveCard.isVisible()).toBe(false);
        await liveDispatch.click();
        await liveCard.getByText("专员协作中").waitFor();
        const writerSprite = liveCard.locator("summary .canvas-team-avatar[data-role=writer]");
        const runningAnimations = await writerSprite.evaluate(el => el.getAnimations({ subtree: true })
            .filter(animation => animation instanceof CSSAnimation).map(animation => animation.animationName));
        expect(await writerSprite.getAttribute("data-state")).toBe("running");
        expect(runningAnimations.length).toBeGreaterThan(0);
        const waitingSprite = liveCard.locator("summary .canvas-team-avatar[data-role=reviewer][data-state=pending]");
        await waitingSprite.waitFor();
        await page.emulateMedia({ reducedMotion: "reduce" });
        expect(await writerSprite.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
        expect(await writerSprite.getAttribute("data-state")).toBe("running");
        const facePose = (image: Element) => getComputedStyle(image).transform;
        const workingFace = await writerSprite.locator("img").evaluate(facePose);
        expect(workingFace).not.toBe(await waitingSprite.locator("img").evaluate(facePose));
        await page.emulateMedia({ reducedMotion: "no-preference" });
        expect(submitted).toBe(goal);
        const beforeSupplements = supplements.length;
        expect(await page.evaluate(() => (window as any).assistantInputFixture.sendIfIdle("s1"))).toBe(false);
        expect(supplements.length).toBe(beforeSupplements);
        await sessionMenu.click();
        expect(await superAgent.isDisabled()).toBe(true);
        await sessionMenu.click();
        await liveCard.getByText("审读剧本").click();
        await liveCard.getByText("依赖任务 · 写开场").waitFor();
        advance!("revising");
        await liveCard.getByText("修改中", { exact: true }).waitFor();
        expect(await writerSprite.getAttribute("data-state")).toBe("revising");
        await liveCard.getByText("写开场", { exact: true }).click();
        await liveCard.getByText("开场缺少可见的雨景。").waitFor();
        advance!("reviewing");
        await liveCard.getByText("重新验收中").waitFor();
        expect(await writerSprite.getAttribute("data-state")).toBe("reviewing");
        const reviewerBadge = liveCard.locator(".canvas-team-status .canvas-team-avatar[data-role=reviewer][data-state=reviewing]");
        await reviewerBadge.waitFor();
        await page.emulateMedia({ reducedMotion: "reduce" });
        expect(await reviewerBadge.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
        expect(await writerSprite.locator("img").evaluate(facePose)).not.toBe(workingFace);
        await page.emulateMedia({ reducedMotion: "no-preference" });
        finish!();
        await page.getByText("已经汇总剧本和审读意见。", { exact: true }).waitFor();
        expect(await liveCard.isVisible()).toBe(false);
        await page.getByText("查看分工记录", { exact: true }).click();
        await liveCard.getByText("3 / 3 已交付").waitFor();
        await liveCard.getByText("第 2 轮分工").waitFor();
        await page.reload();
        await page.getByText("查看分工记录", { exact: true }).click();
        await liveCard.getByText("专员交付记录").waitFor();
        expect(await liveCard.locator("summary .canvas-team-avatar[data-state=completed]").count()).toBe(3);
        const historicalAnimations = await writerSprite.evaluate(el => el.getAnimations({ subtree: true })
            .filter(animation => animation instanceof CSSAnimation).map(animation => animation.animationName));
        expect(runningAnimations.some(name => !historicalAnimations.includes(name))).toBe(true);
        await liveCard.getByText("核对时长").click();
        await liveCard.getByText("依赖任务 · 审读剧本").waitFor();
        await liveCard.getByText("写开场", { exact: true }).click();
        await liveCard.getByText("雨落在空站台的长椅上。").waitFor();
        await liveCard.getByRole("region", { name: "写开场的独立验收记录", exact: true }).getByText("第 2 稿 · 通过").waitFor();
        await liveCard.getByText("审读剧本", { exact: true }).click();
        await liveCard.getByText("上游交付已变更，重新执行").waitFor();
        await liveCard.getByText("依赖任务 · 写开场（第 2 稿）").waitFor();
        const beforeRevision = chats.length;
        expect(await page.evaluate(() => (window as any).assistantInputFixture.sendIfIdle("different-session"))).toBe(false);
        expect(chats.length).toBe(beforeRevision);
        await liveCard.locator("details").filter({ has: page.getByText("写开场", { exact: true }) }).getByRole("button", { name: "修改并复检" }).click();
        expect(chats.length).toBe(beforeRevision);
        expect(await input.evaluate(el => el === document.activeElement)).toBe(true);
        await input.fill("把开场地点改为海边");
        onGoalChat = undefined;
        await send.click();
        await page.getByText("已读取提供的参考素材。", { exact: true }).waitFor();
        expect(chats.at(-1)?.goalRevision).toEqual({ sourceTurnId: "goal-turn", taskIds: ["draft"] });
        expect(chats.at(-1)?.agentMode).toBe("super");
        await sessionMenu.click();
        await chat.click();
        await sessionMenu.click();
        await input.fill("继续讨论片名");
        await send.click();
        await page.getByText("已读取提供的参考素材。", { exact: true }).nth(1).waitFor();
        expect(chats.at(-1)?.goalRevision).toBeUndefined();
        expect(chats.at(-1)?.message).toBe("继续讨论片名");
        expect(chats.at(-1)?.agentMode).toBeUndefined();
    } finally {
        onGoalChat = undefined;
        await page.close();
    }
}, 40000);

test("verified media displays its rules as passed and has no text revision action", async () => {
    turns.push({ turnId: "verified-media-turn", userText: "完成港口短片", selectedNodeIds: [], reply: "成片已交付。",
        toolCalls: [], change: null, proposals: [], error: null, cancelled: false, agentMode: "super",
        goalTeam: { goal: "完成港口短片", status: "completed", tasks: [{
            id: "verified-media", role: "editor", title: "十五秒港口成片", instruction: "验收已回填成片", dependsOn: [],
            version: 1, status: "completed", taskId: "render-task", media: { kind: "video", final: true },
            reviewHistory: [{ version: 1, source: "rules", verification: "verified", approved: true, feedback: "时长与音轨符合要求。" }],
        }] },
    });
    const page = await browser.newPage();
    try {
        await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));
        await page.locator('[data-goal-discussion-turn="verified-media-turn"]').getByText("查看分工记录", { exact: true }).click();
        await page.getByText("十五秒港口成片", { exact: true }).click();
        const details = page.locator(".canvas-team-task").filter({ hasText: "十五秒港口成片" });
        await details.getByRole("region", { name: "十五秒港口成片的媒体验收记录" }).getByText("第 1 稿 · 通过").waitFor();
        expect(await details.getByRole("button", { name: "修改并复检" }).count()).toBe(0);
    } finally {
        turns.splice(turns.findIndex(turn => turn.turnId === "verified-media-turn"), 1);
        await page.close();
    }
}, 20000);
