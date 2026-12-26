import type { GoalRevision, GoalTeam, SpecialistWrite } from "./assistant-goal-team";
import type { AgentChatReference, AgentChatRequest, AgentToolCall, AssistantAttachment, AssistantGenerationProposal, AssistantPermissionMode, AssistantPlan, AssistantReasoningSegment, AssistantScriptProposal, AssistantSkillSelection, AssistantSupplementInput, AssistantTurnChange } from "./agent-assistant";

export type AssistantClarification = {
    questions: Array<{ question: string; options: Array<{ label: string; desc?: string }>; allowCustom: boolean }>;
};

export type AssistantDeliveredNode = { nodeId: string; title: string; kind: string; snippet?: string };

export type AssistantModelIssue = { kind: string; model?: string; required?: string; available?: string };

export type AgentTurnEnd = {
    /** Backend projection of the source turn's durable intent fence. */
    proposalsInvalidated?: boolean;
    type: "turn_end";
    creativeReview?: { phase: "concept" | "storyboard" | "prompts" | "images" | "video"; hold?: boolean;
        sourceTurnId?: string; frames?: Array<{ nodeId: string; resourceId?: string }> };
    nativeExecution?: { kind: "image" | "video" | "audio"; slot?: "music" | "speech" | "soundEffect"; nodeIds: string[];
        prompts: string[]; frames?: Array<{ nodeId: string; resourceId: string }> };
    turnId?: string;
    /** Go-confirmed generation continuation identity, never inferred from text. */
    continuationId?: string;
    /** Final image inspection reply, not a new authorization to generate. */
    nativeImageReview?: boolean;
    /** 宿主本回合实际使用的会话；旧 JSONL 会话首次发消息会交接给新的 Durable 会话，界面据此更新。 */
    sessionId?: string;
    agentMode?: "super";
    nativeMedia?: AgentChatRequest["generationPreferences"];
    nodeHandoff?: AgentChatRequest["nodeHandoff"];
    goalProjectId?: string;
    goalAdjustmentId?: string;
    goalSummaryId?: string;
    clarification?: AssistantClarification;
    deliveredNodes?: AssistantDeliveredNode[];
    nextStep?: string;
    dispatchOpening?: string;
    goalTeam?: GoalTeam;
    goalRevision?: GoalRevision;
    specialistWrites?: SpecialistWrite[];
    permissionMode?: AssistantPermissionMode;
    reply: string;
    toolCalls: AgentToolCall[];
    /** 本回合模型返回的思考片段；宿主总是写这个字段（没有可读思考时是空数组），旧记录可能没有。 */
    reasoning?: AssistantReasoningSegment[];
    change?: AssistantTurnChange | null;
    proposals?: AssistantGenerationProposal[];
    scriptProposals?: AssistantScriptProposal[];
    outputs?: AssistantTurnOutput[];
    plan?: AssistantPlan | null;
    error: string | null;
    errorReason?: string | null;
    modelIssue?: AssistantModelIssue;
    cancelled: boolean;
    supplements?: string[];
    attachments?: AssistantAttachment[];
    skills?: AssistantSkillSelection[];
    supplementInputs?: AssistantSupplementInput[];
    persistence?: string;
    metrics?: {
        firstTokenMs: number | null;
        totalMs: number;
        modelStages?: Array<{ stage: AgentModelStage; elapsedMs: number }>;
        activitySteps?: AgentProgressStep[];
    };
};

export type AssistantTurn = {
    /** Duration of the host turn (including tools). Older records can omit it. */
    metrics?: AgentTurnEnd["metrics"];
    creativeReview?: AgentTurnEnd["creativeReview"];
    proposalsInvalidated?: boolean;
    turnId: string;
    continuationId?: string;
    nativeImageReview?: boolean;
    agentMode?: "super";
    nativeMedia?: AgentChatRequest["generationPreferences"];
    nodeHandoff?: AgentChatRequest["nodeHandoff"];
    goalProjectId?: string;
    goalAdjustmentId?: string;
    goalSummaryId?: string;
    clarification?: AssistantClarification;
    deliveredNodes?: AssistantDeliveredNode[];
    nextStep?: string;
    dispatchOpening?: string;
    goalTeam?: GoalTeam;
    goalRevision?: GoalRevision;
    specialistWrites?: SpecialistWrite[];
    permissionMode?: AssistantPermissionMode;
    userText: string;
    selectedNodeIds: string[];
    reply: string;
    toolCalls: AgentToolCall[];
    /** 与 AgentTurnEnd.reasoning 同形；旧记录没有这个字段，没有可读思考的回合是空数组。 */
    reasoning?: AssistantReasoningSegment[];
    change: AssistantTurnChange | null;
    proposals: AssistantGenerationProposal[];
    scriptProposals?: AssistantScriptProposal[];
    outputs?: AssistantTurnOutput[];
    plan?: AssistantPlan | null;
    error: string | null;
    errorReason?: string | null;
    modelIssue?: AssistantModelIssue;
    cancelled: boolean;
    supplements?: string[];
    attachments?: AssistantAttachment[];
    skills?: AssistantSkillSelection[];
    supplementInputs?: AssistantSupplementInput[];
    createdAt: string;
};

/** Trusted render receipts in creation order; task/resource access still uses owned APIs. */
export type AssistantTurnOutput = { taskId: string; kind: "video"; sourceRevision?: number }
    | { kind: "project"; resourceId: string; fileName: string; sourceRevision?: number };

export type AssistantSessionSummary = {
    sessionId: string;
    title: string;
    updatedAt: string;
    turnCount: number;
};

export type AssistantSessionList = {
    currentSessionId: string | null;
    sessions: AssistantSessionSummary[];
};

export type AssistantHistory = {
    sessionId: string;
    plan?: AssistantPlan | null;
    pausedTurnReason?: string | null;
    turns: (AssistantTurn & { undone?: boolean })[];
    active?: { agentMode?: "super"; goalSummaryId?: string; goalTeam?: GoalTeam; goalRevision?: GoalRevision; goalAdjustmentId?: string; turnId: string; requestId?: string; continuationId?: string; userText: string; selectedNodeIds: string[]; attachments?: AssistantAttachment[]; skills?: AssistantSkillSelection[];
        references?: AgentChatReference[]; supplements?: string[]; supplementInputs?: AssistantSupplementInput[]; permissionMode?: AssistantPermissionMode; createdAt: string; status: "running";
        /** 正在进行的回合此刻的进度（例如模型重试），只用于展示，结束后不再返回。 */
        lifecycle?: AgentLifecycleEvent | null; progress?: AgentProgress; plan?: AssistantPlan | null; streamed?: string;
        /** 正在进行回合的思考片段，与流式推送的 reasoning_snapshot 同形。 */
        reasoning?: AssistantReasoningSegment[] } | null;
};

type AgentModelStage = "started" | "planning" | "reasoning" | "retrying" | "output";
export type AgentProgressStep = Pick<AgentLifecycleEvent, "phase" | "stage" | "toolName" | "success" | "saved" | "total"> & { elapsedMs: number };
export type AgentProgress = {
    updatedAt: number;
    reviewPhase?: NonNullable<AgentTurnEnd["creativeReview"]>["phase"];
    steps: AgentProgressStep[];
    note?: string;
    updates?: string[];
    draftPrompt?: { kind: "image" | "video" | "audio"; index: number; text: string };
    canvas?: { canvasId: string; revision: number; nodeIds: string[] };
};

export type AgentLifecycleEvent = {
    type: "lifecycle";
    phase: "compaction" | "compaction_end" | "retry" | "retry_end" | "tool" | "tool_end" | "business" | "model";
    stage?: "processing" | "downloading" | "saving" | "saved" | "binding" | "rendering" | "exporting" | "checking" | "observation_unavailable" | "delegating" | AgentModelStage;
    goalTeam?: GoalTeam;
    saved?: number;
    total?: number;
    toolName?: string;
    reason?: string;
    aborted?: boolean;
    willRetry?: boolean;
    attempt?: number;
    maxAttempts?: number;
    success?: boolean;
};

export type StreamHandlers = {
    onSession?: (sessionId: string, turnId?: string) => void;
    onDelta?: (delta: string) => void;
    onText?: (text: string) => void;
    /** 整段替换本回合的思考片段；宿主每次给的都是当前完整状态。 */
    onReasoning?: (segments: AssistantReasoningSegment[]) => void;
    onPlan?: (plan: AssistantPlan | null) => void;
    onTurnEnd?: (end: AgentTurnEnd) => void;
    onLifecycle?: (event: AgentLifecycleEvent) => void;
    onProgress?: (progress: AgentProgress) => void;
};
