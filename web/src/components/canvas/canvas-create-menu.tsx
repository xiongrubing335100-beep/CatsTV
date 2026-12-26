import { Box, Boxes, Clipboard, Plus, Radio, Redo2, Undo2, Upload, Video } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { isTextEditableTarget } from "@/lib/backspace-navigation-guard";
import { hasCanvasKeyboardHost } from "@/lib/canvas/canvas-keyboard-scope";
import { CANVAS_CREATE_SHORTCUTS, getCanvasCreateCommand } from "@/lib/canvas/canvas-shortcuts";
import { formatShortcutLabel } from "@/lib/keyboard-shortcuts";
import { CanvasNodeType } from "@/types/canvas";
import "./canvas-create-menu.css";

export type CanvasCreateCommand = {
    id: string;
    label: string;
    icon: ReactNode;
    badge?: string;
    disabledReason?: string;
    section: "node" | "workflow" | "project" | "resource";
    onClick: () => void;
};

function TextIcon() {
    return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden>
            <path d="M3 3Q1.5 3.5 1.5 6H3V5.5M7.5 3Q6 3.5 6 6H7.5V5.5M10 4H15M10 7H15M4 10H15M4 13H15" />
        </svg>
    );
}

function ImageIcon() {
    return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="2.5" />
            <path d="M1.5 10.5 5 7a1 1 0 0 1 1.5 0l4.5 4.5m-2-2 1.3-1.3a1 1 0 0 1 1.4 0l3 3" />
            <circle cx="10.75" cy="4.75" r=".8" stroke="none" fill="currentColor" />
        </svg>
    );
}

function SequenceIcon() {
    return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
            <rect x="1.25" y="2.5" width="13.5" height="11" rx="2.5" />
            <path d="M1.5 6h13M6 2.5 4.5 6m5-3.5L8 6m5-3.5L11.5 6" />
        </svg>
    );
}

// 右键与加号共用同一份顺序，连线菜单单独遵守端口的输入限制。
const nodeItems = [
    { id: CanvasNodeType.Text, label: "文本", icon: <TextIcon />, hint: "剧本、文案、提示词", shortcut: CANVAS_CREATE_SHORTCUTS.text },
    { id: CanvasNodeType.Image, label: "图片", icon: <ImageIcon />, hint: "宣传图、海报、封面", shortcut: CANVAS_CREATE_SHORTCUTS.image },
    { id: CanvasNodeType.Video, label: "视频", icon: <Video />, hint: "短片、广告、动态镜头", shortcut: CANVAS_CREATE_SHORTCUTS.video },
    { id: CanvasNodeType.Audio, label: "音频", icon: <Radio />, hint: "配乐、音效、配音" },
    { id: CanvasNodeType.Sequence, label: "序列", icon: <SequenceIcon />, hint: "编排图片、视频和音频" },
    { id: CanvasNodeType.Director, label: "3D 导演台", icon: <Box />, hint: "场景、演员、机位" },
    { id: CanvasNodeType.Previs, label: "AI 白模预演", icon: <Boxes />, hint: "表演、摄影与复核" },
] as const;
const uploadItem = { id: "upload", label: "上传", icon: <Upload />, shortcut: CANVAS_CREATE_SHORTCUTS.upload } as const;

type CreateId = typeof nodeItems[number]["id"] | "upload";
type MenuProps = {
    onChoose: (id: CreateId) => void;
    canvas?: {
        onAdd: () => void;
        onUndo: () => void;
        onRedo: () => void;
        onPaste: () => void;
        selectionAction?: Pick<CanvasCreateCommand, "label" | "icon" | "onClick">;
        canUndo: boolean;
        canRedo: boolean;
        canPaste: boolean;
    };
    withUpload?: boolean;
};

export function CanvasCreateMenu({ onChoose, canvas, withUpload }: MenuProps) {
    const list = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
                isTextEditableTarget(event.target) || isTextEditableTarget(document.activeElement) || hasCanvasKeyboardHost()) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                const rows = Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button:enabled") ?? []);
                if (!rows.length) return;
                event.preventDefault();
                const index = rows.findIndex(row => row === document.activeElement);
                const step = event.key === "ArrowDown" ? 1 : -1;
                const next = index < 0 ? (step > 0 ? 0 : rows.length - 1) : (index + step + rows.length) % rows.length;
                rows[next].focus();
                return;
            }
            const id = getCanvasCreateCommand(event);
            if (!id) return;
            event.preventDefault();
            onChoose(id);
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [onChoose]);

    if (canvas) {
        return (
            <div ref={list} className="canvas-quick-list" role="group" aria-label="画布操作" data-variant="actions">
                <CanvasMenuRow {...uploadItem} onClick={() => onChoose("upload")} />
                <CanvasMenuRow label="添加节点" icon={<Plus />} onClick={canvas.onAdd} />
                <hr />
                <CanvasMenuRow label="撤销" icon={<Undo2 />} shortcut={formatShortcutLabel("⌘Z")} disabled={!canvas.canUndo} onClick={canvas.onUndo} />
                <CanvasMenuRow label="重做" icon={<Redo2 />} shortcut={formatShortcutLabel("⇧⌘Z")} disabled={!canvas.canRedo} onClick={canvas.onRedo} />
                <hr />
                <CanvasMenuRow label="粘贴" icon={<Clipboard />} shortcut={formatShortcutLabel("⌘V")} disabled={!canvas.canPaste} onClick={canvas.onPaste} />
                {canvas.selectionAction && <CanvasMenuRow {...canvas.selectionAction} />}
            </div>
        );
    }

    const title = withUpload ? "添加节点" : "添加";
    return (
        <div ref={list} className="canvas-quick-list" role="group" aria-label={title}>
            <header>{title}</header>
            {nodeItems.map(item => <CanvasMenuRow key={item.id} {...item} onClick={() => onChoose(item.id)} />)}
            {withUpload && <CanvasMenuRow {...uploadItem} onClick={() => onChoose("upload")} />}
        </div>
    );
}

export function canvasCreateMenuHeight(addOpen: boolean, hasSelectionAction: boolean) {
    // 添加菜单含标题和行间距。操作菜单含两条分隔线。
    return addOpen ? 32 + nodeItems.length * 38 : 28 + (hasSelectionAction ? 6 : 5) * 34;
}

export function CanvasMenuRow({ id, label, icon, hint, shortcut, disabled, disabledReason, onClick }: {
    id?: string;
    label: string;
    icon: ReactNode;
    hint?: string;
    shortcut?: string;
    disabled?: boolean;
    disabledReason?: string;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            data-onboarding={id === CanvasNodeType.Image ? "image-option" : undefined}
            className="canvas-quick-row"
            disabled={disabled || Boolean(disabledReason)}
            aria-label={label}
            aria-description={disabledReason ?? hint}
            title={disabledReason || undefined}
            onClick={onClick}
        >
            <span className="canvas-quick-icon" aria-hidden>{icon}</span>
            <span className="canvas-quick-label">{label}{hint && <small>{hint}</small>}</span>
            {shortcut && <kbd aria-hidden>{shortcut}</kbd>}
        </button>
    );
}
