import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CanvasAssistantTurnView, CanvasAssistantUserMessage } from "@/pages/canvas/canvas-assistant-turn";
import { CanvasAssistantComposer } from "@/pages/canvas/canvas-assistant-composer";
import type { AssistantTurn } from "@/services/api/agent-assistant";

const interrupted: AssistantTurn = {
    turnId: "paused", userText: "只创建草案", selectedNodeIds: [],
    reply: "两个草案已创建。", toolCalls: [], proposals: [],
    change: { revisionBefore: 1, revisionAfter: 2, createdNodeIds: ["a", "b"], updatedNodeIds: [], createdEdgeIds: [] },
    error: "raw provider error", errorReason: "turn_timeout", cancelled: false, createdAt: "2026-10-08",
};
function render(turn = interrupted, options: { undone?: boolean; continue?: boolean } = {}) {
    return renderToStaticMarkup(<CanvasAssistantTurnView turn={turn} status={{ undone: options.undone }} handledProposals={new Set()}
        onLocate={() => {}} onUndo={() => {}} onRunProposal={() => {}} onDismissProposal={() => {}}
        onContinue={options.continue === false ? undefined : () => {}} />);
}

describe("自动继续消息只按已确认身份简短展示", () => {
    const internal = "【自动继续】这次生成已结束。不要改动或发送我的未发送草稿。";
    test("运行中与恢复后的回合显示自动标记，保留原始提示词数据", () => {
        const turn: AssistantTurn = { ...interrupted, continuationId: "trusted-receipt", userText: internal };
        const pending = renderToStaticMarkup(<CanvasAssistantUserMessage text={internal} selectedCount={2} continuationId={turn.continuationId} />);
        const recovered = render(JSON.parse(JSON.stringify(turn)));
        for (const html of [pending, recovered]) {
            expect(html).toContain("自动继续");
            expect(html).toContain("生成已结束，继续检查结果和制作。");
            expect(html).not.toContain("未发送草稿");
        }
        expect(turn.userText).toBe(internal);
    });
    test("普通用户发送同样文字仍原样显示，补充消息也不被折叠", () => {
        expect(render({ ...interrupted, userText: internal })).toContain(internal);
        const supplement = render({ ...interrupted, continuationId: "trusted-receipt", userText: internal, supplements: [internal] });
        expect(supplement).toContain(internal);
        expect(supplement).toContain("生成已结束，继续检查结果和制作。");
    });
});

describe("处理未完成仍保留可检查的结果", () => {
    test("超时保留回复、实际改动与撤销，并提供中性状态和继续入口", () => {
        const html = render();
        expect(html).toContain("两个草案已创建");
        expect(html).toContain("新建 2 个节点");
        expect(html).toContain("撤销这一轮");
        expect(html).toContain("尚未完成");
        expect(html).toContain("继续处理");
        expect(html).toContain('class="canvas-assistant-incomplete"');
        expect(html).not.toContain("canvas-assistant-failed");
        expect(html).not.toContain("raw provider error");
    });
    test("已经撤销、旧回合或只读时不展示继续按钮", () => {
        for (const html of [render(interrupted, { undone: true }), render(interrupted, { continue: false })]) {
            expect((html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) || []).some(button => button.includes("继续处理"))).toBe(false);
        }
        expect(render(interrupted, { undone: true })).toContain("画布改动已撤销");
    });
    test("不可继续的配置错误仍明确失败，不冒充已恢复", () => {
        const html = render({ ...interrupted, errorReason: "forbidden" });
        expect(html).toContain("canvas-assistant-failed");
        expect(html).not.toContain("继续处理");
        expect(html).not.toContain("尚未完成");
    });
    test("运行中保留输入和停止，并有明确补充入口，不新增素材附件", () => {
        const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><CanvasAssistantComposer value="只改结尾" onChange={() => {}} onSend={() => {}} onStop={() => {}}
            streaming disabled={false} canSupplement supplementBusy={false} references={[]} selectedCount={3} selectionAttached onDetachSelection={() => {}} /></QueryClientProvider>);
        expect(html).toMatch(/补\s*充/);
        expect(html).toContain("停止");
        const input = html.match(/<textarea\b[^>]*>/)?.[0] || html.match(/<div\b[^>]*contentEditable="true"[^>]*>/)?.[0];
        expect(input).toBeDefined();
        expect(input).not.toContain('disabled=""');
        expect(html).not.toContain("已选 3 个节点");
    });
    test("历史中保留已收到的补充要求，不改写原用户消息", () => {
        const html = render({ ...interrupted, supplements: ["结尾改成蛋糕"] });
        expect(html).toContain("只创建草案");
        expect(html).toContain("结尾改成蛋糕");
    });
});

test("a successful scoped text edit shows the result without a full change report", () => {
    const html = renderToStaticMarkup(<CanvasAssistantTurnView separateDispatch
        turn={{ ...interrupted, agentMode: "super", nodeHandoff: "text", selectedNodeIds: ["a"], error: null,
            reply: "雾灯亮着。", change: { revisionBefore: 1, revisionAfter: 2, createdNodeIds: [], updatedNodeIds: ["a"], createdEdgeIds: [] } }}
        handledProposals={new Set()} onLocate={() => {}} onUndo={() => {}} onRunProposal={() => {}} onDismissProposal={() => {}} />);
    expect(html).toContain("雾灯亮着。");
    expect(html).toContain("在画布上查看");
    expect(html).toContain("修改详情");
    expect(html).not.toContain("修改 1 个节点");
});

test("a canvas node reference in the chat uses its visible name", () => {
    const html = renderToStaticMarkup(<CanvasAssistantUserMessage text="阅读 @[node:reference-id] 的前情。"
        selectedCount={1} nodeTitle="原文字卡" nodes={[{ id: "reference-id", title: "雾灯前情" }]} />);
    expect(html).toContain("雾灯前情");
    expect(html).toContain("原文字卡");
    expect(html).not.toContain("@[node:reference-id]");
});

describe("停下的回合按实际结果给出下一步", () => {
    const stopped: AssistantTurn = { ...interrupted, turnId: "stopped", error: null, errorReason: null, cancelled: true };
    const continueButtons = (html: string) => (html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) || []).filter(button => button.includes("继续处理"));
    test("停下前已经改动画布：保留改动和撤销，并提供继续入口", () => {
        const html = render(stopped);
        expect(html).toContain("这一条已经停下了");
        expect(html).toContain("新建 2 个节点");
        expect(html).toContain("撤销这一轮");
        expect(continueButtons(html)).toHaveLength(1);
        expect(html).toContain("在输入框里确认或补充要求后发送。");
    });
    test("停下时还没有任何改动：只说明已停下，不提供继续，也不显示为完成", () => {
        const html = render({ ...stopped, reply: "", change: null });
        expect(html).toContain("这一条已经停下了。");
        expect(continueButtons(html)).toHaveLength(0);
        expect(html).not.toContain("canvas-assistant-change");
        expect(html).not.toContain("已完成");
    });
    test("已撤销、旧回合或只读时，停下的回合不提供继续", () => {
        expect(continueButtons(render(stopped, { undone: true }))).toHaveLength(0);
        expect(continueButtons(render(stopped, { continue: false }))).toHaveLength(0);
    });
});

const proposalTurn: AssistantTurn = {
    ...interrupted, turnId: "with-proposal", error: null, errorReason: null,
    proposals: [{ proposalId: "gp-1", kind: "image", nodeIds: ["a"], model: "图片模型", modelKey: "channel::image" }],
};
function buttons(html: string) {
    return (html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) || []).map(button => button.replace(/<[^>]+>/g, "").replace(/\s+/g, ""));
}

describe("撤销后的生成建议不再可用", () => {
    test("未撤销时仍提供生成与先不用", () => {
        const labels = buttons(render(proposalTurn));
        expect(labels).toContain("生成");
        expect(labels).toContain("先不用");
    });
    test("撤销后未开始的建议只说明不会生成，没有按钮", () => {
        const html = render(proposalTurn, { undone: true });
        expect(html).toContain("这一轮已撤销，不会生成。");
        expect(buttons(html)).not.toContain("生成");
        expect(buttons(html)).not.toContain("先不用");
    });
    test("撤销前已经开始的生成仍显示已开始生成", () => {
        const html = renderToStaticMarkup(<CanvasAssistantTurnView turn={proposalTurn} status={{ undone: true }} handledProposals={new Set(["gp-1"])}
            onLocate={() => {}} onUndo={() => {}} onRunProposal={() => {}} onDismissProposal={() => {}} />);
        expect(html).toContain("已开始生成");
        expect(html).not.toContain("这一轮已撤销，不会生成。");
    });
});

describe("技能标签只显示名称", () => {
    const hash = "352590bd".repeat(8);
    test("有名称时显示名称和版本", () => {
        const html = render({ ...interrupted, skills: [{ skillId: "s1", versionId: "cc4bb169", contentHash: hash, skillName: "短剧资产分批流程", version: "1" }] });
        expect(html).toContain("技能：短剧资产分批流程 · 1");
    });
    test("名称不可识别时说明已移除，不显示标识", () => {
        const html = render({ ...interrupted, skills: [{ skillId: "352590bd", versionId: "cc4bb169", contentHash: hash }],
            supplementInputs: [{ message: "补充", skills: [{ skillId: "352590bd", versionId: "cc4bb169", contentHash: hash }] }] });
        expect(html).toContain("技能：已移除的技能");
        expect(html).not.toContain("352590bd");
        expect(html).not.toContain("cc4bb169");
    });
});

test("a Super Agent clarification keeps the user's next decision visible without a dispatch section", () => {
    const clarified = { ...interrupted, change: null, error: null, errorReason: null, reply: "片长是多少？" };
    const html = render({ ...clarified, agentMode: "super" });
    expect(html).toContain("片长是多少？");
    expect(html).not.toContain("查看分工记录");
});

describe("Super Agent 主对话从回执交付最终结果", () => {
    const approved = { id: "copy", role: "writer" as const, title: "夜景文案", instruction: "内部派工说明", dependsOn: [],
        status: "completed" as const, version: 1, output: "雾灯亮起，海面替归船守着夜。",
        reviewHistory: [{ approved: true, version: 1, feedback: "逐条检查了稿件" }] };
    const mainTurn: AssistantTurn = { ...interrupted, agentMode: "super", change: null, error: null, errorReason: null,
        userText: "写一句港口夜景文案", reply: "逐项复核如下。调度完成，reviseTaskIds 无需调用。",
        goalTeam: { goal: "写港口夜景文案", status: "completed", tasks: [approved] } };
    function renderMain(turn: AssistantTurn, sourceGoalTeam?: AssistantTurn["goalTeam"]) {
        return renderToStaticMarkup(<CanvasAssistantTurnView turn={turn} separateDispatch sourceGoalTeam={sourceGoalTeam} handledProposals={new Set()}
            onLocate={() => {}} onUndo={() => {}} onRunProposal={() => {}} onDismissProposal={() => {}} />);
    }

    test("原样交付已验收成稿，派工说明和模型自述不进入主对话", () => {
        const html = renderMain(mainTurn);
        expect(html).toContain("<p>雾灯亮起，海面替归船守着夜。</p>");
        for (const text of ["逐项复核", "逐条检查", "reviseTaskIds", "内部派工说明"]) expect(html).not.toContain(text);
    });

    test("中间稿和未通过的草稿不会当成最终交付", () => {
        const final = { ...approved, id: "last", output: "最终版文案", dependsOn: [approved.id] };
        const rejected = { ...approved, id: "rejected", output: "未验收草稿", version: 2 };
        const html = renderMain({ ...mainTurn, goalTeam: { ...mainTurn.goalTeam!, tasks: [approved, final, rejected] } });
        expect(html).toContain("最终版文案");
        expect(html).not.toContain(approved.output);
        expect(html).not.toContain(rejected.output);
    });

    test("只展示新稿次和关联的画布结果", () => {
        const next = { ...approved, id: "bound", version: 2, output: "画布稿", reviewHistory: [{ version: 2, approved: true, feedback: "" }],
            deliveryRef: { kind: "text" as const, revision: 2, nodeId: "ready" } };
        const html = renderMain({ ...mainTurn, goalTeam: { ...mainTurn.goalTeam!, sourceTurnId: "previous", tasks: [approved, next] } }, mainTurn.goalTeam);
        expect(html).toContain("在画布上查看交付");
        expect(html).not.toContain(approved.output);
        expect(html).not.toContain(next.output);
    });

    test("主对话保留明确要用户回答的问题", () => {
        const html = renderMain({ ...mainTurn, reply: "内部调查过程。<user_action>片长按 10 秒还是 15 秒？</user_action>" });
        expect(html).toContain("片长按 10 秒还是 15 秒？");
        expect(html).not.toContain("内部调查过程");
    });
});
