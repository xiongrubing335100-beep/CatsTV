import { expect, test } from "bun:test";
import { canvasAssistantGenerationRows, canvasGenerationAnchor, canvasGenerationOrderPosition, canvasGenerationStage } from "@/pages/canvas/canvas-assistant-node-generation-state";
import type { AssistantGenerationProposal, AssistantProductionTargetStatus } from "@/services/api/agent-assistant";
import type { AssistantTurn } from "@/services/api/agent-assistant-turn";
import type { CanvasNodeData } from "@/types/canvas";

const audio: CanvasNodeData = { id: "audio", title: "音频节点 3", type: "audio", position: { x: 400, y: 200 }, width: 300, height: 160 };
const proposal: AssistantGenerationProposal = {
    proposalId: "audio-quote", kind: "audio", status: "pending", nodeIds: ["audio"], model: "tts", modelKey: "local::tts",
    specialist: { taskId: "speaker", role: "sound", revision: 1, dependencyVersions: {} },
    production: { targets: [{ nodeId: "audio", kind: "audio", title: audio.title, prompt: "测试台词", modelKey: "local::tts", parameters: {}, referenceNodeIds: [] }] },
};
const turn: AssistantTurn = { turnId: "audio-turn", userText: "配音", selectedNodeIds: ["audio"], reply: "", toolCalls: [],
    change: null, error: null, cancelled: false, createdAt: "2026-11-27", proposals: [proposal] };
const outcome: AssistantProductionTargetStatus = {
    nodeId: "audio", kind: "audio", taskId: "voice", bindingState: "ready", outcome: { phase: "ready", regenerate: "blocked", reason: "output_ready" },
};

test("the original node gets only an actionable single-card proposal from the current conversation", () => {
    const rows = canvasAssistantGenerationRows([turn], [audio], new Set());
    expect(rows.map(row => [row.node.id, row.turnId, row.proposal.proposalId, row.submitted])).toEqual([["audio", "audio-turn", "audio-quote", false]]);
    expect(canvasAssistantGenerationRows([{ ...turn, proposalsInvalidated: true }], [audio], new Set())).toEqual([]);
    expect(canvasAssistantGenerationRows([turn], [{ ...audio, type: "video" }], new Set())).toEqual([]);
    expect(canvasAssistantGenerationRows([turn], [audio], new Set(["audio-quote:skipped"]))).toEqual([]);
    expect(canvasAssistantGenerationRows([{ ...turn, proposals: [{ ...proposal, nodeIds: ["audio", "other"] }] }], [audio], new Set())).toEqual([]);
    expect(canvasAssistantGenerationRows([turn], [audio], new Set([proposal.proposalId]))[0]?.submitted).toBe(true);
});

test("completion needs both the authoritative receipt and the task bound to this original node", () => {
    const [row] = canvasAssistantGenerationRows([turn], [audio], new Set([proposal.proposalId]));
    expect(canvasGenerationStage(row, false, [outcome])).toBe("generating");
    const bound = { ...row, node: { ...audio, metadata: { taskId: "voice" } } };
    expect(canvasGenerationStage(bound, false, [{ ...outcome, bindingState: "waiting" }])).toBe("generating");
    expect(canvasGenerationStage(bound, false, [outcome])).toBe("completed");
    expect(canvasGenerationStage(bound, false, [{ ...outcome, taskId: "other" }])).toBe("hidden");
});

test("panning or zooming out of sight moves the node reminder into the dock until its anchor is visible again", () => {
    const size = { width: 950, height: 680 };
    expect(canvasGenerationAnchor(audio, { x: 0, y: 0, k: 1 }, size)).toEqual({ left: 700, top: 202 });
    expect(canvasGenerationAnchor(audio, { x: -775, y: 0, k: 1 }, size)).toBeUndefined();
    expect(canvasGenerationAnchor(audio, { x: 0, y: 0, k: 3 }, size)).toBeUndefined();
    expect(canvasGenerationAnchor(audio, { x: -400, y: 0, k: 1 }, size)).toEqual({ left: 300, top: 202 });
});

test("the confirmation panel leaves the original card uncovered when there is space beside or below it", () => {
    expect(canvasGenerationOrderPosition(audio, { x: -300, y: 0, k: 1 }, { width: 950, height: 680 }))
        .toEqual({ left: 412, top: 200, width: 320, maxHeight: 468 });
    expect(canvasGenerationOrderPosition(audio, { x: -230, y: 0, k: 1 }, { width: 680, height: 680 }))
        .toEqual({ left: 150, top: 372, width: 320, maxHeight: 296 });
});
