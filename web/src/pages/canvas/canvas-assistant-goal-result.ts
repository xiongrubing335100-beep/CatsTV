import type { GoalTask, GoalTeam } from "@/services/api/assistant-goal-team";
import { assistantVisibleReply } from "./canvas-assistant-copy";
import { goalDeliveryRefs } from "./canvas-delivery-reviews";

function approvedDraft(task: GoalTask | undefined): string | undefined {
    if (!task) return;
    const review = task.reviewHistory?.at(-1);
    if (task.media || task.status !== "completed" || review?.approved !== true ||
        review.version !== task.version || review.verification === "failed") return;
    return task.output?.trim() || undefined;
}

/** Internal snapshots are authoritative for what was accepted and written. */
export function canvasAssistantGoalResult(team: GoalTeam | undefined, source: GoalTeam | undefined, textTargetId?: string) {
    if (!team?.tasks?.length) return;
    const inputs = new Set(team.tasks.flatMap(task => task.dependsOn ?? []));
    const prior = new Map(source?.tasks.map(task => [task.id, task]));
    const refs = goalDeliveryRefs(team);
    const priorRefs = source ? goalDeliveryRefs(source) : [];
    const text: { id: string; title: string; output: string; script: boolean }[] = [];
    const nodeIds = new Set<string>();

    for (const task of team.tasks) {
        const before = prior.get(task.id);
        if (task.media) {
            if (task.status === "completed" && task.media.nodeId && task.taskId && task.taskId !== before?.taskId) {
                nodeIds.add(task.media.nodeId);
            }
            continue;
        }
        const output = approvedDraft(task);
        if (!output) continue;
        const bound = refs.filter(ref => ref.task.id === task.id && ref.revision === task.version);
        const previousNodes = priorRefs.filter(ref => ref.task.id === task.id && ref.revision === before?.version);
        const changed = task.version !== before?.version || output !== approvedDraft(before);
        for (const ref of bound) {
            if (changed || !previousNodes.some(previous => previous.nodeId === ref.nodeId)) nodeIds.add(ref.nodeId);
        }
        const publicDelivery = textTargetId ? bound.some(ref => ref.nodeId === textTargetId) : !bound.length;
        if (publicDelivery && !inputs.has(task.id) && changed) {
            text.push({ id: task.id, title: task.title, output, script: task.deliveryKind === "script" });
        }
    }
    return { text, nodeIds: [...nodeIds] };
}

export function assistantPublicDecision(reply: string) {
    const content = assistantVisibleReply(reply);
    return [...content.matchAll(/<user_action>\s*([\s\S]*?)\s*<\/user_action>/gi)]
        .map(([, text]) => text.trim()).filter(Boolean).join("\n\n");
}
