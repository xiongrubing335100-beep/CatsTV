import { useQueries } from "@tanstack/react-query";
import { ArrowUpRight, Check, CircleAlert, LoaderCircle, X } from "lucide-react";
import { useLayoutEffect, useMemo, useState } from "react";
import { subscribeCanvasViewportPreview } from "@/lib/canvas/canvas-live-viewport";
import type { AssistantGenerationProposal } from "@/services/api/agent-assistant";
import type { CanvasNodeData } from "@/types/canvas";
import { assistantProductionProposalParts } from "./canvas-assistant-copy";
import { canvasAssistantGenerationRows, canvasGenerationAnchor, canvasGenerationOrderPosition, canvasGenerationStage } from "./canvas-assistant-node-generation-state";
import { withDeliveryUndoState } from "./canvas-delivery-reviews";
import { assistantProductionStatusQuery } from "./use-assistant-production-status";
import type { CanvasAssistantController } from "./use-canvas-assistant";
import type { useCanvasViewportState } from "./use-canvas-viewport-state";
import "./canvas-assistant-node-generation.css";

const STAGES = {
    pending: { label: "待确认生成", Icon: ArrowUpRight },
    submitting: { label: "正在提交", Icon: LoaderCircle },
    generating: { label: "生成中", Icon: LoaderCircle },
    completed: { label: "已完成", Icon: Check },
    failed: { label: "生成失败", Icon: CircleAlert },
};

type Props = {
    canvasId: string;
    assistant: CanvasAssistantController;
    nodes: CanvasNodeData[];
    viewportState: ReturnType<typeof useCanvasViewportState>;
    launcherVisible: boolean;
    runningProposalIds: ReadonlySet<string>;
    feedback: Readonly<Record<string, string>>;
    onConfirm: (proposal: AssistantGenerationProposal, turnId: string) => void;
    onLocate: (ids: string[]) => void;
};

export function CanvasAssistantNodeGeneration({ canvasId, assistant, nodes, viewportState, launcherVisible, runningProposalIds, feedback, onConfirm, onLocate }: Props) {
    const { turns, turnStatus, handledProposals, historyLoaded, historyError, streaming, sessionBusy, awaitingReceipt } = assistant;
    const { size, viewport, viewportRef, containerRef } = viewportState;
    const [preview, setPreview] = useState(viewport);
    const [noticeBottom, setNoticeBottom] = useState(80);
    const [openProposal, setOpenProposal] = useState<string>();
    const rows = useMemo(() => canvasAssistantGenerationRows(withDeliveryUndoState(turns, turnStatus), nodes, handledProposals), [turns, turnStatus, nodes, handledProposals]);
    const turnIds = useMemo(() => [...new Set(rows.filter(row => row.submitted).map(row => row.turnId))], [rows]);
    const results = useQueries({ queries: turnIds.map(turnId => assistantProductionStatusQuery(canvasId, turnId)) });
    const status = new Map(turnIds.map((id, index) => [id, results[index].data]));
    const hasRows = rows.length > 0;

    useLayoutEffect(() => {
        const container = containerRef.current;
        if (!container || !hasRows) return;
        setPreview(viewportRef.current);
        return subscribeCanvasViewportPreview(container, next => setPreview(next));
    }, [containerRef, hasRows, viewport, viewportRef]);

    useLayoutEffect(() => {
        const container = containerRef.current;
        const dock = launcherVisible && container?.parentElement?.querySelector(".canvas-workbench-create");
        if (!hasRows || !container || !dock) { setNoticeBottom(80); return; }
        const update = () => setNoticeBottom(Math.max(80, container.getBoundingClientRect().bottom - dock.getBoundingClientRect().top + 12));
        const observer = new ResizeObserver(update);
        observer.observe(container);
        observer.observe(dock);
        update();
        return () => observer.disconnect();
    }, [containerRef, hasRows, launcherVisible]);

    const cards = rows.flatMap(row => {
        const result = status.get(row.turnId)?.proposals.find(item => item.proposalId === row.proposal.proposalId);
        const stage = canvasGenerationStage(row, runningProposalIds.has(row.proposal.proposalId), result?.targets);
        return stage === "hidden" ? [] : [{ ...row, stage, anchor: canvasGenerationAnchor(row.node, preview, size) }];
    });
    const selected = cards.find(card => card.proposal.proposalId === openProposal && (card.stage === "pending" || card.stage === "submitting"));
    const offscreen = cards.filter(card => !card.anchor && card.stage !== "generating" && card.stage !== "submitting");
    const disabled = streaming || sessionBusy || awaitingReceipt || !historyLoaded || Boolean(historyError);
    const details = selected && assistantProductionProposalParts(selected.proposal);

    return <div className="canvas-agent-generation-layer">
        {cards.map(({ node, proposal, stage, anchor }) => {
            if (!anchor) return null;
            const { Icon, label } = STAGES[stage];
            const text = <><Icon size={14} aria-hidden />{label}</>;
            return stage === "pending" || stage === "submitting" ? <button key={proposal.proposalId} type="button"
                className="canvas-agent-generation-chip" style={anchor} data-stage={stage} data-canvas-no-zoom
                disabled={stage === "submitting"} aria-expanded={openProposal === proposal.proposalId}
                aria-label={`${node.title}，${label}`} onClick={() => setOpenProposal(current => current === proposal.proposalId ? undefined : proposal.proposalId)}>{text}</button>
                : <span key={proposal.proposalId} className="canvas-agent-generation-chip" style={anchor} data-stage={stage} role="status"
                    aria-label={`${node.title}，${label}`}>{text}</span>;
        })}
        {selected?.anchor && details ? <section className="canvas-agent-generation-order" aria-label={`${selected.node.title}的生成确认`}
            data-canvas-keyboard-scope data-canvas-no-zoom data-canvas-wheel-scroll
            style={canvasGenerationOrderPosition(selected.node, preview, size)}
            onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setOpenProposal(undefined); } }}>
            <header>
                <strong>{details.header.split("\n")[0]}</strong>
                <button type="button" className="canvas-agent-generation-close" aria-label="关闭原卡生成方案" onClick={() => setOpenProposal(undefined)}><X size={16} aria-hidden /></button>
            </header>
            {details.header.split("\n").slice(1).map(line => <p className="canvas-agent-generation-cost" key={line}>{line}</p>)}
            <div className="canvas-agent-generation-parameters">{details.targetLines.join("\n")}</div>
            {details.footer ? <p className="canvas-agent-generation-cost">{details.footer}</p> : null}
            {feedback[selected.proposal.proposalId] ? <p role="status">{feedback[selected.proposal.proposalId]}</p> : null}
            <button type="button" className="canvas-agent-generation-confirm" disabled={disabled || selected.stage === "submitting"}
                onClick={() => onConfirm(selected.proposal, selected.turnId)}>{selected.stage === "submitting" ? "正在提交…" : details.confirmLabel}</button>
        </section> : null}
        {offscreen.length ? <ul className="canvas-agent-generation-notices" style={{ bottom: noticeBottom }} aria-label="画布外的生成任务" data-canvas-keyboard-scope data-canvas-wheel-scroll>
            {offscreen.map(({ node, stage, proposal }) => <li key={proposal.proposalId}>
                <button type="button" aria-label={`定位${node.title}，${STAGES[stage].label}`} onClick={() => onLocate([node.id])}>
                    <span>{node.title}</span><small>{STAGES[stage].label}</small><ArrowUpRight size={14} aria-hidden />
                </button>
            </li>)}
        </ul> : null}
    </div>;
}
