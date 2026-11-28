import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { App } from "antd";
import { AgentConnectPanel } from "@/pages/agents/agent-connect-panel";
import { CanvasNodeActionContext } from "@/components/canvas/canvas-node-action-context";
import { CanvasNodeStarter } from "@/components/canvas/canvas-node-starter";
import { useCanvasAssistant } from "@/pages/canvas/use-canvas-assistant";
import { CanvasAssistantSidebar } from "@/pages/canvas/canvas-assistant-sidebar";
import { CanvasAssistantLauncher, useCanvasAssistantLauncher } from "@/pages/canvas/canvas-workbench-assistant";
import { useCanvasNodeHandoff } from "@/pages/canvas/use-canvas-node-handoff";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { configureApiRuntime } from "@/services/api/request";
import { hydrateModelConfig } from "@/services/model-config-repository";
import { resourceFileUrl, resourceStorageKey } from "@/services/api/resources";
import { useAssetStore } from "@/stores/use-asset-store";
import { appQueryClient } from "@/lib/query-client";
import { assetLibraryQueryKey } from "@/components/assets/asset-view-session";
import { isNativeDesktopRuntime } from "@/lib/runtime-mode";
import { readAssistantInputDraft } from "@/services/assistant-attachments";
import type { CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import "@/pages/canvas/canvas-assistant-sidebar.css";
import "@/components/canvas/canvas-workbench-controls.css";

configureApiRuntime(location.origin + "/api", "synthetic-desktop-preview");
await hydrateModelConfig();
const initialAssetQuery = assetLibraryQueryKey("fixture");
const changedCanvases: string[] = [], changedNodes: string[][] = [], locatedNodes: string[][] = [];
const references: CanvasResourceReference[] = [
    { id: "node:n1", nodeId: "n1", kind: "image", label: "画布人像", title: "画布人像", active: true, storageKey: resourceStorageKey("existing"), previewUrl: resourceFileUrl("existing") },
    { id: "node:n2", nodeId: "n2", kind: "video", label: "雨夜片段", title: "雨夜片段", active: true },
];
const handoffNodes: CanvasNodeData[] = [
    { id: "n1", type: CanvasNodeType.Image, title: "图片" },
    { id: "n2", type: CanvasNodeType.Video, title: "视频" },
    { id: "n3", type: CanvasNodeType.Text, title: "文字" },
    { id: "n4", type: CanvasNodeType.Audio, title: "音频" },
].map(node => ({ ...node, position: { x: 0, y: 0 }, width: 240, height: 180 }));
appQueryClient.setQueryData(initialAssetQuery, { total: 0 });
Object.assign(window, { assistantInputFixture: {
    assets: () => useAssetStore.getState().assets.map(asset => ({ id: asset.id, title: asset.title, kind: asset.kind, data: asset.data })),
    draft: () => readAssistantInputDraft("input-canvas"),
    nativeLocal: isNativeDesktopRuntime,
    libraryInvalidated: () => appQueryClient.getQueryState(initialAssetQuery)?.isInvalidated,
    changedCanvases: () => [...changedCanvases],
    changedNodes: () => [...changedNodes],
    locatedNodes: () => [...locatedNodes],
} });
function Harness() {
    const [externalOpen, setExternalOpen] = useState(false);
    const [selection, setSelection] = useState<string[]>([]);
    const params = new URLSearchParams(location.search);
    const inline = params.has("inline");
    const workbench = params.has("workbench");
    const assistant = useCanvasAssistant({ canvasId: "input-canvas", initialOpen: !inline, onCanvasChanged: (canvasId, nodeIds) => { changedCanvases.push(canvasId); changedNodes.push(nodeIds); } });
    const surface = useRef<HTMLDivElement>(null);
    const open = () => assistant.setOpen(true);
    const handoff = useCanvasNodeHandoff(assistant, open, () => {});
    const launch = useCanvasAssistantLauncher(surface, inline, open, "input-canvas", selection);
    const { send, reloadHistory } = assistant;
    useEffect(() => {
        Object.assign((window as any).assistantInputFixture, { reloadHistory, sendIfIdle: (sessionId: string) =>
            send("核对已绑定节点", [], [], { agentMode: "super" }, { onlyWhenIdleInSession: sessionId }) });
    }, [reloadHistory, send]);
    if (params.has("externalAgent")) {
        return <App>
            <button type="button" onClick={() => setExternalOpen(true)}>连接外部 Agent</button>
            {externalOpen ? <AgentConnectPanel kind="codex" onClose={() => setExternalOpen(false)} onConfigured={() => {}} verifiedClientIds={[]} onBusyChange={() => {}} /> : null}
        </App>;
    }
    const launcher = <CanvasAssistantLauncher {...launch.composer} assistant={assistant} references={references} onOpen={open}
        onLocateReferences={nodeIds => { locatedNodes.push(nodeIds); }}
        onRemoveCanvasSelection={nodeId => setSelection(current => current.filter(id => id !== nodeId))} />;
    return <App><div ref={surface} data-workbench-controls={workbench || undefined} style={{ height: "100vh", width: "100%", display: "flex" }}>
        {params.has("handoff") ? <div style={{ position: "absolute", right: 0, zIndex: 20 }}>
            <CanvasNodeActionContext.Provider value={{ askAboutNode: handoff }}>
                {handoffNodes.map(node => <div role="group" aria-label={node.title} key={node.id}>
                    <CanvasNodeStarter node={node} media={node.type !== CanvasNodeType.Text}><span>{node.title}</span></CanvasNodeStarter>
                </div>)}
            </CanvasNodeActionContext.Provider>
        </div> : null}
        {assistant.open ? <CanvasAssistantSidebar assistant={assistant} canvasTitle="附件流程验证" dockable readOnly={false}
            nodes={params.has("handoff") ? handoffNodes : undefined}
            onOpenDispatch={params.has("handoff") ? () => {} : undefined}
            selectedNodeIds={[]} references={references}
            onLocateNodes={nodeIds => { locatedNodes.push(nodeIds); }} onRunProposal={() => {}} onOpenModelSettings={() => {}} />
            : <>
                <div data-canvas-viewport style={{ position: "absolute", inset: 0 }} onClick={event => { if (event.target === event.currentTarget) setSelection([]); }}>
                    <div data-node-id="n1" onClick={event => setSelection(current => event.shiftKey ? [...new Set([...current, "n1"])] : ["n1"])} style={{ position: "absolute", top: 100, left: 100, width: 180, height: 100 }}>画布人像</div>
                    <div data-node-id="n2" onClick={event => setSelection(current => event.shiftKey ? [...new Set([...current, "n2"])] : ["n2"])} style={{ position: "absolute", top: 100, left: 320, width: 180, height: 100 }}>雨夜片段</div>
                </div>
                {workbench ? <div className="canvas-main-toolbar canvas-workbench-toolbar" style={{ position: "absolute", insetInline: 16, bottom: 16 }}>
                    <div className="canvas-workbench-create">{launcher}</div>
                </div> : launcher}
            </>}
    </div>
    </App>;
}
createRoot(document.getElementById("root")!).render(<MemoryRouter><QueryClientProvider client={appQueryClient}><Harness /></QueryClientProvider></MemoryRouter>);
