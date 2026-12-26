import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { canvasAgentTaskKey, type CanvasAgentWork } from "@/components/canvas/canvas-agent-motion";
import { applyProgress, type AssistantActivity } from "@/pages/canvas/canvas-assistant-activity";
import { canvasAssistantGenerationRows, canvasGenerationStage } from "@/pages/canvas/canvas-assistant-node-generation-state";
import { ThinkingStatusTicker } from "@/pages/canvas/canvas-assistant-progress";
import { CanvasCrewContext } from "@/pages/canvas/canvas-crew-context";
import { crewRows, projectJobs, teamJobs } from "@/pages/canvas/canvas-crew-jobs";
import { crewProgress, nativeCrewJobs, orderCrewJob } from "@/pages/canvas/canvas-crew-media";
import { projectCanvasCrew, type CrewRun, type CrewSnapshot } from "@/pages/canvas/canvas-crew-state";
import { nativeTurnNodes, nativeTurnStage } from "@/pages/chat/chat-native-drafts";
import type { AssistantGoalProject, AssistantTurn } from "@/services/api/agent-assistant";
import type { GoalTeam } from "@/services/api/assistant-goal-team";
import type { CanvasNativeCreationRun, CanvasNodeData } from "@/types/canvas";

const turn = {
    agentMode: "super", turnId: "live", userText: "图片配音生成视频", reply: "做好了", selectedNodeIds: [],
    cancelled: false, toolCalls: [], createdAt: "2026-12-18", error: null,
    change: { revisionBefore: 1, revisionAfter: 4, createdEdgeIds: [], createdNodeIds: ["frame", "film", "text"], updatedNodeIds: [] },
    nativeMedia: { image: { model: "local-codex::image_gen" }, video: { model: "local-lovart::@default" } },
} as AssistantTurn;

function node(id: string, type: CanvasNodeData["type"], run?: Partial<CanvasNativeCreationRun>): CanvasNodeData {
    return { id, type, title: id, position: { x: 5, y: 50 }, width: 200, height: 120,
        metadata: { prompt: "云海邮差", nativeCreation: run && {
            id: "job", kind: "image", assistantTurnId: turn.turnId, model: "image_gen",
            provider: "codex", state: "running", startedAt: 200, sourceMedia: "", ...run,
        } } };
}

function scene(nodes: CanvasNodeData[], live?: Partial<CrewRun>, history = live ? [] : [turn]) {
    const assistant: CrewRun = { sessionId: "s", canvasId: "canvas", streaming: !!live, activeTurnId: "live",
        pendingAgentMode: "super", awaitingReceipt: false, pendingSelectedNodeIds: [], pendingAttachments: [], ...live };
    const drafts = new Map(history.map(t => [t.turnId, nativeTurnNodes("canvas", t, nodes)]));
    return { assistant, nodes: new Map(nodes.map(n => [n.id, n])), turns: history,
        projects: [], presence: [], drafts, editable: true, orders: [] };
}

function ticker(state: CrewSnapshot, open = false) {
    return renderToStaticMarkup(<CanvasCrewContext.Provider value={{ state, drafts: new Map(), cards: [] }}>
        <ThinkingStatusTicker turn={state.live ? undefined : turn} open={open} onOpenChange={() => {}} segments={[]} />
    </CanvasCrewContext.Provider>);
}

test("only a real local tool receipt attaches a cat, and older events cannot undo a newer write", () => {
    const activity: AssistantActivity = { startedAt: 5, steps: [] };
    const live = scene([node("text", "text"), node("frame", "image")], { activity });
    const current = () => projectCanvasCrew(live);
    expect(current().live?.jobs).toEqual([]);
    applyProgress(live.assistant, { updatedAt: 25, steps: [], canvas: { canvasId: "other", revision: 2, nodeIds: ["text"] } });
    expect(current().badges.size).toBe(0);
    applyProgress(live.assistant, { updatedAt: 26, steps: [], canvas: { canvasId: "canvas", revision: 4, nodeIds: ["text", "frame"] } });
    applyProgress(live.assistant, { updatedAt: 27, steps: [], canvas: { canvasId: "canvas", revision: 3, nodeIds: ["text"] } });
    const result = current();
    expect(result.live?.jobs.map(job => [job.role, job.label])).toEqual([["writer", "已写入「text」"], ["visual", "已写入「frame」"]]);
    expect(ticker(result)).not.toContain("已回填");
    expect(current().badges.size).toBe(0);
    live.assistant.pendingAgentMode = undefined;
    expect(current().live).toBeUndefined();
});

test("a selected reference uses the crown temporarily, then independent workers follow real team assignments", () => {
    const input = scene([node("ref", "image"), node("music", "audio")], { pendingSelectedNodeIds: ["ref"] });
    expect(projectCanvasCrew(input).badges.get("ref")?.role).toBe("super");
    const team = { status: "running", tasks: [
        { id: "a", role: "visual", status: "running", title: "画面" },
        { id: "b", role: "sound", status: "reviewing", title: "音乐", media: { nodeId: "music" } },
        { id: "c", role: "director", status: "pending", title: "剪辑" },
    ], nodeBindings: [{ taskId: "a", nodeId: "ref", version: 1 }] } as GoalTeam;
    input.assistant.goalTeam = team;
    const live = projectCanvasCrew(input);
    expect([...live.badges.values()].map(i => i.role)).toEqual(["visual", "sound"]);
    expect(ticker(live)).toContain("待开始 · 剪辑");
    expect(ticker(live)).toContain("核对 · 音乐");
    input.assistant.awaitingReceipt = true;
    const recovering = projectCanvasCrew(input);
    expect(recovering.badges.get("ref")?.state).toBe("waiting");
    expect(ticker(recovering)).toContain("正在重新读取任务状态");
    team.status = "cancelled";
    expect(projectCanvasCrew(input).badges.size).toBe(0);
    expect(teamJobs(team, false).every(job => job.state === "stopped")).toBe(true);
});

test("crew progress keeps the assigned specialist, even when multiple roles run in parallel", () => {
    const roles = ["director", "editor", "layout", "generalist"];
    const team = { status: "running", tasks: roles.map(role =>
        ({ id: role, title: role, role, status: "running" })) } as GoalTeam;
    expect(crewRows(teamJobs(team, true)).map(job => job.role)).toEqual(roles);
    const project = { status: "running", tasks: [
        { id: "a", kind: "script", status: "running" }, { id: "b", kind: "video", status: "running" },
    ] } as AssistantGoalProject;
    expect(projectJobs(project, new Map()).map(job => job.role)).toEqual(["director", "editor"]);
});

test("a reply is not a completed generation, and a video is never simulated from an image", () => {
    const frame = node("frame", "image", {});
    const film = node("film", "video");
    const state = () => projectCanvasCrew(scene([frame, film]));
    expect(state().badges.get("film")?.state).toBe("confirm");
    expect(state().badges.get("frame")?.state).toBe("waiting");
    expect(ticker(state())).not.toContain("本轮处理结束");
    expect(ticker(state())).toContain("等待渠道返回");
    const drafts = () => nativeTurnNodes("canvas", turn, [frame]);
    const run = frame.metadata!.nativeCreation!;
    run.state = "completed";
    frame.metadata!.status = "success";
    frame.metadata!.storageKey = "resource:frame";
    frame.metadata!.externalCreation = { provider: "codex", runId: "old" };
    expect(nativeTurnStage(drafts(), true)).toBeUndefined();
    expect(nativeCrewJobs(drafts(), true)).toHaveLength(0);
    frame.metadata!.externalCreation.runId = run.id;
    run.completedAt = 2700;
    const receipt = nativeTurnStage(drafts(), true);
    expect(receipt?.label).toBe("已回填画布");
    const jobs = nativeCrewJobs(drafts(), true);
    expect(crewProgress(jobs, receipt)).toEqual(receipt);
    expect(state().badges.has("frame")).toBe(false);
    expect(ticker(state())).toContain("等待确认");
    const settled = projectCanvasCrew(scene([frame]));
    expect(ticker(settled)).not.toContain("美术猫");
    expect(ticker(settled, true)).toContain("美术猫");
});

test("manual retries, other turns, removed nodes and undo cannot reactivate this turn", () => {
    for (const assistantTurnId of [null, "other"]) {
        const frame = node("frame", "image", { assistantTurnId });
        const state = projectCanvasCrew(scene([frame]));
        expect(state.badges.size).toBe(0);
        expect(state.turns.get(turn.turnId)?.follow).toHaveLength(0);
    }
    const frame = node("frame", "image", {});
    for (const skipped of [{ undone: true }, { cancelled: true }, { error: "失败" }]) {
        const input = scene([frame], undefined, [{ ...turn, ...skipped }]);
        expect(projectCanvasCrew(input).turns.size).toBe(0);
    }
    expect(projectCanvasCrew(scene([])).badges.size).toBe(0);
    const old = projectCanvasCrew(scene([node("frame", "image", { assistantTurnId: undefined })]));
    expect(old.badges.get("frame")?.role).toBe("visual");
});

test("explicit confirmation, failure, recoverable and unknown outcomes are distinct", () => {
    for (const [patch, state, text] of [
        [{ state: "awaiting_confirmation" }, "confirm", "等待确认费用"],
        [{ state: "failed" }, "issue", "失败"],
        [{ state: "interrupted", canRetrieve: true }, "issue", "结果待取回"],
        [{ needsConfirmation: true }, "issue", "需核对任务状态"],
    ] as const) {
        const snapshot = projectCanvasCrew(scene([node("frame", "image", patch)]));
        const jobs = snapshot.turns.get(turn.turnId)!.follow;
        expect(jobs[0].state).toBe(state);
        expect(ticker(snapshot)).toContain(text);
        expect(snapshot.badges.size).toBe(state === "confirm" ? 1 : 0);
        expect(crewProgress(jobs)?.state).toBe(state === "confirm" ? "waiting" : "attention");
    }
});

test("goal events must match canvas, session and task version and a completed signal cannot mask a failed task", () => {
    const project = { id: "goal", sessionId: "s", canvasId: "canvas", sourceTurnId: turn.turnId, status: "running",
        tasks: [{ id: "draw", title: "云海", kind: "image", status: "running", revision: 3, targetNodeId: "frame" }] } as AssistantGoalProject;
    const key = canvasAgentTaskKey("goal", "draw");
    const event = { key, revision: 2, targetNodeId: "other", phase: "done" } as CanvasAgentWork;
    const input = { ...scene([node("frame", "image")]), drafts: new Map(), projects: [project], presence: [event] };
    expect(projectCanvasCrew(input).badges.get("frame")?.state).toBe("working");
    project.sessionId = "other";
    expect(projectCanvasCrew(input).badges.size).toBe(0);
    project.sessionId = "s";
    project.canvasId = "other";
    expect(projectCanvasCrew(input).badges.size).toBe(0);
    project.canvasId = "canvas";
    project.paused = true;
    expect(projectCanvasCrew(input).badges.size).toBe(0);
    event.revision = 3;
    project.tasks[0].status = "failed";
    expect(projectJobs(project, new Map([[key, event]]))[0].state).toBe("issue");
});

test("multi-node production uses each bound target, no invented chip or quantity", () => {
    const nodes = ["a", "b"].map(id => node(id, "image"));
    const proposal = { proposalId: "batch", kind: "image", nodeIds: ["a","b"], status: "submitted", production: {
        targets: nodes.map(n => ({ kind: "image", nodeId: n.id })),
    } };
    const history = [{ ...turn, proposals: [proposal] }] as AssistantTurn[];
    const rows = canvasAssistantGenerationRows(history, nodes, new Set(), "canvas");
    expect(rows.map(item => item.chip)).toEqual([false, false]);
    expect(rows.map(row => canvasGenerationStage(row, false))).toEqual(["checking", "checking"]);
    const completed = orderCrewJob({ ...rows[0], stage: "completed" });
    const working = orderCrewJob({ ...rows[1], stage: "generating" });
    expect(crewRows([completed, working])[0].label).toContain("完成 1/2");
    expect(orderCrewJob({ ...rows[1], stage: "checking", unavailable: true }).state).toBe("issue");
    expect(crewProgress([completed, working])?.state).toBe("working");
});

test("partial public prompt and creative note are visible as they arrive, without a fake canvas write or a private payload", () => {
    const now = Date.now();
    const live = scene([], { activity: { startedAt: now, steps: [] } });
    const step = { phase: "model" as const, stage: "output" as const, elapsedMs: 1 };
    const preview = { kind: "image" as const, index: 0, text: "清晨湖面的薄雾，" };
    const updates = ["为突出主体，我会用金色的逆光。"];
    const view = () => {
        const state = projectCanvasCrew(live);
        return renderToStaticMarkup(<CanvasCrewContext.Provider value={{ state, drafts: new Map(), cards: [] }}>
            <ThinkingStatusTicker activity={live.assistant.activity} open={false} onOpenChange={() => {}} segments={[]}/>
        </CanvasCrewContext.Provider>);
    };
    applyProgress(live.assistant, { updatedAt: now, steps: [step], updates, draftPrompt: preview });
    expect(view()).toContain(updates[0]);
    expect(view()).toContain("美术猫");
    expect(view()).toContain("清晨湖面的薄雾，");
    expect(view()).not.toContain("模型正在输出");
    expect(projectCanvasCrew(live).badges.size).toBe(0);
    const full = preview.text + "远处浮现一座灯塔。";
    applyProgress(live.assistant, { updatedAt: now + 1, steps: [step], updates, draftPrompt: { ...preview, text: full } });
    applyProgress(live.assistant, { updatedAt: now - 1, steps: [step], draftPrompt: preview });
    expect(view()).toContain(full);
    applyProgress(live.assistant, { updatedAt: now + 2, steps: [{ phase: "tool", toolName: "canvas_nodes_create", elapsedMs: 2 }], updates });
    expect(view()).not.toContain(full);
    expect(view()).toContain(updates[0]);
});

test("a completed assigned native job shows the actual executed prompt and settings on expansion", () => {
    const frame = node("frame", "image", { state: "completed", ratio: "16:9", resolution: "2K", request: { prompt: "已提交的原始提示词" } });
    Object.assign(frame.metadata!, { status: "success", storageKey: "resource:art", externalCreation: { provider: "codex", runId: "job" } });
    const input = scene([frame]);
    const state = projectCanvasCrew(input);
    const markup = renderToStaticMarkup(<CanvasCrewContext.Provider value={{ state, drafts: input.drafts, cards: [] }}>
        <ThinkingStatusTicker turn={turn} open onOpenChange={() => {}} segments={[]}/>
    </CanvasCrewContext.Provider>);
    expect(markup).toContain("已提交的原始提示词");
    expect(markup).toContain("16:9");
    expect(markup).toContain("2K");
});

test("review status identifies the actual deliverable, never suggests approval before media is ready or after the next turn", () => {
    const activity: { activity: AssistantActivity } = { activity: { startedAt: Date.now(), steps: [] } };
    applyProgress(activity, { updatedAt: Date.now(), steps: [{ phase: "model", stage: "started", elapsedMs: 10 }], reviewPhase: "concept" });
    expect(renderToStaticMarkup(<ThinkingStatusTicker activity={activity.activity} open={false}
        onOpenChange={() => {}} segments={[]} />)).toContain("正在构思创意方向");
    const current = (phase: NonNullable<AssistantTurn["creativeReview"]>["phase"], latest = true,
        mediaStage?: ReturnType<typeof nativeTurnStage>, extra: Partial<AssistantTurn> = {}) =>
        renderToStaticMarkup(<ThinkingStatusTicker turn={{ ...turn, creativeReview: { phase },
            metrics: { totalMs: 120, firstTokenMs: 1 }, ...extra }} open={false} onOpenChange={() => {}}
            latest={latest} mediaStage={mediaStage} segments={[]} />);
    expect(current("concept")).toContain("等你确认创意方向");
    expect(current("storyboard")).toContain("等你确认分镜");
    expect(current("storyboard", false)).not.toContain("等你确认");
    expect(current("prompts")).toContain("等你确认提示词");
    expect(current("prompts", true, undefined, { cancelled: true })).toContain("已停止");
    expect(current("images", true, { label: "生成中", state: "working" })).not.toContain("等你确认");
    expect(current("images", true, { label: "已回填画布", state: "done" })).toContain("图片已回填，等你确认");
    expect(current("video", true, { label: "已回填画布", state: "done" })).toContain("已回填画布");
});
