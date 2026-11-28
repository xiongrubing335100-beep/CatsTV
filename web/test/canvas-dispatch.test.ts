import { expect, test } from "bun:test";
import { buildCanvasDispatch, findDispatchTask } from "@/lib/canvas/canvas-dispatch";
import { getCanvasDispatchRoute, setCanvasDispatchRoute } from "@/lib/canvas/canvas-dispatch-route";
import type { GoalTask } from "@/services/api/assistant-goal-team";
import type { DispatchReceipt } from "@/lib/canvas/canvas-dispatch";

const sound: GoalTask = { id: "sound", role: "sound", title: "声音", instruction: "做声音卡", status: "completed", dependsOn: [], version: 1, output: "初版音效" };
const visual: GoalTask = { ...sound, id: "visual", role: "visual", title: "色彩", instruction: "做色彩卡", output: "仅视觉专员结果" };

const receipt = (sessionId: string, turnId: string, partial: Partial<DispatchReceipt["turn"]> = {}): DispatchReceipt => ({
    sessionId, turn: { turnId, agentMode: "super", userText: "创作目标", goalTeam: { goal: "港口短片", status: "completed", tasks: [sound, visual] }, ...partial },
});

test("a specialist's conversation follows the goal lineage and keeps other tasks and sessions out", () => {
    const v2 = { ...sound, version: 2, output: "修改后的声音卡" };
    const revision = receipt("first", "rev", {
        goalRevision: { sourceTurnId: "root", taskIds: ["sound"] }, userText: "铃声推迟",
        goalTeam: { goal: "港口短片", sourceTurnId: "root", status: "completed", tasks: [v2, visual] },
    });
    const failed = receipt("first", "failed", {
        goalTeam: undefined, goalRevision: { sourceTurnId: "rev", taskIds: ["sound"] }, userText: "试另一个方案", error: "无法保存",
    });
    const goals = buildCanvasDispatch([receipt("first", "root"), revision, failed, receipt("first", "unrelated"), receipt("second", "root")]);
    expect(goals).toHaveLength(3);
    const task = findDispatchTask(goals, { sessionId: "first", turnId: "rev", taskId: "sound" })?.thread;
    expect(task?.receiptTurnId).toBe("rev");
    expect(task?.events.map(event => event.kind === "task" ? event.task.output : event.text)).toEqual([
        "初版音效", "铃声推迟", "修改后的声音卡", "试另一个方案", "无法保存",
    ]);
    expect(findDispatchTask(goals, { sessionId: "first", turnId: "root", taskId: "visual" })?.thread.events).toHaveLength(1);
    expect(findDispatchTask(goals, { sessionId: "second", turnId: "root", taskId: "sound" })?.thread.events).toHaveLength(1);
    expect(findDispatchTask(goals, { sessionId: "unknown", turnId: "root", taskId: "sound" })).toBeUndefined();
});

test("a task opened while running keeps its address after settlement and discarded work does not return", () => {
    const root = receipt("session", "root");
    const live = { ...root, turn: { ...root.turn, goalTeam: { ...root.turn.goalTeam!, status: "running" as const, tasks: [{ ...sound, status: "running" as const, output: undefined }] } } };
    const target = { sessionId: "session", turnId: "root", taskId: "sound" };
    expect(findDispatchTask(buildCanvasDispatch([], live), target)?.thread).toMatchObject({ latest: { status: "running" } });
    expect(findDispatchTask(buildCanvasDispatch([], live), target)?.thread.receiptTurnId).toBeUndefined();
    expect(findDispatchTask(buildCanvasDispatch([root], live), target)?.thread).toMatchObject({ receiptTurnId: "root", latest: { status: "completed" } });
    const undone = receipt("session", "root", { undone: true });
    const derived = receipt("session", "child", { goalTeam: { ...root.turn.goalTeam!, sourceTurnId: "root" } });
    expect(buildCanvasDispatch([undone, derived])).toHaveLength(0);
});

test("dispatch waits for confirmation only for the task with a current pending generation order", () => {
    const image: GoalTask = { ...visual, status: "running", media: { kind: "image", nodeId: "image" } };
    const sibling: GoalTask = { ...image, id: "other" };
    const proposal = { proposalId: "quote", kind: "image" as const, nodeIds: ["image"], model: "image", modelKey: "local::image",
        status: "pending" as const, specialist: { taskId: image.id, role: image.role, revision: 1, dependencyVersions: {} } };
    const root = receipt("session", "root", { proposals: [proposal], goalTeam: { goal: "港口短片", status: "running", tasks: [image, sibling] } });
    const waiting = (goals: ReturnType<typeof buildCanvasDispatch>, taskId = image.id) =>
        findDispatchTask(goals, { sessionId: "session", turnId: "root", taskId })?.thread.awaitingGenerationConfirmation;
    expect(waiting(buildCanvasDispatch([root]))).toBe(true);
    expect(waiting(buildCanvasDispatch([root]), sibling.id)).toBe(false);
    expect(waiting(buildCanvasDispatch([root], undefined, id => id === proposal.proposalId))).toBe(false);
    expect(waiting(buildCanvasDispatch([{ ...root, turn: { ...root.turn, proposalsInvalidated: true } }]))).toBe(false);

    const updated = receipt("session", "updated", { goalTeam: undefined, goalRevision: { sourceTurnId: "root", taskIds: [image.id] },
        proposals: [{ ...proposal, status: "submitted" }] });
    const submitted = buildCanvasDispatch([root, updated]);
    expect(waiting(submitted)).toBe(false);
    expect(findDispatchTask(submitted, { sessionId: "session", turnId: "root", taskId: image.id })?.thread)
        .toMatchObject({ production: { turnId: "updated", proposalId: "quote", nodeId: "image" } });
    expect(findDispatchTask(submitted, { sessionId: "session", turnId: "root", taskId: sibling.id })?.thread.production).toBeUndefined();
    const nextDraft = receipt("session", "next", { goalTeam: { ...root.turn.goalTeam!, sourceTurnId: "root", tasks: [{ ...image, version: 2 }] } });
    expect(waiting(buildCanvasDispatch([root, nextDraft]))).toBe(false);
});

test("dispatch addresses round trip without dropping existing canvas options", () => {
    const original = new URLSearchParams("readonly=1&fixture=sample");
    const task = { kind: "task" as const, sessionId: "session:s", turnId: "goal/a", taskId: "t+b" };
    const selected = setCanvasDispatchRoute(original, task);
    expect(getCanvasDispatchRoute(selected)).toEqual(task);
    expect(getCanvasDispatchRoute(setCanvasDispatchRoute(selected, { kind: "hub" }))).toEqual({ kind: "hub" });
    const main = setCanvasDispatchRoute(selected, { kind: "main" });
    expect(getCanvasDispatchRoute(main)).toEqual({ kind: "main" });
    expect(main.has("dispatchTask")).toBe(false);
    expect(main.get("readonly")).toBe("1");
    expect(setCanvasDispatchRoute(selected).toString()).toBe(original.toString());
    expect(getCanvasDispatchRoute(new URLSearchParams("dispatch=1&dispatchTask=orphan"))).toEqual({ kind: "hub" });
});
