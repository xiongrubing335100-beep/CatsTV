import type { AssistantTurn } from "@/services/api/agent-assistant-turn";
import type { GoalDeliveryKind, GoalTask, GoalTeam } from "@/services/api/assistant-goal-team";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

export type DeliveryReview = { task: GoalTask; kind?: GoalDeliveryKind };
type ReviewTurn = AssistantTurn & { undone?: boolean };
type BoundTask = DeliveryReview & { nodeId: string; revision: number };

export function withDeliveryUndoState(turns: readonly ReviewTurn[], status: Readonly<Record<string, { undone?: boolean }>>) {
    return turns.map(turn => status[turn.turnId]?.undone && !turn.undone ? { ...turn, undone: true } : turn);
}

export function goalDeliveryRefs(team: GoalTeam): BoundTask[] {
    return team.tasks.flatMap<BoundTask>(task => task.deliveryRef ? [{ task, ...task.deliveryRef }] :
        (team.nodeBindings ?? []).filter(binding => binding.taskId === task.id)
            .map(binding => ({ task, nodeId: binding.nodeId, revision: binding.version })));
}

export function canvasDeliveryReviews(turns: readonly ReviewTurn[], canvasId: string) {
    const reviews = new Map<string, DeliveryReview>();
    const lineage = new Map<string, string>();
    const seen = new Set<string>();
    for (const turn of turns) {
        const team = turn.agentMode === "super" ? turn.goalTeam : undefined;
        const source = team?.sourceTurnId;
        const goal = source ? lineage.get(source) ?? source : turn.turnId;
        if (team) lineage.set(turn.turnId, goal);
        if (turn.undone) continue;
        const change = turn.change;
        const changes = change?.canvasChanges?.length ? change.canvasChanges.filter(item => item.canvasId === canvasId) : change ? [change] : [];
        const otherCanvas = change?.canvasChanges?.length && !changes.length;
        const created = changes.flatMap(item => item.createdNodeIds ?? []);
        const written = new Set([...created, ...changes.flatMap(item => item.updatedNodeIds ?? [])]);
        const deleted = new Set(changes.flatMap(item => item.deletedNodeIds ?? []));
        for (const nodeId of deleted) reviews.delete(nodeId);
        for (const nodeId of created) reviews.delete(nodeId);
        const editedNode = turn.goalRevision?.editedNode;
        if (editedNode) reviews.delete(editedNode.nodeId);

        const refs = team ? goalDeliveryRefs(team) : [];
        for (const ref of refs) {
            const { nodeId, task, kind, revision } = ref;
            if (deleted.has(nodeId) || refs.some(other => other !== ref && other.nodeId === nodeId)) continue;
            const changed = written.has(nodeId) || editedNode?.nodeId === nodeId;
            if (!kind && (otherCanvas || (!changed && change))) continue;
            if (changed) reviews.delete(nodeId);
            const latest = task.reviewHistory?.at(-1);
            if (task.status !== "completed" || !task.output || !latest?.approved || revision !== task.version || latest.version !== revision) continue;
            if (kind) {
                // Later turns carry prior receipts. A carried receipt cannot replace a newer owner of the same node.
                const key = JSON.stringify([goal, task.id, nodeId, kind, revision]);
                if (seen.has(key) && !changed) continue;
                seen.add(key);
            }
            reviews.set(nodeId, { task, kind });
        }
    }
    return reviews;
}

export function reviewForDelivery(reviews: ReadonlyMap<string, DeliveryReview>, nodeId: string, content: unknown, kind?: string) {
    const review = reviews.get(nodeId);
    return review && deliveryMatchesContent(review, content, kind) ? review : undefined;
}

export function reviewForDeliveryNode(reviews: ReadonlyMap<string, DeliveryReview>, node: CanvasNodeData) {
    return reviewForDelivery(reviews, node.id, deliveryContent(node), node.type);
}

export function deliveryMatchesNode(review: DeliveryReview, node: CanvasNodeData) {
    return deliveryMatchesContent(review, deliveryContent(node), node.type);
}

function deliveryContent(node: CanvasNodeData) {
    if (node.type === CanvasNodeType.Script) return node.metadata?.storyboard?.rows;
    if (node.type === CanvasNodeType.Text || node.type === CanvasNodeType.Markdown) return node.metadata?.content;
}

function deliveryMatchesContent(review: DeliveryReview, content: unknown, kind?: string) {
    const output = review.task.output;
    if (!output || (review.kind && review.kind !== kind)) return false;
    if (review.kind !== "script") return output === content;
    if (!Array.isArray(content)) return false;
    try {
        const rows: unknown = JSON.parse(output.replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, "$1"))?.rows;
        return Array.isArray(rows) && rows.length === content.length && rows.every((row: unknown, index) =>
            row && typeof row === "object" && Object.entries(row).every(([field, value]) =>
                JSON.stringify(content[index]?.[field]) === JSON.stringify(value)));
    } catch { /* malformed historic drafts cannot describe the saved node */ }
    return false;
}
