import { X } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { hasCanvasKeyboardHost } from "@/lib/canvas/canvas-keyboard-scope";
import type { AssistantAttachment } from "@/services/api/agent-assistant";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import type { CanvasAssistantMark } from "./canvas-assistant-mark";
import { TaskReviews } from "./canvas-assistant-team";
import { reviewForDeliveryNode, type DeliveryReview } from "./canvas-delivery-reviews";
import type { GoalTaskLocation } from "./canvas-goal-progress";
import { useCanvasDeliveryReviews } from "./use-canvas-delivery-reviews";
import type { CanvasAssistantController } from "./use-canvas-assistant";
import "./canvas-workbench-assistant.css";

export { CanvasAssistantLauncher } from "./canvas-assistant-launcher";

function emptyLauncherDraft(canvasId: string) {
    return { canvasId, text: "", attachments: [] as AssistantAttachment[], mark: null as CanvasAssistantMark | null,
        referenceIds: [] as string[] };
}

export function useCanvasAssistantLauncher(root: RefObject<HTMLElement | null>, enabled: boolean, openAssistant: () => void, canvasId: string,
    selectedNodeIds: Iterable<string>) {
    const [focusInputRequest, setFocusInputRequest] = useState(0);
    const [draft, setDraft] = useState(() => emptyLauncherDraft(canvasId));
    const activeDraft = draft.canvasId === canvasId ? draft : emptyLauncherDraft(canvasId);
    const selectionKey = Array.from(selectedNodeIds).join("\0");
    useLayoutEffect(() => {
        if (!enabled || !selectionKey) return;
        setDraft(current => {
            const local = current.canvasId === canvasId ? current : emptyLauncherDraft(canvasId);
            const referenceIds = selectionKey.split("\0");
            return { ...local, referenceIds };
        });
    }, [canvasId, enabled, selectionKey]);
    const openInput = useCallback(() => {
        openAssistant();
        setFocusInputRequest(request => request + 1);
    }, [openAssistant]);
    const focusComposer = useCallback(() => {
        const editor = root.current?.querySelector<HTMLElement>(".canvas-assistant-launcher [role='textbox']");
        if (editor) editor.focus({ preventScroll: true });
        else openInput();
    }, [openInput, root]);
    useEffect(() => {
        if (!enabled) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "/" || event.repeat || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
            const target = event.target;
            if (target instanceof Element && target !== document.body && target !== document.documentElement && !root.current?.contains(target)) return;
            if (target instanceof Element && target.closest("input, textarea, select, [contenteditable], [role='textbox'], [role='menu'], [data-canvas-keyboard-scope]")) return;
            if (hasCanvasKeyboardHost()) return;
            event.preventDefault();
            focusComposer();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [enabled, focusComposer, root]);

    return {
        focusInputRequest,
        focusComposer,
        composer: {
            scope: root,
            value: activeDraft.text,
            attachments: activeDraft.attachments,
            mark: activeDraft.mark,
            referenceIds: activeDraft.referenceIds,
            onRemoveReference: (nodeId: string) => setDraft(current => current.canvasId === canvasId ? {
                ...current,
                referenceIds: current.referenceIds.filter(id => id !== nodeId),
            } : current),
            onChange: (text: string) => setDraft(current => ({ ...(current.canvasId === canvasId ? current : emptyLauncherDraft(canvasId)), text })),
            onAttachmentsChange: (update: (items: AssistantAttachment[]) => AssistantAttachment[]) => setDraft(current => {
                const local = current.canvasId === canvasId ? current : emptyLauncherDraft(canvasId);
                return { ...local, attachments: update(local.attachments) };
            }),
            onMarkChange: (mark: CanvasAssistantMark | null) => setDraft(current => ({ ...(current.canvasId === canvasId ? current : emptyLauncherDraft(canvasId)), mark })),
            onSent: (text: string) => setDraft(current => current.canvasId === canvasId && current.text === text ? emptyLauncherDraft(canvasId) : current),
        },
    };
}

export function useCanvasDeliveryReviewPanel(canvasId: string, assistant: CanvasAssistantController, nodes: CanvasNodeData[],
    enabled: boolean, openAssistant: () => void, dispatchOptions?: { load: boolean; openTask: (location: GoalTaskLocation) => void }) {
    const hasDeliveries = nodes.some(node => node.type === CanvasNodeType.Text || node.type === CanvasNodeType.Markdown ||
        node.type === CanvasNodeType.Script || Boolean(node.metadata?.taskId));
    const { reviews, progress, dispatch } = useCanvasDeliveryReviews(canvasId, assistant, nodes, enabled && (hasDeliveries || Boolean(dispatchOptions?.load)), dispatchOptions?.load);
    const openTask = dispatchOptions?.openTask;
    const [request, setRequest] = useState<{ canvasId: string; location: GoalTaskLocation }>();
    const attempted = useRef<typeof request>(undefined);
    const taskDiscussion = request?.canvasId === canvasId ? request.location : undefined;
    const { activateSession, awaitingReceipt, historyLoaded, open, sessionBusy, sessionId, streaming } = assistant;
    const canSwitchSession = !sessionBusy && !streaming && !awaitingReceipt;
    const getGoalProgress = useCallback((id: string) => {
        const badge = progress.get(id);
        return enabled && badge && (openTask || badge.sessionId === sessionId || canSwitchSession) ? badge : undefined;
    }, [canSwitchSession, enabled, openTask, progress, sessionId]);
    const openGoalProgress = useCallback((id: string) => {
        const location = getGoalProgress(id);
        if (!location) return;
        if (openTask) { openTask(location); return; }
        setRequest({ canvasId, location: { ...location } });
        openAssistant();
    }, [canvasId, getGoalProgress, openAssistant, openTask]);
    const onGoalTaskLocated = useCallback((location: GoalTaskLocation) => {
        setRequest(current => current?.location === location ? undefined : current);
    }, []);
    useEffect(() => {
        if (request && (!taskDiscussion || !enabled || !open)) { setRequest(undefined); return; }
        if (!taskDiscussion || taskDiscussion.sessionId === sessionId || !historyLoaded || !canSwitchSession || attempted.current === request) return;
        attempted.current = request;
        void activateSession(taskDiscussion.sessionId);
    }, [activateSession, canSwitchSession, enabled, historyLoaded, open, request, sessionId, taskDiscussion]);

    const [selection, setSelection] = useState<{ canvasId: string; nodeId: string; trigger: HTMLButtonElement }>();
    const openDeliveryReview = useCallback((nodeId: string, trigger: HTMLButtonElement) => {
        setSelection({ canvasId, nodeId, trigger });
    }, [canvasId]);
    const node = selection?.canvasId === canvasId ? nodes.find(item => item.id === selection.nodeId) : undefined;
    const review = node ? reviewForDeliveryNode(reviews, node) : undefined;
    const close = () => {
        setSelection(undefined);
        if (selection?.trigger.isConnected) selection.trigger.focus({ preventScroll: true });
    };
    useEffect(() => {
        if (selection && (!review || selection.canvasId !== canvasId)) setSelection(undefined);
    }, [canvasId, review, selection]);
    return {
        dispatch,
        getGoalProgress,
        openGoalProgress,
        taskDiscussion,
        onGoalTaskLocated,
        canOpenDeliveryReview: useCallback((delivery: CanvasNodeData) => enabled && Boolean(reviewForDeliveryNode(reviews, delivery)), [enabled, reviews]),
        openDeliveryReview,
        panel: node && review ? <CanvasDeliveryReviewPanel key={node.id} review={review} onClose={close} /> : null,
    };
}

function CanvasDeliveryReviewPanel({ review, onClose }: { review: DeliveryReview; onClose: () => void }) {
    const headingId = useId();
    const closeRef = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => closeRef.current?.focus({ preventScroll: true }), []);
    return <aside className="canvas-delivery-review" role="dialog" aria-labelledby={headingId} data-canvas-keyboard-scope data-canvas-no-zoom data-canvas-wheel-scroll
        onKeyDown={event => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            onClose();
        }}>
        <header>
            <h2 id={headingId}>产出质检</h2>
            <button type="button" className="canvas-delivery-review-close" ref={closeRef} aria-label="关闭质检" onClick={onClose}><X size={17} aria-hidden="true" /></button>
        </header>
        <p className="canvas-delivery-review-title">{review.task.title}</p>
        <TaskReviews task={review.task} />
    </aside>;
}
