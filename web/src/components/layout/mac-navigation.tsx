import { ArrowLeft, ArrowRight, PanelLeft } from "lucide-react";
import { useLocation, useNavigate } from "react-router";
import "./mac-navigation.css";

let navigationBaseIndex: number | null = null;

// 浏览器标签页可能自带更早的历史记录；先扣除进入应用前的基线，
// 否则“前进”会在最新页面被误判为可用。
function readNavigationBaseIndex(index: number) {
    if (navigationBaseIndex === null) navigationBaseIndex = Math.max(0, window.history.length - 1 - index);
    return navigationBaseIndex;
}

export function MacNavigation({ collapsed, toggle, english, onNavigate }: { collapsed: boolean; toggle: () => void; english: boolean; onNavigate?: () => void }) {
    const navigate = useNavigate();
    useLocation(); // Refresh the history bounds on push, replace and pop.
    const index = window.history.state?.idx ?? 0;
    const maxIndex = Math.max(index, window.history.length - 1 - readNavigationBaseIndex(index));
    const label = collapsed ? (english ? "Expand sidebar" : "展开侧栏菜单") : (english ? "Collapse sidebar" : "收起侧栏");
    const back = english ? "Back" : "后退";
    const forward = english ? "Forward" : "前进";
    const go = (delta: number) => {
        onNavigate?.();
        navigate(delta);
    };
    return <div className="mac-navigation">
        <button type="button" aria-label={label} title={label} aria-controls="app-workspace-sidebar" aria-expanded={!collapsed} onClick={toggle}><PanelLeft size={16} /></button>
        <button type="button" aria-label={back} title={back} disabled={index <= 0} onClick={() => go(-1)}><ArrowLeft size={17} /></button>
        <button type="button" aria-label={forward} title={forward} disabled={index >= maxIndex} onClick={() => go(1)}><ArrowRight size={17} /></button>
    </div>;
}
