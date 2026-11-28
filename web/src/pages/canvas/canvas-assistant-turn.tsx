import { App, Button } from "antd";
import copy from "copy-to-clipboard";
import { Crosshair, Undo2 } from "lucide-react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { ASSISTANT_PROPOSAL_INVALIDATED_TEXT, ASSISTANT_PROPOSAL_UNDONE_TEXT, agentAssistantFailureText, type AgentToolCall, type AssistantGenerationProposal, type AssistantScriptProposal, type AssistantTurn } from "@/services/api/agent-assistant";
import { ASSISTANT_UNDONE_INCOMPLETE_TEXT, assistantChangeSummary, assistantSkillLabel, assistantChangedNodeIds, assistantOrderTargetLines, assistantProductionProposalParts, assistantProposalText, assistantProposalProgress, assistantScriptProposalLines, assistantScriptResultStatusText, assistantTurnCanContinue, assistantUnresolvedFailures, assistantUndoFailureText, assistantVisibleReply } from "./canvas-assistant-copy";
import type { CanvasNodeData } from "@/types/canvas";
import { dismissedProposalKey, type AssistantTurnStatus } from "./use-canvas-assistant";
import { modelOptionName, resolveModelChannel, useEffectiveConfig } from "@/stores/use-config-store";
import { videoPricingDisplayLines } from "@/lib/video-pricing";
import { CanvasAssistantAttachments } from "./canvas-assistant-attachments";
import { assistantPublicDecision, canvasAssistantGoalResult } from "./canvas-assistant-goal-result";
import type { GoalTask, GoalTeam } from "@/services/api/assistant-goal-team";
import { GoalDispatchDetails } from "./canvas-assistant-team";
import { CanvasAssistantOutputs } from "./canvas-assistant-outputs";
import { CanvasAssistantMediaFacts } from "./canvas-assistant-media-facts";
import { CanvasAssistantProductionProgress } from "./canvas-assistant-production-retry";
import type { RetryAssistantProductionTarget } from "./use-canvas-assistant-proposal";
import { AssistantReasoning } from "@/components/ai/message-reasoning";
import { usePluginSlot } from "@/lib/plugins/slot-registry";
import { formatAssistantDiagnostics } from "@/services/diagnostics/assistant-diagnostics";
import { extractCanvasAssistantMark } from "./canvas-assistant-mark";

type Props = {
    canvasId?: string;
    sessionId?: string | null;
    turn: AssistantTurn;
    separateDispatch?: boolean;
    sourceGoalTeam?: GoalTeam;
    status?: AssistantTurnStatus;
    handledProposals: Set<string>;
    proposalFeedback?: Record<string, string>;
    /** Proposals whose 生成 click is still being checked or submitted. */
    runningProposalIds?: ReadonlySet<string>;
    generationDisabled?: boolean;
    onLocate: (nodeIds: string[]) => void;
    onUndo: (turnId: string) => void;
    undoDisabled?: boolean;
    onUndoSpecialist?: (turnId: string, taskId: string, revision: number) => void;
    onRunProposal: (proposal: AssistantGenerationProposal, turnId: string) => void;
    onRetryProductionTarget?: RetryAssistantProductionTarget;
    onRunScriptProposal?: (proposal: AssistantScriptProposal, turnId: string, alwaysAllowSession: boolean) => void;
    runningScriptProposalIds?: ReadonlySet<string>;
    scriptProposalFeedback?: Record<string, string>;
    onDismissProposal: (proposalId: string) => void;
    onContinue?: () => void;
    nodes?: CanvasNodeData[];
    onReviseTask?: (task: GoalTask) => void;
    onCheckResults?: (nodeIds: string[]) => void;
    /** 思考区域是否展开；展开状态由调用方按回合持有，这里只负责显示。 */
    reasoningOpen?: boolean;
    onReasoningOpenChange?: (open: boolean) => void;
};

const replyMarkdownComponents: Components = {
    table: ({ children }) => <div className="canvas-assistant-table-scroll" role="region" aria-label="回复表格" tabIndex={0}>
        <table>{children}</table>
    </div>,
};

/** 助手回复用 Markdown 渲染，只走 react-markdown 的安全默认值，不放开原始 HTML。 */
export function CanvasAssistantReply({ text, agentLabel }: { text: string; agentLabel?: string }) {
    const visible = assistantVisibleReply(text);
    if (!visible) return null;
    return (
        <div className="canvas-assistant-reply">
            {agentLabel ? <div className="canvas-assistant-speaker">{agentLabel}</div> : null}
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={replyMarkdownComponents}>{visible}</ReactMarkdown>
        </div>
    );
}

export function CanvasAssistantUserMessage({ text, selectedCount, continuationId, nodeTitle, nodes }: {
    text: string; selectedCount: number; continuationId?: string | null; nodeTitle?: string; nodes?: ReadonlyArray<Pick<CanvasNodeData, "id" | "title">>;
}) {
    if (!text && !selectedCount) return null;
    const automatic = Boolean(continuationId);
    const message = extractCanvasAssistantMark(text);
    const displayText = nodes ? message.text.replace(/@\[node:([^\]\n]+)\]/g, (_, id: string) =>
        `@${nodes.find(node => node.id === id)?.title || "画布节点"}`) : message.text;
    return (
        <div className="canvas-assistant-user">
            {automatic ? <span className="canvas-assistant-chip">自动继续</span> : null}
            <span style={{ whiteSpace: "pre-wrap" }}>{automatic ? "生成已结束，继续检查结果和制作。" : displayText}</span>
            {!automatic && message.hasMark ? <span className="canvas-assistant-meta">已附画布标记</span> : null}
            {selectedCount > 0 ? <span className="canvas-assistant-meta">{nodeTitle || (automatic ? `关联了本次生成的 ${selectedCount} 个节点` : `关联了 ${selectedCount} 个画布节点`)}</span> : null}
        </div>
    );
}

export function CanvasAssistantTurnView({ turn, separateDispatch, sourceGoalTeam, canvasId, sessionId, status, handledProposals, proposalFeedback, runningProposalIds, generationDisabled, onLocate, onUndo, undoDisabled, onUndoSpecialist, onRunProposal, onRetryProductionTarget, onRunScriptProposal, runningScriptProposalIds, scriptProposalFeedback, onDismissProposal, onContinue, nodes, onReviseTask, onCheckResults, reasoningOpen, onReasoningOpenChange }: Props) {
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const toolCardEntries = usePluginSlot("assistant.toolCard");
    const summary = assistantChangeSummary(turn.change);
    const changedNodeIds = assistantChangedNodeIds(turn.change);
    const changedCanvasCount = new Set(turn.change?.canvasChanges?.map(item => item.canvasId) || []).size;
    const resultView = separateDispatch && (turn.agentMode === "super" || Boolean(turn.goalTeam));
    const automaticFollowup = resultView && Boolean(turn.continuationId);
    const textTargetId = resultView && (turn.nodeHandoff === "text" || turn.nodeHandoff === "markdown") ? turn.selectedNodeIds?.[0] : undefined;
    const textTargetTitle = textTargetId ? nodes?.find(node => node.id === textTargetId)?.title : undefined;
    const goalResult = resultView ? canvasAssistantGoalResult(turn.goalTeam, sourceGoalTeam, textTargetId) : undefined;
    const decision = resultView && turn.reply ? assistantPublicDecision(turn.reply) : "";
    const reply = decision || (!goalResult && !automaticFollowup ? turn.reply : "");
    const taskFollowup = resultView && Boolean(turn.goalRevision && !turn.goalRevision.editedNode);
    const failedActions = resultView ? [] : assistantUnresolvedFailures(turn.toolCalls);
    const undone = Boolean(status?.undone);
    const deliveryNodes = !undone ? goalResult?.nodeIds.filter(id => !changedNodeIds.includes(id) &&
        (!nodes || nodes.some(node => node.id === id))) ?? [] : [];
    const canContinue = Boolean(turn.error && assistantTurnCanContinue(turn.errorReason));
    // 停下前已经改了画布：保留改动，可在输入框确认后接着做；不自动重发。
    const stoppedWithChanges = Boolean(turn.cancelled && !turn.error && summary && !undone);
    const compactTextResult = Boolean(textTargetId && changedNodeIds.includes(textTargetId) && !turn.error && !turn.cancelled && !undone);
    const copyDiagnostics = async () => {
        try {
            const text = formatAssistantDiagnostics(turn, { canvasId, assistantSessionId: sessionId || undefined });
            if (await copy(text)) message.success("排查信息已复制"); else message.error("复制失败，请导出诊断包");
        } catch { message.error("复制失败，请导出诊断包"); }
    };

    return (
        <div className="canvas-assistant-turn" data-goal-discussion-turn={turn.goalTeam ? turn.turnId : undefined}>
            {!taskFollowup && !automaticFollowup ? <CanvasAssistantUserMessage text={turn.userText} selectedCount={turn.selectedNodeIds?.length ?? 0} continuationId={turn.continuationId} nodeTitle={textTargetTitle} nodes={nodes} /> : null}
            {turn.attachments?.length ? <CanvasAssistantAttachments attachments={turn.attachments} /> : null}
            {(turn.skills || []).map(skill => <span className="canvas-assistant-chip" key={skill.skillId}>{assistantSkillLabel(skill)}</span>)}
            {turn.agentMode !== "super" && !resultView ? <AssistantReasoning segments={turn.reasoning || []} open={Boolean(reasoningOpen)} onOpenChange={(open) => onReasoningOpenChange?.(open)} /> : null}
            {goalResult?.text.map(({ id, title, output, script }, index) => (
                <div key={id}>
                    {goalResult.text.length > 1 ? <strong>{title}</strong> : null}
                    {script ? <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{output}</pre>
                        : <CanvasAssistantReply text={output} agentLabel={index === 0 ? "Super Agent" : undefined} />}
                </div>
            ))}
            {deliveryNodes.length ? <Button type="text" size="small" icon={<Crosshair className="size-3.5" />}
                onClick={() => onLocate(deliveryNodes)}>在画布上查看交付</Button> : null}
            {reply ? <CanvasAssistantReply text={reply} agentLabel={turn.agentMode === "super" && !goalResult?.text.length ? "Super Agent" : undefined} /> : null}
            {!resultView ? <GoalDispatchDetails team={turn.goalTeam}
                onReviseTask={undone || turn.proposalsInvalidated ? undefined : onReviseTask}
                specialistWrites={turn.specialistWrites} undoStatus={status?.specialistUndo} undoDisabled={undoDisabled}
                onUndoSpecialist={!undone && onUndoSpecialist ? (taskId, revision) => onUndoSpecialist(turn.turnId, taskId, revision) : undefined} /> : null}
            {turn.supplementInputs?.length ? turn.supplementInputs.map((input, index) => <div key={`supplement:${index}`} className="canvas-assistant-supplement">
                <CanvasAssistantUserMessage text={input.message} selectedCount={0} /><CanvasAssistantAttachments attachments={input.attachments || []} />
                {(input.skills || []).map(skill => <span className="canvas-assistant-chip" key={skill.skillId}>{assistantSkillLabel(skill)}</span>)}
            </div>) : (turn.supplements || []).map((text, index) => <div key={`supplement:${index}`} className="canvas-assistant-supplement"><CanvasAssistantUserMessage text={text} selectedCount={0} /></div>)}
            {!resultView ? <CanvasAssistantMediaFacts calls={turn.toolCalls || []} nodes={nodes} /> : null}
            {!resultView && (turn.toolCalls || []).map((call: AgentToolCall, idx: number) => {
                const match = toolCardEntries.find((entry) => entry.payload.toolName === call.tool);
                if (!match) return null;
                const CardComp = match.payload.component as React.ComponentType<Record<string, unknown>>;
                return (
                    <div key={`${call.toolCallId || call.tool}:${idx}`} className="canvas-assistant-card">
                        <CardComp
                            toolName={call.tool}
                            status={call.isError ? "failed" : "completed"}
                            input={call.args}
                            args={call.args}
                            output={call.mediaFacts}
                            result={call.mediaFacts ?? call.error}
                            error={call.error}
                        />
                    </div>
                );
            })}
            {turn.outputs?.length ? <CanvasAssistantOutputs outputs={turn.outputs} /> : null}
            {turn.cancelled && stoppedWithChanges ? (
                <div className="canvas-assistant-incomplete" role="status">
                    <strong>这一条已经停下了</strong>
                    <span>停下前的改动保留在画布上。</span>
                    {onContinue ? <>
                        <Button size="small" onClick={onContinue}>继续处理</Button>
                        <span className="canvas-assistant-meta">在输入框里确认或补充要求后发送。</span>
                    </> : null}
                </div>
            ) : turn.cancelled ? <p className="canvas-assistant-meta">这一条已经停下了。</p> : null}
            {turn.error ? (
                <div className={canContinue ? "canvas-assistant-incomplete" : "canvas-assistant-feedback"} role="status">
                    <strong>{canContinue ? "尚未完成" : "这一步没有完成"}</strong>
                    <span className={canContinue ? undefined : "canvas-assistant-failed"}>{undone ? ASSISTANT_UNDONE_INCOMPLETE_TEXT : agentAssistantFailureText(turn.errorReason ?? undefined, "这一轮没有全部完成，请核对已经落地的改动。")}</span>
                    {canContinue && onContinue && !undone ? <>
                        <Button size="small" onClick={onContinue}>继续处理</Button>
                        <span className="canvas-assistant-meta">在输入框里确认或补充要求后发送。</span>
                    </> : null}
                </div>
            ) : null}
            {!resultView && (turn.error || turn.cancelled) ? <Button size="small" onClick={() => void copyDiagnostics()}>复制排查信息</Button> : null}

            {failedActions.length > 0 ? (
                <div className="canvas-assistant-feedback" role="status">
                    {failedActions.map((text) => (
                        <span key={text} className="canvas-assistant-failed">
                            {text}
                        </span>
                    ))}
                </div>
            ) : null}

            {compactTextResult && textTargetId ? (
                <div className="canvas-assistant-card-actions">
                    <Button type="text" size="small" icon={<Crosshair className="size-3.5" />} onClick={() => onLocate([textTargetId])}>在画布上查看</Button>
                    <details className="canvas-assistant-proposal-details">
                        <summary>修改详情</summary>
                        <Button type="text" size="small" icon={<Undo2 className="size-3.5" />} loading={status?.undoing} disabled={undoDisabled} onClick={() => onUndo(turn.turnId)}>撤销这一轮</Button>
                        {status?.undoFailure ? <span className="canvas-assistant-meta">{assistantUndoFailureText(status.undoFailure)}</span> : null}
                    </details>
                </div>
            ) : summary ? (
                <div className="canvas-assistant-change">
                    <strong>{summary}</strong>
                    {undone ? (
                        <span className="canvas-assistant-meta">{changedCanvasCount > 1 ? "已撤销这一轮全部画布改动" : "已撤销"}</span>
                    ) : (
                        <>
                            {changedCanvasCount > 1 ? <span className="canvas-assistant-meta">撤销会恢复这 {changedCanvasCount} 个画布本轮的全部改动。</span> : null}
                            <div className="canvas-assistant-card-actions">
                                {changedNodeIds.length > 0 ? (
                                    <Button type="text" size="small" icon={<Crosshair className="size-3.5" />} onClick={() => onLocate(changedNodeIds)}>
                                        在画布上查看
                                    </Button>
                                ) : null}
                                <Button type="text" size="small" icon={<Undo2 className="size-3.5" />} loading={status?.undoing} disabled={undoDisabled} onClick={() => onUndo(turn.turnId)}>
                                    撤销这一轮
                                </Button>
                            </div>
                            {status?.undoFailure ? <span className="canvas-assistant-meta">{changedCanvasCount > 1 && status.undoFailure === "canvas_changed" ? "其中一个画布后来又改过，这一轮未撤销。" : assistantUndoFailureText(status.undoFailure)}</span> : null}
                        </>
                    )}
                </div>
            ) : null}

            {(turn.proposals || []).map((proposal) => {
                const prefix = `proposal:${proposal.proposalId}:`;
                const admittedOnCanvas = Boolean(nodes?.some((node) => (node.metadata?.taskClientOperationId || "").startsWith(prefix)));
                const orderStatus = proposal.order?.status ?? proposal.status;
                const submitted = orderStatus === "submitted";
                const approved = orderStatus === "approved";
                const submittedSpecialist = submitted && Boolean(proposal.order?.actor ?? proposal.specialist);
                const started = submitted || handledProposals.has(proposal.proposalId) || admittedOnCanvas;
                const skipped = orderStatus === "rejected" || handledProposals.has(dismissedProposalKey(proposal.proposalId));
                const selectedModel = proposal.modelKey || proposal.model;
                const channelProfile = resolveModelChannel(config, selectedModel).modelProfiles?.find((item) => item.model === modelOptionName(selectedModel));
                const profile = proposal.kind === "video" ? channelProfile : undefined;
                const configuredModelLabel = channelProfile?.displayName?.trim();
                const running = Boolean(runningProposalIds?.has(proposal.proposalId));
                const progress = started && nodes && (!submittedSpecialist || admittedOnCanvas) ? assistantProposalProgress(proposal, nodes) : null;
                const feedback = !skipped && !running && ((!undone && !turn.proposalsInvalidated) || started)
                    ? proposalFeedback?.[proposal.proposalId] : undefined;
                const productionCanvasId = submittedSpecialist ? canvasId : undefined;
                const awaitingConfirmation = !started && !skipped && !approved && !undone && !turn.proposalsInvalidated;
                const productionParts = assistantProductionProposalParts(proposal, awaitingConfirmation);
                const orderTargetLines = assistantOrderTargetLines(proposal, awaitingConfirmation);
                const legacyProposalNote = !assistantVisibleReply(turn.reply || "") && proposal.note?.trim() ? proposal.note.trim() : "";
                return (
                    <div key={proposal.proposalId} className="canvas-assistant-card">
                        {legacyProposalNote ? (
                            <div className="canvas-assistant-proposal-note">
                                {legacyProposalNote.split("\n").map((part, partIndex) => <div key={partIndex} className={part.length > 80 ? "canvas-assistant-pretty-line" : undefined}>{part}</div>)}
                            </div>
                        ) : null}
                        {productionParts ? (
                            <>
                                <div className="canvas-assistant-proposal-lines">
                                    {productionParts.header.split("\n").map((part, partIndex) => <div key={partIndex} className={part.length > 80 ? "canvas-assistant-pretty-line" : undefined}>{part}</div>)}
                                </div>
                                {productionParts.targetLines.length > 0 ? (
                                    <details className="canvas-assistant-proposal-details">
                                        <summary>{productionParts.detailsLabel}</summary>
                                        <div className="canvas-assistant-proposal-targets">
                                            {productionParts.targetLines.map((line, index) => (
                                                <div key={proposal.production?.targets?.[index]?.nodeId || index} className="canvas-assistant-proposal-target">
                                                    {line.split("\n").map((part, partIndex) => <div key={partIndex} className={part.length > 80 ? "canvas-assistant-pretty-line" : undefined}>{part}</div>)}
                                                </div>
                                            ))}
                                        </div>
                                    </details>
                                ) : null}
                                {productionParts.footer ? (
                                    <div className="canvas-assistant-meta canvas-assistant-proposal-lines">
                                        {productionParts.footer.split("\n").map((part, partIndex) => <div key={partIndex} className={part.length > 80 ? "canvas-assistant-pretty-line" : undefined}>{part}</div>)}
                                    </div>
                                ) : null}
                            </>
                        ) : (
                            <>
                                <div className="canvas-assistant-proposal-lines">
                                    {assistantProposalText(proposal, videoPricingDisplayLines(profile?.videoPricing), awaitingConfirmation, configuredModelLabel).split("\n").map((part, partIndex) => <div key={partIndex} className={part.length > 80 ? "canvas-assistant-pretty-line" : undefined}>{part}</div>)}
                                </div>
                                {orderTargetLines.length > 0 ? (
                                    <details className="canvas-assistant-proposal-details">
                                        <summary>查看 {orderTargetLines.length} 项生成单明细</summary>
                                        <div className="canvas-assistant-proposal-targets">
                                            {orderTargetLines.map((line, index) => (
                                                <div key={proposal.targets?.[index]?.nodeId || index} className="canvas-assistant-proposal-target">
                                                    {line.split("\n").map((part, partIndex) => <div key={partIndex} className={part.length > 80 ? "canvas-assistant-pretty-line" : undefined}>{part}</div>)}
                                                </div>
                                            ))}
                                        </div>
                                    </details>
                                ) : null}
                            </>
                        )}
                        {!productionCanvasId && feedback ? <span className="canvas-assistant-meta" role="status" style={{ overflowWrap: "anywhere" }}>{feedback}</span> : null}
                        {started ? (
                            <>
                                {productionCanvasId ? (
                                    <CanvasAssistantProductionProgress key={productionCanvasId} canvasId={productionCanvasId} turnId={proposal.order?.sourceTurnId ?? turn.turnId}
                                        proposal={proposal} fallback={progress?.text || "已开始生成"} feedback={feedback} disabled={generationDisabled}
                                        onRetry={undone || turn.proposalsInvalidated ? undefined : onRetryProductionTarget} />
                                ) : <span className="canvas-assistant-meta" role="status">{progress?.text || "已开始生成"}</span>}
                                {progress && onCheckResults && !undone && !proposal.production ? <div className="canvas-assistant-card-actions">
                                    <Button size="small" disabled={running || !progress.ready} onClick={() => onCheckResults(progress.nodeIds)}>检查结果</Button>
                                    <span className="canvas-assistant-meta">填入检查要求后，由你发送。</span>
                                </div> : null}
                            </>
                        ) : undone ? (
                            <span className="canvas-assistant-meta">{ASSISTANT_PROPOSAL_UNDONE_TEXT}</span>
                        ) : skipped ? (
                            <span className="canvas-assistant-meta">这次没有生成</span>
                        ) : turn.proposalsInvalidated ? (
                            <span className="canvas-assistant-meta" role="status">{ASSISTANT_PROPOSAL_INVALIDATED_TEXT}</span>
                        ) : approved ? (
                            <span className="canvas-assistant-meta" role="status">已确认，等待提交</span>
                        ) : (
                            <div className="canvas-assistant-card-actions">
                                <Button size="small" type="primary" autoInsertSpace={false} loading={running} disabled={generationDisabled} onClick={() => onRunProposal(proposal, turn.turnId)}>
                                    {productionParts?.confirmLabel ?? "生成"}
                                </Button>
                                <Button size="small" disabled={running} onClick={() => onDismissProposal(proposal.proposalId)}>
                                    先不用
                                </Button>
                            </div>
                        )}
                    </div>
                );
            })}

            {(turn.scriptProposals || []).map((proposal) => {
                const running = Boolean(runningScriptProposalIds?.has(proposal.proposalId)) || proposal.status === "running";
                const finished = proposal.status === "completed" || proposal.status === "failed" || proposal.status === "cancelled" || Boolean(proposal.result);
                const skipped = handledProposals.has(dismissedProposalKey(proposal.proposalId)) || proposal.status === "skipped";
                const awaitingConfirmation = !finished && !running && !skipped && !undone && !turn.proposalsInvalidated;
                const lines = assistantScriptProposalLines(proposal, awaitingConfirmation);
                const feedback = scriptProposalFeedback?.[proposal.proposalId] || proposalFeedback?.[proposal.proposalId];
                const hasOutput = Boolean(proposal.result && (proposal.result.stdout || proposal.result.stderr));
                return (
                    <div key={proposal.proposalId} className="canvas-assistant-card">
                        <div className="canvas-assistant-proposal-lines">
                            {lines.map((line, index) => (
                                <div key={index} className={line.length > 80 ? "canvas-assistant-pretty-line" : undefined}>{line}</div>
                            ))}
                        </div>
                        {feedback ? <span className="canvas-assistant-meta" role="status" style={{ overflowWrap: "anywhere" }}>{feedback}</span> : null}
                        {finished ? (
                            <>
                                <span className="canvas-assistant-meta" role="status">{assistantScriptResultStatusText(proposal)}</span>
                                {hasOutput ? (
                                    <details className="canvas-assistant-proposal-details">
                                        <summary>查看脚本输出</summary>
                                        <div className="canvas-assistant-proposal-targets">
                                            {proposal.result?.stdout ? (
                                                <div className="canvas-assistant-proposal-target">
                                                    <div className="canvas-assistant-meta">标准输出：</div>
                                                    <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 }}>{proposal.result.stdout}</pre>
                                                </div>
                                            ) : null}
                                            {proposal.result?.stderr ? (
                                                <div className="canvas-assistant-proposal-target">
                                                    <div className="canvas-assistant-meta">错误输出：</div>
                                                    <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 }}>{proposal.result.stderr}</pre>
                                                </div>
                                            ) : null}
                                        </div>
                                    </details>
                                ) : null}
                            </>
                        ) : running ? (
                            <span className="canvas-assistant-meta" role="status">正在运行脚本…</span>
                        ) : undone ? (
                            <span className="canvas-assistant-meta">这一轮已撤销，不会运行脚本。</span>
                        ) : skipped ? (
                            <span className="canvas-assistant-meta">这次没有运行脚本</span>
                        ) : turn.proposalsInvalidated ? (
                            <span className="canvas-assistant-meta" role="status">已失效，请让助手重新提出脚本运行请求。</span>
                        ) : (
                            <div className="canvas-assistant-card-actions">
                                <Button size="small" type="primary" autoInsertSpace={false} loading={running} disabled={generationDisabled} onClick={() => onRunScriptProposal?.(proposal, turn.turnId, false)}>
                                    运行脚本
                                </Button>
                                <Button size="small" disabled={generationDisabled || running} onClick={() => onRunScriptProposal?.(proposal, turn.turnId, true)}>
                                    本对话始终允许
                                </Button>
                                <Button size="small" disabled={running} onClick={() => onDismissProposal(proposal.proposalId)}>
                                    先不用
                                </Button>
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
