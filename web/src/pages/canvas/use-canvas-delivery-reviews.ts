import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { getActiveUserScope } from "@/lib/user-scope";
import { canvasDispatchLinks, canvasDispatchNavigationKey, useCanvasAssistantArchive } from "@/hooks/use-canvas-dispatch-navigation";
import type { AssistantHistory } from "@/services/api/agent-assistant-turn";
import type { CanvasNodeData } from "@/types/canvas";
import { canvasDeliveryReviews, withDeliveryUndoState } from "./canvas-delivery-reviews";
import { canvasGoalProgress } from "./canvas-goal-progress";
import { buildCanvasDispatch, type DispatchReceipt } from "@/lib/canvas/canvas-dispatch";
import { dismissedProposalKey } from "./use-canvas-assistant-turn-actions";
import type { CanvasAssistantController } from "./use-canvas-assistant";

type VisitedHistories = Map<string, AssistantHistory["turns"]>;

export function useCanvasDeliveryReviews(canvasId: string, assistant: CanvasAssistantController, nodes: CanvasNodeData[], enabled: boolean, loadDispatch = false) {
    const scope = getActiveUserScope();
    const queryClient = useQueryClient();
    const visitedKey = useMemo(() => ["canvas-delivery-session-history", scope, canvasId], [canvasId, scope]);
    const { data: visited } = useQuery<VisitedHistories>({ queryKey: visitedKey, queryFn: skipToken });
    const archived = useCanvasAssistantArchive(scope, canvasId, enabled);

    const liveTurns = useMemo(() => withDeliveryUndoState(assistant.turns, assistant.turnStatus), [assistant.turnStatus, assistant.turns]);
    useEffect(() => {
        const id = assistant.sessionId;
        if (!enabled || !id || !assistant.historyLoaded) return;
        queryClient.setQueryData<VisitedHistories>(visitedKey, previous => {
            const available = new Set(assistant.sessions.map(item => item.sessionId));
            const sessions = new Map([...(previous ?? [])].filter(([session]) => available.has(session)));
            sessions.set(id, liveTurns);
            return sessions;
        });
    }, [assistant.historyLoaded, assistant.sessionId, assistant.sessions, enabled, liveTurns, queryClient, visitedKey]);

    const ordered = useMemo(() => {
        const histories = new Map((archived.data?.history ?? []).map(history => [history.sessionId, history.turns]));
        // Retain observed receipts when the composer switches to a different session.
        for (const [id, items] of visited ?? []) histories.set(id, items);
        if (assistant.sessionId && (assistant.historyLoaded || liveTurns.length)) histories.set(assistant.sessionId, liveTurns);
        const turns: { sessionId: string; turn: AssistantHistory["turns"][number] }[] = [];
        const sessionIds = assistant.historyLoaded ? new Set(assistant.sessions.map(item => item.sessionId)) : null;
        for (const [id, items] of histories) {
            if (sessionIds && id !== assistant.sessionId && !sessionIds.has(id)) continue;
            for (const turn of items) turns.push({ sessionId: id, turn });
        }
        return turns.sort((left, right) => (left.turn.createdAt ?? "").localeCompare(right.turn.createdAt ?? ""));
    }, [archived.data, assistant.historyLoaded, assistant.sessionId, assistant.sessions, liveTurns, visited]);
    const reviews = useMemo(() => canvasDeliveryReviews(ordered.map(({ turn }) => turn), canvasId), [canvasId, ordered]);
    const recovered = !assistant.historyLoaded ? archived.data?.history.find(history => history.sessionId === archived.data?.currentSessionId) : undefined;
    const liveSessionId = assistant.sessionId ?? recovered?.sessionId;
    const liveTeam = assistant.streaming || assistant.awaitingReceipt ? assistant.goalTeam : recovered?.active?.goalTeam;
    const liveRevision = assistant.pendingGoalRevision ?? recovered?.active?.goalRevision;
    const liveTurnId = assistant.activeTurnId ?? recovered?.active?.turnId;
    const progress = useMemo(() => canvasGoalProgress(ordered, nodes, canvasId,
        liveSessionId && liveTeam ? { sessionId: liveSessionId, team: liveTeam, revision: liveRevision, turnId: liveTurnId } : undefined),
    [canvasId, liveRevision, liveSessionId, liveTeam, liveTurnId, nodes, ordered]);
    const active = useMemo((): DispatchReceipt | undefined => {
        if (!liveSessionId || !liveTurnId || (!liveTeam && !liveRevision)) return;
        return { sessionId: liveSessionId, turn: { turnId: liveTurnId, agentMode: "super", goalTeam: liveTeam,
            goalRevision: liveRevision, userText: assistant.pendingUserText ?? recovered?.active?.userText } };
    }, [assistant.pendingUserText, liveRevision, liveSessionId, liveTeam, liveTurnId, recovered]);
    const { handledProposals } = assistant;
    const goals = useMemo(() => loadDispatch ? buildCanvasDispatch(ordered, active,
        id => handledProposals.has(id) || handledProposals.has(dismissedProposalKey(id))) : [], [active, handledProposals, loadDispatch, ordered]);
    useEffect(() => {
        if (!loadDispatch || !enabled || (!archived.data && !goals.length)) return;
        queryClient.setQueryData(canvasDispatchNavigationKey(scope, canvasId), canvasDispatchLinks(goals));
    }, [archived.data, canvasId, enabled, goals, loadDispatch, queryClient, scope]);
    return { reviews, progress, dispatch: { goals, loading: archived.isFetching, error: archived.isError || Boolean(archived.data?.incomplete),
        reload: archived.refetch } };
}
