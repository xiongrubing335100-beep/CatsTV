import writerAvatar from "@/assets/agent-avatars/writer.png";
import directorAvatar from "@/assets/agent-avatars/director.png";
import visualAvatar from "@/assets/agent-avatars/visual.png";
import editorAvatar from "@/assets/agent-avatars/editor.png";
import soundAvatar from "@/assets/agent-avatars/sound.png";
import reviewerAvatar from "@/assets/agent-avatars/reviewer.png";
import type { GoalTaskRole, GoalTaskStatus } from "@/services/api/assistant-goal-team";
import "./canvas-agent-avatar.css";

const AVATARS = {
    writer: writerAvatar, director: directorAvatar, visual: visualAvatar, editor: editorAvatar,
    sound: soundAvatar, reviewer: reviewerAvatar, layout: visualAvatar, generalist: writerAvatar,
} satisfies Record<GoalTaskRole, string>;

export function AgentAvatar({ role, state, live }: {
    role: GoalTaskRole; state: GoalTaskStatus | "idle"; live?: boolean;
}) {
    return <span className="canvas-team-avatar" data-role={role} data-state={state}
        data-live={live || undefined} aria-hidden="true">
        <span className="canvas-team-pose">
            <span className="canvas-team-frame">
                <img src={AVATARS[role] ?? writerAvatar} width={64} height={16} alt="" draggable={false} />
            </span>
        </span>
    </span>;
}
