import { App, Dropdown, Modal, type MenuProps } from "antd";
import { ChevronRight, FolderPlus, LayoutGrid, Paperclip, Plus, Puzzle, Scissors, SquareMousePointer, Video } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { assistantCaptureShortcutLabel, matchesAssistantCaptureShortcut } from "@/lib/assistant-capture-shortcuts";
import { attachmentKind } from "@/services/assistant-attachments";
import type { useAssistantCapture } from "./use-assistant-capture";

type Props = {
    disabled: boolean;
    onFiles?: (files: File[]) => void;
    onOpenSkills?: () => void;
    skillsOpen?: boolean;
    onOpenReferences?: () => void;
    applications?: MenuProps["items"];
    capacity: number;
    capture: ReturnType<typeof useAssistantCapture>;
};

function FolderSelection({ files, capacity, onConfirm, onClose }: {
    files: File[]; capacity: number; onConfirm: (files: File[]) => void; onClose: () => void;
}) {
    const [selected, setSelected] = useState<File[]>(files.length <= capacity ? files : []);
    return <Modal open title="添加本地文件夹" okText={`添加素材（${selected.length}/${capacity}）`} cancelText="取消"
        okButtonProps={{ disabled: !selected.length || selected.length > capacity }}
        onCancel={onClose} onOk={() => { onConfirm(selected); onClose(); }}>
        <p>选择要保存在当前工作区并作为参考的图片、视频或音频。</p>
        <div data-canvas-keyboard-scope className="assistant-folder-list thin-scrollbar">
            {files.map(file => <label key={file.webkitRelativePath || file.name}>
                <input type="checkbox" checked={selected.includes(file)} disabled={!selected.includes(file) && selected.length >= capacity}
                    onChange={event => setSelected(event.target.checked ? [...selected, file] : selected.filter(item => item !== file))}/>
                {file.webkitRelativePath || file.name}
            </label>)}
        </div>
    </Modal>;
}

export function AssistantAddMenu({ disabled, onFiles, onOpenSkills, skillsOpen, onOpenReferences, applications, capacity, capture }: Props) {
    const { message } = App.useApp();
    const fileInput = useRef<HTMLInputElement>(null);
    const folderInput = useRef<HTMLInputElement>(null);
    const [folder, setFolder] = useState<File[]>([]);
    const [open, setOpen] = useState(false);
    const noRoom = !onFiles || capacity < 1;
    const shortcut = useEffectEvent((event: KeyboardEvent) => {
        if (event.repeat || !matchesAssistantCaptureShortcut(event) || event.defaultPrevented) return;
        if (event.code !== "KeyA" && event.code !== "KeyR") return;
        const video = event.code === "KeyR";
        if (video && capture.recording) capture.stopRecording();
        else if (disabled || capture.busy || noRoom || !(video ? capture.recordingSupported : capture.supported)) return;
        else if (video) capture.startRecording();
        else capture.screenshot();
        setOpen(false);
        event.stopPropagation();
        event.preventDefault();
    });
    useEffect(() => {
        const listener = (event: KeyboardEvent) => shortcut(event);
        window.addEventListener("keydown", listener, true);
        return () => window.removeEventListener("keydown", listener, true);
    }, []);
    const items: MenuProps["items"] = [
        { key: "pick", label: "从画布添加", icon: <SquareMousePointer/>, disabled: !onOpenReferences, onClick: onOpenReferences },
        { key: "file", label: "上传附件", icon: <Paperclip/>, disabled: noRoom, onClick: () => fileInput.current?.click() },
        { key: "shot", label: <>截图<kbd>{assistantCaptureShortcutLabel("screenshot")}</kbd></>, icon: <Scissors/>, disabled: noRoom || !capture.supported, onClick: capture.screenshot },
        { key: "record", label: <>录屏<kbd>{assistantCaptureShortcutLabel("recording")}</kbd></>, icon: <Video/>, disabled: noRoom || !capture.recordingSupported, onClick: capture.startRecording },
        { key: "folder", label: "添加本地文件夹", icon: <FolderPlus/>, disabled: noRoom, onClick: () => folderInput.current?.click() },
        { type: "divider" },
        { key: "skills", label: <>技能<ChevronRight size={13} aria-hidden="true"/></>, icon: <Puzzle/>, disabled: !onOpenSkills, onClick: onOpenSkills },
        { type: "divider" },
        { key: "apps", label: "全部应用", icon: <LayoutGrid/>, children: applications, disabled: !applications?.length },
    ];
    return <>
        <input ref={fileInput} type="file" accept="image/*,video/*,audio/*" multiple hidden aria-label="添加参考素材文件"
            onChange={event => { onFiles?.(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
        <input ref={folderInput} type="file" multiple hidden aria-label="添加本地文件夹" {...{ webkitdirectory: "" }}
            onChange={event => {
                const files = Array.from(event.target.files ?? []).filter(file => attachmentKind(file.type) && file.size > 0);
                event.target.value = "";
                if (files.length) setFolder(files);
                else void message.info("文件夹中没有可用的图片、视频或音频");
            }}/>
        {folder.length && onFiles ? <FolderSelection files={folder} capacity={capacity} onConfirm={onFiles} onClose={() => setFolder([])}/> : null}
        <Dropdown trigger={["click"]} placement="topLeft" open={open && !disabled && !capture.busy} onOpenChange={setOpen}
            menu={{ items, onClick: () => setOpen(false) }}
            popupRender={menu => <div data-canvas-keyboard-scope className="assistant-add-menu">{menu}</div>}>
            <button aria-label="添加参考素材" aria-haspopup="menu" aria-expanded={open || Boolean(skillsOpen)}
                data-assistant-skill-trigger type="button" className="canvas-assistant-tool" disabled={disabled || capture.busy}>
                <Plus size={17} aria-hidden="true"/>
            </button>
        </Dropdown>
    </>;
}
