import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Locator } from "playwright";
import type { GoalTask } from "@/services/api/assistant-goal-team";

const when = "2026-11-20T00:00:00Z";
const task = (patch: Partial<GoalTask>): GoalTask => ({
    id: "review", role: "director", title: "定向审稿", instruction: "核对现稿的交付要求", dependsOn: [], status: "completed", version: 1, ...patch,
});
const running = task({ id: "running", title: "港口生成", status: "running", taskId: "job", media: { kind: "image", nodeId: "in-flight" } });
const blocked = task({ id: "waiting", title: "依赖前项", status: "blocked", deliveryRef: { nodeId: "waiting", kind: "text", revision: 1 } });
const unchecked = task({ output: "原稿", deliveryRef: { nodeId: "script", kind: "text", revision: 1 },
    reviewHistory: [{ version: 1, approved: true, verification: "unchecked", feedback: "人设关系需要人工核实" }] });
const team = (tasks: GoalTask[]) => ({ goal: "交付开场", status: "running", tasks });
const settlement = (turnId: string, tasks: GoalTask[]) => ({
    turnId, agentMode: "super", userText: "检查第一场", selectedNodeIds: [], reply: "", toolCalls: [], proposals: [],
    change: null, error: null, cancelled: false, createdAt: when, goalTeam: team(tasks),
});
const mainHistory = [settlement("prior-turn", [task({ id: "waiting" })]), settlement("main-turn", [running, blocked])];
const mediaHistory = [settlement("media-turn", [true, false].map(approved => {
    const id = approved ? "passed" : "failed";
    return task({ id, title: `样片 ${id}`, role: "visual", status: approved ? "completed" : "failed", taskId: `job-${id}`,
        media: { kind: "video", nodeId: id }, reviewHistory: [{ source: "rules", version: 1, approved,
            verification: approved ? "verified" : "failed", feedback: approved ? "画幅和时长符合要求" : "实测时长 5167 毫秒" }] });
}))];
let server: Bun.Server<undefined>;
let browser: Browser;
let selectedSession = "main-session";
const activations: string[] = [];
let emitGoalProgress: ((tool: string, tasks: GoalTask[]) => void) | undefined;
const dispatchRequests: Array<{ canvasId: string; sessionId: string; message: string; selectedNodeIds: string[]; goalRevision: { sourceTurnId: string; taskIds: string[]; scope?: "task" } }> = [];
const archivedTask = settlement("archive-turn", [unchecked, task({ id: "sibling", title: "色彩方案", role: "visual", output: "只有色彩专员可见的稿件" })]);
let followupReceipt: Record<string, unknown> | undefined;
let otherCanvasReads = 0;
let finishGoalProgress: ((tasks?: GoalTask[]) => void) | undefined;

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/canvas-goal-progress-harness.tsx"], target: "browser",
        define: { "import.meta.env": JSON.stringify({ DEV: false, PROD: true, MODE: "production",
            VITE_CANVAS_LOCAL_MODE: "true", VITE_CANVAS_BACKEND_URL: "/api" }), "process.env.NODE_ENV": '"production"' },
        plugins: [{ name: "test-model-logo", setup(builder) {
            builder.onResolve({ filter: /^@\/lib\/workspace-route-modules$/ }, () => ({ path: "preload", namespace: "preload" }));
            builder.onLoad({ filter: /.*/, namespace: "preload" }, () => ({ contents: "export function preloadWorkspaceRoute() {}", loader: "js" }));
            builder.onResolve({ filter: /^@\/components\/model-logo$/ }, () => ({ path: "model-logo", namespace: "stub" }));
            builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export function ModelLogo() { return null; }", loader: "js" }));
        } }],
    });
    if (!build.success) throw new Error(build.logs.join("\n"));
    const script = await build.outputs.find(output => output.path.endsWith(".js"))!.text();
    const css = await build.outputs.find(output => output.path.endsWith(".css"))!.text();
    const ok = (data: unknown) => Response.json({ code: 0, data });
    const sessions = ["main-session", "archive-session"].map(sessionId => ({ sessionId, title: sessionId, turnCount: 1, updatedAt: when }));
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
        const url = new URL(request.url);
        const live = url.searchParams.get("canvasId") === "live";
        const stream = url.searchParams.get("canvasId") === "stream";
        const media = url.searchParams.get("canvasId") === "media";
        if (url.pathname === "/harness.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
        if (url.pathname === "/harness.css") return new Response(css, { headers: { "content-type": "text/css" } });
        if (url.pathname.endsWith("/assistant/ui-session")) return ok({ token: "fixture", expiresAt: new Date(Date.now() + 600_000).toISOString() });
        if (url.pathname.endsWith("/assistant/status")) return ok({ available: true });
        const isolatedSession = media ? "media-session" : live ? "live-session" : stream ? "stream-session" : null;
        if (url.pathname.endsWith("/assistant/sessions") && url.searchParams.get("canvasId") === "other") {
            otherCanvasReads++;
            return ok({ currentSessionId: null, sessions: [] });
        }
        if (url.pathname.endsWith("/assistant/sessions")) return ok({ currentSessionId: isolatedSession ?? selectedSession,
            sessions: isolatedSession ? [{ sessionId: isolatedSession, title: "实时工作", turnCount: media ? 1 : 0, updatedAt: when }] : sessions });
        if (url.pathname.endsWith("/assistant/sessions/activate")) {
            const { sessionId } = await request.json() as { sessionId: string };
            activations.push(sessionId); selectedSession = sessionId;
            return ok({ sessionId });
        }
        if (url.pathname.endsWith("/assistant/history")) {
            const sessionId = url.searchParams.get("sessionId") ?? isolatedSession ?? selectedSession;
            if (live) return ok({ sessionId, turns: [], active: { turnId: "running-turn", agentMode: "super", goalTeam: team([running]),
                userText: "生成港口图", selectedNodeIds: [], createdAt: when, status: "running" } });
            if (media) return ok({ sessionId, turns: [...mediaHistory, ...(followupReceipt ? [followupReceipt] : [])] });
            const pending = { proposalId: "image-confirmation", kind: "image", prompt: "雾港", model: "fixture", status: "pending", note: "等待确认的雾港图片" };
            return ok({ sessionId, turns: stream ? [] : sessionId === "archive-session" ? [archivedTask, ...(followupReceipt ? [followupReceipt] : [])] :
                [...mainHistory, { ...settlement("main-summary", [{ ...unchecked, id: "summary", title: "交付摘要", deliveryRef: undefined, output: "本轮交付摘要" }]),
                    reply: "内部制作流程", proposals: [pending] }] });
        }
        if (url.pathname.endsWith("/assistant/chat")) {
            const body = await request.json() as (typeof dispatchRequests)[number];
            if (body.goalRevision) {
                if (body.message === "模拟失效的任务") return Response.json({ reason: "invalid_goal_revision" }, {
                    status: 400, headers: { "X-Beeftv-Turn-Admission": "admitted" },
                });
                dispatchRequests.push(body);
                if (body.canvasId === "media") {
                    followupReceipt = { ...settlement("media-followup", []), goalTeam: undefined, userText: body.message,
                        reply: "已把原视频卡的镜头设为固定。", goalRevision: body.goalRevision };
                    return new Response(JSON.stringify({ type: "session", sessionId: body.sessionId, turnId: "media-followup" }) + "\n" +
                        JSON.stringify({ type: "turn_end", ...followupReceipt }) + "\n", { headers: { "content-type": "application/x-ndjson" } });
                }
                selectedSession = body.sessionId;
                followupReceipt = { ...settlement("followup", [{ ...unchecked, output: "已按要求核对最新版", version: 2 }, archivedTask.goalTeam.tasks[1]]),
                    userText: body.message, reply: "逐项复核：本轮调度了编剧、检查了内部稿次。", goalRevision: body.goalRevision,
                    goalTeam: { ...archivedTask.goalTeam, status: "completed", sourceTurnId: "archive-turn",
                        tasks: [{ ...unchecked, output: "已按要求核对最新版", version: 2,
                            reviewHistory: [{ version: 2, approved: true, feedback: "内部质检细节" }] }, archivedTask.goalTeam.tasks[1]] } };
                const session = { type: "session", sessionId: body.sessionId, turnId: "followup" };
                return new Response(JSON.stringify(session) + "\n" + JSON.stringify({ type: "turn_end", ...followupReceipt }) + "\n",
                    { headers: { "content-type": "application/x-ndjson" } });
            }
            return new Response(new ReadableStream({
                start(controller) {
                    const emit = (event: unknown) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"));
                    emitGoalProgress = (toolName, tasks) => emit({ type: "lifecycle", phase: "business", stage: "delegating", toolName, goalTeam: team(tasks) });
                    emit({ type: "session", sessionId: "stream-session", turnId: "stream-turn" });
                    finishGoalProgress = (tasks = [unchecked]) => {
                        emit({ type: "turn_end", ...settlement("stream-turn", tasks) });
                        controller.close();
                    };
                    emitGoalProgress("goal_team_run", [running]);
                },
                cancel() { finishGoalProgress = undefined; },
            }), { headers: { "content-type": "application/x-ndjson" } });
        }
        if (url.pathname.startsWith("/api/")) return ok({});
        return new Response('<link rel="stylesheet" href="/harness.css"><style>body{margin:0}.canvas-node-external-header{display:flex;align-items:center;gap:4px}.canvas-node-title-type-icon,.canvas-node-external-header button[aria-label^="拖动"]{display:none}</style><div id="root"></div><script type="module" src="/harness.js"></script>',
            { headers: { "content-type": "text/html; charset=utf-8" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(path => path && existsSync(path));
    browser = await chromium.launch({ executablePath, headless: true });
}, 45000);

afterAll(async () => { server?.stop(true); await browser?.close(); }, 15000);

function contrast(badge: Locator) {
    return badge.evaluate(button => {
        const context = document.createElement("canvas").getContext("2d")!;
        const luminance = (color: string) => {
            context.clearRect(0, 0, 1, 1);
            context.fillStyle = color;
            context.fillRect(0, 0, 1, 1);
            const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map(channel => {
                const c = channel / 255;
                return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return r * 0.2126 + g * 0.7152 + b * 0.0722;
        };
        const style = getComputedStyle(button);
        const tones = [luminance(style.color), luminance(style.backgroundColor)];
        return (Math.max(...tones) + 0.05) / (Math.min(...tones) + 0.05);
    });
}

for (const dark of [false, true]) {
    test(`canvas badges have readable ${dark ? "dark" : "light"} styles and open the exact archived task`, async () => {
        selectedSession = "main-session";
        activations.length = 0;
        const page = await browser.newPage({ viewport: { width: 900, height: 500 }, reducedMotion: "reduce" });
        page.setDefaultTimeout(5000);
        page.on("pageerror", error => console.error(error.message));
        try {
            await page.goto(server.url.toString() + (dark ? "?dark" : ""));
            const badges = page.locator("[data-goal-progress]");
            await badges.nth(2).waitFor();
            expect(await badges.allTextContents()).toEqual(["进行中", "已阻塞", "未核实"]);
            expect(await page.locator('[data-fixture-node="lookalike"] [data-goal-progress]').count()).toBe(0);
            for (const badge of await badges.all()) expect(await contrast(badge)).toBeGreaterThanOrEqual(4.5);
            const viewport = page.locator("[data-fixture-viewport]");
            const position = await viewport.evaluate(node => getComputedStyle(node).transform);
            const url = page.url();
            const blockedBadge = page.getByRole("button", { name: "已阻塞，查看任务讨论" });
            await blockedBadge.click();
            const blockedDetails = page.locator('[data-goal-discussion-turn="main-turn"] details[data-goal-discussion-task="waiting"]');
            await blockedDetails.locator("summary:focus").waitFor();
            await page.getByRole("button", { name: "测试插件" }).click();
            await page.getByText("插件任务面板").waitFor();
            await blockedDetails.waitFor({ state: "detached" });
            await blockedBadge.click();
            await blockedDetails.locator("summary:focus").waitFor();
            await page.getByText("插件任务面板").waitFor({ state: "detached" });
            expect(activations).toEqual([]);
            const badge = page.getByRole("button", { name: "未核实，查看任务讨论" });
            await badge.focus();
            await badge.press("Enter");
            const details = page.locator('[data-goal-discussion-turn="archive-turn"] details[data-goal-discussion-task="review"]');
            await details.locator("summary:focus").waitFor();
            expect(await details.evaluate(node => (node as HTMLDetailsElement).open)).toBe(true);
            expect(await details.getByText("人设关系需要人工核实").isVisible()).toBe(true);
            expect(activations).toEqual(["archive-session"]);
            expect(await viewport.getAttribute("data-selection")).toBe("lookalike");
            expect(await viewport.evaluate(node => getComputedStyle(node).transform)).toBe(position);
            expect(page.url()).toBe(url);
        } finally { await page.close(); }
    }, 20000);
}

test("media review badges open the exact verdict in the same canvas", async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 500 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    try {
        await page.goto(server.url.toString() + "?media");
        const approved = page.getByRole("button", { name: "质检通过，查看任务讨论" });
        const failed = page.getByRole("button", { name: "质检未通过，查看任务讨论" });
        await approved.waitFor();
        expect(await contrast(approved)).toBeGreaterThanOrEqual(4.5);
        expect(await contrast(failed)).toBeGreaterThanOrEqual(4.5);
        const url = page.url();
        await failed.click();
        const details = page.locator('[data-goal-discussion-turn="media-turn"] details[data-goal-discussion-task="failed"]');
        await details.getByText("实测时长 5167 毫秒").waitFor();
        expect(page.url()).toBe(url);
        expect(await failed.isVisible()).toBe(true);
    } finally { await page.close(); }
}, 20000);

test("active history resolves a live badge with zero settled turns", async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 500 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => console.error(error.message));
    try {
        await page.goto(server.url.toString() + "?live");
        await page.getByRole("button", { name: "进行中，查看任务讨论" }).click();
        const details = page.locator('details[data-goal-discussion-task="running"]');
        await details.locator("summary:focus").waitFor();
        expect(await details.evaluate(node => (node as HTMLDetailsElement).open)).toBe(true);
    } finally { await page.close(); }
}, 20000);

test("delivery and media progress updates change the current node badges before settlement", async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 500 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => console.error(error.message));
    try {
        await page.goto(server.url.toString() + "?stream");
        await page.getByRole("button", { name: "启动测试回合" }).click();
        await page.getByRole("button", { name: "进行中，查看任务讨论" }).waitFor();
        emitGoalProgress!("goal_media_sync", [{ ...running, status: "blocked" }]);
        await page.getByRole("button", { name: "已阻塞，查看任务讨论" }).waitFor();
        emitGoalProgress!("goal_delivery_bind", [unchecked]);
        await page.getByRole("button", { name: "未核实，查看任务讨论" }).click();
        const details = page.locator('details[data-goal-discussion-task="review"]');
        await details.locator("summary:focus").waitFor();
        expect(await details.getByText("人设关系需要人工核实").isVisible()).toBe(true);
        expect(await page.locator('[data-goal-discussion-turn="stream-turn"]').count()).toBe(0);
    } finally { finishGoalProgress?.(); await page.close(); }
}, 20000);

test("dispatch routes isolate specialists, keep the canvas and deliver follow-ups to the archived task", async () => {
    selectedSession = "main-session";
    activations.length = 0;
    dispatchRequests.length = 0;
    followupReceipt = undefined;
    const page = await browser.newPage({ viewport: { width: 1100, height: 680 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    try {
        await page.goto(server.url.toString() + "?dispatchFixture");
        const main = page.getByRole("complementary", { name: "BeefTV Agent" });
        await main.getByText("本轮交付摘要").waitFor();
        expect(await main.getByText("内部制作流程").count()).toBe(0);
        await main.getByRole("button", { name: "生成", exact: true }).waitFor();
        expect(await main.getByText("专员协作中").count()).toBe(0);
        const viewport = page.locator("[data-fixture-viewport]");
        const transform = await viewport.evaluate(node => getComputedStyle(node).transform);
        await main.getByRole("button", { name: "打开调度总台" }).click();
        const hub = page.getByRole("complementary", { name: "Super Agent 调度总台" });
        const archived = hub.getByRole("button", { name: "定向审稿 部分未核实" });
        await archived.click();
        const thread = page.getByRole("complementary", { name: "子 Agent 会话" });
        await thread.getByText("人设关系需要人工核实").waitFor();
        expect(await thread.getByText("只有色彩专员可见的稿件").count()).toBe(0);
        expect(activations).toEqual([]);
        const address = page.url();
        await thread.getByRole("button", { name: "关闭调度总台" }).click();
        await main.getByRole("button", { name: "生成", exact: true }).waitFor();
        await page.goBack();
        await thread.getByText("人设关系需要人工核实").waitFor();
        await page.goBack();
        await hub.getByRole("button", { name: /^色彩方案/ }).click();
        await thread.getByText("只有色彩专员可见的稿件").waitFor();
        await page.goto(address);
        await thread.getByText("人设关系需要人工核实").waitFor();
        const textbox = thread.getByRole("textbox", { name: "补充这项任务的要求" });
        const send = thread.getByRole("button", { name: "发送给专员" });
        await textbox.fill("模拟失效的任务");
        await send.click();
        await thread.getByText(/找不到可返工的原任务|暂时无法发送/).waitFor();
        expect(await textbox.inputValue()).toBe("模拟失效的任务");
        await textbox.fill("请核对最新版");
        await send.click();
        await thread.getByText("已按要求核对最新版").waitFor();
        expect(activations).toEqual([]);
        expect(dispatchRequests).toEqual([expect.objectContaining({
            canvasId: "canvas", sessionId: "archive-session", message: "请核对最新版",
            goalRevision: { sourceTurnId: "archive-turn", taskIds: ["review"], scope: "task" },
        })]);
        await page.reload();
        await thread.getByText("已按要求核对最新版").waitFor();
        await thread.getByText("请核对最新版").waitFor();
        expect(await viewport.evaluate(node => getComputedStyle(node).transform)).toBe(transform);
        await thread.getByRole("button", { name: "打开主对话" }).click();
        await main.getByText("已按要求核对最新版", { exact: true }).waitFor();
        expect(await main.getByText("逐项复核", { exact: false }).count()).toBe(0);
        expect(await main.getByText("内部质检细节").count()).toBe(0);
        expect(await main.getByText("请核对最新版").count()).toBe(0);
        expect(await main.getByText("只有色彩专员可见的稿件").count()).toBe(0);
    } finally {
        await page.close();
        selectedSession = "main-session";
        followupReceipt = undefined;
    }
}, 25000);

test("a media child accepts a change for its original card and shows the result in that conversation", async () => {
    dispatchRequests.length = 0;
    followupReceipt = undefined;
    const page = await browser.newPage({ viewport: { width: 1100, height: 680 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    try {
        await page.goto(new URL("/canvas/media?media&dispatchFixture&dispatch=1", server.url).href);
        await page.getByRole("button", { name: /^样片 passed/ }).click();
        const thread = page.getByRole("complementary", { name: "子 Agent 会话" });
        await thread.getByRole("textbox", { name: "补充这项任务的要求" }).fill("改为固定镜头");
        await thread.getByRole("button", { name: "发送给专员" }).click();
        await thread.getByText("已把原视频卡的镜头设为固定。").waitFor();
        expect(dispatchRequests).toEqual([expect.objectContaining({ canvasId: "media", selectedNodeIds: ["passed"],
            goalRevision: { sourceTurnId: "media-turn", taskIds: ["passed"], scope: "task" } })]);
        await page.reload();
        await thread.getByText("已把原视频卡的镜头设为固定。").waitFor();
    } finally {
        await page.close();
        followupReceipt = undefined;
    }
}, 20000);

test("live dispatch shows the assignee and preserves the task address when its receipt arrives", async () => {
    const page = await browser.newPage({ viewport: { width: 1100, height: 680 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    try {
        await page.goto(new URL("/canvas/stream?stream&dispatchFixture&treeFixture", server.url).href);
        const main = page.getByRole("complementary", { name: "BeefTV Agent" });
        await page.getByRole("button", { name: "启动测试回合" }).click();
        await main.getByText("正在处理创作目标…").waitFor();
        const activeTask = page.getByRole("navigation", { name: "工作区" }).getByRole("link", { name: "港口生成", exact: true });
        await activeTask.click();
        const thread = page.getByRole("complementary", { name: "子 Agent 会话" });
        await thread.getByRole("heading", { name: "港口生成" }).waitFor();
        expect(await activeTask.getAttribute("aria-current")).toBe("page");
        const address = page.url();
        emitGoalProgress!("goal_media_sync", [{ ...running, status: "reviewing" }]);
        await thread.getByText("独立验收中").waitFor();
        finishGoalProgress!([{ ...running, status: "completed", output: "港口图已完成" }]);
        await thread.getByText("港口图已完成").waitFor();
        expect(page.url()).toBe(address);
    } finally { await page.close(); }
}, 20000);


test("each canvas exposes its own stable conversations directly from the project tree", async () => {
    selectedSession = "main-session";
    otherCanvasReads = 0;
    const page = await browser.newPage({ viewport: { width: 1100, height: 680 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    try {
        await page.goto(new URL("/canvas/canvas?dispatchFixture&treeFixture", server.url).href);
        const workspace = page.getByRole("navigation", { name: "工作区" });
        const branch = workspace.getByRole("list", { name: "开场画布的会话" });
        const hub = branch.getByRole("link", { name: "开场画布 · 调度总台" });
        const audit = branch.getByRole("link", { name: "定向审稿", exact: true }).first();
        const color = branch.getByRole("link", { name: "色彩方案", exact: true });
        await color.waitFor();
        expect(otherCanvasReads).toBe(0);
        const expandOther = workspace.getByRole("button", { name: "展开空白画布的会话" });
        await expandOther.click();
        const empty = workspace.getByRole("list", { name: "空白画布的会话" });
        await empty.getByText("暂无任务会话").waitFor();
        expect(await empty.getByRole("link", { name: "定向审稿" }).count()).toBe(0);
        expect(otherCanvasReads).toBe(1);
        await workspace.getByRole("button", { name: "收起空白画布的会话" }).click();
        await empty.waitFor({ state: "detached" });
        const viewport = page.locator("[data-fixture-viewport]");
        const transform = await viewport.evaluate(node => getComputedStyle(node).transform);
        await hub.click();
        await page.getByRole("complementary", { name: "Super Agent 调度总台" }).waitFor();
        expect(await hub.getAttribute("aria-current")).toBe("page");
        const main = branch.getByRole("link", { name: "开场画布 · Super Agent" });
        await main.click();
        await page.getByRole("complementary", { name: "BeefTV Agent" }).getByRole("textbox").waitFor();
        expect(await main.getAttribute("aria-current")).toBe("page");
        await expect(page.getByRole("complementary", { name: "Super Agent 调度总台" }).count()).resolves.toBe(0);
        await color.click();
        const thread = page.getByRole("complementary", { name: "子 Agent 会话" });
        await thread.getByText("只有色彩专员可见的稿件").waitFor();
        expect(await color.getAttribute("aria-current")).toBe("page");
        expect(await hub.getAttribute("aria-current")).toBeNull();
        expect(await workspace.locator('[aria-current="page"]').count()).toBe(1);
        expect(await audit.getAttribute("aria-current")).toBeNull();
        expect(await viewport.evaluate(node => getComputedStyle(node).transform)).toBe(transform);
        const taskUrl = page.url();
        await page.reload();
        await thread.getByText("只有色彩专员可见的稿件").waitFor();
        await color.waitFor();
        expect(page.url()).toBe(taskUrl);
        expect(await color.getAttribute("aria-current")).toBe("page");
        const canvas = workspace.getByRole("link", { name: "开场画布", exact: true });
        await canvas.click();
        await thread.waitFor({ state: "detached" });
        expect(await canvas.getAttribute("aria-current")).toBe("page");
        expect(await color.getAttribute("aria-current")).toBeNull();
    } finally { await page.close(); }
}, 25000);
