import { Clapperboard, FileText, Image, Music2, Search, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { referencePreviewUrl } from "@/components/canvas/canvas-mention-editable-dom";
import { useResolvedCanvasResourceReferences } from "@/components/canvas/use-resolved-canvas-resource-references";
import { canvasResourceDisplayName, type CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import type { Skill } from "@/services/api/skills";
import { CanvasNodeType } from "@/types/canvas";

function ReferenceGlyph({ reference, iconOnly = false }: { reference: CanvasResourceReference; iconOnly?: boolean }) {
    const { kind } = reference;
    const { sourceType } = reference;
    const Icon = kind === "image" || kind === "character" || sourceType === CanvasNodeType.Image ? Image
        : kind === "video" || sourceType === CanvasNodeType.Video ? Clapperboard : kind === "audio" || sourceType === CanvasNodeType.Audio ? Music2 : FileText;
    const thumbnail = !iconOnly && (kind === "video" || kind === "image" || kind === "character") ? referencePreviewUrl(reference) : undefined;
    return <span className="canvas-launcher-reference-glyph" aria-hidden="true">
        {thumbnail ? <img src={thumbnail} alt="" draggable={false} /> : <Icon size={17} />}
    </span>;
}

export function CanvasLauncherReferences({ references, scope, onLocate, onRemove }: {
    references: CanvasResourceReference[];
    scope: RefObject<HTMLElement | null>;
    onLocate: (ids: string[]) => void;
    onRemove: (id: string) => void;
}) {
    const resolved = useResolvedCanvasResourceReferences(references);
    const [hovered, setHovered] = useState(false);
    const [open, setOpen] = useState(false);
    const [pointedId, setPointedId] = useState<string | null>(null);
    const [focusedId, setFocusedId] = useState<string | null>(null);
    const root = useRef<HTMLDivElement>(null);
    const opener = useRef<HTMLButtonElement>(null);
    const hoverExitTimer = useRef<number>(undefined);
    const id = useId();
    const count = resolved.length;
    const expanded = count > 1 && (hovered || open);
    const previewId = pointedId ?? (expanded ? focusedId : null);
    useEffect(() => () => window.clearTimeout(hoverExitTimer.current), []);
    useLayoutEffect(() => {
        if (!previewId || !resolved.some(reference => reference.nodeId === previewId)) return;
        const node = scope.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(previewId)}"]`);
        if (!node) return;
        node.dataset.canvasAssistantReferencePreview = "true";
        return () => { delete node.dataset.canvasAssistantReferencePreview; };
    }, [previewId, resolved, scope]);
    useLayoutEffect(() => {
        if (!open) return;
        const closeOutside = (event: PointerEvent) => {
            if (event.target instanceof Node && root.current?.contains(event.target)) return;
            setOpen(false);
        };
        window.addEventListener("pointerdown", closeOutside, true);
        return () => window.removeEventListener("pointerdown", closeOutside, true);
    }, [open]);

    const reference = resolved[0];
    if (count === 0 || !reference) return null;
    return <div className="canvas-launcher-node-references" ref={root} data-count={count === 1 ? "one" : "many"}
        onPointerEnter={() => {
            window.clearTimeout(hoverExitTimer.current);
            setHovered(true);
        }}
        onPointerLeave={() => {
            setPointedId(null);
            // Allow the pointer to cross diagonally from the counter to the shelf.
            hoverExitTimer.current = window.setTimeout(() => setHovered(false), 180);
        }}
        onKeyDown={event => {
            if (event.key !== "Escape" || !expanded) return;
            event.stopPropagation();
            window.clearTimeout(hoverExitTimer.current);
            setOpen(false);
            setHovered(false);
            setPointedId(null);
            setFocusedId(null);
            opener.current?.focus({ preventScroll: true });
        }}>
        {count === 1 ? <div className="canvas-launcher-reference-chip"
            onPointerEnter={() => setPointedId(reference.nodeId)} onPointerLeave={() => setPointedId(null)}>
            <button type="button" title={`在画布上定位 ${canvasResourceDisplayName(reference)}`}
                aria-label={`在画布上定位 ${canvasResourceDisplayName(reference)}`} onClick={() => onLocate([reference.nodeId])}>
                <ReferenceGlyph reference={reference} />
            </button>
            <button type="button" className="canvas-launcher-reference-remove" title="移除引用" aria-label={`移除引用 ${canvasResourceDisplayName(reference)}`} onClick={() => onRemove(reference.nodeId)}><X size={12} /></button>
        </div> : <>
            <button type="button" className="canvas-launcher-reference-count" ref={opener}
                aria-label={`已引用 ${count} 个节点`} aria-description="点击定位这些节点" aria-expanded={expanded} aria-controls={expanded ? id : undefined}
                onClick={() => { setOpen(true); onLocate(resolved.map(item => item.nodeId)); }}>
                {expanded ? <span>{count}</span> : <span className="canvas-launcher-stack-face" aria-hidden="true">
                    <ReferenceGlyph reference={resolved[count - 1]} iconOnly />
                </span>}
            </button>
            {expanded ? <div className="canvas-launcher-reference-shelf" id={id} role="group" aria-label="引用的画布节点"><div className="canvas-launcher-reference-items">
                {resolved.map(item => <div key={item.nodeId} className="canvas-launcher-reference-card"
                    data-reference-node-id={item.nodeId} data-active={previewId === item.nodeId || undefined}
                    onPointerEnter={() => setPointedId(item.nodeId)} onPointerLeave={() => setPointedId(null)}
                    onFocus={event => { if (event.target.matches(":focus-visible")) setFocusedId(item.nodeId); }}
                    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedId(null); }}>
                    <button type="button" className="canvas-launcher-reference-locate"
                        aria-label={`在画布上定位 ${canvasResourceDisplayName(item)}`} onClick={() => onLocate([item.nodeId])}>
                        <span className="canvas-launcher-reference-tile"><ReferenceGlyph reference={item} iconOnly /></span>
                    </button>
                    <span className="canvas-launcher-reference-name" aria-hidden="true">{canvasResourceDisplayName(item)}</span>
                    <button type="button" className="canvas-launcher-reference-remove" aria-label={`移除引用 ${canvasResourceDisplayName(item)}`}
                        title="移除引用" onClick={() => onRemove(item.nodeId)}><X size={13} /></button>
                </div>)}
            </div></div> : null}
        </>}
    </div>;
}

export function CanvasLauncherSkillPicker({ skills, loading, error, onClose, onChoose }: {
    skills: Skill[];
    loading: boolean;
    error: boolean;
    onClose: () => void;
    onChoose: (skill: Skill) => void;
}) {
    const [query, setQuery] = useState("");
    const [activeIndex, setActiveIndex] = useState(0);
    const root = useRef<HTMLDivElement>(null);
    const search = useRef<HTMLInputElement>(null);
    const needle = query.trim().toLowerCase();
    const matches = needle ? skills.filter(item => `${item.skillName} ${item.description || ""}`.toLowerCase().includes(needle)) : skills;
    const index = Math.min(activeIndex, matches.length - 1);
    useLayoutEffect(() => {
        search.current?.focus({ preventScroll: true });
    }, []);
    useLayoutEffect(() => {
        root.current?.querySelector("[data-active='true']")?.scrollIntoView({ block: "nearest" });
    }, [index]);
    return <div className="canvas-launcher-skill-picker" role="dialog" aria-label="选择已安装技能" data-canvas-keyboard-scope ref={root}
        onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onClose();
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                if (!matches.length) return;
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                setActiveIndex((index + step + matches.length) % matches.length);
            }
            if (event.key === "Enter" && event.target === search.current) {
                event.preventDefault();
                if (matches[index]) onChoose(matches[index]);
            }
        }}>
        <label><Search size={15} aria-hidden="true" /><input type="search" ref={search} value={query}
            aria-label="搜索已安装技能" placeholder="搜索已安装技能" onChange={event => { setQuery(event.target.value); setActiveIndex(0); }} /></label>
        {matches.length ? <div className="canvas-launcher-skill-results">
            {matches.map((skill, ordinal) => <button type="button" key={skill.skillId} data-active={ordinal === index} onClick={() => onChoose(skill)}>
                {skill.skillName}
            </button>)}
        </div> : <p role="status">{loading ? "正在读取技能…" : error ? "无法读取技能" : needle ? "没有匹配的技能" : "还没有已安装的技能"}</p>}
    </div>;
}
