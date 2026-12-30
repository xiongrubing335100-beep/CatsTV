import { useEffect } from "react";
import { Diamond, Loader2, X } from "lucide-react";
import { VideoDock, type VideoPanelProps } from "./VideoDock";
import { useCanvasVideoJob } from "./useCanvasVideoJob";
import "./jimengInterpolation.css";

export default function InterpolationPanel(props: VideoPanelProps) {
    const { target: fps, setTarget: setFps, job, busy, error, run, knownFps } = useCanvasVideoJob(props, "interpolate");
    const onClose = props.close;
    const pending = job?.phase === "submitted" || job?.phase === "confirmation";
    useEffect(() => {
        if (!busy && !pending && knownFps >= 30 && knownFps < 60 && fps === "30") setFps("60");
    }, [knownFps, fps, busy, pending, setFps]);
    const reached = Number(knownFps) >= Number(fps);
    const status =
        error ||
        (busy
            ? "即梦正在处理…"
            : job?.phase === "confirmation"
              ? `本次最多 ${job.ceiling} 积分，点击确认后继续。`
              : job?.phase === "submitted"
                ? "补帧处理中，可关闭面板后恢复查询。"
                : job?.phase === "succeeded"
                  ? "补帧已完成，点击确认添加到画布。"
                  : reached
                    ? `视频帧率已达到 ${fps} FPS。`
                    : "");
    return (
        <VideoDock panel={props} busy={busy}>
            <div
                className="jm-interpolation-host nodrag nopan nowheel"
                data-jimeng-interpolation-panel
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
            >
                <div>
                    <div className="jm-interpolation-toolbar" role="toolbar" aria-label="即梦 CLI 补帧">
                        <span className="jm-interpolation-label">
                            <Diamond size={15} />
                            补帧
                        </span>
                        <div className="jm-interpolation-options" role="group" aria-label="目标帧率">
                            {(["30", "60"] as const).map((value) => (
                                <button key={value} aria-label={`${value} FPS`} aria-pressed={fps === value} disabled={busy || pending || Number(knownFps) >= Number(value)} onClick={() => setFps(value)}>
                                    {value} FPS
                                </button>
                            ))}
                        </div>
                        <button className="jm-interpolation-confirm" disabled={busy || (!pending && reached)} onClick={() => void run(job?.phase === "confirmation")}>
                            {busy ? <Loader2 size={16} className="animate-spin" aria-label="处理中" /> : job?.phase === "submitted" ? "查询" : "确认"}
                        </button>
                    </div>
                    <button className="jm-interpolation-close" aria-label="关闭补帧" onClick={onClose}>
                        <X size={14} />
                    </button>
                    {status && (
                        <p className="jm-interpolation-status" role={error ? "alert" : "status"}>
                            {status}
                        </p>
                    )}
                </div>
            </div>
        </VideoDock>
    );
}
