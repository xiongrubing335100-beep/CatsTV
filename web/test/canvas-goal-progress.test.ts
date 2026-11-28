import { expect, test } from "bun:test";
import type { AssistantTurn } from "@/services/api/agent-assistant-turn";
import type { GoalTask, GoalTeam } from "@/services/api/assistant-goal-team";
import { fetchingTaskOutcome, readyTaskOutcome, resultTargetUnavailableTaskOutcome } from "@/lib/task-outcome";
import { CanvasNodeType, type CanvasNodeData, type StoryboardRow } from "@/types/canvas";
import { canvasGoalProgress } from "@/pages/canvas/canvas-goal-progress";

function node(id: string, type = CanvasNodeType.Text as CanvasNodeData["type"], metadata?: CanvasNodeData["metadata"]): CanvasNodeData {
    return { id, type, metadata, title: "分镜稿", position: { x: 0, y: 0 }, width: 240, height: 160 };
}

function task(patch: Partial<GoalTask>): GoalTask {
    return { id: "review", title: "分镜稿", role: "director", dependsOn: [], instruction: "", status: "completed", version: 1,
        output: "原稿", deliveryRef: { nodeId: "script", kind: "text", revision: 1 },
        reviewHistory: [{ version: 1, approved: true, verification: "unchecked", feedback: "" }], ...patch };
}

function team(tasks: GoalTask[], sourceTurnId?: string): GoalTeam {
    return { goal: "拍摄短片", status: "running", sourceTurnId, tasks };
}

function turn(turnId: string, goalTeam?: GoalTeam, patch?: Partial<AssistantTurn> & { undone?: boolean }) {
    return { sessionId: "session", turn: { turnId, agentMode: goalTeam ? "super" as const : undefined, goalTeam, ...patch } };
}

test("only exact current text receipts show checks and running revisions follow their own lineage", () => {
    const script = node("script", CanvasNodeType.Text, { content: "原稿" });
    const nodes = [script, node("same-title"), node("wrong-kind", CanvasNodeType.Image)];
    const initial = turn("initial", team([task({})]));
    expect([...canvasGoalProgress([initial], nodes, "canvas")]).toEqual([["script", {
        state: "unchecked", sessionId: "session", turnId: "initial", taskId: "review",
    }]]);
    expect(canvasGoalProgress([initial], [node("script", CanvasNodeType.Image)], "canvas").size).toBe(0);

    const running = team([task({ status: "reviewing", version: 2 })], "initial");
    expect(canvasGoalProgress([initial], nodes, "canvas", { sessionId: "session", team: running }).get("script")).toEqual({
        state: "running", sessionId: "session", taskId: "review",
    });
    expect(canvasGoalProgress([], nodes, "canvas", { sessionId: "session", team: running }).size).toBe(0);

    const replacement = turn("replacement", team([task({ id: "another", version: 3,
        deliveryRef: { nodeId: "script", kind: "text", revision: 3 },
        reviewHistory: [{ version: 3, approved: true, verification: "verified", feedback: "" }],
    })]));
    expect(canvasGoalProgress([initial, replacement, turn("stale", team([task({})], "initial"))], nodes, "canvas").size).toBe(0);
    const moved = { revisionBefore: 3, revisionAfter: 4, createdNodeIds: [], updatedNodeIds: ["script"], createdEdgeIds: [] };
    expect(canvasGoalProgress([initial, replacement, turn("stale", team([task({})], "initial"), { change: moved })], nodes, "canvas").size).toBe(0);
    expect(canvasGoalProgress([initial, { ...replacement, turn: { ...replacement.turn, undone: true } }], nodes, "canvas").get("script")?.turnId).toBe("initial");
});

test("an unchecked text badge follows the reviewed draft and active rechecks still show running", () => {
    const source = turn("initial", team([task({})]));
    const original = node("script", CanvasNodeType.Text, { content: "原稿" });
    const edited = node("script", CanvasNodeType.Text, { content: "手工修改" });
    expect(canvasGoalProgress([source], [original], "canvas").get("script")?.state).toBe("unchecked");
    expect(canvasGoalProgress([source], [edited], "canvas").size).toBe(0);
    const revision = { sourceTurnId: "initial", taskIds: ["review"], editedNode: { nodeId: "script", taskId: "review" } };
    const live = team([task({ status: "reviewing", version: 2, manualDraftNeedsReview: true })], "initial");
    expect(canvasGoalProgress([source], [edited], "canvas", { sessionId: "session", team: live, revision }).get("script")?.state).toBe("running");
    const rejected = turn("rejected", team([task({ status: "failed", version: 2, manualDraftNeedsReview: true,
        reviewHistory: [{ version: 2, approved: false, verification: "unchecked", feedback: "" }] })], "initial"), { goalRevision: revision });
    expect(canvasGoalProgress([source, rejected], [edited], "canvas").size).toBe(0);
    expect(canvasGoalProgress([source, rejected], [original], "canvas").size).toBe(0);
    const accepted = turn("accepted", team([task({ version: 2, output: "手工修改",
        deliveryRef: { nodeId: "script", kind: "text", revision: 2 },
        reviewHistory: [{ version: 2, approved: true, verification: "unchecked", feedback: "" }] })], "initial"), { goalRevision: revision });
    expect(canvasGoalProgress([source, accepted], [edited], "canvas").get("script")?.turnId).toBe("accepted");
});

test("an unchecked storyboard badge follows the saved plan fields, despite normalized row IDs", () => {
    const row = { id: "shot-1", plotDescription: "港口起雾", durationSeconds: 5 };
    const history = [turn("script-turn", team([task({
        deliveryRef: { nodeId: "script", kind: "script", revision: 1 },
        output: JSON.stringify({ rows: [{ plotDescription: row.plotDescription, durationSeconds: row.durationSeconds }] }),
    })]))];
    const storyboard = (durationSeconds: number) => node("script", CanvasNodeType.Script, {
        storyboard: { rows: [{ ...row, durationSeconds } as StoryboardRow],
            visibleColumns: [], referenceNodeIds: [] },
    });
    expect(canvasGoalProgress(history, [storyboard(5)], "canvas").get("script")?.state).toBe("unchecked");
    expect(canvasGoalProgress(history, [storyboard(6)], "canvas").size).toBe(0);
});

test("deletion, an unbound replacement and undone sources cannot leave stale badges", () => {
    const initial = turn("initial", team([task({})]));
    const change = { revisionBefore: 1, revisionAfter: 2, createdNodeIds: [], updatedNodeIds: ["script"], createdEdgeIds: [] };
    const nodes = [node("script")];
    expect(canvasGoalProgress([initial, turn("replace", undefined, { change })], nodes, "canvas").size).toBe(0);
    expect(canvasGoalProgress([initial, turn("delete", undefined, { change: { ...change, updatedNodeIds: [], deletedNodeIds: ["script"] } })], nodes, "canvas").size).toBe(0);
    const undone = { ...initial, turn: { ...initial.turn, undone: true } };
    expect(canvasGoalProgress([undone, turn("carried", team([task({})], "initial"))], nodes, "canvas").size).toBe(0);
});

test("a create-only Super Agent receipt with null update IDs still shows its review", () => {
    const history = [turn("initial", team([task({})]), { change: {
        revisionBefore: 1, revisionAfter: 2, createdNodeIds: ["script"], updatedNodeIds: null, createdEdgeIds: null,
    } })];
    const nodes = [node("script", CanvasNodeType.Text, { content: "原稿" })];
    expect(canvasGoalProgress(history, nodes, "canvas").get("script")?.state).toBe("unchecked");
});

test("an ordinary update with null creation IDs still clears a badge on the edited canvas only", () => {
    const initial = turn("initial", team([task({})]));
    const update = { revisionBefore: 2, revisionAfter: 3, createdNodeIds: null, updatedNodeIds: ["script"], createdEdgeIds: null };
    const edit = (canvasId: string) => turn("edit", undefined, { change: {
        ...update, canvasChanges: [{ ...update, canvasId, operationIds: ["update"] }],
    } });
    const nodes = [node("script", CanvasNodeType.Text, { content: "原稿" })];
    expect(canvasGoalProgress([initial, edit("other-canvas")], nodes, "canvas").get("script")?.state).toBe("unchecked");
    expect(canvasGoalProgress([initial, edit("canvas")], nodes, "canvas").has("script")).toBe(false);
});

test("media progress needs the exact generation ID, target and normalized state, including final video", () => {
    const image = node("image", CanvasNodeType.Image, { taskId: "image-job", taskOutcome: fetchingTaskOutcome() });
    const otherImage = node("other", CanvasNodeType.Image, { taskId: "image-job", taskOutcome: fetchingTaskOutcome() });
    const video = node("video", CanvasNodeType.Video, { taskId: "render-job", taskOutcome: readyTaskOutcome() });
    const tasks = team([
        task({ id: "image", deliveryRef: undefined, status: "running", taskId: "image-job", media: { kind: "image", nodeId: "image" } }),
        task({ id: "film", deliveryRef: undefined, taskId: "render-job", media: { kind: "video", final: true } }),
    ]);
    const input = [turn("render", tasks)];
    expect([...canvasGoalProgress(input, [image, otherImage, video], "canvas")].map(([id, progress]) => [id, progress.state]))
        .toEqual([["image", "running"], ["video", "unchecked"]]);
    const replaced = { ...image, metadata: { ...image.metadata, taskId: "new-job" } };
    const terminal = { ...image, metadata: { ...image.metadata, taskOutcome: resultTargetUnavailableTaskOutcome() } };
    expect(canvasGoalProgress(input, [replaced, otherImage], "canvas").size).toBe(0);
    expect(canvasGoalProgress(input, [terminal], "canvas").size).toBe(0);
    const blocked = [turn("blocked", team([{ ...tasks.tasks[0], status: "blocked" }]))];
    expect(canvasGoalProgress(blocked, [terminal], "canvas").get("image")?.state).toBe("blocked");
    expect(canvasGoalProgress(input, [video, { ...video, id: "same-render" }], "canvas").size).toBe(0);
});

test("a playable media node shows an exact passed or rejected review and drops it after regeneration", () => {
    const mediaNode = node("video", CanvasNodeType.Video, { taskId: "job", taskOutcome: readyTaskOutcome() });
    const media = { kind: "video" as const, nodeId: "video" };
    const makeTurn = (approved: boolean, version = 1) => turn("production", team([task({ id: "shot", media, taskId: "job",
        deliveryRef: undefined, status: approved ? "completed" : "failed",
        reviewHistory: [{ version, approved, verification: approved ? "verified" : "failed", source: "rules", feedback: "规格检查" }],
    })]));
    expect(canvasGoalProgress([makeTurn(true)], [mediaNode], "canvas").get("video")?.state).toBe("review-passed");
    expect(canvasGoalProgress([makeTurn(false)], [mediaNode], "canvas").get("video")?.state).toBe("review-failed");
    expect(canvasGoalProgress([makeTurn(false, 0)], [mediaNode], "canvas").size).toBe(0);
    const replaced = { ...mediaNode, metadata: { taskId: "next-job", taskOutcome: readyTaskOutcome() } };
    const fetching = { ...mediaNode, metadata: { taskId: "job", taskOutcome: fetchingTaskOutcome() } };
    expect(canvasGoalProgress([makeTurn(false)], [replaced], "canvas").size).toBe(0);
    expect(canvasGoalProgress([makeTurn(false)], [fetching], "canvas").size).toBe(0);
});
