import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { App } from "antd";
import { getAssistantHistory, listAssistantSessions } from "@/services/api/agent-assistant";
import { getActiveUserScope, scopedLocalStorage } from "@/lib/user-scope";
import type { CanvasNodeData } from "@/types/canvas";
import { withDeliveryUndoState } from "./canvas-delivery-reviews";
import { findGoalTextEdit, replacePendingEdit, resolvePendingEdit, type PendingGoalTextEdit } from "./canvas-goal-text-edit";
import type { CanvasAssistantController } from "./use-canvas-assistant";

const key = (canvas: string) => `canvas:goal-text-review:${canvas}`;
function pending(canvas: string): PendingGoalTextEdit[] {
    try {
        const list: unknown = JSON.parse(scopedLocalStorage.getItem(key(canvas)) || "[]");
        return Array.isArray(list) ? list.filter(edit => typeof edit?.sessionId === "string" && typeof edit?.before === "string" &&
            typeof edit?.after === "string" && typeof edit?.nodeId === "string" && edit?.revision?.editedNode?.nodeId === edit.nodeId) : [];
    } catch { return []; }
}
function store(canvas: string, items: PendingGoalTextEdit[]) {
    if (items.length) scopedLocalStorage.setItem(key(canvas), JSON.stringify(items));
    else scopedLocalStorage.removeItem(key(canvas));
}

// Only the editor's explicit Save action enters this queue. Node refreshes, gestures
// and writes made by the assistant never re-enter the manual edit path.
export function useCanvasGoalTextEdit(canvas: string, assistant: CanvasAssistantController, enabled: boolean, nodes: RefObject<CanvasNodeData[]>) {
    const { message } = App.useApp();
    const [tick, wake] = useState(0);
    const live = useRef({ canvas, assistant, enabled });
    live.current = { canvas, assistant, enabled };
    const inFlight = useRef<{ canvas: string; edit: PendingGoalTextEdit } | null>(null);
    const restoredCanvas = useRef("");

    useEffect(() => {
        if (!enabled || assistant.sessionId || assistant.historyLoaded || assistant.sessionBusy || assistant.streaming || restoredCanvas.current === canvas) return;
        if (pending(canvas).length) {
            restoredCanvas.current = canvas;
            void assistant.reloadHistory();
        }
    }, [assistant, canvas, enabled]);

    const lookups = useRef(Promise.resolve());
    const saved = useCallback((nodeId: string, before: string, after: string) => {
        if (!enabled || before === after) return;
        const origin = live.current;
        const namespace = getActiveUserScope();
        lookups.current = lookups.current.then(async () => {
            if (namespace !== getActiveUserScope()) return;
            const history = origin.assistant.historyLoaded && origin.assistant.sessionId
                ? { sessionId: origin.assistant.sessionId, turns: origin.assistant.turns }
                : await getAssistantHistory(canvas, origin.assistant.sessionId ?? undefined);
            const queue = pending(canvas);
            const active = inFlight.current?.canvas === canvas ? inFlight.current.edit : null;
            const previous = [...queue, ...(active ? [active] : [])].find(item => item.nodeId === nodeId && item.after === before);
            let sessionId = history.sessionId;
            let revision = findGoalTextEdit(withDeliveryUndoState(history.turns, origin.assistant.turnStatus), canvas, nodeId, before);
            let sessionTitle = "";
            if (!revision && previous) {
                sessionId = previous.sessionId;
                revision = previous.revision;
            }
            if (!revision) {
                // A canvas can outlive the chat producing a node. Inspect the other
                // sessions only on a manual commit; never post to whichever chat is open.
                const sessions = origin.assistant.sessions.length ? origin.assistant.sessions : (await listAssistantSessions(canvas)).sessions;
                for (const session of sessions) {
                    if (session.sessionId === history.sessionId) continue;
                    const other = await getAssistantHistory(canvas, session.sessionId);
                    const match = findGoalTextEdit(other.turns, canvas, nodeId, before);
                    if (!match) continue;
                    if (revision) return; // Two sessions claim the same content: do not guess.
                    sessionId = session.sessionId;
                    sessionTitle = session.title;
                    revision = match;
                }
            }
            if (!revision || !sessionId || namespace !== getActiveUserScope()) return;
            if (!after.trim()) {
                message.info("文本已保存。当前正文为空，可从原目标对话继续复检。");
                return;
            }
            store(canvas, replacePendingEdit(pending(canvas), { sessionId, revision, nodeId, before, after }));
            if (live.current.canvas !== canvas || !live.current.enabled) return;
            if (!live.current.assistant.historyLoaded && !live.current.assistant.streaming) void live.current.assistant.reloadHistory();
            if (live.current.assistant.sessionId && live.current.assistant.sessionId !== sessionId) {
                message.info(`文本已保存。回到助手对话「${sessionTitle || "原目标"}」后将自动复检。`);
            } else if (live.current.assistant.streaming || live.current.assistant.awaitingReceipt) {
                message.info("文本已保存，当前回合结束后将复检修改并更新关联任务。");
            }
            wake(value => value + 1);
        }).catch(() => {
            if (live.current.canvas === canvas) message.info("文本已保存。暂时无法读取助手历史，可从原目标的任务卡发起复检。");
        });
    }, [canvas, enabled, message]);

    useEffect(() => {
        if (!enabled || !assistant.sessionId || !assistant.historyLoaded || assistant.streaming || assistant.awaitingReceipt
            || assistant.sessionBusy || assistant.supplementBusy || inFlight.current) return;
        const queue = pending(canvas);
        const edit = queue.find(item => item.sessionId === assistant.sessionId);
        if (!edit) return;
        const rest = queue.filter(item => item !== edit);
        const node = nodes.current.find(item => item.id === edit.nodeId);
        const dispatch = resolvePendingEdit(withDeliveryUndoState(assistant.turns, assistant.turnStatus), canvas, edit);
        if (node?.metadata?.content !== edit.after || dispatch.state !== "ready") {
            store(canvas, rest);
            if (dispatch.state === "stale" && node?.metadata?.content === edit.after) {
                message.info("文本已保存。原任务在等待期间发生变化，请从原目标的任务卡继续复检。");
            }
            wake(value => value + 1);
            return;
        }
        // Claim before calling the async send. A deliberately stopped or already
        // admitted review must not be replayed when a component remounts.
        store(canvas, rest);
        inFlight.current = { canvas, edit };
        const namespace = getActiveUserScope();
        const prompt = `我已手动保存文本节点「${node.title || "文本"}」。请直接独立复检节点中的现稿，通过后按新版本更新受影响的下游交付。`;
        void assistant.send(prompt, [edit.nodeId], [], { agentMode: "super", goalRevision: dispatch.revision },
            { onlyWhenIdleInSession: edit.sessionId }).then(admitted => {
            if (admitted !== false || getActiveUserScope() !== namespace) return;
            const current = pending(canvas);
            if (!current.some(item => item.sessionId === edit.sessionId && item.nodeId === edit.nodeId)) store(canvas, [...current, edit]);
        }).finally(() => {
            inFlight.current = null;
            if (live.current.canvas === canvas) wake(value => value + 1);
        });
    }, [assistant, canvas, enabled, message, nodes, tick]);

    return saved;
}
