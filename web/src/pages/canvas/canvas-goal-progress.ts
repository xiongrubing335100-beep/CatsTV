import { isTaskOutcomeWorking, readNodeTaskOutcome } from "@/lib/task-outcome";
import type { CanvasGoalProgressState } from "@/components/canvas/canvas-node-action-context";
import type { GoalRevision, GoalTask, GoalTeam, SpecialistWrite } from "@/services/api/assistant-goal-team";
import type { AssistantTurn } from "@/services/api/agent-assistant-turn";
import type { CanvasNodeData } from "@/types/canvas";
import { deliveryMatchesNode } from "./canvas-delivery-reviews";

export type GoalTaskLocation = { sessionId: string; turnId?: string; taskId: string };
type GoalNodeProgress = GoalTaskLocation & { state: CanvasGoalProgressState };
type ProgressTurn = Pick<Partial<AssistantTurn>, "agentMode" | "change" | "goalRevision" | "goalTeam" | "cancelled" | "specialistWrites">
    & { turnId: string; undone?: boolean };
type Snapshot = { sessionId: string; team: GoalTeam; revision?: GoalRevision; turnId?: string };
type Claim = { owner: string; receipt: string; version: number; progress?: GoalNodeProgress };

function goalState(task: GoalTask, executing: boolean, node: CanvasNodeData): CanvasGoalProgressState | undefined {
    const outcome = task.media ? readNodeTaskOutcome(node.metadata) : undefined;
    if (task.media && !outcome) return undefined;
    if (task.status === "blocked") return "blocked";
    const review = task.reviewHistory?.at(-1);
    if ((task.status === "completed" || task.status === "failed") && review?.version === task.version && review) {
        const ref = task.deliveryRef;
        if (task.media && outcome?.phase === "ready") {
            if (review.verification === "unchecked") return "unchecked";
            if (task.status === "completed" && review.approved && review.verification === "verified") return "review-passed";
            if (task.status === "failed" && !review.approved && review.verification === "failed") return "review-failed";
        }
        if (!task.media && review.verification === "unchecked" && ref && ref.revision === task.version &&
            deliveryMatchesNode({ task, kind: ref.kind }, node)) return "unchecked";
    }
    if (!executing || (outcome && !isTaskOutcomeWorking(outcome) && outcome.phase !== "ready")) return undefined;
    if (task.status === "running" || task.status === "reviewing" || task.status === "revising" ||
        (task.status === "pending" && isTaskOutcomeWorking(outcome))) return "running";
}

function wasSpecialistWriteUndone(writes: SpecialistWrite[] | undefined, task: GoalTask, nodeId: string) {
    return writes?.some(write => write.undone && write.actor.taskId === task.id &&
        write.actor.revision === task.version && write.nodeIds.includes(nodeId));
}

export function canvasGoalProgress(history: readonly { sessionId: string; turn: ProgressTurn }[], nodes: readonly CanvasNodeData[],
    canvasId: string, live?: Snapshot) {
    const nodesById = new Map(nodes.map(node => [node.id, node]));
    const renderNodes = new Map<string, CanvasNodeData | null>();
    for (const node of nodes) {
        const id = node.metadata?.taskId;
        if (node.type === "video" && id) renderNodes.set(id, renderNodes.has(id) ? null : node);
    }
    const roots = new Map<string, string>();
    const undone = new Set<string>();
    const claims = new Map<string, Claim>();
    const seen = new Set<string>();

    const apply = ({ sessionId, team, revision, turnId }: Snapshot, turn?: ProgressTurn) => {
        const source = team.sourceTurnId ?? revision?.sourceTurnId;
        const root = (source && (roots.get(source) ?? source)) || turn?.turnId || turnId || "";
        if (turn && root) roots.set(turn.turnId, root);
        if (source && undone.has(source)) {
            if (turn) undone.add(turn.turnId);
            return;
        }
        const change = turn?.change;
        const changes = change?.canvasChanges?.length ? change.canvasChanges.filter(item => item.canvasId === canvasId) : change ? [change] : [];
        const deleted = new Set(changes.flatMap(item => item.deletedNodeIds ?? []));
        const modified = new Set(changes.flatMap(item => [...(item.createdNodeIds ?? []), ...(item.updatedNodeIds ?? [])]));
        const edited = revision?.editedNode;
        if (edited) modified.add(edited.nodeId);

        const matches = new Map<string, Array<{ task: GoalTask; node: CanvasNodeData }>>();
        for (const task of team.tasks) {
            const { media, taskId, deliveryRef } = task;
            const node = media ? media.final ? taskId && renderNodes.get(taskId) : media.nodeId && nodesById.get(media.nodeId)
                : deliveryRef && nodesById.get(deliveryRef.nodeId);
            if (!node || deleted.has(node.id) || node.type !== (media?.kind ?? deliveryRef?.kind)) continue;
            if (media && (!taskId || node.metadata?.taskId !== taskId)) continue;
            const candidates = matches.get(node.id) ?? [];
            candidates.push({ task, node });
            matches.set(node.id, candidates);
        }

        for (const id of deleted) claims.delete(id);
        for (const id of modified) if (!matches.has(id)) claims.delete(id);
        for (const [id, candidates] of matches) {
            if (candidates.length !== 1) {
                claims.delete(id);
                continue;
            }
            const { task, node } = candidates[0];
            const prior = claims.get(id);
            const ref = task.deliveryRef;
            const version = task.version ?? 0;
            const owner = JSON.stringify([root, task.id]);
            const receipt = JSON.stringify([owner, id, node.type, task.media ? task.taskId : ref?.revision]);
            const sameOwner = prior?.owner === owner;
            if (sameOwner && prior.version > version) continue;
            if (!task.media && change?.canvasChanges?.length && !changes.length && !sameOwner) continue;
            // Continuations can carry older receipts, even when that turn also moved the node.
            if (seen.has(receipt) && !sameOwner) continue;
            const executing = team.status === "running" && !turn?.cancelled;
            let state = goalState(task, executing, node);
            if (!task.media && ref?.revision !== version) {
                const carried = prior?.receipt === receipt && ref && ref.revision < version;
                if (!carried) state = undefined;
                if (!carried && !sameOwner && !modified.has(id)) continue;
            }
            seen.add(receipt);
            if (wasSpecialistWriteUndone(turn?.specialistWrites, task, id)) state = undefined;
            const receiptId = turn?.turnId ?? turnId;
            const location = receiptId ? { sessionId, turnId: receiptId, taskId: task.id } : { sessionId, taskId: task.id };
            claims.set(id, { owner, receipt, version, progress: state ? { ...location, state } : undefined });
        }
    };

    for (const { sessionId, turn } of history) {
        if (turn.undone) { undone.add(turn.turnId); continue; }
        const team = turn.agentMode === "super" ? turn.goalTeam : undefined;
        if (team) apply({ sessionId, team, revision: turn.goalRevision }, turn);
        else {
            const change = turn.change;
            const changes = change?.canvasChanges?.length ? change.canvasChanges.filter(item => item.canvasId === canvasId) : change ? [change] : [];
            for (const item of changes) {
                for (const id of [...(item.createdNodeIds ?? []), ...(item.updatedNodeIds ?? []), ...(item.deletedNodeIds ?? [])]) claims.delete(id);
            }
        }
    }
    if (live) apply(live);
    return new Map([...claims].flatMap(([id, { progress }]) => progress ? [[id, progress] as const] : []));
}
