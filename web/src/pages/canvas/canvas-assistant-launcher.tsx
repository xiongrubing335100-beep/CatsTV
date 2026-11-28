import { ArrowUp, Crosshair, Mic, Paperclip, Square, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { CanvasResourceMentionTextarea } from "@/components/canvas/canvas-resource-mention-textarea";
import { assetLibraryQueryKey, assetPickerQueryKey } from "@/components/assets/asset-view-session";
import { appQueryClient } from "@/lib/query-client";
import { canvasResourceMentionToken, canvasSkillMentionToken, referencedAssetIdsInPrompt, type CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { listAddedSkills, type Skill } from "@/services/api/skills";
import type { AssistantAttachment } from "@/services/api/agent-assistant";
import { uploadAssistantAttachment } from "@/services/assistant-attachments";
import { CanvasAssistantMarkOverlay, appendCanvasAssistantMark, type CanvasAssistantMark } from "./canvas-assistant-mark";
import { CanvasLauncherReferences, CanvasLauncherSkillPicker } from "./canvas-launcher-context";
import { useCanvasAssistantDictation } from "./use-canvas-assistant-dictation";
import type { CanvasAssistantController } from "./use-canvas-assistant";

type Props = {
    value: string;
    onChange: (value: string) => void;
    onSent: (value: string) => void;
    assistant: CanvasAssistantController;
    references: CanvasResourceReference[];
    referenceIds: string[];
    onRemoveReference: (nodeId: string) => void;
    onRemoveCanvasSelection: (nodeId: string) => void;
    onLocateReferences: (nodeIds: string[]) => void;
    onOpen: () => void;
    scope: RefObject<HTMLElement | null>;
    attachments: AssistantAttachment[];
    onAttachmentsChange: (update: (items: AssistantAttachment[]) => AssistantAttachment[]) => void;
    mark: CanvasAssistantMark | null;
    onMarkChange: (mark: CanvasAssistantMark | null) => void;
};

export function CanvasAssistantLauncher({ value, onChange, onSent, assistant, references, referenceIds, onOpen,
    onRemoveReference, onLocateReferences, onRemoveCanvasSelection, scope, attachments, onAttachmentsChange, mark, onMarkChange }: Props) {
    const form = useRef<HTMLFormElement>(null);
    const fileInput = useRef<HTMLInputElement>(null);
    const pending = useRef(false);
    const uploadInProgress = useRef(false);
    const mounted = useRef(false);
    const [focused, setFocused] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState("");
    const [markViewport, setMarkViewport] = useState<HTMLElement | null>(null);
    const [markNote, setMarkNote] = useState("");
    const [caretRequest, setCaretRequest] = useState<{ offset: number; key: number } | null>(null);
    const [skills, setSkills] = useState<Skill[]>([]);
    const [skillsOpen, setSkillsOpen] = useState(false);
    const [skillsStatus, setSkillsStatus] = useState<"loading" | "ready" | "error">("loading");
    const caret = useRef<{ start: number; end: number } | null>(null);
    const mentionRequested = value.includes("@");
    const shouldLoadSkills = mentionRequested || skillsOpen;
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);
    useEffect(() => {
        if (!shouldLoadSkills) return;
        let current = true;
        setSkillsStatus("loading");
        void listAddedSkills().then(result => {
            if (!current) return;
            setSkills(result.skills.filter(skill => skill.status === 1 && skill.isAdded && skill.versionId && /^[a-f0-9]{64}$/i.test(skill.contentHash)));
            setSkillsStatus("ready");
        }).catch(() => { if (current) setSkillsStatus("error"); });
        return () => { current = false; };
    }, [shouldLoadSkills]);
    useEffect(() => {
        if (!skillsOpen) return;
        const closeOutside = (event: PointerEvent) => {
            if (event.target instanceof Node && !form.current?.contains(event.target)) setSkillsOpen(false);
        };
        window.addEventListener("pointerdown", closeOutside, true);
        return () => window.removeEventListener("pointerdown", closeOutside, true);
    }, [skillsOpen]);
    const attachedReferences = useMemo(() => {
        const byId = new Map(references.map(reference => [reference.nodeId, reference]));
        return referenceIds.flatMap(id => {
            const reference = byId.get(id);
            return reference ? [reference] : [];
        });
    }, [references, referenceIds]);
    const mentionReferences = useMemo(() => [...references, ...skills.map<CanvasResourceReference>(skill => ({
        id: `skill:${skill.skillId}`, nodeId: "", kind: "skill", label: skill.skillName, title: skill.skillName, active: true, skill,
    }))], [references, skills]);
    const focusEditor = () => form.current?.querySelector<HTMLElement>("[role='textbox']")?.focus({ preventScroll: true });
    const busy = assistant.streaming || assistant.awaitingReceipt || assistant.sessionBusy || assistant.supplementBusy;
    const voice = useCanvasAssistantDictation(scope, !markViewport && !busy && !skillsOpen, false, transcript => {
        onChange([value.trimEnd(), transcript].filter(Boolean).join(" "));
        requestAnimationFrame(focusEditor);
    });
    const canSend = Boolean(value.trim() && !uploading && !busy && voice.state === "idle" && !markViewport);
    const multi = attachedReferences.length > 1;
    const showEditorTools = focused || Boolean(value) || multi || skillsOpen || voice.state !== "idle";
    const idle = !showEditorTools && !attachments.length && !mark;
    const suggestedReference = focused && !value && !mark && !multi
        ? attachedReferences[0] || references.find(item => item.nodeId && item.previewUrl && (item.kind === "image" || item.kind === "video"))
        : undefined;
    const showShortcuts = idle;
    const layout = multi || attachments.length || mark || uploading ? "context"
        : attachedReferences.length && idle ? "linked"
        : idle ? "compact" : "expanded";
    const nodeReferences = <CanvasLauncherReferences references={attachedReferences} scope={scope} onLocate={onLocateReferences} onRemove={nodeId => {
        onRemoveReference(nodeId);
        onRemoveCanvasSelection(nodeId);
    }} />;
    const addFiles = async (files: File[]) => {
        if (!files.length || uploadInProgress.current) return;
        if (attachments.length + files.length > 8) { setError("一次最多添加 8 份参考素材"); return; }
        uploadInProgress.current = true;
        setUploading(true);
        setError("");
        const results = await Promise.allSettled(files.map(file => uploadAssistantAttachment(file)));
        const saved = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
        if (saved.length) {
            void appQueryClient.invalidateQueries({ queryKey: assetLibraryQueryKey() });
            void appQueryClient.invalidateQueries({ queryKey: assetPickerQueryKey() });
        }
        uploadInProgress.current = false;
        if (!mounted.current) return;
        onAttachmentsChange(items => [...items, ...saved]);
        const failure = results.find(result => result.status === "rejected");
        if (failure) setError(failure.reason instanceof Error ? failure.reason.message : "附件上传失败，请重试");
        setUploading(false);
    };

    const closeMark = () => { setMarkViewport(null); requestAnimationFrame(focusEditor); };
    const toggleMark = () => {
        if (markViewport) { closeMark(); return; }
        const viewport = scope.current?.querySelector<HTMLElement>("[data-canvas-viewport]");
        if (viewport) {
            setMarkNote("");
            setMarkViewport(viewport);
        }
    };
    const insertWithCaret = (text: string, offset: number) => {
        focusEditor();
        onChange(text);
        setCaretRequest(current => ({ offset, key: (current?.key || 0) + 1 }));
    };
    const chooseSkill = (skill: Skill) => {
        const token = canvasSkillMentionToken(skill.skillId);
        setSkillsOpen(false);
        if (value.includes(token)) { focusEditor(); return; }
        const position = caret.current || { start: value.length, end: value.length };
        const before = value.slice(0, position.start), after = value.slice(position.end);
        const inserted = `${before && !/\s$/.test(before) ? " " : ""}${token} `;
        insertWithCaret(`${before}${inserted}${after}`, before.length + inserted.length);
    };
    const submit = async () => {
        if (!canSend || skillsOpen || pending.current || uploadInProgress.current) return;
        pending.current = true;
        const nodeIds = new Set(attachedReferences.map(item => item.nodeId));
        for (const ref of references) if (ref.nodeId && value.includes(canvasResourceMentionToken(ref))) nodeIds.add(ref.nodeId);
        for (const node of mark?.nodes || []) if (references.some(ref => ref.nodeId === node.id)) nodeIds.add(node.id);
        const assetIds = new Set([...referencedAssetIdsInPrompt(value), ...attachments.flatMap(item => item.assetId ? [item.assetId] : [])]);
        const assetReferences = Array.from(assetIds, id => ({ kind: "asset" as const, id }));
        const selectedSkills = skills.filter(skill => value.includes(canvasSkillMentionToken(skill.skillId)))
            .map(({ skillId, versionId, contentHash, skillName, version }) => ({ skillId, versionId, contentHash, skillName, version }));
        const message = mark ? appendCanvasAssistantMark(value, mark) : value;
        onOpen();
        try {
            if (await assistant.send(message, [...nodeIds], assetReferences, { agentMode: "super", attachments, skills: selectedSkills }) !== false) onSent(value);
        } finally {
            pending.current = false;
        }
    };
    return <form className="canvas-assistant-launcher" ref={form} data-layout={layout}
        data-state={markViewport ? "marking" : voice.state !== "idle" ? voice.state : idle ? "idle" : "editing"}
        data-canvas-no-zoom data-canvas-wheel-scroll
        onFocus={event => { if (event.target instanceof Element && event.target.closest(".canvas-launcher-editor")) setFocused(true); }}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
        onPointerDown={event => event.stopPropagation()} onSubmit={event => { event.preventDefault(); void submit(); }}
        onKeyDown={event => {
            if (event.key === "Escape" && markViewport) { event.stopPropagation(); closeMark(); }
        }}
        onDragOver={event => { if (Array.from(event.dataTransfer.types).includes("Files")) { event.preventDefault(); event.stopPropagation(); } }}
        onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); event.stopPropagation(); void addFiles(Array.from(event.dataTransfer.files)); } }}
        onPaste={event => { if (event.clipboardData.files.length) { event.preventDefault(); void addFiles(Array.from(event.clipboardData.files)); } }}>
        {!markViewport && (multi || mark || attachments.length > 0 || uploading) ? <div className="canvas-launcher-references">
            {multi ? nodeReferences : null}
            {attachments.map(item => <span key={item.assetId || item.resourceId} title={item.name}><span>{item.name}</span>
                <button type="button" aria-label={`移除 ${item.name}`} onClick={() => onAttachmentsChange(items => items.filter(source => source !== item))}><X size={13} /></button>
            </span>)}
            {mark ? <span><Crosshair size={14} /><span>画布标记{mark.nodes.length ? ` · ${mark.nodes.length} 个节点` : ""}</span>
                <button type="button" aria-label="移除画布标记" onClick={() => onMarkChange(null)}><X size={13} /></button>
            </span> : null}
            {uploading ? <span role="status">正在添加附件…</span> : null}
        </div> : null}
        {error || voice.notice ? <p className="canvas-launcher-notice" role="status">{error || voice.notice}</p> : null}
        <div className="canvas-launcher-row">
            <input ref={fileInput} type="file" hidden accept="image/*,video/*,audio/*" multiple onChange={event => {
                void addFiles(Array.from(event.currentTarget.files || []));
                event.currentTarget.value = "";
            }} />
            {!markViewport ? <div className="canvas-launcher-start">
                <button type="button" className="canvas-launcher-tool" aria-label="添加画布对话附件" title="添加附件" disabled={uploading} onClick={() => fileInput.current?.click()}><Paperclip size={17} /></button>
                {attachedReferences.length === 1 ? nodeReferences : null}
            </div> : null}
            <div className="canvas-launcher-writing">
                <div className="canvas-launcher-editor">
                    <CanvasResourceMentionTextarea value={value} onChange={onChange} onSubmit={() => void submit()} references={mentionReferences}
                        onSelectReference={reference => reference} includeAssetLibrary aria-label="输入创作目标" aria-keyshortcuts="/"
                        placeholder={showShortcuts || suggestedReference ? "" : "描述创意，或 @ 引用素材"}
                        className="canvas-assistant-launcher-input" containerClassName="canvas-assistant-launcher-field"
                        caretRequest={caretRequest} onSelectionRangeChange={range => { caret.current = range; }}
                        onKeyDown={event => {
                            if (event.key === "Escape") { event.stopPropagation(); event.currentTarget.blur(); }
                            if (event.key === "/" && !value.trim() && !event.nativeEvent.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey) {
                                event.preventDefault();
                                setSkillsOpen(true);
                            }
                            if (event.key === "Tab" && !event.shiftKey && suggestedReference) {
                                event.preventDefault();
                                const next = `基于 ${canvasResourceMentionToken(suggestedReference)} `;
                                insertWithCaret(next, next.length);
                            }
                        }} />
                    {showShortcuts && <div aria-hidden="true" className="canvas-launcher-idle-hint"><span>{voice.supported ? <>按住 <kbd>空格</kbd> 说话</> : "描述创作目标"}</span><span><kbd>/</kbd> 打字</span></div>}
                    {suggestedReference && <div className="canvas-launcher-idle-hint canvas-launcher-suggestion" role="status">
                        <span title={suggestedReference.title}>基于 @{suggestedReference.title}</span><kbd>Tab</kbd>
                    </div>}
                </div>
                {markViewport ? <span className="canvas-launcher-mode" role="status">点一下、圈一圈，或拖个箭头</span> : null}
                {voice.state !== "idle" ? <span className="canvas-launcher-mode" role="status">
                    <span className="canvas-launcher-wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>
                    {voice.state === "listening" ? "正在听写" : "正在转写"}
                    <button type="button" className="canvas-launcher-tool" aria-label="取消听写" title="取消听写" onClick={voice.cancel}><X size={16} /></button>
                </span> : null}
                <div className="canvas-launcher-actions">
                    {!markViewport && (multi || (focused && !suggestedReference) || skillsOpen) && voice.state === "idle" ?
                        <button type="button" className="canvas-launcher-tool canvas-launcher-skills-trigger" aria-label="技能" aria-haspopup="dialog"
                            aria-expanded={skillsOpen} onClick={() => setSkillsOpen(open => !open)}><kbd>/</kbd><span>技能</span></button> : null}
                    <button type="button" className="canvas-launcher-tool" title={markViewport ? "退出圈画" : "圈画给 Agent"} aria-label={markViewport ? "退出圈画" : "圈画给 Agent"} aria-pressed={Boolean(markViewport)} onClick={toggleMark}><Crosshair size={17} /></button>
                    {!markViewport && showEditorTools ? <button type="button" className="canvas-launcher-tool" aria-label={voice.state === "listening" ? "停止听写" : "听写"} title={voice.state === "listening" ? "停止听写" : "听写到草稿"} disabled={voice.state === "transcribing" || skillsOpen} onClick={() => void voice.toggle()}>{voice.state === "listening" ? <Square size={14} /> : <Mic size={16} />}</button> : null}
                    {value.trim() && !markViewport ? <button type="submit" aria-label="发送创作目标" disabled={!canSend}><ArrowUp size={17} /></button> : null}
                </div>
            </div>
        </div>
        {skillsOpen && !markViewport ? <CanvasLauncherSkillPicker skills={skills} loading={skillsStatus === "loading"} error={skillsStatus === "error"}
            onClose={() => { setSkillsOpen(false); focusEditor(); }} onChoose={chooseSkill} /> : null}
        {markViewport ? <CanvasAssistantMarkOverlay viewport={markViewport} value={markNote} onChange={setMarkNote} onClose={closeMark} onDone={nextMark => {
            onMarkChange(nextMark);
            if (markNote.trim()) onChange([value.trimEnd(), markNote.trim()].filter(Boolean).join("\n"));
            closeMark();
        }} /> : null}
    </form>;
}
