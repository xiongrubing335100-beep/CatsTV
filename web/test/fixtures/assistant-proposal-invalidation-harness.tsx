import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { App } from "antd";
import { QueryClientProvider } from "@tanstack/react-query";
import { useRef } from "react";
import { appQueryClient } from "@/lib/query-client";
import { useCanvasAssistant } from "@/pages/canvas/use-canvas-assistant";
import { useCanvasAssistantProposal } from "@/pages/canvas/use-canvas-assistant-proposal";
import { CanvasAssistantSidebar } from "@/pages/canvas/canvas-assistant-sidebar";
import { recordConfirmedCanvasCommit } from "@/services/canvas-operation-journal";
import { readLocalCanvasProjectFromBackend } from "@/services/local-workspace-repository";
import { hydrateModelConfig } from "@/services/model-config-repository";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { normalizeConfigSnapshot, useConfigStore } from "@/stores/use-config-store";
import { localWorkspaceConfig } from "@/lib/user-session";
import "@/pages/canvas/canvas-assistant-sidebar.css";

const settings = await hydrateModelConfig();
const params = new URLSearchParams(location.search);
const project = params.has("specialist") ? await readLocalCanvasProjectFromBackend("proposal-test") : undefined;
if (project) {
    useConfigStore.getState().replaceConfig(localWorkspaceConfig(normalizeConfigSnapshot({ config: settings.config }).config));
    await recordConfirmedCanvasCommit(project);
    useCanvasStore.setState({ projects: [project], hydrated: true });
}
function Harness() {
    const assistant = useCanvasAssistant({ canvasId: "proposal-test" });
    const nodesRef = useRef(project?.nodes ?? []);
    const connectionsRef = useRef(project?.connections ?? []);
    const browserSubmissions = useRef(0);
    const { runAssistantProposal, retryAssistantProductionTarget, assistantProposalFeedback, runningProposalIds } = useCanvasAssistantProposal({
        projectId: assistant.canvasId, addedSkills: [], nodesRef, connectionsRef,
        handledProposals: assistant.handledProposals, markProposalHandled: assistant.markProposalHandled,
        handleGenerateNode: async () => { browserSubmissions.current++; },
        continuationSessionId: assistant.sessionId, continuePlan: params.has("continuePlan"),
    });
    Object.assign(window, { proposalFixture: { refresh: assistant.reloadHistory, browserSubmissions: () => browserSubmissions.current,
        canvasRevision: () => useCanvasStore.getState().projects.find(project => project.id === assistant.canvasId)?.revision } });
    return <App><div style={{ height: "100vh", display: "flex" }}>
        <CanvasAssistantSidebar assistant={assistant} canvasTitle="提案有效性测试" dockable readOnly={false} selectedNodeIds={[]} references={[]}
            proposalFeedback={assistantProposalFeedback} runningProposalIds={runningProposalIds}
            onRetryProductionTarget={retryAssistantProductionTarget}
            nodes={params.has("withCanvasNodes") ? nodesRef.current : undefined}
            onLocateNodes={() => {}} onRunProposal={runAssistantProposal} onOpenModelSettings={() => {}} />
    </div></App>;
}
createRoot(document.getElementById("root")!).render(<MemoryRouter><QueryClientProvider client={appQueryClient}><Harness /></QueryClientProvider></MemoryRouter>);
