import { isNodeHiddenByCollapsedFrame } from "@/lib/canvas/canvas-frame";
import { isHiddenBatchChild } from "@/lib/canvas/canvas-project-domain";
import type { AssistantGenerationProposal, AssistantProductionTargetStatus } from "@/services/api/agent-assistant";
import type { AssistantTurn } from "@/services/api/agent-assistant-turn";
import type { CanvasNodeData, ViewportTransform } from "@/types/canvas";
import { singleAssistantProductionTarget } from "./canvas-assistant-copy";
import { isAssistantProductionTargetSaved } from "./use-assistant-production-status";
import { dismissedProposalKey } from "./use-canvas-assistant-turn-actions";

export type CanvasAssistantGenerationRow = {
    node: CanvasNodeData;
    turnId: string;
    proposal: AssistantGenerationProposal;
    submitted: boolean;
};

export function canvasAssistantGenerationRows(
    turns: readonly (AssistantTurn & { undone?: boolean })[], nodes: CanvasNodeData[], handled: ReadonlySet<string>,
) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    const rows = new Map<string, CanvasAssistantGenerationRow>();
    for (const turn of turns) {
        if (turn.undone) continue;
        for (const proposal of turn.proposals ?? []) {
            const actor = proposal.order?.actor ?? proposal.specialist;
            const target = singleAssistantProductionTarget(proposal.production?.targets);
            if (!actor || !target || proposal.nodeIds.length !== 1 || proposal.nodeIds[0] !== target.nodeId || proposal.kind !== target.kind) continue;
            const node = byId.get(target.nodeId);
            if (!node || node.type !== target.kind || (node.parentId && isNodeHiddenByCollapsedFrame(node, nodes)) || isHiddenBatchChild(node, nodes)) continue;
            const status = proposal.order?.status ?? proposal.status;
            if (handled.has(dismissedProposalKey(proposal.proposalId)) || status === "rejected") continue;
            const submitted = status === "submitted" || handled.has(proposal.proposalId);
            if (!submitted && (status !== "pending" || turn.proposalsInvalidated || turn.cancelled || turn.error)) continue;
            rows.set(node.id, { node, turnId: proposal.order?.sourceTurnId ?? turn.turnId, proposal, submitted });
        }
    }
    return [...rows.values()];
}

export function canvasGenerationStage(
    { node, proposal, submitted }: CanvasAssistantGenerationRow, submitting: boolean, targets?: AssistantProductionTargetStatus[],
): "hidden" | "pending" | "submitting" | "generating" | "completed" | "failed" {
    if (!submitted) return submitting ? "submitting" : "pending";
    const target = targets?.find(item => item.nodeId === node.id && item.kind === proposal.kind);
    if (target?.taskId && node.metadata?.taskId && target.taskId !== node.metadata.taskId) return "hidden";
    if (target?.taskId === node.metadata?.taskId && target && isAssistantProductionTargetSaved(target)) return "completed";
    if (target?.bindingState === "target_changed") return "hidden";
    if (target?.bindingState === "failed") return "failed";
    return "generating";
}

export function canvasGenerationAnchor(node: CanvasNodeData, viewport: ViewportTransform, size: { width: number; height: number }) {
    const x = viewport.x + node.position.x * viewport.k;
    const y = viewport.y + node.position.y * viewport.k;
    const right = x + node.width * viewport.k;
    const bottom = y + node.height * viewport.k;
    if (right <= 0 || bottom <= 0 || x >= size.width || y >= size.height) return;
    return { left: Math.min(size.width - 12, Math.max(132, right)), top: Math.min(size.height - 30, Math.max(56, y + 2)) };
}

export function canvasGenerationOrderPosition(node: CanvasNodeData, viewport: ViewportTransform, size: { width: number; height: number }) {
    const inset = 12;
    const header = 56;
    const width = Math.max(1, Math.min(320, size.width - inset * 2));
    const x = viewport.x + node.position.x * viewport.k;
    const y = viewport.y + node.position.y * viewport.k;
    const right = x + node.width * viewport.k;
    const bottom = y + node.height * viewport.k;
    const sideTop = Math.min(Math.max(header, y), Math.max(header, size.height - 300));
    const spaceRight = size.width - right - inset * 2;
    const spaceLeft = x - inset * 2;
    const sideWidth = Math.min(width, Math.max(spaceRight, spaceLeft));
    if (sideWidth >= 256) return {
        left: spaceRight >= spaceLeft ? right + inset : x - inset - sideWidth,
        top: sideTop, width: sideWidth, maxHeight: size.height - sideTop - inset,
    };

    const left = Math.max(inset, Math.min(size.width - width - inset, right - width));
    const above = y - header - inset;
    const below = size.height - bottom - inset * 2;
    if (above >= 220 && above > below) return { left, width, bottom: size.height - y + inset, maxHeight: above };
    if (below >= 220) return { left, width, top: bottom + inset, maxHeight: below };
    const top = Math.max(header, Math.min(y + 20, size.height - 260));
    return { left, width, top, maxHeight: Math.max(1, size.height - top - inset) };
}
