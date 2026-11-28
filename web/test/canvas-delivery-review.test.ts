import { expect, test } from "bun:test";
import type { AssistantTurn } from "@/services/api/agent-assistant-turn";
import { canvasDeliveryReviews, reviewForDelivery } from "@/pages/canvas/canvas-delivery-reviews";

function reviewedTurn(turnId: string, version: number, output: string): AssistantTurn & { undone?: boolean } {
    return {
        turnId,
        userText: "为短片写分镜",
        selectedNodeIds: [],
        agentMode: "super",
        reply: "",
        toolCalls: [],
        change: { revisionBefore: version, revisionAfter: version + 1, createdNodeIds: [], updatedNodeIds: ["storyboard"], createdEdgeIds: [] },
        proposals: [],
        error: null,
        cancelled: false,
        createdAt: "2026-11-23T00:00:00Z",
        goalTeam: {
            goal: "准备短片",
            status: "completed",
            nodeBindings: [{ nodeId: "storyboard", taskId: "director", version }],
            tasks: [{ id: "director", title: "短片分镜", role: "director", instruction: "", dependsOn: [], status: "completed", output, version,
                reviewHistory: [{ version, approved: true, feedback: `第 ${version} 稿质检意见` }] }],
        },
    };
}

test("uses the exact review for the current canvas delivery and never applies it to edited text", () => {
    const first = reviewedTurn("first", 1, "初稿");
    const second = reviewedTurn("second", 2, "现稿");
    const reviews = canvasDeliveryReviews([first, second], "canvas");
    expect(reviewForDelivery(reviews, "storyboard", "现稿")?.task.reviewHistory?.at(-1)?.feedback).toBe("第 2 稿质检意见");
    expect(reviewForDelivery(reviews, "storyboard", "初稿")).toBeUndefined();
    expect(reviewForDelivery(reviews, "other", "现稿")).toBeUndefined();
});

test("ignores foreign changes and undone revisions, and invalidates a replaced delivery", () => {
    const first = reviewedTurn("first", 1, "初稿");
    const foreign = reviewedTurn("foreign", 2, "其他画布");
    foreign.change!.canvasChanges = [{ ...foreign.change!, canvasId: "foreign", operationIds: [] }];
    const undone = { ...reviewedTurn("undone", 3, "已撤销"), undone: true };
    const invalidated = { ...reviewedTurn("replacement", 4, "未完成质检") };
    invalidated.goalTeam!.nodeBindings![0]!.version = 3;
    const reviews = canvasDeliveryReviews([first, foreign, undone], "canvas");
    expect(reviewForDelivery(reviews, "storyboard", "初稿")).toBeDefined();
    expect(reviewForDelivery(canvasDeliveryReviews([first, invalidated], "canvas"), "storyboard", "初稿")).toBeUndefined();
});

test("moving a reviewed node keeps its receipt attached to the same text", () => {
    const first = reviewedTurn("first", 1, "初稿");
    const moved = { ...reviewedTurn("moved", 2, ""), agentMode: undefined, goalTeam: undefined };
    expect(reviewForDelivery(canvasDeliveryReviews([first, moved], "canvas"), "storyboard", "初稿")).toBeDefined();
});

test("reads the explicitly bound script using its approved row fields and node kind", () => {
    const output = JSON.stringify({ rows: [{ durationSeconds: 5, plotDescription: "港口起雾", dialogue: "", mustHave: ["灯塔"] }] });
    const turn = reviewedTurn("first", 1, output);
    const task = turn.goalTeam!.tasks[0];
    task.deliveryRef = { nodeId: "script", kind: "script", revision: 1 };
    const reviews = canvasDeliveryReviews([turn], "canvas");
    const rows = [{ durationSeconds: 5, plotDescription: "港口起雾", dialogue: "", mustHave: ["灯塔"], id: "shot-1" }];
    expect(reviewForDelivery(reviews, "script", rows, "script")?.task).toBe(task);
    expect(reviewForDelivery(reviews, "script", output, "text")).toBeUndefined();
    expect(reviewForDelivery(reviews, "script", [{ ...rows[0], durationSeconds: 6 }], "script")).toBeUndefined();
    expect(reviewForDelivery(reviews, "script", [{ ...rows[0], dialogue: "后来手工编辑的台词" }], "script")).toBeUndefined();
    expect(reviewForDelivery(reviews, "storyboard", output, "text")).toBeUndefined();
});

test("a later accepted draft written without a current explicit binding cannot use the old receipt", () => {
    const first = reviewedTurn("first", 1, "重复文字");
    first.goalTeam!.tasks[0].deliveryRef = { nodeId: "storyboard", kind: "markdown", revision: 1 };
    const next = reviewedTurn("next", 2, "重复文字");
    next.goalTeam!.sourceTurnId = "first";
    next.goalTeam!.tasks[0].deliveryRef = { ...first.goalTeam!.tasks[0].deliveryRef };
    expect(reviewForDelivery(canvasDeliveryReviews([first, next], "canvas"), "storyboard", "重复文字", "markdown")).toBeUndefined();
    next.goalTeam!.tasks[0].deliveryRef.revision = 2;
    expect(reviewForDelivery(canvasDeliveryReviews([first, next], "canvas"), "storyboard", "重复文字", "markdown")?.task.version).toBe(2);
});
