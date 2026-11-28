import { specialistLayoutRevisions } from "@/lib/canvas/canvas-dispatch";
import { useCallback, useEffect, useState, type RefObject } from "react";

import { scopedLocalStorage } from "@/lib/user-scope";
import { ApiError } from "@/services/api/request";
import { confirmAssistantScriptProposal, undoAssistantSpecialist, undoAssistantTurn, type AssistantScriptProposal } from "@/services/api/agent-assistant";
import { saveCanvasForAssistant } from "@/services/assistant-canvas-save";
import { workspaceCapabilities } from "@/services/workspace-mode";
import { PROPOSAL_STORAGE_KEY, readStoredProposals, type CanvasRun } from "./canvas-assistant-recovery";

const PROPOSAL_MEMORY = 200;

/** 已决定过的提议只记一个键：同意用 proposalId，谢绝加后缀，两种结果不会互相冒充。 */
export function dismissedProposalKey(proposalId: string) {
    return `${proposalId}:skipped`;
}

type Options = {
    namespace: string;
    namespaceRef: RefObject<string>;
    activeCanvasRef: RefObject<string>;
    onCanvasChangedRef: RefObject<((canvasId: string, changedNodeIds: string[]) => void) | undefined>;
    runFor: (canvasId: string) => CanvasRun;
    isLiveRun: (namespace: string, canvasId: string, run: CanvasRun) => boolean;
    rerenderIfActive: (canvasId: string) => void;
    loadHistory: (canvasId: string, sessionId?: string) => Promise<boolean>;
};

function specialistUndoFailureText(reason?: string) {
    switch (reason) {
        case "canvas_changed_since_turn": return "这些节点后来又有改动，本稿的画布改动未撤销。";
        case "specialist_write_not_found": return "找不到本稿可撤销的画布改动。";
        case "specialist_already_undone": return "本稿的画布改动已撤销。";
        case "turn_already_undone": return "这一轮的画布改动已撤销。";
        case "turn_not_settled": return "请等这一轮执行结束后再撤销。";
        default: return "没能撤销本稿的画布改动，请重新读取对话后重试。";
    }
}

function assistantUndoBlocked(run: CanvasRun) {
    return run.undoBusy || run.streaming || Boolean(run.controller || run.recovery) || run.sessionBusy;
}

export function useCanvasAssistantTurnActions({ namespace, namespaceRef, activeCanvasRef, onCanvasChangedRef, runFor, isLiveRun, rerenderIfActive, loadHistory }: Options) {
    const [handledProposals, setHandledProposals] = useState<Set<string>>(readStoredProposals);
    const [runningScriptProposalIds, setRunningScriptProposalIds] = useState<ReadonlySet<string>>(() => new Set());
    const [scriptProposalFeedback, setScriptProposalFeedback] = useState<Record<string, string>>({});

    useEffect(() => {
        setHandledProposals(readStoredProposals());
        setRunningScriptProposalIds(new Set());
        setScriptProposalFeedback({});
    }, [namespace]);

    const undoTurn = useCallback(async (turnId: string) => {
        const originNamespace = namespaceRef.current;
        const targetCanvas = activeCanvasRef.current;
        const run = runFor(targetCanvas);
        if (assistantUndoBlocked(run) || run.turnStatus[turnId]?.undone) return;
        run.undoBusy = true;
        run.turnStatus = { ...run.turnStatus, [turnId]: { undoing: true } };
        rerenderIfActive(targetCanvas);
        try {
            const result = await undoAssistantTurn(turnId, targetCanvas);
            if (!isLiveRun(originNamespace, targetCanvas, run)) return;
            run.turnStatus = { ...run.turnStatus, [turnId]: result.ok ? { undone: true } : { undoFailure: result.failure } };
            if (result.ok) {
                const change = run.turns.find(turn => turn.turnId === turnId)?.change;
                const canvasIds = change?.canvasChanges?.length ? [...new Set(change.canvasChanges.map(item => item.canvasId))] : [targetCanvas];
                for (const id of canvasIds) onCanvasChangedRef.current?.(id, []);
            }
        } finally {
            run.undoBusy = false;
            if (isLiveRun(originNamespace, targetCanvas, run)) rerenderIfActive(targetCanvas);
        }
    }, [activeCanvasRef, isLiveRun, namespaceRef, onCanvasChangedRef, rerenderIfActive, runFor]);

    const undoSpecialist = useCallback(async (turnId: string, taskId: string, revision: number) => {
        const originNamespace = namespaceRef.current;
        const targetCanvas = activeCanvasRef.current;
        const run = runFor(targetCanvas);
        const turn = run.turns.find(item => item.turnId === turnId);
        if (assistantUndoBlocked(run) || run.turnStatus[turnId]?.undone || !run.historyLoaded || run.historyError
            || specialistLayoutRevisions(turn?.specialistWrites, taskId).get(revision) !== false) return;
        const setStatus = (pending: boolean, error?: string) => {
            run.turnStatus = { ...run.turnStatus, [turnId]: { ...run.turnStatus[turnId], specialistUndo: { taskId, revision, pending, error } } };
        };
        run.undoBusy = true;
        setStatus(true);
        rerenderIfActive(targetCanvas);
        try {
            if (workspaceCapabilities().local) {
                try {
                    await saveCanvasForAssistant(targetCanvas);
                } catch {
                    setStatus(false, "画布还有未保存的改动，请保存成功后再撤销。");
                    return;
                }
                if (!isLiveRun(originNamespace, targetCanvas, run)) return;
            }
            const receipt = await undoAssistantSpecialist(turnId, taskId, targetCanvas, revision);
            if (!isLiveRun(originNamespace, targetCanvas, run)) return;
            // A history response read before the undo may still carry the old write receipts.
            ++run.historyRequest;
            run.turns = run.turns.map(item => item.turnId === turnId ? { ...item, specialistWrites: receipt.specialistWrites } : item);
            setStatus(false);
            onCanvasChangedRef.current?.(targetCanvas, receipt.restoredNodeIds);
        } catch (error) {
            if (!isLiveRun(originNamespace, targetCanvas, run)) return;
            const reason = error instanceof ApiError ? error.reason : undefined;
            setStatus(false, specialistUndoFailureText(reason));
            if (reason === "specialist_already_undone" || reason === "turn_already_undone") {
                await loadHistory(targetCanvas, run.sessionId ?? undefined);
            }
        } finally {
            run.undoBusy = false;
            if (isLiveRun(originNamespace, targetCanvas, run)) rerenderIfActive(targetCanvas);
        }
    }, [activeCanvasRef, isLiveRun, loadHistory, namespaceRef, onCanvasChangedRef, rerenderIfActive, runFor]);

    const rememberProposal = useCallback((key: string) => {
        setHandledProposals((current) => {
            if (current.has(key)) return current;
            const next = new Set(current);
            next.add(key);
            const kept = [...next].slice(-PROPOSAL_MEMORY);
            scopedLocalStorage.setItem(PROPOSAL_STORAGE_KEY, JSON.stringify(kept));
            return new Set(kept);
        });
    }, []);
    const markProposalHandled = useCallback((proposalId: string) => rememberProposal(proposalId), [rememberProposal]);
    const markProposalDismissed = useCallback((proposalId: string) => rememberProposal(dismissedProposalKey(proposalId)), [rememberProposal]);

    const runScriptProposal = useCallback(async (proposal: AssistantScriptProposal, turnId: string, alwaysAllowSession = false) => {
        const originNamespace = namespaceRef.current;
        const targetCanvas = activeCanvasRef.current;
        const run = runFor(targetCanvas);
        if (run.undoBusy) return;
        setRunningScriptProposalIds((prev) => {
            const next = new Set(prev);
            next.add(proposal.proposalId);
            return next;
        });
        setScriptProposalFeedback((prev) => {
            if (!prev[proposal.proposalId]) return prev;
            const next = { ...prev };
            delete next[proposal.proposalId];
            return next;
        });
        try {
            const res = await confirmAssistantScriptProposal(targetCanvas, turnId, proposal.proposalId, alwaysAllowSession);
            if (!isLiveRun(originNamespace, targetCanvas, run)) return;
            rememberProposal(proposal.proposalId);
            run.turns = run.turns.map((turn) =>
                turn.turnId === turnId
                    ? {
                          ...turn,
                          scriptProposals: (turn.scriptProposals || []).map((item) =>
                              item.proposalId === proposal.proposalId ? res.proposal : item,
                          ),
                      }
                    : turn,
            );
            rerenderIfActive(targetCanvas);
            await loadHistory(targetCanvas, run.sessionId ?? undefined);
        } catch (error) {
            if (namespaceRef.current !== originNamespace) return;
            const msg = error instanceof Error ? error.message : "脚本运行失败，请稍后重试。";
            setScriptProposalFeedback((prev) => ({ ...prev, [proposal.proposalId]: msg }));
        } finally {
            if (namespaceRef.current === originNamespace) {
                setRunningScriptProposalIds((prev) => {
                    const next = new Set(prev);
                    next.delete(proposal.proposalId);
                    return next;
                });
            }
        }
    }, [activeCanvasRef, isLiveRun, loadHistory, namespaceRef, rememberProposal, rerenderIfActive, runFor]);

    return { handledProposals, markProposalHandled, markProposalDismissed, runScriptProposal, runningScriptProposalIds, scriptProposalFeedback, undoTurn, undoSpecialist };
}
