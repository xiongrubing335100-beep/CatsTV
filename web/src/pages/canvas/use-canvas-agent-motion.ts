import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { canvasAgentTaskKey, collectCanvasAgentWork, type CanvasAgentWork } from "@/components/canvas/canvas-agent-motion";
import {
    assistantGoalProjectKey, assistantGoalProjectsKey, steerAssistantGoalTask,
    type AssistantGoalProject, type AssistantGoalTask,
} from "@/services/api/agent-assistant";
import {budgetCanvasStream} from "@/services/canvas-stream-budget";
import { watchAssistantGoalCollaboration, type AssistantGoalCollaborationEvent } from "@/services/api/assistant-goal-collaboration";
import { ApiError } from "@/services/api/request";
import { refreshLocalCanvasProjectIfChanged } from "@/services/local-workspace-repository";
import type { CanvasNodeData } from "@/types/canvas";

const EMPTY_EVENTS: AssistantGoalCollaborationEvent[] = [];

export function useCanvasAgentMotion(
    canvasId: string,
    enabled: boolean,
    goals: readonly AssistantGoalProject[],
    nodes: ReadonlyMap<string, CanvasNodeData>,
) {
    const queryClient = useQueryClient();
    const [snapshot, setSnapshot] = useState({ canvasId: "", events: EMPTY_EVENTS });
    const nodesRef = useRef(nodes);
    nodesRef.current = nodes;

    useEffect(() => {
        if (!canvasId || !enabled) return;
        let controller: AbortController | undefined;
        let timer: ReturnType<typeof setTimeout>;
        let backoff = 750;
        let announcedTasks = new Set<string>();
        let observedTargets = new Set<string>();
        const queryKey = assistantGoalProjectsKey(canvasId);

        const onSnapshot = (events: AssistantGoalCollaborationEvent[]) => {
            backoff = 750;
            setSnapshot({ canvasId, events });

            // The workspace tree and the existing goal panel share this query.
            const nextTasks = new Set(events.map(event => canvasAgentTaskKey(event.projectId, event.taskId)));
            if (Array.from(nextTasks).some(key => !announcedTasks.has(key))) {
                void queryClient.invalidateQueries({ queryKey });
            }
            announcedTasks = nextTasks;

            const visibleTargets = events.flatMap(event => event.type === "task.presence" && event.targetNodeId
                ? [event.targetNodeId] : []);
            if (visibleTargets.some(id => !observedTargets.has(id) && !nodesRef.current.has(id))) {
                // Read the real delivery immediately when presence names a node the local editor has yet to see.
                void refreshLocalCanvasProjectIfChanged(canvasId);
            }
            observedTargets = new Set(visibleTargets);
        };
        const connect = async (signal: AbortSignal) => {
            try {
                await watchAssistantGoalCollaboration(canvasId, events => {
                    if (!signal.aborted) onSnapshot(events);
                }, signal);
            } catch (error) {
                if (error instanceof ApiError && error.status === 404) {
                    if (!signal.aborted) setSnapshot({ canvasId, events: EMPTY_EVENTS });
                    return;
                }
            }
            if (signal.aborted) return;
            timer = setTimeout(() => void connect(signal), backoff);
            backoff = Math.min(backoff * 2, 8000);
        };
        const stop = () => {
            controller?.abort();
            controller = undefined;
            clearTimeout(timer);
        };
        let release:(()=>void)|undefined;
        const syncVisibility = () => {
            if (document.hidden) {release?.();release=undefined}
            else if (!release) release=budgetCanvasStream("presence",()=>{
                controller=new AbortController();
                backoff=750;
                void connect(controller.signal);
                return stop;
            });
        };
        syncVisibility();
        document.addEventListener("visibilitychange", syncVisibility);
        return () => {
            document.removeEventListener("visibilitychange", syncVisibility);
            release?.();
        };
    }, [canvasId, enabled, queryClient]);

    const tasks = useMemo(() => {
        const result = new Map<string, AssistantGoalTask>();
        for (const goal of goals) {
            if (goal.canvasId !== canvasId) continue;
            for (const task of goal.tasks) result.set(canvasAgentTaskKey(goal.id, task.id), task);
        }
        return result;
    }, [canvasId, goals]);
    const events = enabled && snapshot.canvasId === canvasId ? snapshot.events : EMPTY_EVENTS;
    return useMemo(() => collectCanvasAgentWork(events, tasks, nodes), [events, nodes, tasks]);
}

export function useCanvasAgentSteering(canvasId: string) {
    const client = useQueryClient();
    return useCallback(async (item: Pick<CanvasAgentWork, "projectId" | "taskId" | "revision">, instruction: string, requestId: string) => {
        if (item.revision === undefined) throw new Error("任务状态已变化，请查看最新进度");
        const detailKey = assistantGoalProjectKey(item.projectId);
        const listKey = assistantGoalProjectsKey(canvasId);
        try {
            const updated = await steerAssistantGoalTask(item.projectId, item.taskId, {
                canvasId, revision: item.revision, instruction, requestId,
            });
            await Promise.all([client.cancelQueries({ queryKey: detailKey }), client.cancelQueries({ queryKey: listKey })]);
            const newest = (current?: AssistantGoalProject) => current && current.planVersion >= updated.planVersion ? current : updated;
            client.setQueryData<AssistantGoalProject>(detailKey, newest);
            client.setQueryData<AssistantGoalProject[]>(listKey, projects =>
                projects?.map(goal => goal.id === item.projectId ? newest(goal) : goal));
        } finally {
            void client.invalidateQueries({ queryKey: listKey });
            void client.invalidateQueries({ queryKey: detailKey });
        }
    }, [canvasId, client]);
}
