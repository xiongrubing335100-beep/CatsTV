import type { AssistantTurn } from "@/services/api/agent-assistant-turn";
import type { GoalRevision, GoalTask } from "@/services/api/assistant-goal-team";
import { goalDeliveryRefs } from "./canvas-delivery-reviews";

function accepted(task: GoalTask) {
    const latest = task.reviewHistory?.at(-1);
    return Boolean(task.status === "completed" && task.version && latest?.approved && latest.version === task.version);
}

/** A matching string alone is insufficient: a delivery must own this exact canvas node. */
export function findGoalTextEdit(turns: (AssistantTurn & { undone?: boolean })[], canvasId: string, nodeId: string, before: string,
    includeUnreviewed = true): GoalRevision | null {
    for (let i = turns.length - 1; i >= 0; i--) {
        const turn = turns[i];
        if (turn.undone) continue;
        const change = turn.change;
        const changes = change?.canvasChanges?.length ? change.canvasChanges.filter(item => item.canvasId === canvasId) : change ? [change] : [];
        if (changes.some(item => item.deletedNodeIds?.includes(nodeId))) return null;
        const written = changes.some(item => item.createdNodeIds?.includes(nodeId) || item.updatedNodeIds?.includes(nodeId));
        const foreign = change?.canvasChanges?.length && !changes.length;
        const bindings = turn.goalTeam ? goalDeliveryRefs(turn.goalTeam).filter(ref => ref.nodeId === nodeId && (ref.kind || !foreign)) : [];
        const edited = turn.goalRevision?.editedNode?.nodeId === nodeId ? turn.goalRevision.editedNode : null;
        if (!written && !bindings.length && !edited) continue;
        if (turn.agentMode !== "super" || bindings.length !== 1) return null;
        const { task, kind, revision } = bindings[0];
        if (kind === "script" || (edited && edited.taskId !== task.id)) return null;
        const current = revision === task.version && accepted(task) && before.trim() && task.output === before;
        const pending = includeUnreviewed && task.version !== undefined && revision <= task.version && edited?.taskId === task.id &&
            task.manualDraftNeedsReview && ["failed", "cancelled", "blocked"].includes(task.status);
        if (!current && !pending) return null;
        const taskId = task.id;
        return { sourceTurnId: turn.turnId, taskIds: [taskId], editedNode: { nodeId, taskId } };
    }
    return null;
}

export type PendingGoalTextEdit = { sessionId: string; nodeId: string; before: string; after: string; revision: GoalRevision };

export function resolvePendingEdit(turns: AssistantTurn[], canvas: string, edit: PendingGoalTextEdit) {
    if (findGoalTextEdit(turns, canvas, edit.nodeId, edit.after, false)) return { state: "already_reviewed" } as const;
    const revision = findGoalTextEdit(turns, canvas, edit.nodeId, edit.before);
    if (!revision || revision.editedNode?.taskId !== edit.revision.editedNode?.taskId) return { state: "stale" } as const;
    if (revision.sourceTurnId !== edit.revision.sourceTurnId) {
        const roots = new Map<string, string>();
        for (const turn of turns) {
            const parent = turn.goalTeam?.sourceTurnId;
            if (turn.goalTeam) roots.set(turn.turnId, parent ? roots.get(parent) ?? parent : turn.turnId);
        }
        if (!roots.has(revision.sourceTurnId) || roots.get(revision.sourceTurnId) !== roots.get(edit.revision.sourceTurnId)) return { state: "stale" } as const;
    }
    return { state: "ready", revision } as const;
}

export function replacePendingEdit(queue: PendingGoalTextEdit[], edit: PendingGoalTextEdit) {
    const same = (item: PendingGoalTextEdit) => item.nodeId === edit.nodeId && item.sessionId === edit.sessionId;
    const prior = queue.find(same);
    const others = queue.filter(item => !same(item));
    const baseline = prior?.after === edit.before ? prior.before : edit.before;
    if (baseline !== edit.after) others.push({ ...edit, before: baseline });
    return others;
}
