import { ArrowLeft, ArrowUp, ChevronRight, Crosshair, MessageSquare, PanelLeftClose, Undo2, Workflow } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { CanvasDispatchRoute } from "@/lib/canvas/canvas-dispatch-route";
import type { CanvasNodeData } from "@/types/canvas";
import { AgentAvatar } from "@/components/canvas/canvas-agent-avatar";
import { goalTaskStatus, TaskReviews } from "./canvas-assistant-team";
import { CanvasAssistantReply } from "./canvas-assistant-turn";
import { findDispatchTask, type DispatchGoal, type DispatchThread } from "@/lib/canvas/canvas-dispatch";
import type { CanvasAssistantController } from "./use-canvas-assistant";
import { isAssistantProductionTargetSaved, useAssistantProductionStatus } from "./use-assistant-production-status";
import "./canvas-dispatch-panel.css";

type Props = {
    route: CanvasDispatchRoute;
    data: { goals: DispatchGoal[]; loading: boolean; error: boolean; reload: () => void };
    assistant: CanvasAssistantController;
    dockable: boolean;
    readOnly: boolean;
    nodes: CanvasNodeData[];
    onNavigate: (route?: CanvasDispatchRoute) => void;
    onMain: () => void;
    onLocateNodes: (ids: string[]) => void;
};

function DispatchTaskStatus({ canvasId, thread, announce }: { canvasId?: string | null; thread: DispatchThread; announce?: boolean }) {
    const { production } = thread;
    const { data } = useAssistantProductionStatus(canvasId ?? undefined, production?.turnId);
    const target = production && data?.proposals.find(proposal => proposal.proposalId === production.proposalId)?.targets
        .find(item => item.nodeId === production.nodeId && item.kind === production.kind);
    const completed = target && isAssistantProductionTargetSaved(target);
    return <small role={announce ? "status" : undefined}>
        {completed ? "已完成" : goalTaskStatus(thread.latest, thread.awaitingGenerationConfirmation)}
    </small>;
}

export function CanvasDispatchPanel({ route, data, assistant, dockable, readOnly, nodes, onNavigate, onMain, onLocateNodes }: Props) {
    const headingId = useId();
    const heading = useRef<HTMLHeadingElement>(null);
    const active = route.kind === "task" ? findDispatchTask(data.goals, route) : undefined;
    const busy = assistant.streaming || assistant.awaitingReceipt || assistant.sessionBusy || assistant.supplementBusy;
    const [mainError, setMainError] = useState("");
    const mainRequest = useRef(false);
    const routeKey = route.kind === "hub" ? "hub" : JSON.stringify([route.sessionId, route.turnId, route.taskId]);
    const displayedRoute = useRef(routeKey);
    displayedRoute.current = routeKey;
    useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [routeKey]);
    const openMain = async () => {
        if (mainRequest.current) return;
        const sessionId = active?.goal.sessionId;
        if (sessionId && sessionId !== assistant.sessionId) {
            mainRequest.current = true;
            setMainError("");
            try {
                if (!await assistant.viewSession(sessionId)) {
                    setMainError("暂时无法打开这项任务的主对话，请稍后重试。");
                    return;
                }
            } finally {
                mainRequest.current = false;
            }
        }
        if (displayedRoute.current === routeKey) onMain();
    };

    return <aside className="canvas-assistant-sidebar canvas-dispatch" data-assistant-overlay={!dockable || undefined}
        aria-label={route.kind === "task" ? "子 Agent 会话" : "Super Agent 调度总台"} style={{ width: assistant.width }}>
        <div className="canvas-assistant-panel" data-canvas-no-zoom data-canvas-keyboard-scope>
            <header className="canvas-assistant-header">
                {route.kind === "task" ? <button type="button" className="canvas-assistant-header-action" aria-label="返回调度总台"
                    onClick={() => onNavigate({ kind: "hub" })}><ArrowLeft size={16} aria-hidden /></button> : <Workflow size={16} aria-hidden />}
                <h2 id={headingId} ref={heading} tabIndex={-1} className="canvas-assistant-heading">{route.kind === "task" ? active?.thread.latest.title ?? "任务会话" : "调度总台"}</h2>
                <button type="button" className="canvas-assistant-header-action" title="打开主对话" aria-label="打开主对话"
                    disabled={Boolean(active && active.goal.sessionId !== assistant.sessionId && busy)}
                    onClick={() => void openMain()}><MessageSquare size={16} aria-hidden /></button>
                <button type="button" className="canvas-assistant-header-action" title="关闭调度总台" aria-label="关闭调度总台" onClick={() => onNavigate()}>
                    <PanelLeftClose size={17} aria-hidden />
                </button>
            </header>
            {mainError ? <p className="canvas-dispatch-message" role="status">{mainError}</p> : null}
            {data.error ? <div className="canvas-dispatch-message" role="status">
                部分任务记录暂时无法读取。 <button type="button" onClick={data.reload}>重新读取</button>
            </div> : null}
            {active ? <SpecialistConversation key={JSON.stringify([active.goal.sessionId, active.goal.turnId, active.thread.latest.id])}
                {...active} {...{ assistant, busy, readOnly, nodes, onLocateNodes }} /> :
                <div className="canvas-assistant-log canvas-dispatch-log" aria-labelledby={headingId} data-canvas-wheel-scroll>
                    {route.kind === "hub" ? data.goals.map(goal => <section className="canvas-dispatch-goal" key={JSON.stringify([goal.sessionId, goal.turnId])}>
                        <h3>{goal.prompt || "创作目标"}</h3>
                        <ul>
                            {[...goal.threads.entries()].map(([taskId, thread]) => <li key={taskId}>
                                <button type="button" className="canvas-dispatch-task"
                                    onClick={() => onNavigate({ kind: "task", sessionId: goal.sessionId, turnId: goal.turnId, taskId })}>
                                    <AgentAvatar role={thread.latest.role} state={thread.latest.status} live={goal.live} />
                                    <strong>{thread.latest.title}</strong>
                                    <DispatchTaskStatus canvasId={assistant.canvasId} thread={thread} />
                                    <ChevronRight size={14} aria-hidden />
                                </button>
                            </li>)}
                        </ul>
                    </section>) : null}
                    {data.loading && (route.kind === "task" || !data.goals.length) ? <p role="status">正在读取任务记录…</p> : null}
                    {!data.loading && !data.error && route.kind === "hub" && !data.goals.length ? <p role="status">这张画布还没有分派任务。</p> : null}
                    {!data.loading && !data.error && route.kind === "task" ? <p role="status">这项任务已撤销或会话不可用。</p> : null}
                </div>}
        </div>
    </aside>;
}

function SpecialistConversation({ goal, thread, assistant, busy, readOnly, nodes, onLocateNodes }: {
    goal: DispatchGoal; thread: DispatchThread; assistant: CanvasAssistantController; busy: boolean; readOnly: boolean;
    nodes: CanvasNodeData[]; onLocateNodes: (ids: string[]) => void;
}) {
    const [draft, setDraft] = useState("");
    const [notice, setNotice] = useState("");
    const pending = useRef(false);
    const [submitting, setSubmitting] = useState(false);
    const [attempted, setAttempted] = useState(false);
    const task = thread.latest;
    const sourceTurnId = thread.receiptTurnId;
    const disabled = readOnly || busy || goal.live || !sourceTurnId || submitting;
    const connects = () => assistant.sessionId === goal.sessionId ? Promise.resolve(true) : assistant.viewSession(goal.sessionId);
    const undoWrite = async (turnId: string, revision: number) => {
        if (readOnly || busy || goal.live || pending.current) return;
        pending.current = true;
        setNotice("");
        try {
            if (await connects()) await assistant.undoSpecialist(turnId, task.id, revision);
            else setNotice("暂时无法连接这项任务，请稍后重试。");
        } finally {
            pending.current = false;
        }
    };
    const boundNodes = nodes.filter(node => node.id === task.deliveryRef?.nodeId || node.id === task.media?.nodeId ||
        task.artifactRefs?.some(artifact => artifact.kind === "node" && artifact.id === node.id));
    const mediaTarget = task.media?.nodeId;
    const canFollowUp = !task.media || Boolean(mediaTarget && !task.media.final && boundNodes.some(node => node.id === mediaTarget));
    const send = async () => {
        const text = draft.trim();
        if (!text || !canFollowUp || disabled || !sourceTurnId || pending.current) return;
        pending.current = true;
        setSubmitting(true);
        setAttempted(true);
        setNotice("");
        try {
            if (!await connects()) {
                setNotice("暂时无法连接这项任务，请稍后重试。");
                return;
            }
            const result = await assistant.send(text, mediaTarget ? [mediaTarget] : [], [], { agentMode: "super", goalRevision: { sourceTurnId, taskIds: [task.id], scope: "task" } },
                { onlyWhenIdleInSession: goal.sessionId, canvasId: assistant.canvasId ?? undefined });
            if (result === false) setNotice("暂时无法发送，草稿已保留。");
            else setDraft(current => current.trim() === text ? "" : current);
        } catch {
            setNotice("发送未完成，请检查任务记录后再试。");
        } finally {
            pending.current = false;
            setSubmitting(false);
        }
    };

    return <>
        <div className="canvas-assistant-log canvas-dispatch-log" role="log" aria-label={`${task.title}的会话记录`} data-canvas-wheel-scroll>
            <div className="canvas-dispatch-assignee">
                <AgentAvatar role={task.role} state={task.status} live={goal.live} />
                <DispatchTaskStatus canvasId={assistant.canvasId} thread={thread} announce />
            </div>
            {thread.events.map(event => event.kind === "task" ? <article className="canvas-dispatch-event" key={event.id}>
                {event === thread.events[0] && event.task.instruction ? <div>
                    <small>Super Agent · 任务要求</small><p>{event.task.instruction}</p>
                </div> : null}
                {event.task.output ? <div>
                    <small>{event.task.version ? `第 ${event.task.version} 稿` : "任务交付"}</small>
                    {event.task.deliveryRef?.kind === "script" ? <p>分镜稿已整理，可在画布节点上查看。</p> : <CanvasAssistantReply text={event.task.output} />}
                </div> : null}
                {event.task.error ? <p role="status">{event.task.error}</p> : null}
            </article> : <article className="canvas-dispatch-event" key={event.id} data-kind={event.kind}>
                <small>{event.kind === "user" ? "你" : event.kind === "coordinator" ? "Super Agent" : "任务状态"}</small>
                {event.kind === "coordinator" ? <CanvasAssistantReply text={event.text} /> : <p>{event.text}</p>}
            </article>)}
            <TaskReviews task={task} />
            {thread.layoutWrites.map(({ turnId, revision, undone }) => {
                const status = assistant.sessionId === goal.sessionId ? assistant.turnStatus[turnId]?.specialistUndo : undefined;
                const current = status?.taskId === task.id && status.revision === revision ? status : undefined;
                return <div key={`${turnId}:${revision}`}>
                    {undone ? <small>第 {revision} 稿的画布改动已撤销</small> : !readOnly ?
                        <button type="button" className="canvas-dispatch-locate" disabled={busy || goal.live} aria-busy={current?.pending}
                            onClick={() => void undoWrite(turnId, revision)}><Undo2 size={14} aria-hidden />撤销第 {revision} 稿的画布改动</button> : null}
                    {current?.error ? <p role="status">{current.error}</p> : null}
                </div>;
            })}
            {task.media ? <small>生成确认和重试在主对话的生成卡片上处理。</small> : null}
            {notice || (assistant.sessionId === goal.sessionId && attempted && assistant.error) ?
                <p role="status">{assistant.sessionId === goal.sessionId && attempted && assistant.error || notice}</p> : null}
            {boundNodes.length ? <button type="button" className="canvas-dispatch-locate" onClick={() => onLocateNodes(boundNodes.map(node => node.id))}>
                <Crosshair size={14} aria-hidden />在画布上查看交付
            </button> : null}
        </div>
        {!readOnly && canFollowUp ? <form className="canvas-dispatch-composer" data-canvas-wheel-scroll onSubmit={event => { event.preventDefault(); void send(); }}>
            <textarea aria-label="补充这项任务的要求" placeholder={disabled ? "任务处理期间可查看进度" : "补充这项任务的要求"}
                value={draft} maxLength={16_000} onChange={event => setDraft(event.target.value)}
                onKeyDown={event => {
                    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    void send();
                }} rows={2} />
            <button type="submit" aria-label="发送给专员" title="发送给专员" disabled={disabled || !draft.trim()}><ArrowUp size={17} aria-hidden /></button>
        </form> : null}
    </>;
}
