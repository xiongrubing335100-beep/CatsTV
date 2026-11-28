export type AssistantMode = "chat" | "super";
export type GoalTaskRole = "writer" | "director" | "visual" | "editor" | "sound" | "reviewer" | "layout" | "generalist";
export type GoalTaskStatus = "pending" | "running" | "reviewing" | "revising" | "completed" | "failed" | "blocked" | "cancelled";

export type GoalRevision = { sourceTurnId: string; taskIds: string[]; scope?: "task"; editedNode?: { nodeId: string; taskId: string } };
export type GoalDeliveryKind = "text" | "markdown" | "script";
export type GoalDeliveryRef = { nodeId: string; kind: GoalDeliveryKind; revision: number };
export type SpecialistActor = { taskId: string; role: GoalTaskRole; revision: number; dependencyVersions: Record<string, number> };
export type SpecialistWrite = {
    opId: string;
    actor: SpecialistActor;
    nodeIds: string[];
    undone: boolean;
    revisionAfter: number;
};
export type SpecialistUndoReceipt = { revision: number; restoredNodeIds: string[]; specialistWrites: SpecialistWrite[] };
export type GoalReview = {
    version: number;
    approved: boolean;
    feedback: string;
    verification?: "verified" | "unchecked" | "failed";
    source?: "rules" | "reviewer";
    sameModel?: boolean;
    reasons?: string[];
    unchecked?: Array<{ id: string; reason: string }>;
};

export type GoalTask = {
    id: string;
    role: GoalTaskRole;
    title: string;
    instruction: string;
    dependsOn: string[];
    round?: number;
    version?: number;
    dependencyVersions?: Record<string, number>;
    reviewHistory?: GoalReview[];
    reworkReason?: "requested" | "dependency_changed" | "review_feedback";
    status: GoalTaskStatus;
    output?: string;
    media?: { kind: "image" | "audio" | "video"; nodeId?: string; final?: true };
    taskId?: string;
    deliveryKind?: GoalDeliveryKind;
    deliveryRef?: GoalDeliveryRef;
    artifactRefs?: Array<{ kind: "node" | "proposal"; id: string }>;
    selfCheck?: string[];
    error?: string;
    manualDraftNeedsReview?: boolean;
};

export type GoalTeam = {
    sourceTurnId?: string;
    nodeBindings?: Array<{ nodeId: string; taskId: string; version: number }>;
    goal: string;
    status: "running" | "completed" | "failed" | "cancelled";
    tasks: GoalTask[];
};
