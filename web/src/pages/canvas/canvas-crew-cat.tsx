import { Check, CircleAlert, CirclePause, Clock3 } from "lucide-react";
import { AgentAvatar } from "@/components/canvas/canvas-agent-avatar";
import type { GoalTaskStatus } from "@/services/api/assistant-goal-team";
import { crewNames, type CrewJob, type CrewState } from "./canvas-crew-jobs";
import "./canvas-crew.css";

const avatarState = {
    working: "running", waiting: "reviewing", queued: "pending", confirm: "reviewing",
    issue: "failed", done: "completed", stopped: "cancelled",
} satisfies Record<CrewState, GoalTaskStatus>;

export function CrewCat({ job }: { job: CrewJob }) {
    return <span className="canvas-crew-cat" aria-hidden="true" data-role={job.role} data-state={job.state}>
        <AgentAvatar role={job.role} state={avatarState[job.state]}/>
    </span>;
}

function CrewStatus({ state }: { state: CrewState }) {
    if (state === "working" || state === "waiting") return <span className="canvas-crew-pulse" aria-hidden="true"><i/><i/><i/></span>;
    const Icon = state === "done" ? Check : state === "issue" ? CircleAlert :
        state === "confirm" || state === "stopped" ? CirclePause : Clock3;
    return <Icon size={14} aria-hidden="true"/>;
}

export function CrewRows({ rows }: { rows: CrewJob[] }) {
    return <div className="canvas-crew-rows" role="list" aria-label="协作进度">
        {rows.map(job => <div key={job.role} className="canvas-crew-row" role="listitem"
            data-crew-source={job.role} data-state={job.state}>
            <CrewCat job={job}/>
            <span className="canvas-crew-name">{crewNames[job.role]}</span>
            <span className="canvas-crew-label" title={job.label}>{job.label}</span>
            <CrewStatus state={job.state}/>
        </div>)}
    </div>;
}
