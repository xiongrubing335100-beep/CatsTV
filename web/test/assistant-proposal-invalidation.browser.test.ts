import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";

let browser: Browser, server: ReturnType<typeof Bun.serve>;
let turns: Record<string, any>[], active: Record<string, any> | null;
let stream: ReadableStreamDefaultController<Uint8Array> | null;
let holdHistory = false, historyReads: Array<() => void>;
let chats = 0, supplements = 0, taskSubmissions = 0;
let productionRequests: Array<{ path: string; input: unknown }>;
let productionFailure: "production_changed" | "generation_config_changed" | null;
let productionStatus: { proposals: { proposalId: string; awaitingAdmission?: boolean; targets: RetryTarget[] }[] };
let productionRetries: Array<{ path: string; input: unknown }>;
type RetryTarget = {
    nodeId: string; kind: string; taskId?: string; retryAllowed?: boolean;
    outcome?: { phase: string; regenerate: string; reason: string };
};
const mediaKinds = ["image", "video", "audio"] as const;
const canvas = { id: "proposal-test", revision: 4, title: "测试画布", createdAt: "2026-10-18", updatedAt: "2026-10-18",
    nodes: mediaKinds.map((kind, index) => ({ id: kind, type: kind, title: kind, position: { x: index * 100, y: 0 }, width: 90, height: 90,
        metadata: { prompt: `制作 ${kind}`, count: "3" } })), connections: [], chatSessions: [], activeChatId: null, directorScenes: [], viewport: { x: 0, y: 0, k: 1 } };
let canvasAtRead = canvas;
const turn = (id: string, invalidated = false) => ({ turnId: id, userText: `请求${id}`, selectedNodeIds: [], reply: `方案${id}`, toolCalls: [], change: null,
    proposals: [{ proposalId: id, kind: "image", nodeIds: [id], model: "图片模型" }], proposalsInvalidated: invalidated, error: null, cancelled: false, createdAt: "2026-10-18" });
beforeEach(() => {
    // Both valid historical cards survive until the server says otherwise. Do not use last-turn heuristics.
    turns = [turn("old"), turn("current")]; active = null; stream = null;
    holdHistory = false; historyReads = []; chats = supplements = taskSubmissions = 0;
    productionRequests = []; productionFailure = null; canvasAtRead = canvas;
    productionStatus = { proposals: [] }; productionRetries = [];
});
beforeAll(async () => {
    const build = await Bun.build({ entrypoints: [import.meta.dir + "/fixtures/assistant-proposal-invalidation-harness.tsx"], target: "browser", define: {
        "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.MODE": '"production"', "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"',
        "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"', "process.env.NODE_ENV": '"production"',
    }, plugins: [{ name: "test-source", setup(builder) {
        builder.onResolve({ filter: /^@\/components\/model-logo$/ }, () => ({ path: "model-logo", namespace: "test-icons" }));
        builder.onLoad({ filter: /.*/, namespace: "test-icons" }, () => ({ contents: "export function ModelLogo() { return null; }", loader: "js" }));
        builder.onResolve({ filter: /^@\// }, args => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
    } }] });
    if (!build.success) throw new Error(build.logs.join("\n"));
    const js = await build.outputs.find(output => output.path.endsWith(".js"))!.text();
    const css = await build.outputs.find(output => output.path.endsWith(".css"))?.text() || "";
    const ok = (data: unknown) => Response.json({ code: 0, data });
    server = Bun.serve({ port: 0, async fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/harness.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
        if (path === "/harness.css") return new Response(css, { headers: { "content-type": "text/css" } });
        if (path.endsWith("/assistant/ui-session")) return ok({ token: "synthetic", expiresAt: new Date(Date.now() + 1800000).toISOString() });
        if (path.endsWith("/assistant/status")) return ok({ available: true });
        if (path.endsWith("/assistant/sessions")) return ok({ currentSessionId: "s1", sessions: [] });
        if (path.endsWith("/assistant/history")) {
            if (holdHistory) await new Promise<void>(resolve => { historyReads.push(resolve); });
            return ok({ sessionId: "s1", turns, active });
        }
        if (path.endsWith("/assistant/chat")) {
            chats++;
            turns = turns.map(item => ({ ...item, proposalsInvalidated: true }));
            return new Response(new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } }), { headers: { "content-type": "application/x-ndjson" } });
        }
        if (path.endsWith("/assistant/steer")) { supplements++; return ok({ accepted: true }); }
        if (path.endsWith("/workspace/model-config")) return ok({ config: { channels: [] }, revision: 25 });
        if (path.endsWith("/canvas-projects/proposal-test")) return ok({ project: canvasAtRead });
        if (path.endsWith("/production-status")) return ok(productionStatus);
        if (path.endsWith("/retry") && req.method === "POST") {
            productionRetries.push({ path, input: await req.json() });
            canvasAtRead = { ...canvasAtRead, revision: 5 };
            const target = productionStatus.proposals[0].targets[1];
            target.taskId = "retry-task";
            target.retryAllowed = false;
            target.outcome = { phase: "running", regenerate: "blocked", reason: "task_running" };
            return ok({ canvasId: canvas.id, nodeId: target.nodeId, taskId: target.taskId, revision: 5 });
        }
        if (path.endsWith("/production")) {
            productionRequests.push({ path, input: await req.json() });
            if (productionFailure) {
                const reason = productionFailure;
                productionFailure = null;
                return Response.json({ code: 409, reason, msg: "fixture server detail" }, { status: 409 });
            }
            return ok({ taskIds: ["generation-task"] });
        }
        if (path.includes("/tasks") && req.method === "POST") { taskSubmissions++; return new Response(null, { status: 500 }); }
        if (path.startsWith("/api/")) return ok({});
        return new Response('<html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/harness.css"><div id="root"></div><script type="module" src="/harness.js"></script></html>', { headers: { "content-type": "text/html" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ executablePath, headless: true });
}, 60000);
afterAll(async () => { await browser?.close(); server?.stop(true); });

test("a new message disables generation until authoritative history expires old cards; the new card stays runnable", async () => {
    const page = await browser.newPage();
    try {
        await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));
        const generate = page.getByRole("button", { name: "生成", exact: true });
        await generate.nth(1).waitFor();
        expect(await generate.nth(0).isEnabled()).toBe(true);
        expect(await generate.nth(1).isEnabled()).toBe(true);
        await page.getByRole("textbox", { name: "给助手的消息" }).fill("改成新的方案");
        await page.getByRole("button", { name: "发送", exact: true }).click();
        await page.getByRole("button", { name: "停止", exact: true }).waitFor();
        expect(await generate.nth(0).isDisabled()).toBe(true);
        expect(await page.getByRole("button", { name: "先不用", exact: true }).nth(0).isEnabled()).toBe(true);
        for (let i = 0; i < 100 && !stream; i++) await new Promise(resolve => setTimeout(resolve, 10));
        expect(stream).not.toBeNull();
        holdHistory = true;
        const fresh = turn("fresh"); turns.push(fresh);
        stream.enqueue(new TextEncoder().encode(JSON.stringify({ type: "turn_end", ...fresh, sessionId: "s1" }) + "\n")); stream.close(); stream = null;
        await page.getByText("方案fresh", { exact: true }).waitFor();
        expect(await generate.nth(0).isDisabled()).toBe(true);
        expect(await generate.nth(2).isDisabled()).toBe(true);
        // The history request is held after turn_end to exercise the validity readback gap.
        for (let i = 0; i < 100 && !historyReads.length; i++) await new Promise(resolve => setTimeout(resolve, 10));
        expect(historyReads.length).toBe(1);
        // A manual refresh can supersede the final readback. Its pending result
        // must not briefly reopen stale cards when the first request finishes.
        await page.evaluate(() => { void (window as any).proposalFixture.refresh(); });
        for (let i = 0; i < 100 && historyReads.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 10));
        expect(historyReads.length).toBe(2); historyReads.shift()!();
        await page.getByRole("button", { name: "停止", exact: true }).waitFor({ state: "hidden" });
        expect(await generate.nth(0).isDisabled()).toBe(true);
        holdHistory = false; historyReads.shift()!();
        await page.getByText("已失效，请让助手重新提出生成方案。", { exact: true }).nth(1).waitFor();
        expect(await generate.count()).toBe(1);
        expect(await generate.isEnabled()).toBe(true);
        expect(chats).toBe(1); expect(taskSubmissions).toBe(0);
        await page.reload();
        await page.getByText("已失效，请让助手重新提出生成方案。", { exact: true }).nth(1).waitFor();
        expect(await generate.count()).toBe(1); expect(await generate.isEnabled()).toBe(true);
    } finally { holdHistory = false; historyReads.forEach(resolve => resolve()); try { stream?.close(); } catch {} await page.close(); }
}, 20000);

test("a steer supplement keeps the server-valid proposal usable after the active turn settles", async () => {
    active = { turnId: "active", userText: "继续制作", selectedNodeIds: [], status: "running", createdAt: "2026-10-18" };
    const page = await browser.newPage();
    try {
        await page.goto(server.url.toString().replace("localhost", "127.0.0.1"));
        await page.getByRole("button", { name: "停止", exact: true }).waitFor();
        await page.getByRole("textbox", { name: "给助手的消息" }).fill("补充：保留暖色");
        await page.getByRole("button", { name: /^补\s*充$/ }).click();
        await page.getByText("助手已收到补充要求。", { exact: true }).waitFor();
        active = null; turns.push({ ...turn("active"), userText: "继续制作", proposals: [], supplements: ["补充：保留暖色"] });
        await page.evaluate(() => (window as any).proposalFixture.refresh());
        await page.getByRole("button", { name: "停止", exact: true }).waitFor({ state: "hidden" });
        const generate = page.getByRole("button", { name: "生成", exact: true });
        expect(await generate.count()).toBe(2);
        expect(await generate.nth(0).isEnabled()).toBe(true);
        expect(await generate.nth(1).isEnabled()).toBe(true);
        expect(await page.getByText("已失效，请让助手重新提出生成方案。", { exact: true }).count()).toBe(0);
        expect(supplements).toBe(1); expect(chats).toBe(0); expect(taskSubmissions).toBe(0);
    } finally { await page.close(); }
}, 20000);

test("specialist media cards confirm through Go after sibling edits and report target and settings changes", async () => {
    turns = mediaKinds.map((kind, index) => ({ ...turn(kind), proposals: [{
        proposalId: `specialist-${kind}`, kind, nodeIds: [kind], model: "本地模型", modelKey: "local::model",
        specialist: { taskId: `task-${kind}`, role: ["visual", "editor", "sound"][index], revision: 1, dependencyVersions: {} },
        source: { canvasId: canvas.id, canvasRevision: 3, modelConfigRevision: 25 },
    }] }));
    const page = await browser.newPage();
    try {
        await page.goto(server.url.toString().replace("localhost", "127.0.0.1") + "?specialist=1&continuePlan=1");
        const card = (kind: string) => page.locator(".canvas-assistant-turn").filter({ hasText: `方案${kind}` });
        const generate = (kind: string) => card(kind).getByRole("button", { name: /(?:^| )生成$/ });
        const conflicts = {
            image: { reason: "production_changed", feedback: "生成内容在提出方案后改过。请让助手重新提出方案。" },
            video: { reason: "generation_config_changed", feedback: "生成设置在提出方案后改过。请让助手重新提出方案。" },
            audio: undefined,
        } as const;
        for (const kind of mediaKinds) {
            const conflict = conflicts[kind];
            if (conflict) {
                productionFailure = conflict.reason;
                await generate(kind).click({ timeout: 5000 });
                await card(kind).getByText(conflict.feedback, { exact: true }).waitFor({ timeout: 5000 });
                expect(await card(kind).getByText("fixture server detail").count()).toBe(0);
            }
            await generate(kind).click({ timeout: 5000 });
            await card(kind).getByText("已开始生成", { exact: true }).waitFor({ timeout: 5000 });
        }
        expect(productionRequests).toEqual(["image", "image", "video", "video", "audio"].map(kind => ({
            path: `/api/assistant/turns/${kind}/proposals/specialist-${kind}/production`,
            input: { canvasId: "proposal-test", kind, nodeIds: [kind], continuePlan: false },
        })));
        expect(taskSubmissions).toBe(0);
        expect(await page.evaluate(() => (window as any).proposalFixture.browserSubmissions())).toBe(0);
        expect(await page.getByText("素材保存后会自动继续。", { exact: true }).count()).toBe(0);
    } finally { await page.close(); }
}, 20000);

test("submitted specialist cards survive missing local state, a replaced task, and later invalidation", async () => {
    const actor = { taskId: "visual-draft", role: "visual", revision: 1, dependencyVersions: {} };
    const submitted = { ...turn("specialist"), proposals: [{ ...turn("specialist").proposals[0], nodeIds: ["image"], specialist: actor, status: "submitted" }] };
    const ordinary = { ...turn("ordinary"), proposals: [{ ...turn("ordinary").proposals[0], status: "submitted" }] };
    turns = [submitted, ordinary];
    canvasAtRead = { ...canvas, nodes: canvas.nodes.map(node => node.id === "image" ? { ...node, metadata: {
        ...node.metadata, taskId: "newer-task", taskClientOperationId: "proposal:different:image", taskStatus: "failed",
    } } : node) };
    const page = await browser.newPage();
    try {
        await page.goto(server.url.toString().replace("localhost", "127.0.0.1") + "?specialist=1&withCanvasNodes=1");
        const card = (name: string) => page.locator(".canvas-assistant-turn").filter({ hasText: `方案${name}` });
        const specialist = card("specialist");
        const expired = "已失效，请让助手重新提出生成方案。";
        const assertSubmitted = async () => {
            await specialist.getByText("已开始生成", { exact: true }).waitFor({ timeout: 4000 });
            expect(await specialist.getByRole("button", { name: "生成", exact: true }).count()).toBe(0);
            expect(await specialist.getByText(expired, { exact: true }).count()).toBe(0);
        };
        await assertSubmitted();
        expect(await card("ordinary").getByRole("button", { name: "生成", exact: true }).isEnabled()).toBe(true);

        turns = [{ ...submitted, proposalsInvalidated: true }, { ...ordinary, proposalsInvalidated: true }, { ...turn("new"), proposals: [] }];
        expect(await page.evaluate(() => (window as any).proposalFixture.refresh())).toBe(true);
        await card("ordinary").getByText(expired, { exact: true }).waitFor({ timeout: 4000 });
        await assertSubmitted();
        await page.reload();
        await assertSubmitted();
        expect(productionRequests).toHaveLength(0);
    } finally { await page.close(); }
}, 15000);

test("a specialist generation retry requires confirmation and submits only the eligible failed target", async () => {
    const proposalId = "specialist-harbor";
    const actor = { taskId: "harbor-visual", role: "visual", revision: 1, dependencyVersions: {} };
    const targets = ["水塔", "潮汐", "码头", "堤岸"].map((title, index) => ({ nodeId: `shot-${index}`, title, kind: "image", prompt: title }));
    turns = [{ ...turn("harbor"), proposals: [{ ...turn("harbor").proposals[0], proposalId,
        nodeIds: targets.map(target => target.nodeId), targets, specialist: actor, status: "pending", order: { status: "submitted" } }] }];
    productionStatus = { proposals: [{ proposalId, awaitingAdmission: true, targets: [
        { nodeId: "shot-0", kind: "image", taskId: "ready-task", retryAllowed: true, outcome: { phase: "ready", regenerate: "allowed", reason: "result_ready" } },
        { nodeId: "shot-1", kind: "image", retryAllowed: false },
        { nodeId: "shot-2", kind: "image", taskId: "retrievable-task", outcome: { phase: "retrievable", regenerate: "blocked", reason: "delivery_pending" } },
        { nodeId: "shot-3", kind: "image", taskId: "revoked-task", retryAllowed: false, outcome: { phase: "failed", regenerate: "allowed", reason: "not_charged" } },
    ] }] };
    const page = await browser.newPage();
    try {
        const firstStatus = page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/production-status"));
        await page.goto(server.url.toString().replace("localhost", "127.0.0.1") + "?specialist=1");
        const card = page.locator(".canvas-assistant-turn").filter({ hasText: "方案harbor" });
        const retry = card.getByRole("button", { name: /^重试/ });
        expect(new URL((await firstStatus).url()).searchParams.get("canvasId")).toBe(canvas.id);
        expect(await retry.count()).toBe(0);
        const failedTarget = productionStatus.proposals[0].targets[1];
        productionStatus.proposals[0].awaitingAdmission = false;
        failedTarget.taskId = "failed-task";
        failedTarget.retryAllowed = true;
        failedTarget.outcome = { phase: "failed", regenerate: "confirm", reason: "task_failed" };
        await retry.waitFor({ timeout: 5000 });
        expect(await retry.count()).toBe(1);
        expect(await retry.textContent()).toBe("重试潮汐");
        expect(productionRetries).toHaveLength(0);

        await retry.click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("button", { name: "取消", exact: true }).click({ timeout: 5000 });
        await dialog.waitFor({ state: "hidden" });
        expect(productionRetries).toHaveLength(0);

        await retry.click();
        await dialog.getByRole("button", { name: "确认重试", exact: true }).click({ timeout: 5000 });
        await retry.waitFor({ state: "hidden", timeout: 5000 });
        await page.waitForFunction(() => (window as any).proposalFixture.canvasRevision() === 5, undefined, { timeout: 5000 });
        expect(productionRetries).toEqual([{ path: `/api/assistant/turns/harbor/proposals/${proposalId}/retry`,
            input: { canvasId: canvas.id, taskId: "failed-task" } }]);
        expect(productionRequests).toHaveLength(0);
        expect(taskSubmissions).toBe(0);
    } finally { await page.close(); }
}, 15000);
