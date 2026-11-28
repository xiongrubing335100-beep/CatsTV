import { expect, test } from "bun:test";
import { findGoalTextEdit, replacePendingEdit, resolvePendingEdit } from "../src/pages/canvas/canvas-goal-text-edit";
import { withDeliveryUndoState } from "../src/pages/canvas/canvas-delivery-reviews";
import type { AssistantTurn } from "../src/services/api/agent-assistant-turn";

const turn: AssistantTurn = {
    turnId: "goal-turn", agentMode: "super", userText: "写脚本", reply: "", selectedNodeIds: [], toolCalls: [], error: null, cancelled: false,
    proposals: [], createdAt: "now", change: { revisionBefore: 0, revisionAfter: 1, createdNodeIds: ["source"], updatedNodeIds: [], createdEdgeIds: [] },
    goalTeam: {
        goal: "短片", status: "completed", tasks: [{
            id: "script", title: "脚本", role: "writer", instruction: "写好故事", dependsOn: [], status: "completed", output: "旧稿",
            version: 2, reviewHistory: [{ version: 2, approved: true, feedback: "交付合格" }],
        }],
        nodeBindings: [{ nodeId: "source", taskId: "script", version: 2 }],
    },
};

test("user edits must match the acknowledged node, approved version and original content", () => {
    expect(findGoalTextEdit([turn], "canvas", "source", "旧稿")).toEqual({
        sourceTurnId: "goal-turn", taskIds: ["script"], editedNode: { nodeId: "source", taskId: "script" },
    });
    expect(findGoalTextEdit([turn], "canvas", "copy", "旧稿")).toBeNull();
    expect(findGoalTextEdit([turn], "canvas", "source", "其他文字")).toBeNull();
    const team = turn.goalTeam!;
    expect(findGoalTextEdit([{ ...turn, goalTeam: { ...team, nodeBindings: [] } }], "canvas", "source", "旧稿")).toBeNull();
    expect(findGoalTextEdit([{ ...turn, goalTeam: { ...team, nodeBindings: [{ nodeId: "source", taskId: "script", version: 1 }] } }], "canvas", "source", "旧稿")).toBeNull();
    expect(findGoalTextEdit([{ ...turn, goalTeam: { ...team, tasks: [{ ...team.tasks[0], reviewHistory: [] }] } }], "canvas", "source", "旧稿")).toBeNull();
    expect(findGoalTextEdit([turn, { ...turn, agentMode: undefined, goalTeam: undefined }], "canvas", "source", "旧稿")).toBeNull();
    expect(findGoalTextEdit([{ ...turn, undone: true }], "canvas", "source", "旧稿")).toBeNull();
});

test("pending manual edits coalesce and reverting to the approved text cancels the pending review", () => {
    const revision = findGoalTextEdit([turn], "canvas", "source", "旧稿")!;
    const first = { sessionId: "one", nodeId: "source", before: "旧稿", after: "第二版", revision };
    const other = { ...first, sessionId: "other" };
    const next = replacePendingEdit([first, other], { ...first, before: "第二版", after: "第三版" });
    expect(next).toEqual([other, { ...first, after: "第三版" }]);
    expect(replacePendingEdit(next, { ...first, before: "第三版", after: "旧稿" })).toEqual([other]);
});

test("a queued third edit uses the exact new receipt produced by the preceding review", () => {
    const original = turn.goalTeam!;
    const next: AssistantTurn = { ...turn, turnId: "second", goalTeam: { ...original, sourceTurnId: turn.turnId,
        tasks: [{ ...original.tasks[0], output: "第二版", version: 3, reviewHistory: [{ version: 3, approved: true, feedback: "通过" }] }],
        nodeBindings: [{ nodeId: "source", taskId: "script", version: 3 }],
    } };
    const revision = findGoalTextEdit([turn], "canvas", "source", "旧稿")!;
    const edit = { sessionId: "one", nodeId: "source", before: "第二版", after: "第三版", revision };
    expect(resolvePendingEdit([turn, next], "canvas", edit)).toEqual({ state: "ready", revision: { ...revision, sourceTurnId: "second" } });
    expect(resolvePendingEdit([turn, next], "canvas", { ...edit, after: "第二版" }).state).toBe("already_reviewed");
    const unrelated = { ...next, goalTeam: { ...next.goalTeam!, sourceTurnId: undefined } };
    expect(resolvePendingEdit([turn, unrelated], "canvas", edit).state).toBe("stale");
});

test("saving a corrected draft reopens its rejected manual review without treating it as approved", () => {
    const original = turn.goalTeam!;
    const revision = findGoalTextEdit([turn], "canvas", "source", "旧稿")!;
    const rejected: AssistantTurn = { ...turn, turnId: "rejected", change: null, goalRevision: revision,
        goalTeam: { ...original, sourceTurnId: turn.turnId, status: "failed",
            tasks: [{ ...original.tasks[0], status: "failed", output: undefined, manualDraftNeedsReview: true,
                version: 3, reviewHistory: [{ version: 3, approved: false, feedback: "补上结尾" }] }],
            nodeBindings: [{ nodeId: "source", taskId: "script", version: 2 }],
        },
    };
    const edit = { sessionId: "one", nodeId: "source", before: "被退回的手改稿", after: "修正结尾", revision };
    const expected = { ...revision, sourceTurnId: "rejected" };
    expect(findGoalTextEdit([turn, rejected], "canvas", "source", edit.before)).toEqual(expected);
    expect(findGoalTextEdit([turn, rejected], "canvas", "copy", edit.before)).toBeNull();
    expect(resolvePendingEdit([turn, rejected], "canvas", edit)).toEqual({ state: "ready", revision: expected });
    const interrupted = { ...rejected, goalTeam: { ...rejected.goalTeam!, tasks: [{ ...rejected.goalTeam!.tasks[0],
        status: "cancelled" as const, reviewHistory: original.tasks[0].reviewHistory,
    }] } };
    expect(resolvePendingEdit([turn, interrupted], "canvas", { ...edit, before: "" })).toEqual({ state: "ready", revision: expected });
});

test("a local undo lets the editor find the restored delivery before history refreshes", () => {
    const original = turn.goalTeam!;
    const second: AssistantTurn = { ...turn, turnId: "second", goalTeam: { ...original, sourceTurnId: turn.turnId,
        nodeBindings: undefined, tasks: [{ ...original.tasks[0], output: "被撤销的稿件", version: 3,
            reviewHistory: [{ version: 3, approved: true, feedback: "通过" }], deliveryRef: { nodeId: "source", kind: "text", revision: 3 } }],
    } };
    const restored = withDeliveryUndoState([turn, second], { second: { undone: true } });
    expect(findGoalTextEdit(restored, "canvas", "source", "旧稿")?.sourceTurnId).toBe(turn.turnId);
});

test("hand edits resolve the explicit ref even when another historical node had the same text", () => {
    const team = turn.goalTeam!;
    const explicit: AssistantTurn = { ...turn, goalTeam: { ...team, tasks: [{ ...team.tasks[0],
        deliveryRef: { nodeId: "canonical", kind: "markdown", revision: 2 },
    }] } };
    expect(findGoalTextEdit([explicit], "canvas", "canonical", "旧稿")?.editedNode?.nodeId).toBe("canonical");
    expect(findGoalTextEdit([explicit], "canvas", "source", "旧稿")).toBeNull();
});
