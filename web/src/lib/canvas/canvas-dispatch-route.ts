export type CanvasDispatchTask = { sessionId: string; turnId: string; taskId: string };
export type CanvasDispatchRoute = { kind: "hub" } | ({ kind: "task" } & CanvasDispatchTask);
export type CanvasConversationRoute = { kind: "main" } | CanvasDispatchRoute;

export function getCanvasDispatchRoute(search: URLSearchParams): CanvasConversationRoute | undefined {
    if (search.get("dispatch") === "main") return { kind: "main" };
    if (search.get("dispatch") !== "1") return;
    const sessionId = search.get("dispatchSession");
    const turnId = search.get("dispatchGoal");
    const taskId = search.get("dispatchTask");
    return sessionId && turnId && taskId ? { kind: "task", sessionId, turnId, taskId } : { kind: "hub" };
}

export function setCanvasDispatchRoute(search: URLSearchParams, route?: CanvasConversationRoute) {
    const next = new URLSearchParams(search);
    for (const key of ["dispatch", "dispatchSession", "dispatchGoal", "dispatchTask"]) next.delete(key);
    if (!route) return next;
    next.set("dispatch", route.kind === "main" ? "main" : "1");
    if (route.kind === "task") {
        next.set("dispatchSession", route.sessionId);
        next.set("dispatchGoal", route.turnId);
        next.set("dispatchTask", route.taskId);
    }
    return next;
}
