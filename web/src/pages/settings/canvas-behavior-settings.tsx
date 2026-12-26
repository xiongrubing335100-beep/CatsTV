import { PRODUCT_NAME } from "@/lib/product-brand";
import { App, Button, Select, Slider, Switch } from "antd";
import { Volume2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { canvasBehaviorRanges, canvasInteractionProfile, currentCanvasInteractionProfile, type CanvasBehavior, type CanvasInteractionMode, type CanvasSoundPreset } from "@/lib/canvas/canvas-behavior";
import { playCanvasTaskSound, saveCanvasTaskSound, unlockCanvasTaskSound } from "@/services/canvas-task-sound";
import { useCanvasBehaviorStore } from "@/stores/canvas/use-canvas-behavior-store";
import { shortcutModifier } from "@/lib/keyboard-shortcuts";
import { useInterfaceLanguage } from "@/stores/use-interface-language";
import "./canvas-behavior-settings.css";

export type CanvasBehaviorSection = "connection" | "canvas" | "interaction" | "node" | "sound";
type Words = readonly [zh: string, en: string];
type ToggleKey = { [K in keyof CanvasBehavior]: CanvasBehavior[K] extends boolean ? K : never }[keyof CanvasBehavior];

function SettingRow({ label, description, children }: { label: string; description?: string; children: ReactNode }) {
    return <div className="account-setting-row canvas-behavior-row">
        <div className="canvas-behavior-copy"><h4>{label}</h4>{description && <p>{description}</p>}</div>
        <div className="canvas-behavior-control">{children}</div>
    </div>;
}

export function CanvasBehaviorSettings({ section }: { section: CanvasBehaviorSection }) {
    const english = useInterfaceLanguage((state) => state.language === "en-US");
    const settings = useCanvasBehaviorStore((state) => state.settings);
    const update = useCanvasBehaviorStore((state) => state.update);
    const text = (words: Words) => words[english ? 1 : 0];
    const toggle = (key: ToggleKey, title: Words, description?: Words, onUpdated?: () => void) => {
        const label = text(title);
        return <SettingRow key={key} label={label} description={description && text(description)}>
            <Switch checked={settings[key]} aria-label={label} onChange={(checked) => { update({ [key]: checked }); onUpdated?.(); }} />
        </SettingRow>;
    };
    const select = <Value extends string>(title: Words, value: Value, options: Array<[Value, Words]>, onChange: (selected: Value) => void, description?: Words) => {
        const label = text(title);
        return <SettingRow label={label} description={description && text(description)}>
            <Select<Value> aria-label={label} value={value} onChange={onChange} options={options.map(([id, words]) => ({ value: id, label: text(words), disabled: id === "custom" }))} />
        </SettingRow>;
    };
    const range = (key: keyof typeof canvasBehaviorRanges, title: Words, display: (value: number) => string, description?: Words) => {
        const label = text(title);
        return <SettingRow label={label} description={description && text(description)}>
            <div className="canvas-behavior-range"><Slider {...canvasBehaviorRanges[key]} value={settings[key]} aria-labelForHandle={label}
                tooltip={{ formatter: (value) => value === undefined ? "" : display(value) }} onChange={(value) => update({ [key]: value })} />
                <output>{display(settings[key])}</output>
            </div>
        </SettingRow>;
    };
    const color = (key: "wireColor" | "backgroundColor", title: Words) => {
        const label = text(title);
        return <SettingRow label={label}>
            <input className="canvas-behavior-color" type="color" aria-label={label} value={settings[key] || (key === "wireColor" ? "#81818C" : "#171717")}
                onChange={(event) => update({ [key]: event.currentTarget.value })} />
            <Button disabled={!settings[key]} onClick={() => update({ [key]: null })}>{text(["默认", "Default"])}</Button>
        </SettingRow>;
    };
    const px = (value: number) => `${Number(value.toFixed(2))} px`;
    const percent = (value: number) => `${value}%`;

    let rows: ReactNode;
    switch (section) {
        case "connection":
            rows = <>
                {toggle("showConnections", ["显示连线", "Show connections"], ["关闭后，仅在选择节点时显示相关连线。", "When off, connections appear for selected nodes."])}
                {toggle("wireTilt", ["连线倾斜反馈", "Connection tilt feedback"], ["拖线接近目标节点时，节点会向指针方向倾斜。", "Tilt the target node toward the pointer when connecting."])}
                {toggle("wireMarquee", ["框选连线", "Select a connection with the marquee"], ["选择框内没有节点时，选中相交的一条可见连线。", "When the marquee contains no nodes, select an intersecting visible connection."])}
                {toggle("wireFlow", ["连线流动动画", "Connection flow animation"])}
                {range("wireWidth", ["连线粗细", "Connection width"], px)}
                {range("wireOpacity", ["连线不透明度", "Connection opacity"], (value) => percent(Math.round(value * 100)))}
                {range("wireHitWidth", ["连线点击范围", "Connection hit area"], px)}
                {color("wireColor", ["连线颜色", "Connection color"])}
            </>;
            break;
        case "canvas":
            rows = <>
                {toggle("followNewNodes", ["画布跟随", "Follow new nodes"], ["通过菜单新建节点时，将视野移到该节点。", "Bring nodes created from the canvas menu into view."])}
                {toggle("gridVisible", ["显示网格", "Show grid"])}
                {toggle("snapToGrid", ["吸附网格", "Snap to grid"], ["拖动节点时按网格间距对齐。", "Align dragged nodes to the grid spacing."])}
                {toggle("minimapOpen", ["小地图", "Minimap"])}
                {range("gridSpacing", ["网格间距", "Grid spacing"], px)}
                {range("gridDotSize", ["网格圆点大小", "Grid dot size"], px)}
                {toggle("alignmentGuides", ["对齐辅助线", "Alignment guides"], ["拖动节点时显示对齐线。开启吸附网格时优先按网格定位。", "Show guides while moving nodes. Grid snapping takes precedence when enabled."])}
                {toggle("locateAnimation", ["定位动画", "Navigation animation"])}
                {toggle("backgroundGlow", ["背景光晕", "Background glow"])}
                {toggle("compactPromptParams", ["紧凑提示词参数区", "Compact prompt parameters"])}
                {select<CanvasBehavior["gridMode"]>(["网格样式", "Grid style"], settings.gridMode, [["project", ["使用画布外观", "Use canvas appearance"]], ["dots", ["圆点", "Dots"]], ["lines", ["线条", "Lines"]]], (gridMode) => update({ gridMode }))}
                {color("backgroundColor", ["画布背景色", "Canvas background color"])}
            </>;
            break;
        case "interaction":
            rows = <>
                {select<CanvasInteractionMode | "custom">(["交互预设", "Interaction preset"], currentCanvasInteractionProfile(settings), [["native", [PRODUCT_NAME, PRODUCT_NAME]], ["atelier", ["经典", "Classic"]], ["jimeng", ["即梦", "Jimeng"]], ["custom", ["自定义", "Custom"]]], (value) => { if (value !== "custom") update(canvasInteractionProfile(value)); })}
                {select<CanvasBehavior["blankDrag"]>(["左键拖动空白处", "Drag empty space with left button"], settings.blankDrag, [["tool", ["跟随画布工具", "Follow canvas tool"]], ["pan", ["平移画布", "Pan canvas"]], ["marquee", ["框选节点", "Marquee select"]]], (blankDrag) => update({ blankDrag }))}
                {toggle("modifierMarquee", ["组合键拖动框选", "Drag with modifier keys to select"], shortcutModifier() === "⌘"
                    ? ["平移模式下，按住 Ctrl、⌘、Shift 或 Alt 开始框选。", "In pan mode, hold Ctrl, ⌘, Shift or Alt to start a marquee."]
                    : ["平移模式下，按住 Ctrl、Shift 或 Alt 开始框选。", "In pan mode, hold Ctrl, Shift or Alt to start a marquee."])}
                {select<CanvasBehavior["wheelBehavior"]>(["滚轮行为", "Mouse wheel behavior"], settings.wheelBehavior, [["auto", ["自动识别", "Automatic"]], ["zoom", ["缩放", "Zoom"]], ["pan", ["平移", "Pan"]]], (wheelBehavior) => update({ wheelBehavior }))}
                {toggle("modifierWheelZoom", [`${shortcutModifier()} + 滚轮缩放`, `${shortcutModifier()} + wheel to zoom`])}
                {toggle("shiftWheelPan", ["Shift + 滚轮横向平移", "Shift + wheel to pan horizontally"])}
                {toggle("rightDragPan", ["右键拖动平移", "Drag with right button to pan"])}
                {toggle("spaceHand", ["空格临时抓手", "Hold Space to pan"])}
                {toggle("doubleClickCreate", ["双击空白处创建节点", "Double-click to create nodes"])}
            </>;
            break;
        case "node":
            rows = <>
                {toggle("showNodeDelete", ["显示节点删除按钮", "Show node delete buttons"])}
                {toggle("nodeTimer", ["显示生成计时", "Show generation timer"])}
                {toggle("dragLift", ["节点拖动抬起", "Lift nodes while dragging"])}
                {toggle("nodeAnimation", ["节点动画", "Node animations"], ["播放生成状态和批次节点展开动画。", "Animate generation status and batch expansion."])}
                {toggle("hideInputPreviews", ["隐藏参考素材缩略图", "Hide reference thumbnails"], ["保留素材名称、排序和首尾帧设置。", "Keep reference names, ordering and first/last-frame settings."])}
                {toggle("nodeTitles", ["始终显示节点标题", "Always show node titles"])}
                {toggle("nodeStarter", ["显示空白节点引导", "Show empty node actions"])}
                {toggle("nodeHoverTools", ["悬停时显示节点工具栏", "Show node toolbar on hover"], ["关闭后，选中节点仍可使用工具栏。", "Toolbars remain available for selected nodes."])}
                {toggle("nodeConnectHandles", ["显示节点连线端口", "Show node connection handles"])}
            </>;
            break;
        case "sound":
            rows = <>
                {toggle("soundEnabled", ["生成完成提示音", "Generation completion sound"], undefined, unlockCanvasTaskSound)}
                <SoundPresetControl english={english} />
                {range("soundVolume", ["提示音音量", "Sound volume"], percent)}
                {toggle("soundFailure", ["生成失败时播放", "Play on generation failure"])}
                {toggle("soundOnlyInBackground", ["仅在后台播放", "Play only in background"], ["窗口失去焦点或页面隐藏时播放。", "Play while the window is out of focus or the page is hidden."])}
            </>;
            break;
    }
    return <div className="canvas-behavior-settings" data-canvas-behavior-section={section}>{rows}</div>;
}

function SoundPresetControl({ english }: { english: boolean }) {
    const input = useRef<HTMLInputElement>(null);
    const { message } = App.useApp();
    const [saving, setSaving] = useState(false);
    const preset = useCanvasBehaviorStore((state) => state.settings.soundPreset);
    const customName = useCanvasBehaviorStore((state) => state.settings.soundCustomName);
    const update = useCanvasBehaviorStore((state) => state.update);
    const label = english ? "Sound preset" : "提示音音色";
    const preview = english ? "Preview sound" : "试听提示音";
    const options: Array<{ value: CanvasSoundPreset; label: string }> = [
        { value: "crystal", label: english ? "Crystal" : "水晶" },
        { value: "droplet", label: english ? "Droplet" : "水滴" },
        { value: "chime", label: english ? "Chime" : "风铃" },
        { value: "ding", label: english ? "Ding" : "清脆铃声" },
        { value: "custom", label: customName || (english ? "Custom sound" : "自定义提示音") },
    ];
    return <SettingRow label={label}>
        <Select<CanvasSoundPreset> aria-label={label} value={preset} options={options} loading={saving} onChange={(soundPreset) => {
            if (soundPreset === "custom" && !customName) input.current?.click();
            else update({ soundPreset });
        }} />
        <Button loading={saving} onClick={() => input.current?.click()}>{english ? "Import" : "导入"}</Button>
        <Button title={preview} aria-label={preview} icon={<Volume2 size={16} />} onClick={() => {
            void playCanvasTaskSound().catch((error) => message.error(error instanceof Error ? error.message : preview));
        }} />
        <input ref={input} type="file" accept="audio/*" hidden onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!file || saving) return;
            setSaving(true);
            try { await saveCanvasTaskSound(file); }
            catch (error) { message.error(error instanceof Error ? error.message : (english ? "Import failed" : "导入失败")); }
            finally { setSaving(false); }
        }} />
    </SettingRow>;
}
