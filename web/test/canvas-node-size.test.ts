import { expect, test } from "bun:test";

import { fitNodeSize } from "../src/lib/canvas/canvas-node-size";

test("media nodes keep their aspect ratio within the readable-size floor", () => {
    expect(fitNodeSize(1000, 750)).toEqual({ width: 693.3333333333334, height: 520 });
    expect(fitNodeSize(400, 200)).toEqual({ width: 472, height: 236 });
});

test("panoramic and tall media stay inside the node bounds instead of overflowing", () => {
    const wide = fitNodeSize(512, 64);
    expect(wide.width).toBeCloseTo(720);
    expect(wide.height).toBeCloseTo(90);
    const tall = fitNodeSize(100, 1000);
    expect(tall.width).toBeCloseTo(52);
    expect(tall.height).toBeCloseTo(520);
});
