import { Aperture, AudioLines, Brush, Captions, Clapperboard, Crop, Eraser, Film, Images, ShieldCheck, Stamp, Timer, Undo2, Zap } from "lucide-react";
import type { ToolbarTool } from "./canvas-video-toolbar-tools";
import { videoActionGroups, type VideoAction } from "@/mai/video/videoActions";

const icons = {
    视频拆解: Film, 逐帧拉片: Clapperboard,
    视频续写: Film,
    视频局部修改: Brush,
    "即梦 CLI 补帧": Film,
    深度提取: Aperture,
    画幅裁切: Crop,
    时长裁切: Timer,
    时序倒置: Undo2,
    音视频分离: AudioLines,
    视频压缩: Zap,
    动图导出: Images,
    "LUT 调色": Film,
    字幕: Captions,
    视频去字幕: Eraser,
    视频去水印: Stamp,
    隐私打码: ShieldCheck,
    剪辑: Clapperboard,
};
export function videoMenuTools(run: (action: VideoAction) => void): ToolbarTool[] {
    return videoActionGroups.flatMap((group, i) =>
        group.map((label) => {
            const Icon = icons[label];
            return { id: label, label, icon: <Icon size={14} />, section: String(i), group: "primary" as const, order: 0, onClick: () => run(label) };
        }),
    );
}

export function videoFrameTools(run: (action: VideoAction) => void, quick: ToolbarTool[]): ToolbarTool[] {
    return [{ id: "custom", label: "自定义", icon: null, group: "primary", order: 0, onClick: () => run("自定义抽帧") }, { id: "both", label: "提取首尾帧", icon: null, group: "primary", order: 1, onClick: () => run("提取首尾帧") }, ...quick];
}
