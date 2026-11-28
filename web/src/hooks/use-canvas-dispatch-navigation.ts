import { skipToken, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { buildCanvasDispatch, type DispatchGoal } from "@/lib/canvas/canvas-dispatch";
import type { CanvasDispatchTask } from "@/lib/canvas/canvas-dispatch-route";
import { getActiveUserScope } from "@/lib/user-scope";
import { getAssistantHistory, listAssistantSessions } from "@/services/api/agent-assistant";
import type { AssistantHistory } from "@/services/api/agent-assistant-turn";
import type { GoalTask } from "@/services/api/assistant-goal-team";

export type CanvasDispatchLink = CanvasDispatchTask & {
    title: string;
    role: GoalTask["role"];
    status: GoalTask["status"];
    live: boolean;
    receipts: ReadonlySet<string>;
};

export function canvasDispatchNavigationKey(scope: string, canvasId: string) {
    return ["canvas-dispatch-navigation", scope, canvasId];
}

export function canvasDispatchLinks(goals: DispatchGoal[]): CanvasDispatchLink[] {
    return goals.flatMap(goal => [...goal.threads.values()].map(({ latest }) => ({
        sessionId: goal.sessionId, turnId: goal.turnId, taskId: latest.id,
        title: latest.title, role: latest.role, status: latest.status, live: goal.live, receipts: goal.receipts,
    })));
}

/** Share the same stored receipts with the canvas panel, delivery badges and project tree. */
export function useCanvasAssistantArchive(scope: string, canvasId: string, enabled: boolean) {
    return useQuery({
        queryKey: ["canvas-delivery-reviews", scope, canvasId],
        enabled,
        retry: 1,
        staleTime: 60_000,
        queryFn: async ({ signal }) => {
            const { sessions, currentSessionId } = await listAssistantSessions(canvasId, signal);
            const history: AssistantHistory[] = [];
            let incomplete = false;
            const completed = sessions.filter(session => session.turnCount > 0 || session.sessionId === currentSessionId);
            for (let start = 0; start < completed.length && !signal.aborted; start += 4) {
                const batch = await Promise.allSettled(completed.slice(start, start + 4)
                    .map(session => getAssistantHistory(canvasId, session.sessionId, signal)));
                for (const result of batch) {
                    if (result.status === "fulfilled") history.push(result.value);
                    else incomplete = true;
                }
            }
            signal.throwIfAborted();
            return { history, currentSessionId, incomplete };
        },
    });
}

export function useCanvasDispatchNavigation(canvasId: string, current: boolean) {
    const scope = getActiveUserScope();
    const { data: projected, dataUpdatedAt: projectedAt } = useQuery<CanvasDispatchLink[]>({
        queryKey: canvasDispatchNavigationKey(scope, canvasId),
        queryFn: skipToken,
    });
    const archived = useCanvasAssistantArchive(scope, canvasId, !current || !projected);
    const links = useMemo(() => {
        if (projected && (current || projectedAt >= archived.dataUpdatedAt)) return projected;
        const histories = archived.data?.history ?? [];
        const turns = histories.flatMap(({ sessionId, turns }) => turns.map(turn => ({ sessionId, turn })));
        const activeHistory = histories.find(history => history.sessionId === archived.data?.currentSessionId);
        const active = activeHistory?.active;
        return canvasDispatchLinks(buildCanvasDispatch(
            turns.sort((left, right) => (left.turn.createdAt ?? "").localeCompare(right.turn.createdAt ?? "")),
            active && activeHistory ? { sessionId: activeHistory.sessionId, turn: active } : undefined,
        ));
    }, [archived.data, archived.dataUpdatedAt, current, projected, projectedAt]);
    return { links, loading: archived.isFetching, error: archived.isError || Boolean(archived.data?.incomplete), reload: archived.refetch };
}
