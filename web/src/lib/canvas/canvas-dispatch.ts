import type { CanvasDispatchTask } from "@/lib/canvas/canvas-dispatch-route";
import type { AssistantGenerationProposal } from "@/services/api/agent-assistant";
import type { AssistantTurn } from "@/services/api/agent-assistant-turn";
import type { GoalTask, SpecialistWrite } from "@/services/api/assistant-goal-team";

export function specialistLayoutRevisions(writes: SpecialistWrite[] | undefined, taskId: string) {
    const revisions = new Map<number, boolean>();
    for (const write of writes ?? []) {
        const { actor } = write;
        if (actor.role !== "layout" || actor.taskId !== taskId || !write.nodeIds.length) continue;
        revisions.set(actor.revision, (revisions.get(actor.revision) ?? true) && write.undone);
    }
    return revisions;
}

type DispatchTurn = Pick<AssistantTurn, "turnId"> & Partial<Pick<AssistantTurn,
    "agentMode" | "goalTeam" | "goalRevision" | "userText" | "reply" | "error" | "cancelled" | "specialistWrites" | "proposals" | "proposalsInvalidated">> & { undone?: boolean };
export type DispatchReceipt = { sessionId: string; turn: DispatchTurn };

type DispatchEvent =
    | { id: string; kind: "task"; task: GoalTask }
    | { id: string; kind: "user" | "notice" | "coordinator"; text: string };

type DispatchProposalReceipt = { turnId: string; proposal: AssistantGenerationProposal };

export type DispatchThread = {
    latest: GoalTask;
    awaitingGenerationConfirmation: boolean;
    production?: { turnId: string; proposalId: string; nodeId: string; kind: NonNullable<GoalTask["media"]>["kind"] };
    receiptTurnId?: string;
    events: DispatchEvent[];
    layoutWrites: { turnId: string; revision: number; undone: boolean }[];
};

export type DispatchGoal = {
    sessionId: string;
    turnId: string;
    prompt: string;
    live: boolean;
    receipts: Set<string>;
    threads: Map<string, DispatchThread>;
};

function taskChanged(before: GoalTask | undefined, next: GoalTask) {
    return !before || before.version !== next.version || before.output !== next.output || before.error !== next.error;
}

function matchesGenerationProposal(task: GoalTask, proposal: AssistantGenerationProposal) {
    const media = task.media;
    if (!media?.nodeId || task.taskId || (task.status !== "running" && task.status !== "pending")) return false;
    const actor = proposal.order?.actor ?? proposal.specialist;
    if (actor) return actor.taskId === task.id && actor.revision === task.version;
    const targets = proposal.production?.targets ?? proposal.targets ?? proposal.order?.targetViews;
    return targets?.length ? targets.some(target => target.nodeId === media.nodeId && target.kind === media.kind)
        : proposal.kind === media.kind && proposal.nodeIds.includes(media.nodeId);
}

export function buildCanvasDispatch(history: readonly DispatchReceipt[], active?: DispatchReceipt, isProposalHandled?: (id: string) => boolean): DispatchGoal[] {
    const sessions = new Map<string, Map<string, DispatchGoal>>();
    const lineages = new Map<string, Map<string, string>>();
    const undone = new Map<string, Set<string>>();
    const recent = new Set<DispatchGoal>();
    const pendingByGoal = new Map<DispatchGoal, Map<string, AssistantGenerationProposal>>();
    const submittedByGoal = new Map<DispatchGoal, Map<string, DispatchProposalReceipt>>();

    function add({ sessionId, turn }: DispatchReceipt, live: boolean) {
        const goals = sessions.get(sessionId) ?? new Map<string, DispatchGoal>();
        const roots = lineages.get(sessionId) ?? new Map<string, string>();
        const invalid = undone.get(sessionId) ?? new Set<string>();
        sessions.set(sessionId, goals);
        lineages.set(sessionId, roots);
        undone.set(sessionId, invalid);
        const source = turn.goalTeam?.sourceTurnId ?? turn.goalRevision?.sourceTurnId;
        const root = source ? roots.get(source) ?? source : turn.turnId;
        if (turn.undone || (source && invalid.has(source))) {
            invalid.add(turn.turnId);
            return;
        }
        if (turn.agentMode !== "super" || (live && roots.has(turn.turnId))) return;
        roots.set(turn.turnId, root);
        let goal = goals.get(root);
        if (!goal && turn.goalTeam?.tasks.length) {
            goal = { sessionId, turnId: root, prompt: turn.goalTeam.goal || turn.userText || "", live, receipts: new Set(), threads: new Map() };
            goals.set(root, goal);
        }
        if (!goal) return;
        recent.delete(goal);
        recent.add(goal);
        goal.live = live;
        goal.receipts.add(turn.turnId);

        if (turn.proposals?.length) {
            const pending = pendingByGoal.get(goal) ?? new Map<string, AssistantGenerationProposal>();
            const submitted = submittedByGoal.get(goal) ?? new Map<string, DispatchProposalReceipt>();
            for (const proposal of turn.proposals) {
                const status = proposal.order?.status ?? proposal.status;
                if (status === "pending" && !turn.proposalsInvalidated && !turn.cancelled && !isProposalHandled?.(proposal.proposalId)) {
                    pending.set(proposal.proposalId, proposal);
                } else {
                    pending.delete(proposal.proposalId);
                }
                submitted.delete(proposal.proposalId);
                if (status === "submitted" && (proposal.order?.actor ?? proposal.specialist)) {
                    submitted.set(proposal.proposalId, { turnId: proposal.order?.sourceTurnId ?? turn.turnId, proposal });
                }
            }
            pendingByGoal.set(goal, pending);
            submittedByGoal.set(goal, submitted);
        }

        for (const taskId of turn.goalRevision?.editedNode ? [] : turn.goalRevision?.taskIds ?? []) {
            const thread = goal.threads.get(taskId);
            if (!thread) continue;
            if (turn.userText) thread.events.push({ id: `${turn.turnId}:user`, kind: "user", text: turn.userText });
            const notice = turn.error || (turn.cancelled ? "这一轮已停止。" : "");
            if (notice) thread.events.push({ id: `${turn.turnId}:notice`, kind: "notice", text: notice });
            else if (!turn.goalTeam && turn.reply && turn.goalRevision?.scope === "task") {
                thread.events.push({ id: `${turn.turnId}:reply`, kind: "coordinator", text: turn.reply });
            }
        }
        if (turn.goalTeam) {
            const present = new Set(turn.goalTeam.tasks.map(task => task.id));
            if (!live) for (const [id, thread] of goal.threads) {
                if (!present.has(id)) thread.receiptTurnId = undefined;
            }
            for (const task of turn.goalTeam.tasks) {
                const thread = goal.threads.get(task.id) ?? { latest: task, awaitingGenerationConfirmation: false, events: [], layoutWrites: [] };
                if (taskChanged(thread.events.findLast(event => event.kind === "task")?.task, task)) {
                    thread.events.push({ id: `${turn.turnId}:task`, kind: "task", task });
                }
                thread.latest = task;
                if (!live) {
                    thread.receiptTurnId = turn.turnId;
                    for (const [revision, undone] of specialistLayoutRevisions(turn.specialistWrites, task.id)) {
                        thread.layoutWrites.push({ turnId: turn.turnId, revision, undone });
                    }
                }
                goal.threads.set(task.id, thread);
            }
        }
    }

    for (const item of history) add(item, false);
    if (active) add(active, true);
    for (const [goal, pending] of pendingByGoal) {
        const proposals = [...pending.values()];
        const submitted = [...(submittedByGoal.get(goal)?.values() ?? [])];
        for (const thread of goal.threads.values()) {
            thread.awaitingGenerationConfirmation = proposals.some(proposal => matchesGenerationProposal(thread.latest, proposal));
            const { media, id, role, version } = thread.latest;
            if (!media?.nodeId || thread.awaitingGenerationConfirmation) continue;
            const production = submitted.findLast(({ proposal }) => {
                const actor = proposal.order?.actor ?? proposal.specialist;
                return actor?.taskId === id && actor.role === role && actor.revision === version;
            });
            if (production) thread.production = { turnId: production.turnId, proposalId: production.proposal.proposalId,
                nodeId: media.nodeId, kind: media.kind };
        }
    }
    return [...recent].reverse()
        .sort((left, right) => Number(right.live) - Number(left.live));
}

export function findDispatchTask(goals: readonly DispatchGoal[], { sessionId, turnId, taskId }: CanvasDispatchTask) {
    const goal = goals.find(item => item.sessionId === sessionId && (item.turnId === turnId || item.receipts.has(turnId)));
    const thread = goal?.threads.get(taskId);
    return goal && thread ? { goal, thread } : undefined;
}
