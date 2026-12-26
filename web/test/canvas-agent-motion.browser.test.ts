import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/canvas-agent-motion-harness.tsx"],
        target: "browser",
        define: { "process.env.NODE_ENV": '"production"' },
    });
    if (!build.success) throw new Error(build.logs.join("\n"));
    const outputs = new Map(build.outputs.map(output => ["/" + output.path.split("/").at(-1), output]));
    server = Bun.serve({ port: 0, fetch(request) {
        const file = outputs.get(new URL(request.url).pathname);
        if (file) return new Response(file, { headers: { "Content-Type": file.type } });
        return new Response(`<!doctype html><html><head><link rel="stylesheet" href="/canvas-agent-motion-harness.css">
            <style>
                :root { --z-node: 10; --z-node-toolbar: 50; --z-canvas-overlay-active: 150; }
                body { margin: 0; }
                .motion-harness { display: grid; grid-template-columns: 180px 1fr; }
                .workspace-project-tree-conversations { padding: 16px; list-style: none; margin: 0; }
                .workspace-project-tree-conversations a { display: flex; height: 40px; align-items: center; }
                .workspace-project-tree-conversations .canvas-team-avatar { --sprite-size: 17px; }
                #viewport { position: relative; height: 525px; overflow: hidden; border: 0; }
                [data-canvas-world-layer], [data-canvas-world-raster-layer] { position: absolute; transform-origin: 0 0; }
                .fixture-node { position: absolute; background: #ddd; }
                footer { grid-column: 1 / -1; }
            </style></head><body><div id="root"></div><script type="module" src="/canvas-agent-motion-harness.js"></script></body></html>`,
        { headers: { "Content-Type": "text/html" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
        .find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ headless: true }).catch(() => chromium.launch({ headless: true, executablePath }));
}, 30_000);

afterAll(async () => {
    await server?.stop(true);
    await browser?.close();
});

const writing = '[data-agent-badge="writing"]';
const steerTrigger = `${writing} [data-agent-steer-trigger]`;
const steerForm = "[data-agent-steer-form]";
const steerInput = "[data-agent-steer-input]";

async function steerPage(reducedMotion: "reduce" | "no-preference" = "reduce") {
    const page = await browser.newPage({ viewport: { width: 650, height: 620 }, reducedMotion });
    page.setDefaultTimeout(3500);
    await page.goto(new URL("?steer", server.url).toString());
    return page;
}

function streamUpdate(page: Page, id: string) {
    return page.locator(`#${id}`).evaluate(button => (button as HTMLButtonElement).click());
}

async function expectAnchor(page: Page, nodeId: string) {
    await page.waitForFunction(({ selector, nodeId }) => {
        const sprite = document.querySelector(`${selector} .canvas-agent-motion-sprite`)?.getBoundingClientRect();
        const node = document.querySelector(`[data-node-id="${nodeId}"]`)?.getBoundingClientRect();
        if (!sprite || !node) return false;
        return Math.abs(sprite.left + sprite.width / 2 - (node.left + node.width / 2)) < 1 &&
            Math.abs(sprite.top + sprite.height / 2 - (node.top - 8)) < 1;
    }, { selector: writing, nodeId }, { timeout: 2000 });
}

test("left rail icons launch in the body overlay and land on nodes through live zoom and drag", async () => {
    const page = await browser.newPage({ viewport: { width: 1120, height: 620 } });
    page.setDefaultTimeout(3500);
    try {
        await page.goto(server.url.toString());
        const portraits = page.locator("[data-agent-source-id] img");
        await portraits.nth(1).waitFor();
        const sources = await portraits.evaluateAll(images => Promise.all(images.map(async element => {
            const image = element as HTMLImageElement;
            await image.decode();
            return { src: image.currentSrc, size: [image.naturalWidth, image.naturalHeight] };
        })));
        expect(sources.map(item => item.size)).toEqual([[512, 64], [512, 64]]);
        expect(sources[0].src).not.toBe(sources[1].src);
        await page.evaluate(() => {
            const starts = new Map<string, number>();
            (window as Window & { starts?: Map<string, number> }).starts = starts;
            new MutationObserver(() => {
                for (const badge of document.querySelectorAll<HTMLElement>('[data-motion-state="flying"]')) {
                    if (badge.dataset.agentBadge && !starts.has(badge.dataset.agentBadge)) starts.set(badge.dataset.agentBadge, performance.now());
                }
            }).observe(document.body, { attributes: true, childList: true, subtree: true });
        });
        await page.locator("#dispatch").click();
        const source = page.locator('[data-agent-source-id="writing"]');
        await source.and(page.locator("[data-agent-dispatched]")).waitFor();
        const flying = page.locator(`body > .canvas-agent-motion-flight > ${writing}[data-motion-state="flying"] .canvas-agent-motion-sprite`);
        await flying.waitFor();
        expect(await flying.locator("img").getAttribute("src")).toBe(await source.locator("img").getAttribute("src"));
        await page.locator(`#viewport ${writing}[data-motion-state="landed"] .canvas-agent-motion-sprite`).waitFor();
        expect(await page.locator(steerTrigger).count()).toBe(0);
        const gap = await page.evaluate(() => {
            const times = (window as Window & { starts: Map<string, number> }).starts;
            return times.get("parallel")! - times.get("writing")!;
        });
        expect(gap).toBeGreaterThanOrEqual(120);
        expect(gap).toBeLessThan(235);
        for (const zoom of [50, 100, 150]) {
            await page.locator(`#zoom-${zoom}`).click();
            await expectAnchor(page, "a");
        }
        await page.locator("#drag").click();
        await expectAnchor(page, "a");
    } finally {
        await page.close();
    }
});

test("a badge follows its dragged card while waiting for an offscreen hop", async () => {
    const page = await browser.newPage({ viewport: { width: 1120, height: 620 } });
    page.setDefaultTimeout(3500);
    try {
        await page.goto(server.url.toString());
        await page.locator("#dispatch").click();
        const atA = page.locator(`${writing}[data-agent-target="a"][data-motion-state="landed"]`);
        await atA.locator(".canvas-agent-motion-sprite").waitFor();
        await page.locator("#drag").click();
        await expectAnchor(page, "a");
        await page.locator("#real").click();
        await page.getByText("接着整理这张", { exact: true }).waitFor();
        await page.locator("#drag-further").click();
        await expectAnchor(page, "a");

        const launchOffset = await atA.evaluateHandle(element => {
            const offset = { x: Infinity, y: Infinity };
            const observer = new MutationObserver(() => {
                if (element.getAttribute("data-motion-state") !== "hopping") return;
                const badge = element.getBoundingClientRect();
                const card = document.querySelector('[data-node-id="a"]')!.getBoundingClientRect();
                offset.x = badge.left - card.left - card.width / 2;
                offset.y = badge.top - card.top + 8;
                observer.disconnect();
            });
            observer.observe(element, { attributes: true, attributeFilter: ["data-motion-state"] });
            return offset;
        });
        await page.locator("#drop").click();
        await page.locator(`${writing}[data-agent-target="b"][data-motion-state="landed"] .canvas-agent-motion-sprite`).waitFor();
        await expectAnchor(page, "b");
        const offset = await launchOffset.jsonValue();
        expect(Math.abs(offset.x)).toBeLessThan(1);
        expect(Math.abs(offset.y)).toBeLessThan(1);
    } finally {
        await page.close();
    }
});

test("a queued placeholder yields to a real card, with a camera pan, same badge, and completion hold", async () => {
    const page = await browser.newPage({ viewport: { width: 1120, height: 620 } });
    page.setDefaultTimeout(3500);
    try {
        await page.goto(server.url.toString());
        await page.locator("#queue").click();
        await page.locator('[data-agent-placeholder="writing"]').waitFor();
        expect(await page.locator(writing).count()).toBe(0);
        await page.locator("#start-ghost").click();
        const initialBadge = await page.locator(`${writing}[data-motion-state="landed"]`).elementHandle();
        await page.locator("#real").click();
        await page.locator('[data-agent-placeholder="writing"]').waitFor({ state: "detached" });
        await page.locator(`${writing}[data-motion-state="hopping"] .canvas-agent-motion-sprite`).waitFor();
        await page.locator(`${writing}[data-agent-target="b"][data-motion-state="landed"] .canvas-agent-motion-sprite`).waitFor();
        expect(await initialBadge!.evaluate(element => element.isConnected && element.getAttribute("data-agent-target") === "b")).toBe(true);
        await expectAnchor(page, "b");
        await initialBadge!.evaluate(element => {
            const times: Record<string, number> = {};
            (window as Window & { completionTimes?: typeof times }).completionTimes = times;
            new MutationObserver(() => {
                const state = element.getAttribute("data-motion-state");
                if (state) times[state] ??= performance.now();
            }).observe(element, { attributes: true, attributeFilter: ["data-motion-state"] });
        });
        await page.locator("#done").click();
        await page.locator(writing).waitFor({ state: "detached" });
        const hold = await page.evaluate(() => {
            const times = (window as Window & { completionTimes: Record<string, number> }).completionTimes;
            return times.leaving - times.done;
        });
        expect(hold).toBeGreaterThanOrEqual(380);
    } finally {
        await page.close();
    }
});

test("reduced motion lands directly and analysis stays off the canvas", async () => {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    page.setDefaultTimeout(3500);
    try {
        await page.goto(server.url.toString());
        await page.locator("#dispatch").click();
        await page.locator(`${writing}[data-motion-state="landed"] .canvas-agent-motion-sprite`).waitFor();
        expect(await page.locator(".canvas-agent-motion-flight [data-agent-badge]").count()).toBe(0);
        await expectAnchor(page, "a");
        await page.locator("#analysis").click();
        await page.locator(writing).waitFor({ state: "detached" });
        expect(await page.locator("[data-agent-badge]").count()).toBe(0);
    } finally {
        await page.close();
    }
});

test("crew radar shows active members and focuses placeholders and saved nodes", async () => {
    const page = await browser.newPage({ viewport: { width: 1120, height: 620 } });
    page.setDefaultTimeout(3500);
    try {
        await page.goto(server.url.toString());
        const radar = page.getByRole("group", { name: "剧组雷达" });
        await page.locator("#queue").click();
        await page.locator('[data-agent-placeholder="writing"]').waitFor();
        expect(await radar.count()).toBe(0);

        await page.locator("#start-ghost").click();
        await radar.getByRole("status").getByText("1 位成员工作中").waitFor();
        await radar.getByRole("button", { name: /定位到\s+即将创建的卡/ }).press("Enter");
        const centered = async (selector: string) => {
            await page.waitForFunction(selector => {
                const node = document.querySelector(selector)?.getBoundingClientRect();
                const viewport = document.querySelector("#viewport")?.getBoundingClientRect();
                return node && viewport && Math.abs(node.left + node.width / 2 - viewport.left - viewport.width / 2) < 2 &&
                    Math.abs(node.top + node.height / 2 - viewport.top - viewport.height / 2) < 2;
            }, selector);
        };
        await centered('[data-agent-placeholder="writing"]');

        await page.locator("#dispatch").click();
        await radar.getByRole("status").getByText("2 位成员工作中").waitFor();
        expect(await radar.getByRole("button").count()).toBe(2);

        await page.locator("#real").click();
        const real = radar.getByRole("button", { name: "定位到 b" });
        await real.waitFor();
        await page.locator(`${writing}[data-agent-target="b"][data-motion-state="landed"] .canvas-agent-motion-sprite`).waitFor();
        await page.locator("#zoom-100").click();
        await real.click();
        await centered('[data-node-id="b"]');

        await page.locator("#done").click();
        await radar.waitFor({ state: "detached" });
        await page.locator("#analysis").click();
        expect(await radar.count()).toBe(0);
    } finally {
        await page.close();
    }
});

test("the landed sprite opens with the keyboard and shields canvas shortcuts until Escape", async () => {
    const page = await steerPage();
    try {
        await streamUpdate(page, "start-ghost");
        const trigger = page.getByRole("button", { name: /插话.*即将创建的卡/ });
        await trigger.waitFor();
        await trigger.focus();
        await page.keyboard.press("Enter");
        const input = page.getByRole("textbox", { name: "给当前任务的指令" });
        expect(await input.evaluate(element => document.activeElement === element)).toBe(true);
        expect(await trigger.getAttribute("aria-expanded")).toBe("true");
        await input.fill("abc");
        await input.press("End");
        await input.press("Backspace");
        await input.press("Delete");
        await input.press("Control+s");
        await input.hover();
        await page.mouse.wheel(0, 120);
        expect(await input.inputValue()).toBe("ab");
        const cancel = page.getByRole("button", { name: "取消插话" });
        await cancel.focus();
        await cancel.dispatchEvent("paste", { bubbles: true, cancelable: true });
        await input.press("Escape");
        expect(await page.locator(steerForm).count()).toBe(0);
        expect(await trigger.evaluate(element => document.activeElement === element)).toBe(true);
        expect(await page.locator("#canvas-events").textContent()).toBe("[]");

        await trigger.click();
        expect(await page.locator(steerInput).inputValue()).toBe("");
        await page.locator("#canvas-main").focus();
        await page.keyboard.press("Delete");
        expect(await page.locator("#canvas-events").textContent()).toBe("[]");
        await page.locator(steerInput).press("Escape");
        await page.locator("#canvas-main").focus();
        await page.keyboard.press("Delete");
        await page.waitForFunction(() => document.querySelector("#canvas-events")?.textContent === '["delete"]');
    } finally {
        await page.close();
    }
});

test("an unresolved submission blocks repeats and a failed retry reuses its request ID", async () => {
    const page = await steerPage();
    try {
        await streamUpdate(page, "start-ghost");
        await page.locator(steerTrigger).click();
        const input = page.locator(steerInput);
        const form = page.locator(steerForm);
        const send = form.getByRole("button", { name: "发送指令" });
        await input.fill("   ");
        await input.press("Enter");
        expect(await page.locator("#steer-calls").textContent()).toBe("[]");
        await input.fill("  保留原有标题  ");
        await input.press("Enter");
        expect(await form.getAttribute("aria-busy")).toBe("true");
        expect(await send.isDisabled()).toBe(true);
        await input.press("Enter");
        const calls = async () => JSON.parse((await page.locator("#steer-calls").textContent())!);
        const firstCall = (await calls())[0];
        expect(firstCall).toEqual({
            projectId: "goal", taskId: "writing", revision: 1, instruction: "保留原有标题", requestId: expect.any(String),
        });
        expect(firstCall.requestId.length).toBeGreaterThan(0);
        expect(await calls()).toHaveLength(1);

        await streamUpdate(page, "steer-fail");
        await form.getByRole("alert").getByText("任务暂时无法修改").waitFor();
        await send.click();
        expect(await calls()).toEqual([firstCall, firstCall]);
        await streamUpdate(page, "steer-fail");
        await form.getByRole("alert").waitFor();
        await input.fill("缩短第二段");
        await input.press("Enter");
        const updated = (await calls())[2];
        expect(updated.instruction).toBe("缩短第二段");
        expect(updated.requestId).not.toBe(firstCall.requestId);
        await streamUpdate(page, "steer-success");
        await form.waitFor({ state: "detached" });
        expect(await page.locator(steerTrigger).evaluate(element => document.activeElement === element)).toBe(true);
    } finally {
        await page.close();
    }
});

test("the open draft follows a new target and submits against the latest card", async () => {
    const page = await steerPage("no-preference");
    try {
        await streamUpdate(page, "start-ghost");
        await page.locator(steerTrigger).click();
        const input = page.locator(steerInput);
        await input.fill("保留镜头长度");
        await streamUpdate(page, "real");
        await page.locator(`${writing}[data-motion-state="hopping"] .canvas-agent-motion-sprite`).waitFor();
        expect(await input.evaluate(element => document.activeElement === element)).toBe(true);
        await page.locator(`${writing}[data-agent-target="b"] [data-agent-steer-trigger]`).waitFor();
        await expectAnchor(page, "b");
        expect(await input.inputValue()).toBe("保留镜头长度");
        expect(await input.evaluate(element => document.activeElement === element)).toBe(true);
        await page.waitForFunction(({ form, trigger }) => {
            const panel = document.querySelector(form)?.getBoundingClientRect();
            const badge = document.querySelector(trigger)?.getBoundingClientRect();
            const canvas = document.querySelector("#viewport")?.getBoundingClientRect();
            return panel && badge && canvas && panel.top > badge.bottom &&
                panel.left >= canvas.left && panel.right <= canvas.right &&
                Math.abs((panel.left + panel.right) / 2 - (badge.left + badge.right) / 2) < 2 &&
                document.elementFromPoint(panel.left + panel.width / 2, panel.top + panel.height / 2)?.closest(form);
        }, { form: steerForm, trigger: steerTrigger });
        await input.press("Enter");
        expect(JSON.parse((await page.locator("#steer-calls").textContent())!)[0]).toMatchObject({
            taskId: "writing", revision: 1, targetNodeId: "b", instruction: "保留镜头长度",
        });
    } finally {
        await page.close();
    }
});

test("a fresh assignment can resume on the same task after its previous badge has fully left", async () => {
    const page = await steerPage();
    try {
        await streamUpdate(page, "real");
        await page.locator(steerTrigger).waitFor();
        await streamUpdate(page, "done");
        await page.locator(writing).waitFor({ state: "detached" });
        await streamUpdate(page, "start-ghost");
        await page.locator(steerTrigger).click();
        expect(await page.locator(steerInput).inputValue()).toBe("");
        await streamUpdate(page, "cancel-task");
        await page.locator(steerForm).waitFor({ state: "detached" });
    } finally {
        await page.close();
    }
});

test("revision changes, completion and cancellation close the editor even with a request in flight", async () => {
    const page = await steerPage();
    try {
        await streamUpdate(page, "start-ghost");
        await page.locator(steerTrigger).click();
        await page.locator(steerInput).fill("旧修订的指令");
        await page.locator(steerInput).press("Enter");
        expect(await page.locator(steerForm).getAttribute("aria-busy")).toBe("true");
        await streamUpdate(page, "revision");
        await page.locator(steerForm).waitFor({ state: "detached" });
        expect(await page.locator("#canvas-main").evaluate(element => document.activeElement === element)).toBe(true);
        await page.locator(steerTrigger).click();
        await streamUpdate(page, "steer-fail");
        expect(await page.locator(steerInput).inputValue()).toBe("");
        expect(await page.locator(steerForm).getByRole("alert").count()).toBe(0);
        await streamUpdate(page, "done");
        await page.locator(steerForm).waitFor({ state: "detached" });
        expect(await page.locator(steerTrigger).count()).toBe(0);

        await streamUpdate(page, "start-ghost");
        await page.locator(steerTrigger).click();
        await streamUpdate(page, "cancel-task");
        await page.locator(steerForm).waitFor({ state: "detached" });
        await streamUpdate(page, "analysis");
        expect(await page.locator("[data-agent-steer-trigger]").count()).toBe(0);
    } finally {
        await page.close();
    }
});
