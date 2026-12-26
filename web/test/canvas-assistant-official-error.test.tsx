import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { agentAssistantFailureText, type AssistantTurn } from "@/services/api/agent-assistant";
import { assistantTurnCanContinue, ASSISTANT_CONTINUE_PROMPT } from "@/pages/canvas/canvas-assistant-copy";
import { CanvasAssistantTurnView } from "@/pages/canvas/canvas-assistant-turn";

function renderTurn(element: ReactElement) {
    return renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{element}</QueryClientProvider>);
}
const makeTurn = (reason: string): AssistantTurn => ({
    turnId: "current-turn",
    userText: "检查视频结果",
    reply: "",
    createdAt: "2026-10-08",
    error: "Request timed out.",
    errorReason: reason,
    cancelled: false,
    selectedNodeIds: [],
    toolCalls: [{ tool: "canvas.node.update", args: { nodeId: "saved-node" } }],
    change: { revisionBefore: 1, revisionAfter: 2, createdNodeIds: ["saved-node"], updatedNodeIds: [], createdEdgeIds: [] },
    proposals: [{ proposalId: "confirmed-proposal", kind: "video", model: "test-video-model", modelKey: "test-video-model", nodeIds: ["saved-node"] }],
});
test("a rejected API request keeps model, quota and recovery actions together without resubmitting", () => {
    const turn = makeTurn("provider_error");
    turn.modelIssue = { kind: "quota", model: "demo-quota", required: "0.01", available: "0.00" };
    const noop = () => {};
    const props = { turn, handledProposals: new Set(["confirmed-proposal"]), onLocate: noop, onUndo: noop,
        onRunProposal: noop, onDismissProposal: noop, onContinue: noop, onSwitchModel: noop, onManageModels: noop };
    const html = renderTurn(<CanvasAssistantTurnView {...props} latest readOnly={false} />);
    expect(html).toContain('class="canvas-assistant-incomplete" role="status"');
    expect(html).toContain("API 积分不足");
    expect(html).toContain("本轮模型 · demo-quota");
    expect(html).toContain("需要 0.01 积分，当前只有 0.00 积分。");
    expect(html).toContain("切换模型");
    expect(html).toContain("管理 API");
    expect(html).not.toContain("继续处理");
    expect(html).toContain("新建 1 个节点");
    const past = renderTurn(<CanvasAssistantTurnView {...props} latest={false} readOnly={false} />);
    expect(past).toContain("demo-quota");
    expect(past).not.toContain("切换模型");
});

for (const reason of ["model_error", "provider_error"])
    test(reason + " is incomplete/continuable while committed changes and started proposal stay visible", () => {
        const turn = makeTurn(reason);
        const before = JSON.stringify(turn);
        let actions = 0;
        const html = renderTurn(
            <CanvasAssistantTurnView turn={turn} handledProposals={new Set(["confirmed-proposal"])} onLocate={() => actions++} onUndo={() => actions++} onRunProposal={() => actions++} onDismissProposal={() => actions++} onContinue={() => actions++} />,
        );
        expect(html).toContain("尚未完成");
        expect(html).toContain("模型没有完成回复");
        expect(html).toContain("已经完成的操作会保留");
        expect(html).toContain("继续处理");
        expect(html).toContain("新建 1 个节点");
        expect(html).toContain("已开始生成");
        expect(html).not.toContain("这一步没有完成");
        expect(actions).toBe(0);
        expect(JSON.stringify(turn)).toBe(before);
        expect(turn.error).toBeTruthy();
    });
test("continuation stays manual and does not expose an action after undo or without a handler", () => {
    const props = { turn: makeTurn("model_error"), handledProposals: new Set(["confirmed-proposal"]), onLocate: () => {}, onUndo: () => {}, onRunProposal: () => {}, onDismissProposal: () => {} };
    expect(renderTurn(<CanvasAssistantTurnView {...props} />)).not.toContain(">继续处理<");
    expect(
        renderTurn(
            <CanvasAssistantTurnView
                {...props}
                status={{ undone: true }}
                onContinue={() => {
                    throw Error("must not submit");
                }}
            />,
        ),
    ).not.toContain(">继续处理<");
    expect(ASSISTANT_CONTINUE_PROMPT).toContain("不要重复创建节点或重新提交已开始的生成任务");
});
test("a rejected Codex request links to the local connection settings", () => {
    const html = renderTurn(<CanvasAssistantTurnView turn={makeTurn("codex_auth_required")}
        handledProposals={new Set()} onLocate={() => {}} onUndo={() => {}} onRunProposal={() => {}}
        onDismissProposal={() => {}} onOpenCodexSettings={() => {}} onContinue={() => {}} />);
    expect(html).toContain("确认 Codex 登录有效后再发");
    expect(html).toContain("检查 Codex 连接");
    expect(html).not.toContain(">继续处理<");
});
test("unknown and fatal policy failures retain existing conservative action eligibility", () => {
    for (const reason of ["forbidden", "native_history_unavailable", "request_budget_storage_unavailable", "unrecognized_reason"]) expect(assistantTurnCanContinue(reason)).toBe(false);
    expect(agentAssistantFailureText("unrecognized_reason", "fallback")).toBe("fallback");
    expect(assistantTurnCanContinue("turn_timeout")).toBe(true);
});
