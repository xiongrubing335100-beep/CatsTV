import { expect, test } from "bun:test";
import { assistantModelOptions } from "../src/lib/assistant-model";
import { serviceModelProfile } from "../src/lib/model-service-presets";
import { describeModelIssue } from "../src/pages/canvas/assistant-model-issue";
import { refreshServiceDirectory } from "../src/pages/settings/service-model-directory";
import { createModelChannel, defaultConfig, normalizeConfigSnapshot } from "../src/stores/use-config-store";
import { currentModelConnectionReceipt, modelTestStatus, useModelConnectionTests } from "../src/stores/use-model-connection-tests";

const channel = createModelChannel({
    id: "custom-fixture", enabled: true, name: "模拟服务", apiKey: "test-only", baseUrl: "https://example.test",
    models: ["demo", "paused"], disabledModels: ["paused"], modelProfiles: [
        { model: "demo", capability: "text", protocol: "openai-response", routingSource: "user" },
        { model: "paused", capability: "text", protocol: "chat-completion" },
    ],
});

test("manual corrections survive conflicting catalog metadata, save and reload", () => {
    const item = { id: "demo", modelType: "image" as const, supportedEndpointTypes: ["images.generations"] };
    const refreshed = refreshServiceDirectory(channel, { models: ["demo"], catalog: [item] }, []);
    const config = normalizeConfigSnapshot({ config: { ...defaultConfig, channels: [refreshed] } }).config;
    const saved = config.channels.find(c => c.id === channel.id)!;
    expect(serviceModelProfile(saved, item, [])).toMatchObject({ capability: "text", protocol: "openai-response", routingSource: "user" });
    expect(saved.disabledModels).toContain("paused");
    expect(assistantModelOptions(config)).toEqual(["custom-fixture::demo"]);
});

test("probe results are independent, per connection, and cannot silently mark an untested tool as working", () => {
    const { record } = useModelConnectionTests.getState();
    const status = (c = channel) => modelTestStatus(currentModelConnectionReceipt(useModelConnectionTests.getState().receipts, c, "demo"));
    const ok = { success: true, detail: "ok" };
    expect(status()).toBe("未测试");
    record(channel, "demo", ok, "chat");
    expect(status()).toBe("对话通过");
    record(channel, "demo", { success: false, detail: "text", textOnly: true }, "tools");
    expect(status()).toBe("仅对话");
    record(channel, "demo", { success: false, detail: "wrong color" }, "vision");
    expect(status()).toBe("仅对话");
    record(channel, "demo", ok, "tools");
    expect(status()).toBe("可用");
    const withAuth = (authType: string) => ({ ...channel, modelProfiles: channel.modelProfiles!.map(profile => ({ ...profile, authType })) });
    expect(status(withAuth("bearer"))).toBe("可用");
    expect(status(withAuth("none"))).toBe("未测试");
    expect(status({ ...channel, modelProfiles: [{ model: "demo", capability: "text", protocol: "chat-completion" }] })).toBe("未测试");
    expect(status({ ...channel, apiKey: "changed" })).toBe("未测试");
    expect(status({ ...channel, id: "custom-fixture-2" })).toBe("未测试");
    record(channel, "demo", { success: false, detail: "offline" }, "chat");
    expect(status()).toBe("不可用");
});

test("only validated quota amounts appear in the model notice", () => {
    expect(describeModelIssue({ kind: "quota", required: "0.01", available: "0.00" })?.detail).toBe("需要 0.01 积分，当前只有 0.00 积分。");
    expect(describeModelIssue({ kind: "quota", required: "bad", available: "0.00" })?.detail).not.toContain("bad");
    expect(describeModelIssue({ kind: "arbitrary" })).toBeUndefined();
});
