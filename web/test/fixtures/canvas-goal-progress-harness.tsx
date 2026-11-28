import { QueryClientProvider } from "@tanstack/react-query";
import { App } from "antd";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useSearchParams } from "react-router";
import { CanvasNodeActionContext } from "@/components/canvas/canvas-node-action-context";
import { WorkspaceProjectTree } from "@/components/layout/workspace-project-tree";
import { useCanvasStore, type CanvasProject } from "@/stores/canvas/use-canvas-store";
import { NodeExternalHeader } from "@/components/canvas/node-external-header";
import { canvasThemes } from "@/lib/canvas-theme";
import { contributeSlot } from "@/lib/plugins/slot-registry";
import { appQueryClient } from "@/lib/query-client";
import { fetchingTaskOutcome, readyTaskOutcome } from "@/lib/task-outcome";
import { getCanvasDispatchRoute, setCanvasDispatchRoute, type CanvasConversationRoute } from "@/lib/canvas/canvas-dispatch-route";
import { CanvasDispatchPanel } from "@/pages/canvas/canvas-dispatch-panel";
import { CanvasAssistantSidebar } from "@/pages/canvas/canvas-assistant-sidebar";
import { useCanvasDeliveryReviewPanel } from "@/pages/canvas/canvas-workbench-assistant";
import { useCanvasAssistant } from "@/pages/canvas/use-canvas-assistant";
import { recordConfirmedCanvasCommit } from "@/services/canvas-operation-journal";
import { configureApiRuntime } from "@/services/api/request";
import { hydrateModelConfig } from "@/services/model-config-repository";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import "@/styles/theme-tokens.css";
import "@/styles/globals/foundation/semantic-tokens.css";
import "@/styles/globals/foundation/component-tokens-and-base.css";

const params = new URLSearchParams(location.search);
const theme = canvasThemes[params.has("dark") ? "dark" : "light"];
const stream = params.has("stream");
const dispatchFixture = params.has("dispatchFixture");
const treeFixture = params.has("treeFixture");
const canvasId = params.has("media") ? "media" : params.has("live") ? "live" : stream ? "stream" : "canvas";
document.documentElement.classList.toggle("dark", params.has("dark"));
configureApiRuntime(location.origin + "/api", "fixture-desktop");
if (stream || dispatchFixture) await hydrateModelConfig();
contributeSlot("goal-progress-fixture", "canvas.sidePanel", {
    id: "fixture-panel", title: "测试插件", component: () => <p>插件任务面板</p>,
});

const fixtures = canvasId === "media" ? ["passed", "failed"].map(id => ({
    id, type: CanvasNodeType.Video, title: `样片 ${id}`, metadata: { taskId: `job-${id}`, taskOutcome: readyTaskOutcome() },
})) : [
    { id: "in-flight", type: CanvasNodeType.Image, title: "港口", metadata: { taskId: "job", taskOutcome: fetchingTaskOutcome() } },
    { id: "waiting", type: CanvasNodeType.Text, title: "审稿", metadata: { content: "原稿" } },
    { id: "script", type: CanvasNodeType.Text, title: "审稿", metadata: { content: "原稿" } },
    { id: "lookalike", type: CanvasNodeType.Text, title: "审稿", metadata: { content: "原稿" } },
];
const nodes: CanvasNodeData[] = fixtures.map((node, index) => ({ ...node, position: { x: 330, y: 50 + 96 * index }, width: 245, height: 62 }));

if (treeFixture) {
    const canvas: CanvasProject = {
        id: canvasId, revision: 1, title: "短片项目", canvasTitle: "开场画布", createdAt: "2026-11-20", updatedAt: "2026-11-20",
        nodes, connections: [], chatSessions: [], activeChatId: null, directorScenes: [],
        backgroundMode: "dots", showImageInfo: false, viewport: { x: 47, y: 36, k: 1.11 },
    };
    await recordConfirmedCanvasCommit(canvas);
    useCanvasStore.setState({ projects: [canvas, {
        ...canvas, id: "other", workspaceProjectId: canvasId, canvasTitle: "空白画布",
    }] });
}

function Harness() {
    const [search, setSearch] = useSearchParams();
    const conversation = dispatchFixture ? getCanvasDispatchRoute(search) : undefined;
    const route = conversation?.kind === "main" ? undefined : conversation;
    const go = (next?: CanvasConversationRoute) => setSearch(current => setCanvasDispatchRoute(current, next));
    const openMain = () => { go({ kind: "main" }); assistant.setOpen(true); };
    const assistant = useCanvasAssistant({ canvasId, initialOpen: stream || dispatchFixture, observeHistory: Boolean(route) });
    const [selected, setSelected] = useState("lookalike");
    const { panel, dispatch, taskDiscussion, onGoalTaskLocated, ...nodeActions } =
        useCanvasDeliveryReviewPanel(canvasId, assistant, nodes, true, () => assistant.setOpen(true), dispatchFixture ? {
            load: Boolean(route) || treeFixture, openTask: ({ sessionId, turnId, taskId }) => go(turnId ? { kind: "task", sessionId, turnId, taskId } : { kind: "hub" }),
        } : undefined);
    return <main style={{ position: "relative", height: "100vh", marginLeft: treeFixture ? 255 : 0 }}>
        {treeFixture ? <nav style={{ position: "absolute", left: -255, width: 245 }} aria-label="工作区">
            <WorkspaceProjectTree onNavigate={() => {}} />
        </nav> : null}
        {stream ? <button type="button" style={{ position: "absolute", right: 0 }}
            onClick={() => void assistant.send("制作开场素材", [], [], { agentMode: "super" })}>启动测试回合</button> : null}
        {assistant.open || conversation?.kind === "main" ? <CanvasAssistantSidebar assistant={assistant} canvasTitle="短片画布" dockable={false} readOnly={false}
            hidden={Boolean(route)} onOpenDispatch={dispatchFixture ? () => go({ kind: "hub" }) : undefined}
            taskDiscussion={taskDiscussion} onGoalTaskLocated={onGoalTaskLocated}
            selectedNodeIds={[selected]} references={[]} onLocateNodes={ids => setSelected(ids[0])}
            onRunProposal={() => {}} onOpenModelSettings={() => {}} /> : null}
        {route ? <CanvasDispatchPanel route={route} data={dispatch} assistant={assistant} dockable={false} readOnly={false} nodes={nodes}
            onNavigate={go} onMain={openMain} onLocateNodes={ids => setSelected(ids[0])} /> : null}
        <CanvasNodeActionContext.Provider value={nodeActions}>
            <div data-fixture-viewport="" data-selection={selected} style={{ position: "absolute", transform: "translate(47px, 36px) scale(1.11)" }}>
                {nodes.map(node => <div key={node.id} data-fixture-node={node.id} onMouseDown={() => setSelected(node.id)}
                    style={{ position: "absolute", left: node.position.x, top: node.position.y, width: node.width, height: node.height }}>
                    <NodeExternalHeader node={node} scale={1.11} active={node.id === selected} editable={false} editing={false} draft=""
                        theme={theme} dimensionLabel={null} onDraftChange={() => {}} onEdit={() => {}} onCommit={() => {}} onCancel={() => {}} />
                </div>)}
            </div>
        </CanvasNodeActionContext.Provider>
        {panel}
    </main>;
}

createRoot(document.getElementById("root")!).render(<BrowserRouter><QueryClientProvider client={appQueryClient}><App><Harness /></App></QueryClientProvider></BrowserRouter>);
