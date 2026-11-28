import { App, Input, Tooltip } from "antd";
import { ChevronRight, Folder, FolderOpen, Grid2X2, Hash, Plus } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";

import { AppModal } from "@/components/ui/product/app-modal";
import { getCanvasDispatchRoute, setCanvasDispatchRoute } from "@/lib/canvas/canvas-dispatch-route";
import { isEmbeddedRuntime } from "@/lib/embedded-runtime";
import { canvasWorkspaceProjectId, listCanvasWorkspaceProjectRoots } from "@/lib/canvas/canvas-workspace-project";
import { preloadWorkspaceRoute } from "@/lib/workspace-route-modules";
import { createWorkspaceCanvasProject } from "@/services/workspace-project-repository";
import { useCanvasStore, type CanvasProject } from "@/stores/canvas/use-canvas-store";
import { WorkspaceCanvasConversations } from "./workspace-canvas-conversations";

function canvasPath(id: string) {
    return `/canvas/${encodeURIComponent(id)}`;
}

function compareCanvases(left: CanvasProject, right: CanvasProject, rootId: string) {
    if (left.id === rootId) return -1;
    if (right.id === rootId) return 1;
    return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
}

export function WorkspaceProjectTree({ onNavigate }: { onNavigate: () => void }) {
    const { message } = App.useApp();
    const { pathname, search } = useLocation();
    const params = new URLSearchParams(search);
    const hasConversations = !isEmbeddedRuntime();
    const navigate = useNavigate();
    const projects = useCanvasStore((state) => state.projects);
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    const [newProject, setNewProject] = useState(false);
    const [title, setTitle] = useState("");
    const [creatingId, setCreatingId] = useState<string | null>(null);
    const pending = useRef(false);

    const groups = useMemo(() => {
        const canvases = new Map<string, CanvasProject[]>();
        for (const canvas of projects) {
            const key = canvasWorkspaceProjectId(canvas);
            const group = canvases.get(key);
            if (group) group.push(canvas);
            else canvases.set(key, [canvas]);
        }
        return listCanvasWorkspaceProjectRoots(projects)
            .map((root) => {
                const id = canvasWorkspaceProjectId(root);
                const items = canvases.get(id) ?? [];
                const updatedAt = items.reduce((latest, canvas) => canvas.updatedAt > latest ? canvas.updatedAt : latest, root.updatedAt);
                return { id, root, updatedAt, items: items.sort((a, b) => compareCanvases(a, b, root.id)) };
            })
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    }, [projects]);

    const createProject = async (group?: { id: string; root: CanvasProject }) => {
        const name = group ? "未命名画布" : title.trim();
        if (!name || pending.current) return;
        pending.current = true;
        setCreatingId(group?.id ?? "");
        try {
            const { id } = await createWorkspaceCanvasProject(name, group?.root.projectId, undefined, group?.id);
            setNewProject(false);
            setExpanded((current) => ({ ...current, [group?.id ?? id]: true }));
            onNavigate();
            navigate(canvasPath(id));
        } catch (error) {
            message.error(error instanceof Error ? error.message : group ? "新建画布失败" : "新建项目失败");
        } finally {
            pending.current = false;
            setCreatingId(null);
        }
    };

    return (
        <section className="workspace-project-tree" aria-label="项目">
            <header className="workspace-project-tree-heading">
                <span>项目</span>
                <div>
                    <Tooltip title="新建项目"><button type="button" aria-label="新建项目" onClick={() => { setTitle(""); setNewProject(true); }}><Plus size={16} aria-hidden /></button></Tooltip>
                    <Tooltip title="全部 Canvas 项目"><Link to="/project" aria-label="全部 Canvas 项目" onClick={onNavigate}><Grid2X2 size={15} aria-hidden /></Link></Tooltip>
                </div>
            </header>
            <ul className="workspace-project-tree-list">
                {groups.map((group) => {
                    const label = group.root.title || "未命名项目";
                    const containsCurrentCanvas = group.items.some((canvas) => canvasPath(canvas.id) === pathname);
                    const open = expanded[group.id] ?? containsCurrentCanvas;
                    return (
                        <li key={group.id}>
                            <div className="workspace-project-tree-row">
                                <button type="button" title={label} aria-expanded={open}
                                    onClick={() => setExpanded((current) => ({ ...current, [group.id]: !open }))}>
                                    {open ? <FolderOpen size={16} aria-hidden /> : <Folder size={16} aria-hidden />}
                                    <span>{label}</span><ChevronRight className="workspace-project-tree-chevron" size={13} aria-hidden />
                                </button>
                                <Tooltip title="新建画布">
                                    <button type="button" className="workspace-project-tree-add" aria-label={`在${label}中新建画布`}
                                        aria-busy={creatingId === group.id} disabled={creatingId !== null} onClick={() => void createProject(group)}><Plus size={16} aria-hidden /></button>
                                </Tooltip>
                            </div>
                            {open ? <ul className="workspace-project-tree-canvases">
                                {group.items.map(canvas => <WorkspaceCanvasRow key={canvas.id} canvas={canvas} rootId={group.id}
                                    current={pathname === canvasPath(canvas.id)} search={params} hasConversations={hasConversations} onNavigate={onNavigate} />)}
                            </ul> : null}
                        </li>
                    );
                })}
            </ul>
            <AppModal open={newProject} title="新建项目" okText="新建" cancelText="取消" width={376}
                confirmLoading={creatingId === ""} okButtonProps={{ disabled: !title.trim() || creatingId !== null }}
                onOk={() => void createProject()} onCancel={() => { if (creatingId !== "") setNewProject(false); }}>
                <Input autoFocus aria-label="项目名称" placeholder="输入项目名称" value={title} maxLength={100}
                    onChange={(event) => setTitle(event.target.value)} onPressEnter={() => void createProject()} />
            </AppModal>
        </section>
    );
}


function WorkspaceCanvasRow({ canvas, rootId, current, search, hasConversations, onNavigate }: {
    canvas: CanvasProject; rootId: string; current: boolean; search: URLSearchParams; hasConversations: boolean; onNavigate: () => void;
}) {
    const id = useId();
    const [expanded, setExpanded] = useState<boolean>();
    const open = expanded ?? current;
    const pathname = canvasPath(canvas.id);
    const params = current ? search : new URLSearchParams();
    const dispatch = hasConversations && current ? getCanvasDispatchRoute(params) : undefined;
    const title = canvas.canvasTitle || (canvas.id === rootId ? "画布 1" : canvas.title) || "未命名画布";
    const label = `${open ? "收起" : "展开"}${title}的会话`;

    return <li>
        <div className="workspace-project-tree-canvas-row">
            <Link to={{ pathname, search: setCanvasDispatchRoute(params).toString() }} title={title}
                aria-current={current && !dispatch ? "page" : undefined} preventScrollReset
                onFocus={() => preloadWorkspaceRoute(pathname)} onPointerEnter={() => preloadWorkspaceRoute(pathname)}
                onClick={() => { if (hasConversations) setExpanded(true); onNavigate(); }}>
                <Hash size={14} aria-hidden /><span>{title}</span>
            </Link>
            {hasConversations ? <button type="button" className="workspace-canvas-conversations-toggle" aria-label={label}
                title={label} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setExpanded(!open)}>
                <ChevronRight className="workspace-project-tree-chevron" size={13} aria-hidden />
            </button> : null}
        </div>
        {hasConversations && open ? <WorkspaceCanvasConversations id={id} canvasId={canvas.id} canvasTitle={title}
            pathname={pathname} current={current} search={params} onNavigate={onNavigate} /> : null}
    </li>;
}
