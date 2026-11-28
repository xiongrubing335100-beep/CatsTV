import { useCallback, useRef, useState } from "react";

import { ASSISTANT_PROPOSAL_INVALIDATED_TEXT, ASSISTANT_PROPOSAL_UNDONE_TEXT, confirmAssistantProduction, confirmAssistantProposalRunnable, retryAssistantProduction, type AssistantGenerationProposal } from "@/services/api/agent-assistant";
import { armAssistantContinuation, registerAssistantSubmission } from "@/services/api/assistant-continuation";
import { ApiError } from "@/services/api/request";
import { refreshLocalCanvasProjectIfChanged } from "@/services/local-workspace-repository";
import type { Skill } from "@/services/api/skills";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";

import { executeAssistantProposal } from "./canvas-assistant-proposal-execution";
import { AssistantProposalBlockedError, prepareAssistantProposalSnapshot } from "./canvas-assistant-proposal-snapshot";
import { recordAssistantProposalCanvasRejection, readAssistantProposalSourceState, readPersistedAssistantProposalSource } from "./canvas-assistant-proposal-source";
import { useCanvasOwnerLifetime } from "./canvas-owner-epoch";
import type { CanvasNodeGenerationOptions } from "./use-canvas-generation-executor";

type GenerateNode = (nodeId: string, mode: "image" | "video", prompt: string, options?: CanvasNodeGenerationOptions) => Promise<unknown>;
export type RetryAssistantProductionTarget = (turnId: string, proposalId: string, taskId: string) => Promise<void>;

type UseCanvasAssistantProposalOptions = {
    projectId: string;
    addedSkills: Skill[];
    nodesRef: { current: CanvasNodeData[] };
    connectionsRef: { current: CanvasConnection[] };
    handledProposals: ReadonlySet<string>;
    markProposalHandled: (proposalId: string) => void;
    handleGenerateNode: GenerateNode;
    continuationSessionId?: string | null;
    continuePlan?: boolean;
    onContinuationArmed?: () => void;
};

function specialistProposalFailureText(error: unknown, attemptedConfirmation: boolean) {
    if (error instanceof AssistantProposalBlockedError) return error.message;
    const reason = error instanceof ApiError ? error.reason : undefined;
    switch (reason) {
        case "production_changed": return "生成内容在提出方案后改过。请让助手重新提出方案。";
        case "generation_config_changed": return "生成设置在提出方案后改过。请让助手重新提出方案。";
        case "production_revoked":
        case "continuation_intent_changed": return ASSISTANT_PROPOSAL_INVALIDATED_TEXT;
        case "turn_undone": return ASSISTANT_PROPOSAL_UNDONE_TEXT;
        case "generation_approval_required": return "请在拥有此画布的工作区内确认生成。";
        default: return attemptedConfirmation ? "暂未确认生成是否开始，请重试确认同一生成单，不会重复提交已接受的素材。"
            : "无法核对提案的最新内容，请检查连接后重试。";
    }
}

export function useCanvasAssistantProposal({
    projectId,
    addedSkills,
    nodesRef,
    connectionsRef,
    handledProposals,
    markProposalHandled,
    handleGenerateNode,
    continuationSessionId,
    continuePlan,
    onContinuationArmed,
}: UseCanvasAssistantProposalOptions) {
    const claimsRef = useRef(new Set<string>());
    const attemptedProductionsRef = useRef(new Set<string>());
    const [assistantProposalFeedback, setAssistantProposalFeedback] = useState<Record<string, string>>({});
    const [runningProposalIds, setRunningProposalIds] = useState<ReadonlySet<string>>(() => new Set());
    const handledRef = useRef(handledProposals);
    handledRef.current = handledProposals;
    const markHandledRef = useRef(markProposalHandled);
    markHandledRef.current = markProposalHandled;
    const handleGenerateNodeRef = useRef(handleGenerateNode);
    handleGenerateNodeRef.current = handleGenerateNode;
    const addedSkillsRef = useRef(addedSkills);
    addedSkillsRef.current = addedSkills;
    const projectIdRef = useRef(projectId);
    projectIdRef.current = projectId;
    const { lifetime } = useCanvasOwnerLifetime(projectId);

    const runAssistantProposal = useCallback(
        (proposal: AssistantGenerationProposal, turnId: string) => {
            const owner = lifetime.capture(projectId);
            const generateForThisRun = handleGenerateNodeRef.current;
            const proposalId = proposal.proposalId;
            const sessionId = continuationSessionId;
            const requiresGoOrder = Boolean(proposal.production || proposal.specialist);
            if (requiresGoOrder && (claimsRef.current.has(proposalId) || handledRef.current.has(proposalId))) return;
            let continuationId: string | undefined;
            setAssistantProposalFeedback((current) => ({ ...current, [proposalId]: "" }));
            setRunningProposalIds((current) => new Set(current).add(proposalId));
            if (requiresGoOrder) {
                claimsRef.current.add(proposalId);
                const confirmationKey = `${owner.canvasId}:${turnId}:${proposalId}`;
                void (async () => {
                    if (!attemptedProductionsRef.current.has(confirmationKey)) {
                        await prepareAssistantProposalSnapshot(
                            proposal,
                            () => readAssistantProposalSourceState(owner.canvasId, nodesRef.current, connectionsRef.current, addedSkillsRef.current),
                            () => readPersistedAssistantProposalSource(owner.canvasId),
                        );
                    }
                    if (!lifetime.matches(owner, projectIdRef.current)) return;
                    // An unknown HTTP result is recovered using the same immutable
                    // plan. The backend rechecks it and reuses accepted task IDs.
                    attemptedProductionsRef.current.add(confirmationKey);
                    const result = await confirmAssistantProduction(owner.canvasId, turnId, proposal, Boolean(proposal.production));
                    if (proposal.specialist && !result.taskIds?.length) throw new Error("missing generation receipt");
                    await refreshLocalCanvasProjectIfChanged(owner.canvasId);
                    if (!lifetime.matches(owner, projectIdRef.current)) return;
                    markHandledRef.current(proposalId);
                    if (result.continuationId || !proposal.specialist) {
                        onContinuationArmed?.();
                        setAssistantProposalFeedback(current => ({ ...current, [proposalId]: "正在按已确认方案制作，素材保存后会自动继续。" }));
                    }
                })().catch(error => {
                    if (!lifetime.matches(owner, projectIdRef.current)) return;
                    if (error instanceof AssistantProposalBlockedError && error.reason === "canvas_saving") recordAssistantProposalCanvasRejection(owner.canvasId);
                    const attemptedConfirmation = attemptedProductionsRef.current.has(confirmationKey);
                    const rejected = error instanceof ApiError && error.status !== undefined && error.status >= 400 && error.status < 500 && error.status !== 408;
                    if (proposal.specialist && rejected) attemptedProductionsRef.current.delete(confirmationKey);
                    const feedback = proposal.specialist ? specialistProposalFailureText(error, attemptedConfirmation)
                        : error instanceof AssistantProposalBlockedError ? error.message : "暂未确认制作是否开始，请重试查询同一方案，不会重复提交已接受的素材。";
                    setAssistantProposalFeedback(current => ({ ...current, [proposalId]: feedback }));
                }).finally(() => {
                    claimsRef.current.delete(proposalId);
                    setRunningProposalIds(current => { const next = new Set(current); next.delete(proposalId); return next; });
                });
                return;
            }
            void executeAssistantProposal({
                proposal,
                nodes: nodesRef.current,
                claims: claimsRef.current,
                isHandled: handledRef.current.has(proposal.proposalId),
                confirmRunnable: () => confirmAssistantProposalRunnable(turnId, proposal.proposalId, owner.canvasId),
                prepare: async () => {
                    const snapshot = await prepareAssistantProposalSnapshot(
                        proposal,
                        () => readAssistantProposalSourceState(owner.canvasId, nodesRef.current, connectionsRef.current, addedSkillsRef.current),
                        () => readPersistedAssistantProposalSource(owner.canvasId),
                    ).catch(error => {
                        if (error instanceof AssistantProposalBlockedError && error.reason === "canvas_saving" && lifetime.matches(owner, projectIdRef.current)) recordAssistantProposalCanvasRejection(owner.canvasId);
                        throw error;
                    });
                    return snapshot;
                },
                confirmOrder: async (confirmedInputs) => {
                    const canConfirmViaOrder = confirmedInputs.nodes
                        .filter((node) => proposal.nodeIds.includes(node.id))
                        .every((node) => {
                            const count = Number(node.metadata?.count ?? 1);
                            return (!Number.isFinite(count) || count <= 1)
                                && node.metadata?.seedreamMode !== "layers"
                                && Number(node.metadata?.seedreamMaxImages ?? 1) <= 1;
                        });
                    if (!canConfirmViaOrder) {
                        if (continuePlan && sessionId) {
                            continuationId = (await armAssistantContinuation(owner.canvasId, sessionId, turnId, proposal)).id;
                            onContinuationArmed?.();
                        }
                        return null;
                    }
                    const result = await confirmAssistantProduction(owner.canvasId, turnId, proposal, Boolean(continuePlan && sessionId));
                    await refreshLocalCanvasProjectIfChanged(owner.canvasId);
                    if (result.continuationId) {
                        continuationId = result.continuationId;
                        onContinuationArmed?.();
                    }
                    return result;
                },
                generate: (id, kind, prompt, options) => generateForThisRun(id, kind, prompt, { ...options, ...(continuationId ? { onSubmissionPlan: manifest => registerAssistantSubmission(continuationId!, manifest).then(() => undefined) } : {}) }),
                stillOwns: () => lifetime.matches(owner, projectIdRef.current),
                markHandled: (proposalId) => markHandledRef.current(proposalId),
                notify: (content) => {
                    setAssistantProposalFeedback((current) => ({ ...current, [proposalId]: content }));
                },
            }).finally(() => {
                setRunningProposalIds((current) => {
                    const next = new Set(current);
                    next.delete(proposalId);
                    return next;
                });
            });
        },
        [connectionsRef, lifetime, nodesRef, projectId, continuationSessionId, continuePlan, onContinuationArmed],
    );

    const retryAssistantProductionTarget = useCallback<RetryAssistantProductionTarget>(async (turnId, proposalId, taskId) => {
        const owner = lifetime.capture(projectId);
        const result = await retryAssistantProduction(owner.canvasId, turnId, proposalId, taskId);
        await refreshLocalCanvasProjectIfChanged(owner.canvasId);
        if (result.continuationId && lifetime.matches(owner, projectIdRef.current)) onContinuationArmed?.();
    }, [lifetime, onContinuationArmed, projectId]);

    return { runAssistantProposal, retryAssistantProductionTarget, assistantProposalFeedback, runningProposalIds };
}
