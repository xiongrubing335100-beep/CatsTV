import { canvasAgentTaskKey, canvasGoalTaskAvatar, type CanvasAgentWork } from "@/components/canvas/canvas-agent-motion";
import type { AssistantGoalProject, AssistantTurn } from "@/services/api/agent-assistant";
import type { GoalTask, GoalTaskRole, GoalTeam } from "@/services/api/assistant-goal-team";
import type { CanvasNodeData } from "@/types/canvas";
import type { AssistantActivity } from "./canvas-assistant-activity";

export const crewNames = {
    super: "Super Agent", writer: "编剧猫", visual: "美术猫", sound: "声音猫", director: "导演猫",
    editor: "剪辑猫", reviewer: "审片猫", layout: "排版猫", generalist: "通用猫",
} satisfies Record<GoalTaskRole | "super", string>;
export type CrewRole = keyof typeof crewNames;
export type CrewState = "working" | "waiting" | "queued" | "confirm" | "issue" | "done" | "stopped";
export type CrewJob = {
    role: CrewRole;
    state: CrewState;
    label: string;
    nodeId?: string;
};
type Nodes = ReadonlyMap<string, CanvasNodeData>;

const roleForKind: Record<string, CrewRole> = {
    text: "writer", markdown: "writer", script: "writer", image: "visual", audio: "sound", video: "director",
};
const stateForTeam: Record<GoalTask["status"], CrewState> = {
    pending: "queued", running: "working", reviewing: "working", revising: "working",
    completed: "done", failed: "issue", blocked: "issue", cancelled: "stopped",
};

function taskLabel(state: CrewState, title: string) {
    switch (state) {
        case "queued": return "待开始 · " + title;
        case "confirm": return "等待确认 · " + title;
        case "issue": return "受阻 · " + title;
        case "stopped": return "已停止 · " + title;
        default: return title;
    }
}

export function teamJobs(team: GoalTeam | undefined, live: boolean): CrewJob[] {
    if (!team) return [];
    return team.tasks.flatMap<CrewJob>(task => {
        const role = task.role;
        // Reviewers have their own review status, not an extra node assignment.
        if (role === "reviewer" || !Object.hasOwn(crewNames, role)) return [];
        let state = stateForTeam[task.status];
        if (!state) return [];
        if (state === "queued" || state === "working") {
            if (team.status === "cancelled") state = "stopped";
            else if (team.status === "failed") state = "issue";
            else if (!live || team.status !== "running") return [];
        }
        const nodeId = task.media?.nodeId ?? task.deliveryRef?.nodeId ??
            team.nodeBindings?.find(b => b.taskId === task.id && (!task.version || task.version === b.version))?.nodeId ??
            task.artifactRefs?.find(a => a.kind === "node")?.id;
        const label = task.status === "reviewing" && state === "working" ? "核对 · " + task.title :
            task.status === "revising" && state === "working" ? "修改 · " + task.title : taskLabel(state, task.title);
        return [{ role, state, label, nodeId }];
    });
}

// The collaboration stream can be ahead of the polled project. It may supply a
// position during a new revision, never revive a paused or terminal task.
export function projectJobs(project: AssistantGoalProject, presence: ReadonlyMap<string, CanvasAgentWork>): CrewJob[] {
    return project.tasks.flatMap<CrewJob>(task => {
        if (task.kind === "analysis") return [];
        const item = presence.get(canvasAgentTaskKey(project.id, task.id));
        const same = item?.revision === undefined || task.revision === undefined || item.revision === task.revision;
        const live = same ? item : undefined;
        const role = canvasGoalTaskAvatar(task.kind);
        const nodeId = task.output?.nodeId ?? live?.targetNodeId ?? task.targetNodeId;
        let state: CrewState;
        if (task.status === "failed" || task.status === "blocked") state = "issue";
        else if (task.status === "completed") state = "done";
        else if (project.status !== "running" || project.paused) state = "stopped";
        else if (task.mediaStatus === "pending") state = "confirm";
        else if (task.offlineRetryAt || task.mediaStatus === "submitted") state = "waiting";
        else if (live?.phase === "done") state = "done";
        else if (task.status === "running" || live?.phase) state = "working";
        else state = "queued";
        const label = state === "working" && live?.phase ? live.bubbleText :
            state === "waiting" ? task.offlineRetryAt ? "等待重试" : "已提交，等待结果" :
                state === "stopped" && project.paused ? "已暂停 · " + task.title : taskLabel(state, task.title);
        return [{ role, state, label, nodeId }];
    });
}

export function writeJobs(ids: string[], nodes: Nodes): CrewJob[] {
    return ids.flatMap<CrewJob>(nodeId => {
        const node = nodes.get(nodeId);
        if (!node) return [];
        // A tool write is not proof of a generated image, sound or video.
        const role = roleForKind[node.type];
        if (!role) return [];
        const title = node.title?.trim();
        const label = title ? "已写入「" + title + "」" : "已写入节点";
        return [{ role, state: "done", label, nodeId }];
    });
}

export function changedNodes(turn: AssistantTurn, canvasId: string) {
    const changes = turn.change?.canvasChanges;
    const local = changes?.length ? changes.find(change => change.canvasId === canvasId) : turn.change;
    if (!local) return [];
    return [...new Set([...(local.createdNodeIds ?? []), ...(local.updatedNodeIds ?? [])])].filter(id =>
        !local.deletedNodeIds?.includes(id) && !turn.specialistWrites?.some(w => w.undone && w.nodeIds.includes(id)));
}

export function liveCrewJobs(canvasId: string, nodes: Nodes, activity: AssistantActivity | undefined,
    team: GoalTeam | undefined, references: readonly string[], reconnecting: boolean) {
    const jobs = teamJobs(team, true);
    const receipt = activity?.canvas;
    if (receipt?.canvasId === canvasId) {
        const bound = new Set(jobs.map(job => job.nodeId));
        jobs.push(...writeJobs(receipt.nodeIds.filter(id => !bound.has(id)), nodes));
    }
    const last = activity?.steps.at(-1);
    const preview = activity?.draftPrompt;
    if (preview && !reconnecting) {
        const role = roleForKind[preview.kind];
        const media = { image: "图片", video: "视频", audio: "音频" }[preview.kind];
        if (role) jobs.push({ role, state: "working", label: "正在写" + media + "提示词" });
    }
    const tool = last?.tool ?? "";
    if (last && (last.phase === "tool" || last.phase === "business") && last.stage !== "delegating") {
        const role = tool.startsWith("canvas_script_") ? "writer" :
            tool.startsWith("canvas_timeline_") || last.stage === "rendering" ? "director" : undefined;
        if (role && !jobs.some(job => job.role === role && job.state === "working")) {
            jobs.push({ role, label: last.label, state: last.state === "attention" ? "issue" : "working" });
        }
    }
    if (!jobs.length && references.length && !reconnecting && last?.state !== "attention") {
        const nodeId = references.find(id => nodes.has(id));
        if (nodeId) jobs.push({ role: "super", nodeId, state: last?.state === "waiting" ? "waiting" : "working", label: "本轮引用" });
    }
    return reconnecting ? jobs.map<CrewJob>(job => job.state === "working" || job.state === "queued"
        ? { ...job, state: "waiting", label: "正在重新读取任务状态" } : job) : jobs;
}

export const activeCrewJob = (job: CrewJob) => job.state === "working" || job.state === "waiting";
export const settledCrewJob = (job: CrewJob) => job.state === "done" || job.state === "stopped";

// Keep parallel roles separate. Only count real job receipts, never model
// output guesses or requested image quantities.
export function crewRows(jobs: readonly CrewJob[]) {
    const groups = new Map<CrewRole, CrewJob[]>();
    for (const job of jobs) {
        const group = groups.get(job.role) ?? [];
        group.push(job);
        groups.set(job.role, group);
    }
    return Array.from(groups.values(), group => {
        const focus = group.find(activeCrewJob) ?? group.find(job => job.state === "issue") ??
            group.find(job => job.state === "confirm") ?? group.find(job => job.state === "queued") ?? group.at(-1)!;
        if (group.length < 2) return focus;
        const done = group.filter(job => job.state === "done").length;
        const issues = group.filter(job => job.state === "issue").length;
        const active = group.filter(activeCrewJob).length;
        const queued = group.filter(job => job.state === "queued").length;
        const progress = active > 1 ? `${active} 项进行中` : focus.label;
        const queue = queued && active ? ` · ${queued} 项排队` : "";
        const label = done === group.length ? `已完成 ${done} 项` :
            `${progress}${queue} · 完成 ${done}/${group.length}` + (issues && activeCrewJob(focus) ? ` · ${issues} 项受阻` : "");
        return { ...focus, label };
    });
}
