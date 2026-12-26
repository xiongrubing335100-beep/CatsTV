import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { createModelChannel, defaultConfig } from "@/stores/use-config-store";
import { buildAssistantBrowserHarness } from "./helpers/build-assistant-browser-harness";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
const ids = ["gpt-6-astra", "claude-opus-5-5", "deepseek-v4.1-flash", "glm-5.3", "qwen3.8-flash", "wand-vega-vl-1.0-flash"];
const initial = { ...defaultConfig, assistantModel: "catstv::claude-opus-5-5", channels: [createModelChannel({ id: "catstv", pinned: true, enabled: true, models: ids, modelProfiles: ids.map(model => ({ model, capability: "text", protocol: "chat-completion" })) })] };
let saved = structuredClone(initial);
let writes = 0;
let submitted: string[] = [];
let failSave = false;
let release: (() => void) | undefined;
let holdSave = false;
let connectionState = "disconnected";
let startCalls = 0;
let disconnectCalls = 0;
let catalogReadFailures = 0;
let failFirstStartCatalogRead = false;
let antigravityConnected = false;
let codexConnected = false;
beforeEach(() => { saved = structuredClone(initial); writes = 0; submitted = []; failSave = false; holdSave = false; release = undefined; connectionState = "disconnected"; startCalls = 0; disconnectCalls = 0; catalogReadFailures = 0; failFirstStartCatalogRead = false; codexConnected = antigravityConnected = false; });
beforeAll(async () => {
    const build = await buildAssistantBrowserHarness(`${import.meta.dir}/fixtures/assistant-model-picker-harness.tsx`);
    if (!build.success) throw new Error(build.logs.join("\n"));
    const js = await build.outputs.find(o => o.path.endsWith(".js"))!.text();
    const css = await build.outputs.find(o => o.path.endsWith(".css"))?.text() || "";
    const ok = (data: unknown) => Response.json({ code: 0, data });
    server = Bun.serve({ port: 0, async fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/harness.js") return new Response(js, { headers: { "Content-Type": "application/javascript" } });
        if (path === "/harness.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
        if (path.includes("model-config")) {
            if (req.method === "GET" && catalogReadFailures > 0) { catalogReadFailures--; return Response.json({ code: 500, msg: "Synthetic catalog read failure" }, { status: 500 }); }
            if (req.method === "GET") return ok({ config: saved, revision: writes });
            writes++;
            if (holdSave) await new Promise<void>(resolve => { release = resolve; });
            if (failSave) return Response.json({ code: 500, msg: "Synthetic save failure" }, { status: 500 });
            const body = await req.json(); saved = body.config;
            return ok({ saved: true, revision: writes });
        }
        if (path.endsWith("/catstv/connection/start")) { startCalls++; connectionState = "connected"; saved.assistantModel = "catstv::gpt-6-astra"; if (failFirstStartCatalogRead) { failFirstStartCatalogRead = false; catalogReadFailures = 1; } return ok({ state: connectionState, hasCredential: true }); }
        if (path.endsWith("/catstv/connection/disconnect")) { disconnectCalls++; connectionState = "disconnected"; return ok({ state: connectionState }); }
        if (path.endsWith("/catstv/connection")) return ok({ state: connectionState, hasCredential: connectionState === "connected" || connectionState === "connection_error", catalogFailed: connectionState === "connection_error" });
        if (path.endsWith("/assistant/ui-session")) return ok({ token: "synthetic-only", expiresAt: new Date(Date.now() + 1800000).toISOString() });
        if (path.endsWith("/local-creation/providers/codex")) return ok({ available: true, connected: codexConnected,
            models: codexConnected ? ["gpt-6.3-astra", "gpt-6.1-terra"] : [],
            reasoningEfforts: { "gpt-6.3-astra": ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"], "gpt-6.1-terra": ["low", "high"] },
            defaultReasoningEfforts: { "gpt-6.3-astra": "medium", "gpt-6.1-terra": "low" } });
        if (path.endsWith("/local-creation/providers/antigravity")) return ok({ available: true, connected: antigravityConnected, models: antigravityConnected ? ["gemini-test"] : [] });
        if (path.endsWith("/assistant/status")) {
            const [channelId, id] = saved.assistantModel.split("::");
            return ok({ available: true, model: { channelId, id } });
        }
        if (path.endsWith("/assistant/history")) return ok({ sessionId: "s1", turns: [] });
        if (path.endsWith("/assistant/sessions")) return ok({ sessionId: "s1", sessions: [] });
        if (path.endsWith("/assistant/chat")) { submitted.push(saved.assistantModel); return new Response(JSON.stringify({ type: "turn_end", turnId: "t1", reply: "synthetic", toolCalls: [], proposals: [] }) + "\n"); }
        if (path.startsWith("/api/")) return ok({});
        return new Response('<html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/harness.css"><div id="root"></div><script type="module" src="/harness.js"></script></html>', { headers: { "Content-Type": "text/html" } });
    } });
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p): p is string => Boolean(p && existsSync(p)));
    browser = await chromium.launch({ executablePath, headless: true });
}, 60000);
afterAll(async () => { release?.(); await browser?.close(); server?.stop(true); });

test("default multimodal selection and explicit off persist without changing the main model", async () => {
    connectionState = "connected"; catalogReadFailures = 0;
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    page.setDefaultTimeout(6000);
    page.on("pageerror", error => console.error("multimodal picker page error:", error.message));
    try {
        await page.goto(new URL("/defaults", server.url).toString());
        const row = page.locator('section[aria-labelledby="default-multimodal-title"]');
        const picker = row.getByRole("combobox", { name: "默认多模态模型" });
        await picker.click();
        await page.locator('.ant-select-item-option-content').filter({ hasText: /^wand-vega-vl-1.0-flash/ }).click();
        await page.waitForTimeout(100);
        expect(saved.mediaReviewModel).toBe("catstv::wand-vega-vl-1.0-flash");
        expect(saved.assistantModel).toBe("catstv::claude-opus-5-5");
        await page.reload();
        expect(await row.innerText()).toContain("wand-vega-vl-1.0-flash");
        await picker.click();
        await page.locator('.ant-select-item-option-content').filter({ hasText: /^不使用独立多模态模型$/ }).click();
        await page.waitForTimeout(100);
        expect(saved.mediaReviewModel).toBe("");
        await page.reload();
        expect(await row.innerText()).toContain("不使用独立多模态模型");
    } catch (error) {
        console.error("multimodal picker body:", (await page.locator("body").innerText()).slice(0, 1500));
        throw error;
    } finally { await page.close(); }
}, 30000);

test("assistant opens a searchable dual-column menu and switches channels", async () => {
    saved.channels.push(createModelChannel({ id: "studio", name: "测试渠道", enabled: true, models: ["studio-chat"], modelProfiles: [{ model: "studio-chat", capability: "text", protocol: "chat-completion" }] }));
    const page = await browser.newPage({ viewport: { width: 390, height: 700 } });
    try {
        await page.goto(server.url.toString());
        await page.getByRole("combobox", { name: "助手模型" }).click();
        const menu = page.getByRole("dialog", { name: "选择助手模型" });
        await menu.getByRole("button", { name: "测试渠道" }).click({ timeout: 2500 });
        await menu.getByRole("searchbox", { name: "筛选模型" }).fill("studio");
        await menu.getByRole("option", { name: "studio-chat" }).click();
        await menu.waitFor({ state: "hidden" });
        await page.waitForFunction(() => document.querySelector('[aria-label="助手模型"]')?.textContent?.includes('studio-chat'));
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    } finally { await page.close(); }
}, 30000);

test("assistant selects grouped Codex models, saves supported effort, and excludes disconnected channels", async () => {
    codexConnected = true;
    const page = await browser.newPage({ viewport: { width: 390, height: 700 } });
    page.setDefaultTimeout(3500);
    try {
        await page.goto(server.url.toString());
        const picker = page.getByRole("combobox", { name: "助手模型" });
        const menu = page.getByRole("dialog", { name: "选择助手模型" });
        await picker.click();
        await menu.getByRole("group", { name: "官方与本地工具" }).getByRole("button", { name: "Codex", exact: true }).click();
        await menu.getByRole("searchbox", { name: "筛选模型" }).fill("6.3");
        await menu.getByRole("option", { name: "gpt-6.3-astra", exact: true }).click();
        await page.waitForFunction(() => document.querySelector('[aria-label="助手模型"]')?.textContent?.includes("gpt-6.3-astra"));
        await picker.click();
        const thinking = menu.getByRole("button", { name: "思维强度" });
        const levels = page.getByRole("menu", { name: "思维强度" }).getByRole("menuitemradio");
        await thinking.click();
        await levels.first().waitFor();
        expect(await levels.allTextContents()).toEqual(["跟随 Codex", "低", "中模型默认", "高", "超高", "最高", "Ultra", "持续"]);
        await page.keyboard.press("Escape");
        await levels.first().waitFor({ state: "hidden" });
        expect(await menu.isVisible()).toBe(true);
        await thinking.press("ArrowDown");
        await levels.first().waitFor();
        await page.keyboard.press("End");
        const savedThinking = page.waitForResponse(response => response.url().includes("model-config") && response.request().method() !== "GET");
        await page.keyboard.press("Enter");
        await savedThinking;
        expect(saved.assistantThinkingLevel).toBe("persistent");
        await page.reload();
        await page.setViewportSize({ width: 330, height: 390 });
        await page.getByRole("button", { name: "切换主题" }).click();
        await picker.click();
        await thinking.click();
        await levels.last().waitFor();
        expect(await levels.last().getAttribute("aria-checked")).toBe("true");
        await levels.last().click();
        const switched = page.waitForResponse(response => response.url().includes("model-config") && response.request().method() !== "GET");
        await menu.getByRole("option", { name: "gpt-6.1-terra", exact: true }).click();
        await switched;
        expect(saved.assistantModel).toBe("local-codex::gpt-6.1-terra");
        expect(saved.assistantThinkingLevel).toBeUndefined();
        await picker.click();
        await menu.waitFor();
        expect(await menu.getByRole("button", { name: "Antigravity", exact: true }).count()).toBe(0);
        await thinking.click();
        await levels.first().waitFor();
        expect(await levels.allTextContents()).toEqual(["跟随 Codex", "低模型默认", "高"]);
        expect(await levels.first().getAttribute("aria-checked")).toBe("true");
    } finally { await page.close(); }
}, 30000);

test("cold model discovery keeps the selected local assistant pending until its catalog arrives", async () => {
    saved.assistantModel = "local-codex::gpt-6.3-astra";
    saved.channels = [];
    codexConnected = true;
    const page = await browser.newPage();
    let resume!: () => void;
    const hold = new Promise<void>(resolve => { resume = resolve; });
    try {
        await page.route("**/providers/codex", async route => { await hold; await route.continue(); });
        const reading = page.waitForRequest("**/providers/codex", { timeout: 4000 });
        await page.goto(server.url.toString());
        await reading;
        const picker = page.getByRole("combobox", { name: "助手模型" });
        expect(await picker.innerText()).toContain("正在读取模型");
        resume();
        await picker.filter({ hasText: "gpt-6.3-astra" }).waitFor({ timeout: 4000 });
        expect(writes).toBe(0);
    } finally { resume(); await page.close(); }
}, 12000);

test("local startup ignores the old API placeholder and never polls an unconfigured account", async () => {
    saved.assistantModel = "";
    saved.channels = [createModelChannel({ id: "catstv", pinned: true, name: "CatsTV", baseUrl: "https://beeftv.app" })];
    const page = await browser.newPage();
    let requests = 0;
    page.on("request", request => { if (request.url().includes("/catstv/connection")) requests++; });
    try {
        await page.goto(new URL("/settings", server.url).toString(), { waitUntil: "networkidle" });
        await page.getByRole("combobox", { name: "助手模型" }).waitFor();
        expect(await page.getByRole("region", { name: "CatsTV" }).count()).toBe(0);
        saved.channels.push(createModelChannel({ id: "manual", name: "本机模型", baseUrl: "http://localhost:8000", models: ["chat"] }));
        await page.reload({ waitUntil: "networkidle" });
        await page.getByRole("region", { name: "本机模型" }).waitFor();
        expect(requests).toBe(0);
        expect(writes).toBe(0);
    } finally { await page.close(); }
}, 30000);

test("API access searches services and opens the selected connection's model dialog", async () => {
    saved.channels.push(createModelChannel({ id: "studio", name: "测试渠道", baseUrl: "https://example.test/v1", enabled: true, models: ["studio-chat"] }));
    const page = await browser.newPage({ viewport: { width: 1060, height: 760 } });
    try {
        await page.goto(new URL("/settings", server.url).toString());
        await page.getByRole("searchbox", { name: "搜索服务商" }).fill("测试渠道", { timeout: 2500 });
        await page.getByRole("button", { name: /^测试渠道/ }).click();
        const detail = page.getByRole("dialog", { name: "测试渠道 模型" });
        await detail.waitFor();
        expect(await detail.getByRole("button", { name: "编辑", exact: true }).isVisible()).toBe(true);
        expect(await detail.getByRole("button", { name: "拉取模型", exact: true }).isVisible()).toBe(true);
    } finally { await page.close(); }
}, 30000);

test("per-model changes require saving, survive API disable and reload, and failed toggles roll back", async () => {
    saved.channels = [createModelChannel({
        id: "studio", name: "测试渠道", enabled: true, baseUrl: "https://example.test/v1", apiKey: "demo",
        models: ["studio-chat", "second"],
    })];
    const page = await browser.newPage({ viewport: { width: 390, height: 700 } });
    page.setDefaultTimeout(4500);
    try {
        await page.goto(new URL("/settings", server.url).toString());
        const open = page.getByRole("button", { name: "测试渠道 模型", exact: true });
        const api = page.getByRole("switch", { name: "测试渠道 API" });
        const dialog = page.getByRole("dialog", { name: "测试渠道 模型" });
        const second = dialog.getByRole("switch", { name: "second" });
        await open.click();
        await dialog.getByRole("searchbox", { name: "搜索模型" }).fill("seco");
        expect(await dialog.getByRole("switch").count()).toBe(1);
        await second.click();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await open.click();
        expect(await second.isChecked()).toBe(true);
        await second.click();
        await dialog.getByRole("button", { name: "保存配置" }).click();
        await dialog.waitFor({ state: "hidden" });
        expect(saved.channels[0].disabledModels).toEqual(["second"]);
        await api.click();
        await page.getByRole("switch", { name: "测试渠道 API", checked: false }).waitFor();
        expect(saved.channels[0].enabled).toBe(false);
        expect(saved.channels[0].models).toEqual(["studio-chat", "second"]);
        await page.reload();
        await page.getByRole("switch", { name: "测试渠道 API", checked: false }).waitFor();
        failSave = true;
        const failed = page.waitForResponse(response => response.url().includes("model-config") && response.status() === 500);
        await api.click();
        await failed;
        await page.locator('[aria-label="测试渠道 API"]:enabled').waitFor();
        expect(await api.isChecked()).toBe(false);
        failSave = false;
        await api.click();
        await page.getByRole("switch", { name: "测试渠道 API", checked: true }).waitFor();
        await open.click();
        expect(await second.isChecked()).toBe(false);
        expect(await dialog.getByRole("switch", { name: "studio-chat" }).isChecked()).toBe(true);
    } finally { await page.close(); }
}, 30000);

test("connected account can disconnect and expose the authorization action again", async () => {
    connectionState = "connected"; catalogReadFailures = 0; disconnectCalls = 0;
    const page = await browser.newPage({ viewport: { width: 390, height: 700 } });
    try {
        await page.goto(new URL("/settings", server.url).toString());
        await page.getByRole("button", { name: "断开连接", exact: true }).click();
        const connect = page.locator("button:not(.ant-btn-loading)").filter({ hasText: /^连接 Cat’s TV$/ });
        await connect.waitFor({ timeout: 5000 });
        expect(disconnectCalls).toBe(1);
        expect(connectionState).toBe("disconnected");
        expect(await connect.isEnabled()).toBe(true);
    } finally { await page.close(); }
}, 30000);

test("settings retries failed connected catalog read and retains authorization default intent", async () => {
    connectionState = "disconnected"; catalogReadFailures = 0; failFirstStartCatalogRead = true;
    const page = await browser.newPage(); await page.goto(new URL("/settings", server.url).toString());
    await page.getByRole("button", { name: "连接 Cat’s TV", exact: true }).click();
    const retry = page.getByRole("button", { name: "重试更新模型列表" });
    await retry.waitFor(); await retry.click();
    await retry.waitFor({ state: "hidden" });
    await page.getByRole("combobox", { name: "助手模型" }).click();
    expect(await page.getByRole('option', { selected: true }).innerText()).toContain("gpt-6-astra");
    await page.close();
}, 30000);

test("settings channel retry button finalizes saved credential when connection_error has catalogFailed", async () => {
    connectionState = "connection_error"; catalogReadFailures = 0;
    const page = await browser.newPage();
    try {
        await page.goto(new URL("/settings", server.url).toString());
        const retry = page.getByRole("button", { name: "重试更新模型列表" });
        await retry.waitFor();
        const finalized = page.waitForResponse(response => response.url().endsWith("/catstv/connection/start"));
        await retry.click();
        await finalized;
        expect(startCalls).toBe(1);
    } finally {
        await page.close();
    }
}, 30000);

test("picker keyboard selection persists, respects busy and fits both themes at 390px", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 700 } });
    await page.goto(server.url.toString());
    const picker = page.getByRole("combobox", { name: "助手模型" });
    await picker.focus(); await picker.press("ArrowDown");
    const menu = page.getByRole('dialog', { name: '选择助手模型' });
    await page.getByRole('option', { selected: true }).waitFor();
    expect(await menu.getByRole('option').allTextContents()).toEqual(ids);
    await page.getByRole('option', { selected: true }).focus();
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    expect(saved.assistantModel).toBe("catstv::gpt-6-astra");
    await picker.click();
    await page.getByRole('option', { name: 'qwen3.8-flash', exact: true }).click();
    await page.waitForTimeout(100);
    expect(saved.assistantModel).toBe("catstv::qwen3.8-flash");
    await page.reload(); await page.getByRole("button", { name: "切换忙碌" }).click();
    expect(await picker.isDisabled()).toBe(true);
    for (let i = 0; i < 2; i++) {
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.getByRole("button", { name: "切换主题" }).click();
    }
    await page.close();
}, 30000);

test("models-only local default is selectable and survives reload", async () => {
    saved = { ...defaultConfig, assistantModel: "", textModel: "newapi-local::deepseek-v4-flash:free", channels: [createModelChannel({ id: "newapi-local", models: ["deepseek-v4-flash:free"], apiFormat: "openai" })] };
    const page = await browser.newPage({ viewport: { width: 390, height: 700 } });
    await page.goto(server.url.toString());
    const picker = page.getByRole("combobox", { name: "助手模型" });
    for (let i = 0; i < 2; i++) {
        await picker.click();
        expect(await picker.isDisabled()).toBe(false);
        const option = page.getByRole('dialog', { name: '选择助手模型' }).getByRole('option');
        expect(await option.count()).toBe(1);
        await option.getByText("deepseek-v4-flash:free", { exact: true }).waitFor({ state: "visible", timeout: 3000 });
        expect(await option.getByText("未测试", { exact: true }).isVisible()).toBe(true);
        expect(await picker.getAttribute("title")).toContain(" · deepseek-v4-flash:free");
        await option.click();
        await page.getByRole('dialog', { name: '选择助手模型' }).waitFor({ state: 'hidden' });
        await page.getByRole("button", { name: "切换主题" }).click();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.reload();
    }
    expect(saved.assistantModel).toBe("");
    expect(saved.textModel).toBe("newapi-local::deepseek-v4-flash:free");
    await page.close();
}, 30000);

test("next turn waits for saved selection; failed save cannot dispatch", async () => {
    const page = await browser.newPage(); await page.goto(server.url.toString());
    holdSave = true;
    await page.getByRole("combobox", { name: "助手模型" }).click();
    await page.getByRole('option', { name: 'glm-5.3', exact: true }).click();
    await page.getByRole("button", { name: "发送测试消息" }).click();
    await page.waitForTimeout(100); expect(submitted).toEqual([]);
    expect(await page.getByRole("combobox", { name: "助手模型" }).isDisabled()).toBe(true);
    holdSave = false; release?.();
    await page.waitForTimeout(500); expect({ submitted, error: await page.locator('output').textContent(), saved: saved.assistantModel }).toEqual({ submitted: ["catstv::glm-5.3"], error: "", saved: "catstv::glm-5.3" });
    failSave = true;
    await page.getByRole("combobox", { name: "助手模型" }).click();
    await page.getByRole('option', { name: 'gpt-6-astra', exact: true }).click();
    await page.getByRole("button", { name: "发送测试消息" }).click();
    await page.waitForFunction(() => document.querySelector('output')?.textContent?.includes('没保存成功'));
    expect(submitted).toHaveLength(1); await page.close();
}, 30000);

test("desktop accounts work without any API channel across settings, reload and assistant dispatch", async () => {
    async function waitForModel(read: () => string | undefined, key: string) {
        for (let i = 0; i < 100 && read() !== key; i++) await Bun.sleep(30);
        expect(read()).toBe(key);
    }
    saved = { ...initial, assistantModel: "", textModel: "", channels: [] };
    codexConnected = antigravityConnected = true;
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    try {
        await page.goto(new URL("/defaults", server.url).toString());
        await page.getByRole("combobox", { name: "助手模型" }).click();
        await page.locator('.ant-select-item-option').filter({ hasText: "gemini-test" }).click();
        await waitForModel(() => saved.assistantModel, "local-antigravity::gemini-test");
        await page.goto(server.url.toString());
        const picker = page.getByRole("combobox", { name: "助手模型" });
        await picker.filter({ hasText: "gemini-test" }).waitFor();
        await page.getByText("发送测试消息").click();
        await waitForModel(() => submitted.at(-1), "local-antigravity::gemini-test");
        await picker.click();
        await page.getByRole("searchbox").fill("Codex");
        await page.getByRole("option", { name: "gpt-6.3-astra", exact: true }).click();
        await page.getByText("发送测试消息").click();
        await waitForModel(() => submitted.at(-1), "local-codex::gpt-6.3-astra");
    } finally { await page.close(); }
}, 30000);
