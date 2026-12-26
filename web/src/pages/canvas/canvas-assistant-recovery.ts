import type { GoalRevision, GoalTeam } from "@/services/api/assistant-goal-team";
import {
    agentAssistantFailureText,
    type AgentTurnEnd,
    type AgentChatRequest,
    assistantPermissionMode,
    type AgentChatReference,
    type AgentHostStatus,
    type AssistantAttachment,
    type AssistantHistory,
    type AssistantPermissionMode,
    type AssistantPlan,
    type AssistantReasoningSegment,
    type AssistantSessionSummary,
    type AssistantSkillSelection,
    type AssistantTurn,
    type AssistantUndoFailure,
} from "@/services/api/agent-assistant";
import { scopedLocalStorage } from "@/lib/user-scope";
import { recoverActivity, type AssistantActivity } from "./canvas-assistant-activity";

export type PendingAssistantRecovery = {
    agentMode?: "super";
    goalAdjustmentId?: string;
    sessionId: string | null;
    knownTurnIds: string[];
    text: string;
    selectedNodeIds: string[];
    turnId?: string;
};

export type AssistantTurnStatus = {
    dispatch?: import("./assistant-live-native").LiveNativeDispatch;
    activity?: AssistantActivity;
    undoing?: boolean;
    undone?: boolean;
    undoFailure?: AssistantUndoFailure;
    specialistUndo?: { taskId: string; revision: number; pending?: boolean; error?: string };
};

export type CanvasRun = {
    activity?: AssistantActivity;
    sessionId: string | null;
    viewingArchivedSession?: boolean;
    /** 当前这次发送的标识：停止只指向它。 */
    requestId: string | null;
    sessions: AssistantSessionSummary[];
    turns: AssistantHistory["turns"];
    plan: AssistantPlan | null;
    historyLoaded: boolean;
    historyRuntimeStartedAt?: string;
    historyInFlight: number;
    historyNeedsReload: boolean;
    historyError: string | null;
    historyHostUnavailable: boolean;
    historyRequest: number;
    pausedTurnReason: string | null;
    pausedStatusKey: string | null;
    sessionBusy: boolean;
    undoBusy: boolean;
    dispatched: boolean;
    backgroundActive: boolean;
    recovery: PendingAssistantRecovery | null;
    pendingUserText: string | null;
    pendingAgentMode?: "super";
    pendingGoalRevision?: AssistantTurn["goalRevision"];
    goalTeam?: GoalTeam;
    pendingContinuationId: string | null;
    pendingSelectedNodeIds: string[];
    pendingAttachments: AssistantAttachment[];
    pendingSkills: AssistantSkillSelection[];
    pendingPermissionMode: AssistantPermissionMode | null;
    streamed: string;
    /** 本回合模型返回的可读思考片段；宿主每次给完整状态，这里整段替换。 */
    reasoning: AssistantReasoningSegment[];
    /** 思考区域的展开状态：按回合记住（进行中的那一轮用 ASSISTANT_LIVE_TURN_KEY），用户展开后不自动折回。 */
    reasoningOpen: Record<string, boolean>;
    streaming: boolean;
    lifecycleNotice: string | null;
    supplementBusy: boolean;
    supplements: { text: string; status: "sending" | "accepted" | "unconfirmed"; attachments?: AssistantAttachment[]; skills?: AssistantSkillSelection[] }[];
    controller: AbortController | null;
    error: string | null;
    lastSent: { text: string; selectedNodeIds: string[]; references: AgentChatReference[] } & Pick<AgentChatRequest, "agentMode" | "goalRevision" | "goalAdjustmentId" | "nodeHandoff" | "attachments" | "skills" | "permissionMode"> | null;
    turnStatus: Record<string, AssistantTurnStatus>;
};

export const ASSISTANT_LIVE_TURN_KEY = "live";
export const PROPOSAL_STORAGE_KEY = "canvas:assistant-proposals";
const ASSISTANT_STOPPED_BEFORE_SEND_TEXT = "已停下，这条消息没有发出。";
export const ASSISTANT_STOPPED_UNPROCESSED_TEXT = "已停下，这条消息没有被处理。";

/** 消息还没发出、或助手还没开始处理就停下：不会执行，不留待发送内容；「重试」仍可原样再发。 */
export function markStoppedBeforeSend(run: CanvasRun, text = ASSISTANT_STOPPED_BEFORE_SEND_TEXT) {
    clearRunPendingDraft(run);
    delete run.reasoningOpen[ASSISTANT_LIVE_TURN_KEY];
    run.lifecycleNotice = null;
    run.recovery = null;
    run.error = text;
}

export const createCanvasRun = (): CanvasRun => ({
    sessionId: null,
    requestId: null,
    sessions: [],
    turns: [],
    plan: null,
    historyLoaded: false,
    historyInFlight: 0,
    historyNeedsReload: false,
    historyError: null,
    historyHostUnavailable: false,
    historyRequest: 0,
    pausedTurnReason: null,
    pausedStatusKey: null,
    sessionBusy: false,
    undoBusy: false,
    dispatched: false,
    backgroundActive: false,
    recovery: null,
    pendingUserText: null,
    pendingContinuationId: null,
    pendingSelectedNodeIds: [],
    pendingAttachments: [],
    pendingSkills: [],
    pendingPermissionMode: null,
    streamed: "",
    reasoning: [],
    reasoningOpen: {},
    streaming: false,
    lifecycleNotice: null,
    supplementBusy: false,
    supplements: [],
    controller: null,
    error: null,
    lastSent: null,
    turnStatus: {},
});

export function readStoredProposals(): Set<string> {
    try {
        const raw = scopedLocalStorage.getItem(PROPOSAL_STORAGE_KEY);
        const parsed = raw ? (JSON.parse(raw) as unknown) : null;
        return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []);
    } catch {
        return new Set();
    }
}

export function isAssistantProviderUnreadyReason(reason: string | undefined): boolean {
    return reason === "model_not_configured" || reason === "model_protocol_unsupported" || reason === "credential_missing";
}

export function shouldAutoLoadHistory(run: CanvasRun, currentStatus: AgentHostStatus | null): boolean {
    if (run.streaming || run.sessionBusy || run.undoBusy) return false;
    const hostCanServeHistory = Boolean(currentStatus?.available) || isAssistantProviderUnreadyReason(currentStatus?.reason);
    if (!run.historyLoaded) {
        return !run.historyError || hostCanServeHistory;
    }
    if (currentStatus?.available && (run.historyHostUnavailable || (currentStatus.runtimeStartedAt &&
        currentStatus.runtimeStartedAt !== run.historyRuntimeStartedAt))) return true;
    return shouldReloadPausedAssistantTurn(run.pausedTurnReason, run.pausedStatusKey, currentStatus);
}

export function applyHistoryActiveTurn(run: CanvasRun, history: AssistantHistory, nextSession: string | null) {
    const active = history.active;
    if (!active) return;
    run.backgroundActive = true;
    run.streaming = true;
    run.dispatched = true;
    run.pendingUserText = active.userText;
    run.pendingAgentMode = active.agentMode;
    run.pendingGoalRevision = active.goalRevision;
    if (!run.controller) run.goalTeam = active.goalTeam;
    run.pendingContinuationId = active.continuationId ?? null;
    run.pendingSelectedNodeIds = active.selectedNodeIds || [];
    run.pendingAttachments = active.attachments || [];
    run.pendingSkills = active.skills || [];
    run.pendingPermissionMode = assistantPermissionMode(active.permissionMode);
    if (!run.controller) {
        recoverActivity(run, active, run.recovery?.turnId === active.turnId);
        if (typeof active.streamed === "string") run.streamed = active.streamed;
        if (Array.isArray(active.reasoning)) run.reasoning = active.reasoning;
    }
    run.supplements = active.supplementInputs?.length ? active.supplementInputs.map(input => ({ text: input.message, attachments: input.attachments, skills: input.skills, status: "accepted" })) : (active.supplements || []).map(text => ({ text, status: "accepted" }));
    run.recovery = { sessionId: nextSession, agentMode: active.agentMode, goalAdjustmentId: active.goalAdjustmentId,
        turnId: active.turnId, knownTurnIds: history.turns.map(turn => turn.turnId), text: active.userText, selectedNodeIds: active.selectedNodeIds || [] };
    run.requestId = active.requestId ?? null;
    run.error = null;
}

export function clearRunPendingDraft(run: CanvasRun) {
    run.activity = undefined;
    run.pendingUserText = null;
    run.goalTeam = undefined;
    run.pendingAgentMode = undefined;
    run.pendingGoalRevision = undefined;
    run.pendingContinuationId = null;
    run.pendingSelectedNodeIds = [];
    run.pendingAttachments = [];
    run.pendingSkills = [];
    run.pendingPermissionMode = null;
    run.streamed = "";
    run.reasoning = [];
    run.lifecycleNotice = null;
}

export function assistantStatusResumeKey(status: AgentHostStatus | null | undefined): string {
    if (!status) return "unknown";
    return `${status.available ? "1" : "0"}:${status.reason || ""}:${status.model?.channelId || ""}:${status.model?.id || ""}:${status.url || ""}:${status.runtimeStartedAt || ""}`;
}

export function shouldReloadPausedAssistantTurn(
    pausedTurnReason: string | null | undefined,
    observedStatusKey: string | null | undefined,
    status: AgentHostStatus | null | undefined,
): boolean {
    if (!pausedTurnReason || !status?.available) return false;
    return assistantStatusResumeKey(status) !== (observedStatusKey ?? "");
}

/** Only a new, unambiguous receipt in the sending session can settle a lost stream. */
export function findRecoveredAssistantTurn(pending: PendingAssistantRecovery | null, history: AssistantHistory) {
    if (!pending?.sessionId || pending.sessionId !== history.sessionId) return undefined;
    const known = new Set(pending.knownTurnIds);
    const fresh = history.turns.filter((turn) => !turn.goalSummaryId && !known.has(turn.turnId) && (!pending.turnId || turn.turnId === pending.turnId));
    if (fresh.length !== 1) return undefined;
    const turn = fresh[0];
    if (pending.goalAdjustmentId && turn.goalAdjustmentId !== pending.goalAdjustmentId) return undefined;
    if (turn.agentMode !== pending.agentMode || turn.userText !== pending.text || JSON.stringify([...(turn.selectedNodeIds || [])].sort()) !== JSON.stringify([...pending.selectedNodeIds].sort())) return undefined;
    return turn;
}

export function settledAssistantTurn(end: AgentTurnEnd, turnId: string, run: CanvasRun, message: string, selectedSnapshot: string[], attachments: AssistantAttachment[], skills: AssistantSkillSelection[]): AssistantTurn {
    return {
        turnId,
        agentMode: end.agentMode ?? run.pendingAgentMode,
        metrics: end.metrics ?? (run.activity ? { firstTokenMs: null, totalMs: Math.max(0, Date.now() - run.activity.startedAt) } : undefined),
        nativeMedia: end.nativeMedia,
        creativeReview: end.creativeReview,
        nativeImageReview: end.nativeImageReview,
        nodeHandoff: end.nodeHandoff ?? run.lastSent?.nodeHandoff,
        goalProjectId: end.goalProjectId,
        goalAdjustmentId: end.goalAdjustmentId ?? run.lastSent?.goalAdjustmentId,
        goalSummaryId: end.goalSummaryId,
        clarification: end.clarification,
        dispatchOpening: end.dispatchOpening,
        deliveredNodes: end.deliveredNodes,
        nextStep: end.nextStep,
        goalTeam: end.goalTeam,
        goalRevision: end.goalRevision ?? run.pendingGoalRevision,
        specialistWrites: end.specialistWrites,
        continuationId: end.continuationId,
        permissionMode: assistantPermissionMode(end.permissionMode),
        userText: message,
        selectedNodeIds: selectedSnapshot,
        reply: typeof end.reply === "string" ? end.reply : "",
        toolCalls: end.toolCalls || [],
        // 宿主终态是权威值（含空数组）：照它替换，清掉流里可能已经过期的旧内容。
        // 只有字段确实缺失（旧记录、旧宿主）才退回流里已收到的片段，且这一轮已结束，不再有「正在思考」。
        reasoning: end.reasoning === undefined ? run.reasoning.map(segment => ({ ...segment, status: "done" as const })) : end.reasoning,
        change: end.change ?? null,
        proposals: end.proposals || [],
        scriptProposals: end.scriptProposals || [],
        proposalsInvalidated: end.proposalsInvalidated,
        outputs: end.outputs || [],
        plan: end.plan ?? null,
        error: end.error ? agentAssistantFailureText(end.errorReason ?? undefined, "这一轮没有全部完成，请核对已经落地的改动。") : null,
        errorReason: end.errorReason,
        modelIssue: end.modelIssue,
        cancelled: Boolean(end.cancelled),
        supplements: end.supplements || run.supplements.filter(item => item.status === "accepted").map(item => item.text),
        attachments: end.attachments || attachments,
        skills: end.skills || skills,
        supplementInputs: end.supplementInputs || run.supplements.filter(item => item.status === "accepted").map(item => ({ message: item.text, attachments: item.attachments, skills: item.skills })),
        createdAt: new Date().toISOString(),
    };
}
