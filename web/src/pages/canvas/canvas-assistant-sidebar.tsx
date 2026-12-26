import { PRODUCT_NAME } from "@/lib/product-brand";
import { createClientId } from "@/lib/client-id";
import { Button, Dropdown } from "antd";
import { ChevronDown, History, ExternalLink, LibraryBig, MessageSquarePlus, ListChecks, ScanEye, Settings2, Trash2, X } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { assetLibraryQueryKey, assetPickerQueryKey } from "@/components/assets/asset-view-session";
import { appQueryClient } from "@/lib/query-client";
import { canvasResourceMentionToken, referencedAssetIdsInPrompt, type CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import type { AssistantAttachment, AssistantGenerationProposal, AssistantGoalProject, AssistantSkillSelection, AssistantPlan } from "@/services/api/agent-assistant";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";
import { listAddedSkills, type Skill } from "@/services/api/skills";
import { SkillInstallModal } from "@/pages/skills/skill-install-modal";
import { SkillPackageEditor } from "@/pages/skills/skill-package-editor";
import { useChatMediaDefaults } from "./assistant-local-media-options";
import { CanvasAssistantGenerationPreferences } from "./canvas-assistant-generation-preferences";
import { AssistantPublicationEntry } from "@/pages/skills/assistant-publication-entry";
import { Link, useLocation } from "react-router";
import { ChatHistory } from "../chat/chat-history";
import { takeChatStart } from "../chat/chat-start";
import { attachmentFromCanvasReference, attachmentRangeError, readAssistantInputDraft, saveAssistantInputDraft, uploadAssistantAttachment, type AssistantInputDraft } from "@/services/assistant-attachments";
import { ASSISTANT_CONTINUE_PROMPT, ASSISTANT_CHECK_RESULTS_PROMPT, appendAssistantDraft, assistantStatusNotice } from "./canvas-assistant-copy";
import type { GoalTask } from "@/services/api/assistant-goal-team";
import { PendingAssistantTurn } from "./canvas-assistant-pending-turn";
import { SuperAgentAvatar, SuperAgentWelcome } from "./super-agent-avatar";
import { AssistantReferenceStrip } from "./assistant-reference-strip";
import { AssistantCanvasPicker } from "./assistant-canvas-picker";
import type { GoalTaskLocation } from "./canvas-goal-progress";
import { CanvasAssistantComposer } from "./canvas-assistant-composer";
import { CanvasAssistantSkillsPicker } from "./canvas-assistant-skills-picker";
import { CanvasAssistantReply, CanvasAssistantTurnView, CanvasAssistantUserMessage } from "./canvas-assistant-turn";
import { assistantPublicDecision } from "./canvas-assistant-goal-result";
import { decodeClarificationResponse, encodeClarificationResponse, type ClarificationAnswer } from "./canvas-assistant-clarification";
import type { LocateAssistantNodes } from "./canvas-assistant-dialogue";
import { usePluginSlot } from "@/lib/plugins/slot-registry";
import { ASSISTANT_LIVE_TURN_KEY, ASSISTANT_MAX_WIDTH, ASSISTANT_MIN_WIDTH, type CanvasAssistantController } from "./use-canvas-assistant";
import { isAssistantProviderUnreadyReason } from "./canvas-assistant-recovery";
import type { RetryAssistantProductionTarget } from "./use-canvas-assistant-proposal";
import "./canvas-assistant-sidebar.css";
import "./canvas-assistant-team.css";
import { ChatCanvasMenu, ChatWelcome } from "../chat/chat-controls";
import { NativeChatDrafts, useNativeTurnDrafts, nativeTurnStage, type ChatNativeGeneration } from "../chat/chat-native-drafts";
import type { LocalCreationProvider } from "@/services/api/local-creation";
import { ChatMediaResults, ChatReferencePicker } from "../chat/chat-media";
import "../chat/chat.css";

export type GoalAdjustmentTarget = NonNullable<AssistantInputDraft["goalAdjustment"]>;

type Props = {
    assistant: CanvasAssistantController;
    onManageTasks?: () => void;
    goalProjects?: AssistantGoalProject[];
    goalAdjustment?: GoalAdjustmentTarget;
    onClearGoalAdjustment?: () => void;
    canvasTitle: string;
    dockable: boolean;
    chat?: boolean;
    chatStart?: { controls: React.ReactNode; busy: boolean; submit: (draft: AssistantInputDraft) => void };
    nativeGeneration?: ChatNativeGeneration;
    onOpenProviderSettings?: (provider?: LocalCreationProvider) => void;
    hidden?: boolean;
    onRemoveSelection?: (nodeId: string) => void;
    onClose?: () => void;
    readOnly: boolean;
    selectedNodeIds: string[];
    previsRequest?: import("@/components/canvas/previs/agent").Request;
    previsActive?: boolean;
    previsProgress?: string;
    openPrevisNode?: (id: string) => void;
    directorReview?: { title: string; open: (text: string) => boolean };
    references: CanvasResourceReference[];
    onLocateNodes: LocateAssistantNodes;
    onRunProposal: (proposal: AssistantGenerationProposal, turnId: string) => void;
    onRetryProductionTarget?: RetryAssistantProductionTarget;
    onOpenModelSettings: () => void;
    onOpenCodexSettings?: () => void;
    onOpenExternalProviders?: (prompt: string) => void;
    proposalFeedback?: Record<string, string>;
    runningProposalIds?: ReadonlySet<string>;
    nodes?: CanvasNodeData[];
    connections?: CanvasConnection[];
    focusInputRequest?: number;
    taskDiscussion?: GoalTaskLocation;
    onGoalTaskLocated?: (location: GoalTaskLocation) => void;
    continuation?: { pending: boolean; notice: string; stop: () => Promise<void>; refresh: () => void };
};

const PLAN_STATUS_TEXT: Record<AssistantPlan["items"][number]["status"], string> = { todo: "待做", doing: "进行中", done: "已完成", needs_user: "等待确认", blocked: "需要处理" };

export function CanvasAssistantPlan({ plan }: { plan: AssistantPlan | null | undefined }) {
    if (!plan?.items.length) return null;
    return <details className="canvas-assistant-card canvas-assistant-plan" open aria-label="当前制作计划">
        <summary>步骤进度 · {plan.items.filter(item => item.status === "done").length}/{plan.items.length}</summary>
        {plan.goal ? <p>{plan.goal}</p> : null}
        <ol>{plan.items.map(item => <li key={item.id}>
            <span>{item.title}</span><span className="canvas-assistant-meta">{PLAN_STATUS_TEXT[item.status]}</span>
            {item.note ? <span className="canvas-assistant-meta canvas-assistant-plan-note">{item.note}</span> : null}
        </li>)}</ol>
    </details>;
}

// Keep the upload and draft writer alive when the panel is closed mid-transfer.
// The parent keys this boundary by canvas, so references cannot cross canvases.
export function CanvasAssistantSidebar(props: Props) {
    const [pendingFiles, setPendingFiles] = useState(false);
    if (props.hidden && !pendingFiles) return null;
    return <AssistantConversation {...props} onPendingFiles={setPendingFiles} />;
}

function AssistantConversation(props: Props & { onPendingFiles: (pending: boolean) => void }) {
    const { assistant, dockable, readOnly, selectedNodeIds, references, onLocateNodes, onRunProposal, onOpenModelSettings } = props;
    const [draft, setDraft] = useState("");
    const [revisionTarget, setRevisionTarget] = useState<AssistantInputDraft["revisionTarget"]>();
    const [savedAdjustment, setSavedAdjustment] = useState<GoalAdjustmentTarget>();
    const adjustment = props.goalAdjustment ?? savedAdjustment;
    const goalAdjustment = adjustment?.canvasId === assistant.canvasId ? adjustment : undefined;
    const clearAdjustment = useCallback(() => {
        setSavedAdjustment(undefined);
        props.onClearGoalAdjustment?.();
    }, [props.onClearGoalAdjustment]);
    const revisionSessionMismatch = Boolean(revisionTarget && revisionTarget.sessionId !== assistant.sessionId);
    const panelRef = useRef<HTMLDivElement>(null);
    function openModelPicker() {
        const picker = panelRef.current?.querySelector<HTMLButtonElement>('.canvas-assistant-composer .channel-model-trigger[data-variant="assistant"]');
        if (picker && !picker.disabled) picker.click();
        else onOpenModelSettings();
    }
    const focusedRequest = useRef(0);
    const activeRun = assistant.streaming || assistant.awaitingReceipt;
    const superLive = activeRun && assistant.pendingAgentMode === "super";
    // Archived task links can focus a discussion even after the location request has been consumed.
    const separateDispatch = !props.taskDiscussion && !props.onGoalTaskLocated;
    const [attachments, setAttachments] = useState<AssistantAttachment[]>([]);
    const [selectedSkills, setSelectedSkills] = useState<AssistantSkillSelection[]>([]);
    const [uploads, setUploads] = useState<{ id: string; file: File; busy: boolean; error?: string }[]>([]);
    const attachmentCount = useRef(0);
    attachmentCount.current = attachments.length + uploads.length;
    const [inputError, setInputError] = useState("");
    const [draftLoaded, setDraftLoaded] = useState(false);
    const [draftReadAttempt, setDraftReadAttempt] = useState(0);
    const [loadedDraftIdentity, setLoadedDraftIdentity] = useState<string | null>(null);
    const draftWriteVersion = useRef(0);
    const [skillsOpen, setSkillsOpen] = useState(false);
    const [skillInstallOpen, setSkillInstallOpen] = useState(false);
    const [ideaCaret, setIdeaCaret] = useState<{ key: number; offset: number; draftId: string }>();
    const allowLocal = Boolean(props.nativeGeneration?.enabled || props.chatStart);
    const chatDefaults = useChatMediaDefaults(allowLocal, Boolean(props.chat));
    const [generationPreferencesOpen, setGenerationPreferencesOpen] = useState(false);
    const [skillPackageId, setSkillPackageId] = useState<string>();
    const [skillInstallGeneration, setSkillInstallGeneration] = useState(0);
    const [pickedNodeIds, setPickedNodeIds] = useState<string[]>([]);
    const [referencePickerOpen, setReferencePickerOpen] = useState(false);
    const [availableSkills, setAvailableSkills] = useState<Skill[]>([]);
    const [skillsLoading, setSkillsLoading] = useState(false);
    const [skillsError, setSkillsError] = useState("");
    const inputGeneration = useRef(0);
    const draftIdentity = assistant.canvasId;
    const [textScope, setTextScope] = useState<string>();
    const [resultSelection, setResultSelection] = useState<AssistantInputDraft["resultSelection"]>(null);
    const resultNodeIds = assistant.sessionId && resultSelection?.sessionId === assistant.sessionId ? resultSelection.nodeIds : [];
    const logRef = useRef<HTMLDivElement | null>(null);
    const sidebarRef = useRef<HTMLDivElement | null>(null);
    const followLatestRef = useRef(true);
    const submittedClarifications = useRef(new Set<string>());
    const sidePanelEntries = usePluginSlot("canvas.sidePanel");
    const [activeSidePanelId, setActiveSidePanelId] = useState("assistant");
    const activePluginPanel = sidePanelEntries.find((entry) => entry.payload.id === activeSidePanelId);


    useEffect(() => {
        const generation = ++inputGeneration.current;
        setRevisionTarget(undefined);
        setSavedAdjustment(undefined);
        setPickedNodeIds([]); setDraftLoaded(false); setLoadedDraftIdentity(null); setDraft(""); setAttachments([]); setSelectedSkills([]); setResultSelection(null); setUploads([]); setInputError(""); setAvailableSkills([]); setSkillsOpen(false); setSkillInstallOpen(false); setReferencePickerOpen(false);
        if (!assistant.canvasId) {
            setDraftLoaded(true);
            setLoadedDraftIdentity(draftIdentity);
            return;
        }
        void readAssistantInputDraft(assistant.canvasId).then(saved => {
            if (generation !== inputGeneration.current) return;
            if (saved) { setPickedNodeIds(saved.pickedNodeIds ?? []); setRevisionTarget(saved.revisionTarget); setSavedAdjustment(saved.goalAdjustment); setDraft(saved.text || ""); setAttachments(saved.attachments || []); setSelectedSkills(saved.skills || []); setResultSelection(saved.resultSelection ?? null); }
            setDraftLoaded(true);
            setLoadedDraftIdentity(draftIdentity);
        }).catch(() => { if (generation === inputGeneration.current) { setInputError("暂时无法读取未发送的素材，请重新添加。"); setDraftLoaded(true); } });
    }, [assistant.canvasId, draftIdentity, draftReadAttempt]);

    useEffect(() => {
        if (!assistant.canvasId || !draftLoaded || loadedDraftIdentity !== draftIdentity) return;
        const generation = inputGeneration.current;
        const version = ++draftWriteVersion.current;
        void saveAssistantInputDraft(assistant.canvasId, { text: draft, agentMode: "super", revisionTarget, goalAdjustment, attachments, skills: selectedSkills, resultSelection, pickedNodeIds })
            .catch(() => { if (generation === inputGeneration.current && version === draftWriteVersion.current) setInputError("未发送内容暂时无法保存，请保持窗口打开。"); });
    }, [assistant.canvasId, attachments, draft, draftIdentity, draftLoaded, goalAdjustment, loadedDraftIdentity, selectedSkills, resultSelection, pickedNodeIds, revisionTarget]);

    const { onPendingFiles } = props;
    useEffect(() => { onPendingFiles(uploads.length > 0); }, [onPendingFiles, uploads.length]);

    const upload = useCallback(async (id: string, file: File) => {
        const generation = inputGeneration.current;
        setUploads(items => items.map(item => item.id === id ? { ...item, busy: true, error: undefined } : item));
        try {
            const attachment = await uploadAssistantAttachment(file, id);
            if (generation !== inputGeneration.current) return;
            void appQueryClient.invalidateQueries({ queryKey: assetLibraryQueryKey() });
            void appQueryClient.invalidateQueries({ queryKey: assetPickerQueryKey() });
            setAttachments(items => [...items, attachment]); setUploads(items => items.filter(item => item.id !== id));
        } catch (error) {
            if (generation !== inputGeneration.current) return;
            setUploads(items => items.map(item => item.id === id ? { ...item, busy: false, error: error instanceof Error ? error.message : "上传没有完成" } : item));
        }
    }, []);

    const addFiles = useCallback((files: File[]) => {
        if (readOnly || !draftLoaded || loadedDraftIdentity !== draftIdentity) return;
        if (attachmentCount.current + files.length > 8) { setInputError("一次最多添加 8 份参考素材"); return; }
        setInputError("");
        attachmentCount.current += files.length;
        const entries = files.map(file => ({ id: createClientId(), file, busy: true }));
        setUploads(items => [...items, ...entries]);
        entries.forEach(item => void upload(item.id, item.file));
    }, [attachments.length, draftIdentity, draftLoaded, loadedDraftIdentity, readOnly, upload, uploads.length]);

    const loadSkills = useCallback(async () => {
        setSkillsLoading(true); setSkillsError("");
        try { const data = await listAddedSkills(); setAvailableSkills(data.skills.filter(skill => skill.status === 1 && skill.isAdded)); }
        catch { setSkillsError("没有读到已安装技能，请重试。"); }
        finally { setSkillsLoading(false); }
    }, []);

    const skillCommand = skillsOpen ? /^\/([^/\n]*)$/u.exec(draft) : null;
    const skillQuery = skillCommand?.[1].trim().toLocaleLowerCase() ?? "";
    const matchingSkills = skillQuery
        ? availableSkills.filter(skill => skill.skillName.toLocaleLowerCase().includes(skillQuery))
        : availableSkills;
    const focusComposer = () => {
        panelRef.current?.querySelector<HTMLElement>('.canvas-assistant-input [role="textbox"], .canvas-assistant-input textarea')?.focus();
    };
    const changeComposer = (text: string) => {
        setDraft(text);
        if (text === "/") {
            setSkillsOpen(true);
            setReferencePickerOpen(false);
            void loadSkills();
        } else if (skillCommand && !/^\/[^/\n]*$/u.test(text)) {
            setSkillsOpen(false);
        }
    };
    const chooseComposerSkill = (skill: Skill) => {
        const item = { skillId: skill.skillId, versionId: skill.versionId, contentHash: skill.contentHash, skillName: skill.skillName, version: skill.version };
        setSelectedSkills(items => items.some(selected => selected.skillId === skill.skillId)
            ? skillCommand ? items : items.filter(selected => selected.skillId !== skill.skillId)
            : [...items, item]);
        if (skillCommand) setDraft("");
        setSkillsOpen(false);
        focusComposer();
    };
    const quoteReply = (text: string) => {
        const quote = text.split("\n").map(line => `> ${line}`).join("\n");
        setDraft(current => `${appendAssistantDraft(current.trimEnd(), quote)}\n\n`);
        focusComposer();
    };

    const [slowStreamingHint, setSlowStreamingHint] = useState(false);
    useEffect(() => {
        if (!assistant.streaming || Boolean(assistant.streamed)) {
            setSlowStreamingHint(false);
            return;
        }
        setSlowStreamingHint(false);
        const timer = setTimeout(() => setSlowStreamingHint(true), 12_000);
        return () => clearTimeout(timer);
    }, [assistant.streaming, assistant.streamed]);

    const turnCount = assistant.turns.length;
    const toolTurns = useMemo(() => {
        if (!props.openPrevisNode) return [];
        const session = assistant.sessionId ?? "";
        return (props.nodes ?? []).flatMap(n => n.type !== "previs" ? [] :
            (n.metadata?.previs?.conversation ?? []).flatMap(({tool, reply}) =>
                tool && tool.canvas === assistant.canvasId && tool.node === n.id && tool.session === session
                    ? [{ ...tool, reply }] : [])).sort((a, b) => a.time - b.time);
    }, [props.nodes, props.openPrevisNode, assistant.canvasId, assistant.sessionId]);
    const pending = props.previsRequest;
    const showPending = pending && pending.canvas === assistant.canvasId && pending.session === (assistant.sessionId ?? "")
        && !toolTurns.some(t => t.id === pending.id);
    const renderTools = (after: string) => toolTurns.filter(t => t.after === after).map(t => (
        <Fragment key={t.id}>
            <CanvasAssistantUserMessage text={t.text} nodes={props.nodes} />
            <CanvasAssistantReply agentLabel="白模预演" text={t.reply} />
            {!props.previsActive && t === toolTurns.at(-1) && <button type="button" className="canvas-assistant-meta self-start hover:underline"
                onClick={() => props.openPrevisNode?.(t.node)}>继续白模预演 ↗</button>}
        </Fragment>
    ));
    const sessionGoals = useMemo(() => props.goalProjects?.filter(goal => goal.canvasId === assistant.canvasId && goal.sessionId === assistant.sessionId),
        [assistant.canvasId, assistant.sessionId, props.goalProjects]);
    const summaryTurnIds = useMemo(() => new Set(sessionGoals?.map(goal => goal.summaryTurnId)), [sessionGoals]);
    const goalReceipts = useMemo(() => new Map(assistant.turns.flatMap(turn => turn.goalTeam && !turn.goalSummaryId && !summaryTurnIds.has(turn.turnId)
        ? [[turn.turnId, turn.goalTeam] as const] : [])), [assistant.turns, summaryTurnIds]);
    useLayoutEffect(() => {
        if (props.taskDiscussion) setActiveSidePanelId("assistant");
    }, [props.taskDiscussion]);
    useLayoutEffect(() => {
        const log = logRef.current;
        if (!log) return;
        const location = props.taskDiscussion;
        if (location?.sessionId === assistant.sessionId) {
            const turn = CSS.escape(!location.turnId || location.turnId === assistant.activeTurnId ? ASSISTANT_LIVE_TURN_KEY : location.turnId);
            const task = CSS.escape(location.taskId);
            const details = log.querySelector<HTMLDetailsElement>(`[data-goal-discussion-turn="${turn}"] details[data-goal-discussion-task="${task}"]`);
            const summary = details?.querySelector("summary");
            if (details && summary) {
                followLatestRef.current = false;
                const dispatch = details.closest<HTMLDetailsElement>("details[data-goal-dispatch]");
                if (dispatch) dispatch.open = true;
                details.open = true;
                summary.focus({ preventScroll: true });
                log.scrollTop += summary.getBoundingClientRect().top - log.getBoundingClientRect().top - 12;
                props.onGoalTaskLocated?.(location);
                return;
            }
        }
        if (followLatestRef.current) log.scrollTop = log.scrollHeight;
    }, [toolTurns, pending, props.previsProgress, activePluginPanel, assistant.activeTurnId, assistant.turns, assistant.sessionId, assistant.streamed, assistant.reasoning, assistant.goalTeam, assistant.pendingUserText,
        assistant.lifecycleNotice, assistant.activity, assistant.plan, props.onGoalTaskLocated, props.proposalFeedback, props.taskDiscussion]);

    const notice = assistant.status && !assistant.status.available && assistant.status.reason !== "host_starting" ? assistantStatusNotice(assistant.status.reason) : null;
    const inputReady = draftLoaded && loadedDraftIdentity === draftIdentity;
    const cannotAdjust = Boolean(goalAdjustment && (assistant.sessionId !== goalAdjustment.sessionId || activeRun || assistant.permissionMode === "read-only"));
    const composerDisabled = readOnly || !inputReady || Boolean(props.hidden || props.chatStart?.busy);
    const [capturing, setCapturing] = useState(false);
    const composerReason = readOnly ? "这个画布是只读的，不能让助手改动。" : !draftLoaded ? "正在读取未发送内容…" : loadedDraftIdentity !== draftIdentity ? "未能读取草稿，请重新读取后继续。" : undefined;
    useEffect(() => {
        if (props.hidden || !goalAdjustment || !inputReady) return;
        panelRef.current?.querySelector<HTMLElement>('.canvas-assistant-input [role="textbox"]')?.focus();
    }, [goalAdjustment, inputReady, props.hidden]);
    const latest = assistant.turns.findLast(turn => !turn.goalSummaryId && !summaryTurnIds.has(turn.turnId));
    const nativeDrafts = useNativeTurnDrafts(assistant, props.nodes, props.connections);
    const latestClarificationSource = assistant.turns.findLast(turn =>
        !turn.continuationId && !turn.goalSummaryId && !summaryTurnIds.has(turn.turnId));
    const answeredClarifications = useMemo(() => new Set(assistant.turns.flatMap(turn => {
        const answer = decodeClarificationResponse(turn.userText || "");
        return answer ? [answer.sourceTurnId] : [];
    })), [assistant.turns]);
    const clarificationBusy = readOnly || activeRun || assistant.sessionBusy || assistant.supplementBusy ||
        !assistant.sessionId || !assistant.historyLoaded || Boolean(assistant.historyError);
    const submitClarification = async (sourceTurnId: string, answers: ClarificationAnswer[], files: AssistantAttachment[]) => {
        if (clarificationBusy || !assistant.sessionId || latestClarificationSource?.turnId !== sourceTurnId || answeredClarifications.has(sourceTurnId)) return false as const;
        const submission = JSON.stringify([assistant.canvasId, assistant.sessionId, sourceTurnId]);
        if (submittedClarifications.current.has(submission)) return false as const;
        submittedClarifications.current.add(submission);
        followLatestRef.current = true;
        const message = encodeClarificationResponse({ sourceTurnId, answers });
        const availableNodeIds = new Set(props.nodes?.map(node => node.id) ?? references.map(reference => reference.nodeId));
        const originalNodeIds = latestClarificationSource.selectedNodeIds?.filter(id => availableNodeIds.has(id)) ?? [];
        const nodeIds = [...new Set([...originalNodeIds, ...selectedNodeIds, ...answers.flatMap(answer => answer.nodeIds ?? [])])];
        const assetReferences = [...new Set([...answers.flatMap(answer => referencedAssetIdsInPrompt(answer.answer || "")),
            ...files.flatMap(file => file.assetId ? [file.assetId] : [])])].map(id => ({ kind: "asset" as const, id }));
        try {
            return await assistant.send(message, nodeIds, assetReferences, { agentMode: "super", attachments: files, generationPreferences: chatDefaults },
                { onlyWhenIdleInSession: assistant.sessionId, canvasId: assistant.canvasId });
        } finally {
            submittedClarifications.current.delete(submission);
        }
    };
    const uploadClarificationFile = async (file: File, id: string) => {
        const attachment = await uploadAssistantAttachment(file, id);
        void appQueryClient.invalidateQueries({ queryKey: assetLibraryQueryKey() });
        void appQueryClient.invalidateQueries({ queryKey: assetPickerQueryKey() });
        return attachment;
    };

    const welcome = !showPending && !toolTurns.length && !props.previsActive && assistant.historyLoaded && turnCount === 0 && !assistant.pendingUserText && !assistant.pendingAttachments.length;
    const attachedMedia = new Set(attachments.map(item => item.nodeId));
    const pickedIds = pickedNodeIds.filter(id => references.some(reference => reference.nodeId === id));
    const handoffNode = latest?.nodeHandoff && !latest.cancelled && !latest.error &&
        !latest.goalTeam && !latest.proposals?.length && !revisionTarget && !goalAdjustment && !pickedIds.length && !resultNodeIds.length &&
        (!selectedNodeIds.length || (selectedNodeIds.length === 1 && selectedNodeIds[0] === latest.selectedNodeIds[0])) && assistantPublicDecision(latest.reply)
        ? props.nodes?.find(node => node.id === latest.selectedNodeIds[0]) : undefined;
    const attachedIds = handoffNode ? [handoffNode.id] : [...new Set([...selectedNodeIds, ...resultNodeIds, ...pickedIds])];
    const visibleReferences = references.filter(reference => attachedIds.includes(reference.nodeId) && !attachedMedia.has(reference.nodeId));
    const removeReference = (id: string) => {
        if (selectedNodeIds.includes(id)) props.onRemoveSelection?.(id);
        setPickedNodeIds(ids => ids.filter(item => item !== id));
        setResultSelection(current => current && { ...current, nodeIds: current.nodeIds.filter(item => item !== id) });
    };
    const pickReference = (id: string) => {
        const reference = references.find(item => item.nodeId === id);
        if (!reference) return;
        setInputError("");
        if (attachedMedia.has(id)) return;
        if (["image", "video", "audio"].includes(reference.kind)) {
            try {
                if (attachmentCount.current >= 8) throw new Error("一次最多添加 8 份参考素材");
                const item = attachmentFromCanvasReference(reference);
                attachmentCount.current++;
                setAttachments(current => [...current, item]);
                return;
            } catch (error) {
                if (attachmentCount.current >= 8 || assistant.streaming) {
                    setInputError(error instanceof Error ? error.message : "无法添加素材");
                    return;
                }
                // Local cards without an uploaded resource can still be referenced by node ID.
            }
        }
        if (assistant.streaming) { setInputError("本轮进行中，暂时只能补充已保存的媒体素材"); return; }
        setPickedNodeIds(ids => [...new Set([...ids, id])]);
    };
    const singleNode = attachedIds.length === 1 ? props.nodes?.find(node => node.id === attachedIds[0]) : undefined;
    // This explicit handoff carries only the instruction and the editor's camera views.
    const review = props.directorReview && !props.chat && !props.chatStart && !composerDisabled && !capturing &&
        !activeRun && !assistant.modelBusy && !assistant.sessionBusy && !assistant.supplementBusy && assistant.historyLoaded &&
        assistant.permissionMode !== "read-only" && !props.runningProposalIds?.size && !props.continuation?.pending &&
        !handoffNode && !revisionTarget && !goalAdjustment && !selectedSkills.length && !attachments.length && !uploads.length &&
        !pickedIds.length && !resultNodeIds.length && !skillsOpen && !referencePickerOpen && !skillPackageId && !skillInstallOpen &&
        !/@\[(?:asset|node|skill|legacy-slot):/.test(draft) && (!draft.includes("@") || !references.some(ref => draft.includes(canvasResourceMentionToken(ref))))
        ? props.directorReview : undefined;
    const textNode = !revisionTarget && !goalAdjustment && !resultNodeIds.length &&
        (singleNode?.type === "text" || singleNode?.type === "markdown") ? singleNode : undefined;
    const textScopeKey = textNode && JSON.stringify([assistant.canvasId, assistant.sessionId, textNode.id]);
    const scopedText = Boolean(textScopeKey && textScope === textScopeKey);
    const scopedTextKind = scopedText ? (textNode?.type === "markdown" ? "markdown" : "text") : undefined;
    const prepareResultCheck = useCallback((nodeIds: string[]) => {
        if (!inputReady || readOnly || assistant.streaming || assistant.sessionBusy || !assistant.sessionId) return;
        setDraft(current => appendAssistantDraft(current, ASSISTANT_CHECK_RESULTS_PROMPT));
        setResultSelection(current => ({ sessionId: assistant.sessionId!, nodeIds: [...new Set([...(current?.sessionId === assistant.sessionId ? current.nodeIds : []), ...nodeIds])] }));
    }, [assistant.sessionId, assistant.sessionBusy, assistant.streaming, inputReady, readOnly]);

    const prepareRevision = (sourceTurnId: string, task: GoalTask) => {
        if (!assistant.sessionId || !inputReady || readOnly || activeRun || assistant.sessionBusy) return;
        setRevisionTarget({ sessionId: assistant.sessionId, title: task.title, revision: { sourceTurnId, taskIds: [task.id] } });
        panelRef.current?.querySelector<HTMLElement>('.canvas-assistant-input [role="textbox"], .canvas-assistant-input textarea')?.focus();
    };

    const send = useCallback(() => {
        const text = draft;
        if (cannotAdjust || (goalAdjustment && !text.trim()) || (!goalAdjustment && revisionSessionMismatch) || (!text.trim() && !attachments.length) || readOnly || !draftLoaded || loadedDraftIdentity !== draftIdentity || uploads.length || attachments.some(item => attachmentRangeError(item)) || assistant.awaitingReceipt || assistant.sessionBusy || assistant.supplementBusy || (assistant.streaming && !assistant.canSupplement)) return;
        if (props.chatStart) {
            props.chatStart.submit({ text, attachments, skills: selectedSkills, agentMode: "super" });
            return;
        }
        followLatestRef.current = true;
        const generation = inputGeneration.current;
        const beforeClear = draftWriteVersion.current;
        setDraft("");
        setRevisionTarget(undefined);
        setResultSelection(null);
        setPickedNodeIds([]);
        setReferencePickerOpen(false);
        setTextScope(undefined);
        setAttachments([]); setSelectedSkills([]);
        // @ 引用到的素材库素材由界面按用户原文推导后交给后端校验归属：
        // 模型不能自己声明要读哪些素材。
        const assetReferences = [...new Set([...referencedAssetIdsInPrompt(text), ...attachments.flatMap(item => item.assetId ? [item.assetId] : [])])]
            .map((id) => ({ kind: "asset" as const, id }));
        const nodeHandoff = goalAdjustment ? undefined : handoffNode ? latest?.nodeHandoff : scopedTextKind;
        const mentionedNodeIds = references.filter(item => item.nodeId && text.includes(canvasResourceMentionToken(item))).map(item => item.nodeId);
        // A bound handoff carries exactly its target. Other turns can include every selected or named reference.
        const contextNodeIds = nodeHandoff ? attachedIds : [...new Set([...attachedIds, ...mentionedNodeIds])];
        void assistant.send(text, assistant.streaming ? [] : contextNodeIds, assetReferences, { attachments, skills: selectedSkills, agentMode: "super", generationPreferences: chatDefaults,
            goalAdjustmentId: goalAdjustment?.id, goalRevision: assistant.streaming || goalAdjustment ? undefined : revisionTarget?.revision,
            nodeHandoff: assistant.streaming ? undefined : nodeHandoff }, goalAdjustment ? { onlyWhenIdleInSession: goalAdjustment.sessionId, canvasId: goalAdjustment.canvasId } : undefined)
            .then(accepted => {
                // Only restore a rejected submission if the empty draft is still the most recent write.
                if (accepted !== false || generation !== inputGeneration.current || draftWriteVersion.current > beforeClear + 1) return;
                setDraft(text);
                setAttachments(attachments);
                setSelectedSkills(selectedSkills);
                setResultSelection(resultSelection);
                setPickedNodeIds(pickedNodeIds);
                setTextScope(textScope);
                setSavedAdjustment(goalAdjustment);
                setRevisionTarget(revisionTarget);
            });
        clearAdjustment();
    }, [props.chatStart, assistant, attachedIds, attachments, chatDefaults, cannotAdjust, clearAdjustment, draft, goalAdjustment, handoffNode, latest, revisionTarget, revisionSessionMismatch, draftIdentity, draftLoaded, loadedDraftIdentity, readOnly, references, scopedTextKind, selectedSkills, uploads.length, pickedNodeIds, resultSelection, textScope]);

    const chatStartId = useLocation().state?.chatStart;
    useEffect(() => {
        if (!chatStartId || !props.chat || composerDisabled || !assistant.historyLoaded || assistant.sessionBusy || activeRun || turnCount) return;
        if (takeChatStart(chatStartId, assistant.canvasId, { text: draft, attachments, skills: selectedSkills })) send();
    }, [chatStartId, props.chat, composerDisabled, assistant, activeRun, turnCount, draft, attachments, selectedSkills, send]);

    const startResize = useCallback((event: React.PointerEvent<HTMLButtonElement>) => {
        event.preventDefault();
        const startX = event.clientX;
        const startWidth = sidebarRef.current?.getBoundingClientRect().width ?? assistant.width;
        const move = (moveEvent: PointerEvent) => assistant.setWidth(startWidth + moveEvent.clientX - startX);
        const done = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", done);
            window.removeEventListener("pointercancel", done);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", done);
        window.addEventListener("pointercancel", done);
    }, [assistant]);

    const sessionActionsDisabled = !!pending || assistant.streaming || assistant.sessionBusy;
    const sessionTitle = assistant.sessions.find(item => item.sessionId === assistant.sessionId)?.title;
    const showGoalResults = separateDispatch;
    const blockedSteps = showGoalResults && !superLive ? assistant.plan?.items.filter(item => item.status === "blocked") : undefined;
    const sessionItems = assistant.sessions.length
        ? assistant.sessions.map((item) => {
              const displayTitle = item.title || "还没有内容的对话";
              const deleteTitle = item.title || "新对话";
              return {
                  key: item.sessionId,
                  disabled: sessionActionsDisabled,
                  label: (
                      <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate">{displayTitle}</span>
                          <button
                              type="button"
                              className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] transition hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
                              aria-label={`删除会话 ${deleteTitle}`}
                              title="删除对话"
                              disabled={sessionActionsDisabled}
                              onClick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  void assistant.deleteSession(item.sessionId);
                              }}
                          >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                          </button>
                      </div>
                  ),
                  onClick: () => void assistant.activateSession(item.sessionId),
              };
          })
        : [{ key: "empty", label: "还没有别的对话", disabled: true }];

    useEffect(() => {
        const request = props.focusInputRequest;
        if (props.hidden || !request || request === focusedRequest.current || !inputReady || readOnly) return;
        if (activePluginPanel) {
            setActiveSidePanelId("assistant");
            return;
        }
        panelRef.current?.querySelector<HTMLElement>('.canvas-assistant-input [role="textbox"], .canvas-assistant-input textarea')?.focus();
        focusedRequest.current = request;
    }, [activePluginPanel, inputReady, props.focusInputRequest, props.hidden, readOnly]);
    const ActivePluginPanelComp = activePluginPanel?.payload.component;

    const pickChatResult = (id: string) => {
        pickReference(id);
        focusComposer();
    };
    const content = (
        <div ref={panelRef} className="canvas-assistant-panel" data-canvas-no-zoom>
            <header className="canvas-assistant-header">
                <h2 className="canvas-assistant-heading">
                    <Dropdown trigger={["click"]} placement="bottomLeft"
                        popupRender={menu => <div className="canvas-assistant-session-menu" data-canvas-keyboard-scope>{menu}</div>}
                        menu={{ items: [
                            ...(!props.chatStart ? [
                                { key: "new", icon: <MessageSquarePlus size={15}/>, label: props.chat ? "在当前画布新建对话" : "新对话", disabled: sessionActionsDisabled, onClick: () => void assistant.startNewSession() },
                                { key: "history", icon: <History size={15}/>, label: props.chat ? "当前画布的对话" : "历史对话", children: sessionItems },
                                { type: "divider" as const },
                            ] : []),
                            { key: "generation", icon: <Settings2 size={15}/>, label: "本对话生成偏好", disabled: !assistant.historyLoaded || readOnly, onClick: () => setGenerationPreferencesOpen(true) },
                            { key: "models", icon: <Settings2 size={15}/>, label: "模型设置", onClick: onOpenModelSettings },
                            { key: "skills", icon: <LibraryBig size={15}/>, label: <Link to="/tools?tab=skills&skillTab=market" state={{ originCanvasId: assistant.canvasId }}>Skill 市场</Link> },
                            ...(props.onOpenExternalProviders ? [{ key: "external-providers", icon: <ExternalLink size={15}/>, label: "外部渠道", disabled: composerDisabled, onClick: () => props.onOpenExternalProviders?.(draft) }] : []),
                        ], selectedKeys: assistant.sessionId ? [assistant.sessionId] : [] }}>
                        <button type="button" className="canvas-assistant-session-trigger" aria-label={props.chat ? "Chat 设置" : "历史对话"} aria-haspopup="menu" title={sessionTitle || (props.chatStart ? "Chat 设置" : "历史对话和设置")}>
                            <SuperAgentAvatar size={19} working={activeRun}/><span>{props.chat ? "Chat" : "Super Agent"}</span>
                            {props.chat && <ChevronDown size={14}/>}
                        </button>
                    </Dropdown>
                </h2>
                {props.chat && !props.chatStart && <>
                    {!readOnly && !capturing && <Link className="canvas-assistant-header-action" aria-label="新对话" title="新对话" to="/chat"><MessageSquarePlus size={17}/></Link>}
                    {sessionTitle && <span className="chat-session-title">{sessionTitle}</span>}
                </>}
                <div className="canvas-assistant-header-spacer" />
                {!props.previsActive && props.onManageTasks && <button type="button" className="canvas-assistant-header-action dispatch-open"
                    aria-label="任务与项目记忆" title="任务与项目记忆" disabled={capturing} onClick={props.onManageTasks}>
                    <ListChecks size={17}/>{props.goalProjects?.some(p => p.status === "running") && <i/>}
                </button>}
                {props.chat && !readOnly && <ChatHistory assistant={assistant} disabled={capturing || sessionActionsDisabled || Boolean(props.chatStart?.busy)}/>}
                {props.previsActive ? null : props.chat ? !props.chatStart && <ChatCanvasMenu canvasId={assistant.canvasId} onOpen={props.onClose} readOnly={readOnly} disabled={capturing}/> :
                <button type="button" className="canvas-assistant-header-action" aria-label="关闭 Agent"
                    title={capturing ? "请先停止录屏或取消共享" : "关闭 Agent"} disabled={capturing}
                    onClick={props.onClose ?? (() => assistant.setOpen(false))}>
                    <X size={16} aria-hidden="true"/>
                </button>}
            </header>

            {ActivePluginPanelComp ? (
                <div className="min-h-0 flex-1 overflow-y-auto p-3">
                    <button type="button" className="canvas-assistant-chip" onClick={() => setActiveSidePanelId("assistant")}>返回 Super Agent</button>
                    <ActivePluginPanelComp canvasId={assistant.canvasId ?? undefined} selectedNodeIds={selectedNodeIds} />
                </div>
            ) : (
                <>
            {notice ? (
                <div className="canvas-assistant-notice" role="status">
                    <span>{notice.text}</span>
                    {notice.action === "model-settings" ? (
                        <Button size="small" onClick={() => {
                            if (assistant.status?.reason === "credential_missing") return onOpenModelSettings();
                            openModelPicker();
                        }}>{notice.actionLabel}</Button>
                    ) : notice.action === "retry" ? (
                        <Button size="small" loading={assistant.statusBusy} onClick={() => void assistant.restartHost()}>{notice.actionLabel}</Button>
                    ) : null}
                </div>
            ) : null}

            <div ref={logRef} className="canvas-assistant-log" onScroll={() => { const node = logRef.current; if (node) followLatestRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48; }}>
                {assistant.historyError ? <div className="canvas-assistant-notice" role="status"><span>{assistant.historyError}</span><Button size="small" onClick={() => void assistant.reloadHistory()}>重新读取</Button></div> : !assistant.historyLoaded && !isAssistantProviderUnreadyReason(assistant.status?.reason) ? <p className="canvas-assistant-meta" role="status">正在读取对话…</p> : null}
                {welcome && (props.chat ? <ChatWelcome disabled={composerDisabled} onPrompt={text => {
                    const next = appendAssistantDraft(draft, text);
                    changeComposer(next);
                    setIdeaCaret(previous => ({ key: (previous?.key ?? 0) + 1, offset: next.length, draftId: draftIdentity }));
                }}/> : <SuperAgentWelcome />)}

                {renderTools("")}
                {assistant.turns.map((turn) => {
                    const drafts = nativeDrafts.get(turn.turnId) ?? [];
                    const showDrafts = !assistant.turnStatus[turn.turnId]?.undone && !turn.error && !turn.cancelled && drafts.length > 0;
                    return <Fragment key={turn.turnId}>
                    <CanvasAssistantTurnView
                        readOnly={readOnly}
                        latest={!activeRun && turn.turnId === latest?.turnId}
                        turn={turn}
                        mediaStage={showDrafts && !turn.clarification ? nativeTurnStage(drafts, Boolean(props.nativeGeneration?.enabled &&
                            !readOnly && !turn.proposalsInvalidated && turn.turnId === latest?.turnId)) : undefined}
                        isGoalSummary={summaryTurnIds.has(turn.turnId)}
                        goalProject={sessionGoals?.find(project => project.id === (turn.goalProjectId ?? turn.goalAdjustmentId)) ??
                            sessionGoals?.find(project => project.sourceTurnId === turn.turnId || project.latestTurnId === turn.turnId)}
                        separateDispatch={separateDispatch}
                        sourceGoalTeam={goalReceipts.get(turn.goalTeam?.sourceTurnId ?? turn.goalRevision?.sourceTurnId ?? "")}
                        onReviseTask={inputReady && !readOnly && !activeRun && !assistant.sessionBusy && assistant.sessionId ? task => prepareRevision(turn.turnId, task) : undefined}
                        canvasId={assistant.canvasId}
                        sessionId={assistant.sessionId}
                        status={assistant.turnStatus[turn.turnId]}
                        handledProposals={assistant.handledProposals}
                        proposalFeedback={props.proposalFeedback}
                        runningProposalIds={props.runningProposalIds}
                        generationDisabled={assistant.streaming || assistant.sessionBusy || assistant.awaitingReceipt || !assistant.historyLoaded || Boolean(assistant.historyError)}
                        onLocate={onLocateNodes}
                        onOpenCodexSettings={props.onOpenCodexSettings}
                        onSwitchModel={openModelPicker}
                        onManageModels={onOpenModelSettings}
                        onQuoteReply={inputReady && !composerDisabled ? quoteReply : undefined}
                        onEditSkillPackage={inputReady && !readOnly ? setSkillPackageId : undefined}
                        onUndo={(turnId) => void assistant.undoTurn(turnId)}
                        undoDisabled={readOnly || activeRun || assistant.sessionBusy || !assistant.historyLoaded || Boolean(assistant.historyError)}
                        onUndoSpecialist={readOnly ? undefined : assistant.undoSpecialist}
                        onRunProposal={onRunProposal}
                        onRetryProductionTarget={readOnly ? undefined : props.onRetryProductionTarget}
                        onRunScriptProposal={(proposal, turnId, alwaysAllow) => void assistant.runScriptProposal(proposal, turnId, alwaysAllow)}
                        runningScriptProposalIds={assistant.runningScriptProposalIds}
                        scriptProposalFeedback={assistant.scriptProposalFeedback}
                        onDismissProposal={assistant.markProposalDismissed}
                        nodes={props.nodes}
                        onCheckResults={!readOnly && inputReady && !assistant.streaming && !assistant.sessionBusy ? prepareResultCheck : undefined}
                        clarificationInput={turn.turnId === latestClarificationSource?.turnId && !answeredClarifications.has(turn.turnId)
                            ? { references, disabled: clarificationBusy, onSubmit: (answers, files) => submitClarification(turn.turnId, answers, files),
                                uploadFile: readOnly ? undefined : uploadClarificationFile }
                            : undefined}
                        onContinue={!readOnly && inputReady && !assistant.streaming && !assistant.sessionBusy && turn.turnId === latest?.turnId ? () => setDraft(current => appendAssistantDraft(current, ASSISTANT_CONTINUE_PROMPT)) : undefined}
                        reasoningOpen={assistant.reasoningOpen[turn.turnId]}
                        onReasoningOpenChange={(open) => assistant.setReasoningOpen(turn.turnId, open)}
                    />
                    {showDrafts && props.nativeGeneration &&
                        <NativeChatDrafts canvasId={assistant.canvasId} turn={turn} drafts={drafts}
                            generation={props.nativeGeneration} latest={turn.turnId === latest?.turnId}
                            disabled={readOnly || activeRun || assistant.sessionBusy || !assistant.historyLoaded || !!assistant.historyError}
                            onLocate={onLocateNodes} />}
                    {(props.chat || showDrafts) && props.nodes && !assistant.turnStatus[turn.turnId]?.undone && <ChatMediaResults drafts={drafts} turn={turn} nodes={props.nodes}
                        onLocate={onLocateNodes} onPick={props.chat && !composerDisabled ? pickChatResult : undefined}/>}
                    {renderTools(turn.turnId)}
                    </Fragment>;
                })}
                {showPending && <Fragment>
                    <CanvasAssistantUserMessage text={pending.text} nodes={props.nodes} />
                    <p role="status" className="canvas-assistant-meta">{props.previsProgress}</p>
                </Fragment>}

                {showGoalResults ? blockedSteps?.map(item => <div className="canvas-assistant-card" key={item.id}>
                    <strong>{item.title}</strong>{item.note ? <p>{item.note}</p> : null}
                </div>) : !superLive
                    ? <CanvasAssistantPlan plan={assistant.plan} /> : null}
                <AssistantPublicationEntry canvasId={assistant.canvasId} turnCount={assistant.turns.length} running={assistant.streaming} />
                {props.continuation?.notice ? <div className="canvas-assistant-card" aria-label="自动继续状态">
                    <span role="status">{props.continuation.notice}</span>
                    <div className="canvas-assistant-card-actions">
                        {props.continuation.pending ? <Button size="small" onClick={() => void props.continuation?.stop()}>停止自动继续</Button> : null}
                        <Button size="small" onClick={props.continuation.refresh}>重新读取</Button>
                    </div>
                </div> : !superLive && !showGoalResults && assistant.plan?.items.some(item => item.status !== "done") ? <p className="canvas-assistant-meta">确认过的素材会自动制作并继续原计划；需要新增素材时，会先向你确认。</p> : null}

                <PendingAssistantTurn assistant={assistant} nodes={props.nodes} onManageTasks={props.onManageTasks}
                    separateDispatch={separateDispatch} capturing={capturing} slowStreamingHint={slowStreamingHint} superLive={superLive} />

                {!assistant.pendingUserText && !assistant.pendingAttachments.length ? assistant.supplements.filter(item => item.status !== "accepted").map((item, index) => <div key={`unconfirmed:${index}`} className="canvas-assistant-supplement">
                    <CanvasAssistantUserMessage text={item.text} />
                    <p className="canvas-assistant-meta" role="status">{item.status === "sending" ? "正在确认补充要求是否收到…" : "未能确认收到补充要求。请查看最新回复后再决定是否发送。"}</p>
                </div>) : null}

                {assistant.error ? (
                    <div className="canvas-assistant-card">
                        <span>{assistant.error}</span>
                        <div className="canvas-assistant-card-actions">
                            {assistant.canRetry ? <Button size="small" onClick={assistant.retryLast}>重试</Button> : null}
                            {!assistant.canRetry && !assistant.historyError ? <Button size="small" onClick={() => void assistant.reloadHistory()}>重新读取</Button> : null}
                            <Button size="small" type="text" onClick={assistant.dismissError}>知道了</Button>
                        </div>
                    </div>
                ) : null}
            </div>

            {props.chatStart?.controls}
            <CanvasAssistantComposer
                key={draftIdentity}
                directorControl={props.previsActive ? <div className="canvas-assistant-meta">正在操作右侧白模预演</div> : singleNode?.type === "previs" && props.openPrevisNode ? <div className="assistant-director-review">
                    <button type="button" onClick={() => props.openPrevisNode?.(singleNode.id)}>
                        <ScanEye size={15}/><span>白模预演</span>
                        <span className="truncate">{singleNode.metadata?.previs?.conversation?.at(-1)?.reply || "说说想拍的场景"}</span>
                    </button>
                </div> : review && <div className="assistant-director-review">
                    <button type="button" aria-label="让 Super Agent 看图调度"
                        title={`打开「${review.title}」，按输入要求调度。留空时自动检查构图和站位。`}
                        onClick={() => { if (review.open(draft)) setDraft(""); }}>
                        <ScanEye size={15} aria-hidden/><span>看图调度</span>
                        <span className="truncate">{review.title}</span>
                    </button>
                    <span>有动画时会发送多帧取景，最多 3 轮</span>
                </div>}
                onCaptureBusyChange={setCapturing}
                welcome={welcome && !props.chat}
                caretRequest={ideaCaret?.draftId === draftIdentity ? ideaCaret : undefined}
                chatControls={props.chat && <button type="button" className="chat-model-preferences" disabled={composerDisabled || !assistant.historyLoaded}
                    onClick={() => setGenerationPreferencesOpen(true)} aria-label="生成模型" title="选择图片、视频和音频模型">
                    <Settings2 size={15}/><span>生成模型</span>
                </button>}
                capacity={Math.max(0, 8 - attachmentCount.current)}
                applications={[
                    ...sidePanelEntries.map(entry => ({ key: entry.entryId, icon: entry.payload.icon, label: entry.payload.title, onClick: () => setActiveSidePanelId(entry.payload.id) })),
                    ...(props.onOpenExternalProviders ? [{ key: "external", label: "外部渠道", onClick: () => props.onOpenExternalProviders?.(draft) }] : []),
                    { key: "tools", label: <Link to="/tools" state={{ originCanvasId: assistant.canvasId }}>应用</Link> },
                    { key: "skills", label: <Link to="/tools?tab=skills&skillTab=market" state={{ originCanvasId: assistant.canvasId }}>Skill 市场</Link> },
                ]}
                revisionTitle={revisionTarget?.title}
                value={inputReady ? draft : ""}
                onChange={changeComposer}
                onKeyDown={event => {
                    if (event.key === "Escape" && skillCommand) {
                        event.preventDefault();
                        event.stopPropagation();
                        setDraft("");
                        setSkillsOpen(false);
                    }
                }}
                onSend={() => {
                    if (!skillCommand) send();
                    else if (!skillsLoading && matchingSkills[0]) chooseComposerSkill(matchingSkills[0]);
                }}
                onStop={() => void assistant.stop()}
                streaming={assistant.streaming}
                disabled={composerDisabled}
                disabledReason={composerReason}
                references={references}
                modelBusy={assistant.modelBusy}
                canSupplement={assistant.canSupplement}
                supplementBusy={assistant.supplementBusy}
                hasAttachments={inputReady && !goalAdjustment && attachments.length > 0}
                inputBusy={!!pending || cannotAdjust || (!goalAdjustment && revisionSessionMismatch) || !draftLoaded || loadedDraftIdentity !== draftIdentity || assistant.awaitingReceipt || assistant.sessionBusy || uploads.length > 0 || attachments.some(item => Boolean(attachmentRangeError(item)))}
                onFiles={addFiles}
                onOpenReferences={() => { setReferencePickerOpen(value => !value); setSkillsOpen(false); }}
                onOpenSkills={() => { setSkillsOpen(value => !value); setReferencePickerOpen(false); void loadSkills(); }}
                skillsOpen={skillsOpen && inputReady}
                onManageModels={onOpenModelSettings}
                inputContent={<>
                    {textScopeKey && !handoffNode && !activeRun && !composerDisabled ? <button type="button"
                        className="canvas-assistant-chip canvas-assistant-text-scope" aria-pressed={scopedText}
                        onClick={() => setTextScope(scopedText ? undefined : textScopeKey)}>仅改原卡</button> : null}
                    {inputReady && goalAdjustment ? <span className="canvas-assistant-chip">
                        调整工程 · {goalAdjustment.goal}{assistant.sessionId !== goalAdjustment.sessionId ? "（请切回原对话或移除）" : assistant.permissionMode === "read-only" ? "（当前权限为只读）" : ""}
                        <button type="button" aria-label="移除工程调整" onClick={clearAdjustment}><X size={12} /></button>
                    </span> : null}
                    {inputReady && revisionTarget && !goalAdjustment ? <span className="canvas-assistant-chip">
                        返工 · {revisionTarget.title}{revisionSessionMismatch ? "（请切回原对话或移除）" : ""}
                        <button type="button" aria-label="移除返工任务" onClick={() => setRevisionTarget(undefined)}><X size={12} /></button>
                    </span> : null}
                    {inputReady && <AssistantReferenceStrip attachments={attachments} references={visibleReferences} onLocate={onLocateNodes}
                        onRemoveReference={handoffNode ? undefined : removeReference}
                        onChange={(index, value) => setAttachments(items => items.map((item, i) => i === index ? value : item))}
                        onRemove={index => {
                            const id = attachments[index]?.nodeId;
                            if (id) removeReference(id);
                            setAttachments(items => items.filter((_, i) => i !== index));
                            setInputError("");
                        }}/>}
                    {(inputReady ? uploads : []).map(item => <div key={item.id} className="canvas-assistant-notice" role="status"><span>{item.file.name} · {item.busy ? "正在保存素材…" : item.error}</span>
                        {!item.busy ? <><Button size="small" onClick={() => void upload(item.id, item.file)}>重试上传</Button><Button size="small" onClick={() => setUploads(items => items.filter(value => value.id !== item.id))}>移除</Button></> : null}</div>)}
                    {inputError ? <p className="canvas-assistant-meta" role="status">{inputError}</p> : null}
                    {draftLoaded && loadedDraftIdentity !== draftIdentity ? <Button size="small" onClick={() => setDraftReadAttempt(value => value + 1)}>重新读取草稿</Button> : null}
                    {(inputReady ? selectedSkills : []).map(skill => <span className="canvas-assistant-chip" key={skill.skillId}>技能：{skill.skillName || skill.skillId} · {skill.version || skill.versionId}<button aria-label={`移除技能 ${skill.skillName || skill.skillId}`} onClick={() => setSelectedSkills(items => items.filter(item => item.skillId !== skill.skillId))}><X size={12} /></button></span>)}
                    {skillsOpen && inputReady && <CanvasAssistantSkillsPicker skills={availableSkills} selectedIds={new Set(selectedSkills.map(skill => skill.skillId))}
                        commandQuery={skillCommand?.[1]} loading={skillsLoading} error={skillsError} readOnly={readOnly}
                        onChoose={chooseComposerSkill} onRetry={() => void loadSkills()} onClose={() => setSkillsOpen(false)}
                        onEdit={id => { setSkillsOpen(false); setSkillPackageId(id); }}
                        onCreate={() => {
                            setDraft(current => appendAssistantDraft(skillCommand ? "" : current, "请把刚才的做法整理成可复用的技能，并保存为私人技能。"));
                            setSkillsOpen(false);
                            focusComposer();
                        }} onInstall={() => { setSkillsOpen(false); setSkillInstallGeneration(inputGeneration.current); setSkillInstallOpen(true); }} />}
                    {referencePickerOpen && !composerDisabled && !props.hidden && (props.chat
                        ? <ChatReferencePicker references={references} onPick={pickReference} onClose={() => setReferencePickerOpen(false)}/>
                        : <AssistantCanvasPicker onPick={pickReference} onClose={() => setReferencePickerOpen(false)}/>)}
                </>}
            />
            {generationPreferencesOpen && <CanvasAssistantGenerationPreferences key={`${draftIdentity}/${assistant.sessionId}`} canvasId={assistant.canvasId}
                sessionId={assistant.sessionId} allowLocal={allowLocal} defaults={chatDefaults} onManage={onOpenModelSettings}
                onExternal={props.onOpenProviderSettings} onClose={() => setGenerationPreferencesOpen(false)} />}
            {skillPackageId && <SkillPackageEditor key={skillPackageId} skillId={skillPackageId}
                onClose={() => setSkillPackageId(undefined)} onSaved={skill => {
                    setSkillPackageId(undefined);
                    if (!skill.isAdded) return;
                    setSelectedSkills(items => [...items.filter(item => item.skillId !== skill.skillId),
                        { skillId: skill.skillId, versionId: skill.versionId, contentHash: skill.contentHash, skillName: skill.skillName, version: skill.version }]);
                    void loadSkills();
                }} />}
            <SkillInstallModal open={skillInstallOpen} onClose={() => setSkillInstallOpen(false)} onInstalled={skill => {
                if (skillInstallGeneration !== inputGeneration.current) return;
                setSkillInstallOpen(false);
                if (!skill.versionId || !/^[a-f0-9]{64}$/i.test(skill.contentHash)) {
                    setInputError("技能已安装，但没有读到可用版本，请重新读取技能。");
                    void loadSkills();
                    return;
                }
                setSelectedSkills(items => [...items.filter(item => item.skillId !== skill.skillId), { skillId: skill.skillId, versionId: skill.versionId, contentHash: skill.contentHash, skillName: skill.skillName, version: skill.version }]);
                setSkillsOpen(true);
                void loadSkills();
            }} />
                </>
            )}
        </div>
    );

    if (props.chat) return <div className="workspace-chat" data-welcome={welcome || undefined} hidden={props.hidden}>{content}</div>;
    return (
        <aside ref={sidebarRef} hidden={props.hidden} className="canvas-assistant-sidebar" data-assistant-overlay={!dockable || undefined} aria-label={`${PRODUCT_NAME} Agent`} style={{ width: props.previsActive ? `min(${assistant.width}px, 42%)` : assistant.width }}>
            {dockable ? <button
                type="button"
                className="canvas-assistant-resize"
                aria-label="调整 Agent 宽度"
                onPointerDown={startResize}
                onKeyDown={(event) => {
                    if (event.key === "ArrowRight") assistant.setWidth(Math.min(ASSISTANT_MAX_WIDTH, assistant.width + 16));
                    if (event.key === "ArrowLeft") assistant.setWidth(Math.max(ASSISTANT_MIN_WIDTH, assistant.width - 16));
                }}
            /> : null}
            {content}
        </aside>
    );
}
