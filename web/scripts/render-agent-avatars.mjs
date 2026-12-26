// Run from web with bun scripts/render-agent-avatars.mjs [brand-sprite-directory].
// The approved transparent PNGs are the source artwork. With no directory, check
// the shipped set. Validate the whole set before copying any file into the app.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const destination = fileURLToPath(new URL("../src/assets/agent-avatars/", import.meta.url));
const source = process.argv[2] ?? destination;
const roles = ["super", "writer", "director", "visual", "sound", "editor", "reviewer", "layout", "generalist"];
const strips = roles.map(role => {
    const bytes = readFileSync(resolve(source, role + ".png"));
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", role + " must be a PNG");
    return { role, bytes };
});
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(p => p && existsSync(p));
const browser = await chromium.launch({ executablePath });
try {
    const page = await browser.newPage();
    const portraits = new Set();
    for (const { role, bytes } of strips) {
        const poses = await page.evaluate(async encoded => {
            const image = new Image();
            image.src = "data:image/png;base64," + encoded;
            await image.decode();
            if (image.naturalWidth !== 512 || image.naturalHeight !== 64) throw new Error("Expected eight 64×64 frames");
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 64;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            return Array.from({ length: 8 }, (_, i) => {
                ctx.clearRect(0, 0, 64, 64);
                ctx.drawImage(image, -64 * i, 0);
                const rgba = ctx.getImageData(0, 0, 64, 64).data;
                if (!rgba.some((v, p) => p % 4 === 3 && v)) throw new Error("Empty frame " + i);
                for (let p = 0; p < 64; p++) {
                    for (const edge of [p, 63 * 64 + p, p * 64, p * 64 + 63]) {
                        if (rgba[edge * 4 + 3]) throw new Error("Clipped edge in frame " + i);
                    }
                }
                return canvas.toDataURL();
            });
        }, bytes.toString("base64"));
        assert.equal(new Set(poses).size, 8, role + " must have eight distinct poses");
        assert(!portraits.has(poses[0]), role + " must have its own portrait");
        portraits.add(poses[0]);
    }
} finally {
    await browser.close();
}
if (resolve(source) !== resolve(destination)) {
    for (const { role, bytes } of strips) writeFileSync(resolve(destination, role + ".png"), bytes);
}
console.log("Verified " + strips.length + " agent portraits with 8 poses each.");
