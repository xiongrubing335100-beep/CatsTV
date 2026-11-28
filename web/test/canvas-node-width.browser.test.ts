import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { productCss } from "./fixtures/product-css";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    const bundle = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/canvas-node-width-harness.tsx"],
        target: "browser",
        define: { "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.MODE": '"production"', "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"', "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"', "process.env.NODE_ENV": '"production"' },
        plugins: [{ name: "aliases", setup(builder) {
            builder.onResolve({ filter: /^@\/components\/model-logo$/ }, () => ({ path: "model-logo", namespace: "test-icons" }));
            builder.onLoad({ filter: /.*/, namespace: "test-icons" }, () => ({ contents: "export function ModelLogo() { return null; }", loader: "js" }));
            builder.onResolve({ filter: /^@\// }, args => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
        } }],
    });
    if (!bundle.success) throw new Error(bundle.logs.join("\n"));
    const js = await bundle.outputs.find(output => output.path.endsWith(".js"))!.text();
    const css = await productCss();
    server = Bun.serve({ port: 0, fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/harness.js") return new Response(js, { headers: { "Content-Type": "text/javascript" } });
        if (path === "/harness.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
        return new Response('<!doctype html><link rel="stylesheet" href="/harness.css"><div id="root"></div><script type="module" src="/harness.js"></script>', {
            headers: { "Content-Type": "text/html" },
        });
    } });
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ headless: true, executablePath });
}, 60_000);

afterAll(async () => { await browser?.close(); server?.stop(true); });

async function drag(page: Page, grip: Locator, dx: number, dy: number) {
    const box = await grip.boundingBox({ timeout: 1500 });
    if (!box) throw new Error("未找到可拖动的宽度手柄");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
    await page.mouse.up();
}

for (const [type, ratio] of [["image", 1], ["video", 16 / 9]] as const) {
    test(`${type} 刚加入时宽高正确，左右拖动各自固定另一侧`, async () => {
        const page = await browser.newPage({ viewport: { width: 1150, height: 720 } });
        page.on("pageerror", error => console.error(error.message));
        try {
            await page.goto(new URL(`?type=${type}`, server.url).toString());
            const node = page.locator(`[data-canvas-node-type="${type}"]`);
            await node.waitFor({ timeout: 4500 });
            const initial = (await node.boundingBox())!;
            expect(initial.width / initial.height).toBeCloseTo(ratio, 2);

            await drag(page, node.getByRole("button", { name: "从右侧调整宽度" }), 72, 38);
            const fromRight = (await node.boundingBox())!;
            expect(fromRight.x).toBeCloseTo(initial.x, 1);
            expect(fromRight.width).toBeCloseTo(initial.width + 72, 1);
            expect(fromRight.y).toBeCloseTo(initial.y, 1);
            expect(fromRight.height).toBeCloseTo(initial.height, 1);

            await drag(page, node.getByRole("button", { name: "从左侧调整宽度" }), -52, 29);
            const fromLeft = (await node.boundingBox())!;
            expect(fromLeft.x).toBeCloseTo(fromRight.x - 52, 1);
            expect(fromLeft.x + fromLeft.width).toBeCloseTo(fromRight.x + fromRight.width, 1);
            expect(fromLeft.y).toBeCloseTo(initial.y, 1);
            expect(fromLeft.height).toBeCloseTo(initial.height, 1);
        } finally { await page.close(); }
    }, 10_000);

    test(`${type} 拖宽后仍按素材原比例显示`, async () => {
        const page = await browser.newPage({ viewport: { width: 1150, height: 720 } });
        page.on("pageerror", error => console.error(error.message));
        try {
            await page.goto(new URL(`?type=${type}&result`, server.url).toString());
            const node = page.locator(`[data-canvas-node-type="${type}"]`);
            const media = node.locator("img");
            await media.waitFor({ timeout: 4500 });
            await drag(page, node.getByRole("button", { name: "从右侧调整宽度" }), 120, -30);
            const source = await media.evaluate((element: HTMLImageElement) => ({
                fit: getComputedStyle(element).objectFit,
                ratio: element.naturalWidth / element.naturalHeight,
            }));
            expect(source).toEqual({ fit: "contain", ratio: 2 });
        } finally { await page.close(); }
    }, 10_000);
}
