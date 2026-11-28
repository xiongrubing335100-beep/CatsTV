import { useCallback, useEffect, type RefObject } from "react";
import type { SetURLSearchParams } from "react-router";
import { setCanvasDispatchRoute, type CanvasConversationRoute } from "@/lib/canvas/canvas-dispatch-route";
import type { GoalTaskLocation } from "./canvas-goal-progress";
import type { useCanvasVersionHistory } from "./canvas-version-history";
import type { CanvasWorkflowsHandle } from "./canvas-workflow-workspace";

type Options = {
    projectId: string;
    conversationRoute?: CanvasConversationRoute;
    focusMode: boolean;
    exitFocusMode: () => void;
    setSearchParams: SetURLSearchParams;
    versions: Pick<ReturnType<typeof useCanvasVersionHistory>, "open" | "preview" | "close" | "show" | "toggle">;
    workflowsRef: RefObject<CanvasWorkflowsHandle | null>;
    setVersionCompareRootId: (id: null) => void;
};

export function useCanvasWorkbenchPanels({
    projectId, conversationRoute, focusMode, exitFocusMode, setSearchParams, versions, workflowsRef, setVersionCompareRootId,
}: Options) {
    const conversationOpen = Boolean(conversationRoute);
    const mainOpen = conversationRoute?.kind === "main";
    const panelAvailable = !versions.open && !focusMode && !versions.preview;
    const assistantVisible = mainOpen && panelAvailable;
    const dispatchVisible = conversationOpen && !mainOpen && panelAvailable;
    const navigateDispatch = useCallback((route?: CanvasConversationRoute) => {
        setSearchParams(current => setCanvasDispatchRoute(current, route), { preventScrollReset: true });
    }, [setSearchParams]);
    const openDispatchHub = useCallback(() => navigateDispatch({ kind: "hub" }), [navigateDispatch]);
    const openDispatchTask = useCallback(({ sessionId, turnId, taskId }: GoalTaskLocation) => {
        navigateDispatch(turnId ? { kind: "task", sessionId, turnId, taskId } : { kind: "hub" });
    }, [navigateDispatch]);
    const openVersions = () => {
        if (conversationOpen) navigateDispatch();
        workflowsRef.current?.closeLibrary();
        setVersionCompareRootId(null);
        versions.show();
    };
    const toggleVersions = () => {
        if (!versions.open) {
            if (conversationOpen) navigateDispatch();
            workflowsRef.current?.closeLibrary();
        }
        setVersionCompareRootId(null);
        versions.toggle();
    };
    const { close: closeVersions } = versions;
    useEffect(() => {
        if (!conversationOpen) return;
        exitFocusMode();
        workflowsRef.current?.closeLibrary();
        closeVersions();
    }, [closeVersions, conversationOpen, conversationRoute?.kind, exitFocusMode, projectId, workflowsRef]);
    const openAssistant = useCallback(() => {
        exitFocusMode();
        workflowsRef.current?.closeLibrary();
        closeVersions();
        if (!mainOpen) navigateDispatch({ kind: "main" });
    }, [closeVersions, mainOpen, exitFocusMode, navigateDispatch, workflowsRef]);
    const toggleAssistant = useCallback(() => {
        if (!mainOpen) openAssistant();
        else navigateDispatch();
    }, [mainOpen, navigateDispatch, openAssistant]);
    return { assistantVisible, dispatchVisible, navigateDispatch, openDispatchHub, openDispatchTask,
        openVersions, toggleVersions, openAssistant, toggleAssistant };
}
