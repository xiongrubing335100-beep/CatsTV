import { expect, test } from "bun:test";

const source = await Bun.file(new URL("../src/hooks/use-focus-mode.ts", import.meta.url)).text();

test("专注模式只跟随用户保存的选择，窄窗口不会自动进入", () => {
    expect(source).toContain("const focusMode = userPreference;");
    expect(source).not.toContain("const focusMode = smallScreen || userPreference;");
    expect(source).not.toContain("window.innerWidth < 1024");
    expect(source).toContain('localStorage.getItem(FOCUS_MODE_KEY) === "true"');
});
