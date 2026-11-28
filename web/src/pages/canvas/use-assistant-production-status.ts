import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { isTaskOutcomeReconciling, isTaskOutcomeRunningOrFetching, normalizeTaskOutcome } from "@/lib/task-outcome";
import { getAssistantProductionStatus, type AssistantProductionTargetStatus } from "@/services/api/agent-assistant";

export function assistantProductionStatusQuery(canvasId?: string, turnId?: string) {
    return queryOptions({
        queryKey: ["assistant-production-status", canvasId, turnId] as const,
        queryFn: canvasId && turnId ? ({ signal }) => getAssistantProductionStatus(canvasId, turnId, signal) : skipToken,
        refetchInterval: (query) => query.state.data?.proposals.some(proposal => proposal.awaitingAdmission || proposal.targets.some(target => {
            const outcome = normalizeTaskOutcome(target.outcome);
            return Boolean(target.taskId && (target.bindingState === "waiting" || !outcome ||
                isTaskOutcomeRunningOrFetching(outcome) || isTaskOutcomeReconciling(outcome)));
        })) ? 2_000 : false,
    });
}

export function useAssistantProductionStatus(canvasId?: string, turnId?: string) {
    return useQuery(assistantProductionStatusQuery(canvasId, turnId));
}

export function isAssistantProductionTargetSaved(target: AssistantProductionTargetStatus) {
    return Boolean(target.taskId && target.bindingState === "ready" && target.outcome?.phase === "ready");
}
