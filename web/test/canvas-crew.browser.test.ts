import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { buildAssistantBrowserHarness } from "./helpers/build-assistant-browser-harness";

let browser: Browser, server: ReturnType<typeof Bun.serve>;
beforeAll(async () => {
    const build = await buildAssistantBrowserHarness(import.meta.dir + "/fixtures/canvas-crew-harness.tsx");
    if (!build.success) throw new Error(build.logs.join("\n"));
    const assets = new Map(build.outputs.map(output => ["/" + output.path.split("/").at(-1), output]));
    server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
        const path = new URL(req.url).pathname;
        const file = assets.get(path);
        if (file) return new Response(file, { headers: { "Content-Type": file.type } });
        if (path !== "/") return new Response("missing", { status: 404 });
        return new Response(`<!doctype html><html><head><link rel="stylesheet" href="/canvas-crew-harness.css">
            <style>
                :root { --z-node-toolbar: 3; --foreground: #fff; --muted-foreground: #bbb; --status-success: #80d8aa; }
                body { margin: 0; color: white; background: #151516; font-family:system-ui; }
                #root { display: grid; grid-template-columns: 360px 700px; }
                nav { grid-column: 1 / -1; height: 40px; }
                aside { background: #202020; padding: 16px; }
                main { position: relative; height: 590px; background: #0e0e0e; }
                .node { position:absolute; border: 1px solid #505050; border-radius: 18px; background:#222; color:#aaa; }
            </style></head><body><div id="root"></div><script type="module" src="/canvas-crew-harness.js"></script></body></html>`,
        { headers: { "Content-Type": "text/html" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
        .find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ headless: true }).catch(() => chromium.launch({ headless: true, executablePath }));
}, 30_000);
afterAll(async () => {
    await browser?.close();
    await server?.stop(true);
});

const anchor = ".canvas-crew-anchor";
const step = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
async function view(reducedMotion: "reduce" | "no-preference" = "no-preference") {
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, reducedMotion });
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(3500);
    await page.goto(server.url.href);
    await page.getByText("standby").waitFor().catch(error => { throw new Error(errors.join("\n") || error.message); });
    return { page, errors };
}

test("the same live assignment drives the conversation and the correct canvas coordinates, without blocking input", async () => {
    const { page, errors } = await view();
    try {
        expect(await page.locator(anchor).count()).toBe(0);
        await step(page, "read");
        await page.locator(anchor + '[data-role="super"]').waitFor();
        await step(page, "parallel");
        const image = page.locator(anchor + '[data-role="visual"]');
        await image.waitFor();
        expect(await page.locator(anchor).count()).toBe(2);
        expect(await page.getByRole("listitem").count()).toBe(3);
        expect(await page.getByRole("listitem").allTextContents()).toEqual(["编剧猫整理分镜", "美术猫正在制作关键画面", "声音猫编排起飞段落"]);
        await page.waitForFunction(() => Array.from(document.images).every(img => img.naturalWidth > 0));
        expect(await image.locator(".canvas-crew-cat").evaluate(el => el.getAnimations().length)).toBeGreaterThan(0);
        const before = (await image.boundingBox())!;
        await page.mouse.click(before.x + 26, before.y + 20 + 26);
        await page.getByText("关键画面已点中").waitFor();
        await step(page, "zoom");
        const after = (await image.boundingBox())!;
        expect(after.x - before.x).toBeCloseTo(12, 0);
        expect(after.y - before.y).toBeCloseTo(-20, 0);
        await step(page, "drag");
        const moved = (await image.boundingBox())!;
        expect(moved.x - after.x).toBeCloseTo(37.5, 1);
        expect(moved.y - after.y).toBeCloseTo(13.5, 1);
        await step(page, "disable");
        expect(await image.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
        await step(page, "other");
        expect(await page.locator(anchor + ",.canvas-crew-rows").count()).toBe(0);
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 15000);

test("a blink swaps the face without hiding the cat in the progress row or on its node", async () => {
    const { page, errors } = await view();
    try {
        await step(page, "parallel");
        await page.waitForFunction(() => Array.from(document.images).every(img => img.naturalWidth > 0));
        const cats = page.locator('.canvas-crew-cat:is([data-role="visual"], [data-role="sound"])');
        expect(await cats.count()).toBe(4);
        const cycles = await cats.evaluateAll(elements => elements.map(cat => {
            const img = cat.querySelector("img")!;
            const [animation] = img.getAnimations();
            const period = Number(animation.effect?.getTiming().duration);
            animation.pause();
            const visible = new Set<number>();
            for (let i = 0; i < 100; i++) {
                animation.currentTime = period * (i + 0.5) / 100;
                const style = getComputedStyle(img);
                if (style.opacity !== "1" || img.width !== 8 * img.height) throw new Error("Hidden or stretched face");
                visible.add(-new DOMMatrix(style.transform).m41 / img.height);
            }
            return Array.from(visible).sort();
        }));
        for (const cycle of cycles) expect(cycle).toEqual([1, 3]);
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 15000);

test("first real writes are framed on a blank canvas, then stop clears acknowledgements immediately", async () => {
    const { page, errors } = await view();
    try {
        await step(page, "empty");
        await step(page, "first");
        await page.waitForFunction(() => (document.querySelector(".node") as HTMLElement).offsetLeft > 0);
        await step(page, "second");
        await page.waitForFunction(() => {
            const last = document.querySelectorAll<HTMLElement>(".node")[1];
            return last && last.offsetLeft + last.offsetWidth <= 700;
        });
        await page.locator(anchor + '[data-role="sound"]').waitFor();
        expect(await page.locator(anchor + ":visible").count()).toBe(2);
        expect(await page.getByRole("listitem").allTextContents()).toEqual(["美术猫已写入「关键画面」", "声音猫已写入「配乐」"]);
        expect(await page.locator("aside").textContent()).not.toContain("已创建画布节点");
        await step(page, "stop");
        expect(await page.locator(anchor).count()).toBe(0);
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 15000);

test("committed drafts stay visible during a long read-back, then retire without replaying on history", async () => {
    const { page, errors } = await view();
    try {
        await page.clock.install();
        await step(page, "empty");
        await step(page, "second");
        const done = page.locator(anchor + '[data-state="done"]');
        await done.first().waitFor();
        await page.clock.fastForward(35_000);
        expect(await done.count()).toBe(2);
        expect(await done.locator(".canvas-crew-cat").first().evaluate(el => el.getAnimations().length)).toBe(0);
        await step(page, "settled");
        await page.clock.fastForward(5_000);
        expect(await page.locator(anchor).count()).toBe(0);
        await step(page, "other");
        await step(page, "settled");
        expect(await page.locator(anchor).count()).toBe(0);
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 15000);

test("the user's camera wins over subsequent writes, including on a fresh canvas", async () => {
    const { page, errors } = await view("reduce");
    try {
        await step(page, "empty");
        await step(page, "first");
        const before = await page.locator(".node").first().boundingBox();
        await page.locator("main").click({ position: { x: 20, y: 380 } });
        await step(page, "second");
        expect(await page.locator(".node").first().boundingBox()).toEqual(before);
        expect(await page.locator(anchor + ":visible").count()).toBe(1);
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 15000);

test("a local video job follows confirmation, waiting, error, recovery and return without a fabricated player or filmstrip", async () => {
    const { page, errors } = await view("reduce");
    try {
        await step(page, "draft");
        const badge = page.locator(anchor + '[data-role="director"]');
        await badge.waitFor();
        expect(await badge.getAttribute("data-state")).toBe("confirm");
        expect(await page.locator(".canvas-crew-rows").textContent()).toContain("等待确认");
        await step(page, "submit");
        expect(await badge.getAttribute("data-state")).toBe("working");
        await step(page, "pending");
        expect(await badge.getAttribute("data-state")).toBe("waiting");
        expect(await badge.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
        expect(await page.locator("video, [role=progressbar], .canvas-crew-layer img:not(.canvas-crew-cat img)").count()).toBe(0);
        expect(await page.locator("aside").textContent()).not.toContain("已回填");
        await step(page, "fail");
        expect(await page.locator(anchor).count()).toBe(0);
        expect(await page.locator("aside").textContent()).toContain("生成失败");
        await step(page, "pending");
        expect(await badge.count()).toBe(1);
        await step(page, "done");
        expect(await badge.count()).toBe(0);
        expect(await page.getByRole("listitem").count()).toBe(0);
        await page.locator(".canvas-assistant-thinking-status").click();
        expect(await page.getByRole("listitem").textContent()).toContain("视频已回填");
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 15000);

test("the Super Agent draft keeps its director across a quote and completed broker receipt until the resource is bound", async () => {
    const { page, errors } = await view();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const sent: { id: string; kind: string; provider: string }[] = [];
    const approvals: string[] = [];
    try {
        await page.route("**/api/**", async route => {
            const path = new URL(route.request().url()).pathname;
            const ok = (data: object) => route.fulfill({ json: { code: 0, data } });
            if (path.endsWith("/ui-session")) return ok({ token: "test", expiresAt: new Date(Date.now() + 60000).toISOString() });
            if (path.endsWith("/providers/lovart")) return ok({ available: true, connected: true });
            if (path.endsWith("/jobs")) sent.push(route.request().postDataJSON());
            const job = sent[0];
            if (!job) return ok({});
            const receipt = { id: job.id, provider: job.provider, kind: job.kind };
            if (path.endsWith("/jobs") || (path.endsWith("/jobs/" + job.id) && !approvals.length)) {
                return ok({ ...receipt, state: "awaiting_confirmation", confirmationCredits: 3 });
            }
            if (path.endsWith("/confirm")) {
                approvals.push(path);
                return ok({ ...receipt, state: "running" });
            }
            if (path.endsWith("/jobs/" + job.id)) return ok({ ...receipt, state: "completed", resourceId: "movie" });
            if (path === "/api/resources/movie") {
                await held;
                return ok({ resource: { id: "movie", kind: "video", status: "ready", mimeType: "video/mp4",
                    width: 1280, height: 720, durationMs: 5000, size: 512 } });
            }
            return ok({});
        });
        await step(page, "channel");
        const director = page.locator(anchor + '[data-role="director"][data-node="video"]');
        await director.waitFor();
        await step(page, "生成视频");
        await page.locator(".canvas-crew-label").filter({ hasText: "等待确认费用" }).waitFor();
        expect(await director.getAttribute("data-state")).toBe("confirm");
        const request = page.waitForRequest("**/api/resources/movie");
        await page.getByRole("button", { name: /确认预计 3 积分/ }).click();
        await request;
        expect(await director.getAttribute("data-state")).toBe("waiting");
        expect(await page.locator("aside").textContent()).not.toContain("已回填");
        expect(await page.getByTestId("delivered").textContent()).toBe("");
        release();
        await page.getByTestId("delivered").filter({ hasText: "resource:movie" }).waitFor();
        expect(await director.count()).toBe(0);
        await page.locator(".canvas-assistant-thinking-status").click();
        expect(await page.getByRole("listitem").textContent()).toContain("视频已回填");
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({ provider: "lovart", kind: "video", canvasId: "scene" });
        expect(sent[0]).not.toHaveProperty("assistantTurnId");
        expect(approvals).toEqual(["/api/assistant/local-creation/jobs/" + sent[0].id + "/confirm"]);
        expect(errors).toEqual([]);
    } finally { release(); await page.close(); }
}, 15000);
