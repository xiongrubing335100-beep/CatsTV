import { WorkspaceSearchContext } from "./workspace-search-context";
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocation, useMatch, useNavigate } from "react-router";
import { Menu } from "lucide-react";

import { isDesktopShellRuntime } from "@/lib/desktop-shell";
import { WorkspaceSidebarNav } from "@/components/layout/workspace-sidebar-nav";
import { readWorkspaceSidebarCollapsed, writeWorkspaceSidebarCollapsed } from "@/components/layout/workspace-sidebar-state";
import { useDesktopUpdateBootstrap } from "@/hooks/use-desktop-update";
import { isEmbeddedRuntime } from "@/lib/embedded-runtime";
import { cn } from "@/lib/utils";
import { isCanvasEditorPath, isSpatialWorkbenchPath } from "@/lib/workspace-routes";
import { readAssetsTab, type AssetsTab } from "@/pages/assets/assets-shared";
import { returnToWorkspaceAssetDock, takeWorkspaceAssetReturn, type WorkspaceAssetsLocation } from "@/pages/assets/workspace-asset-return";
import "./workspace-project-tree.css";

const WorkspaceCommandPalette = lazy(() => import("@/components/layout/workspace-command-palette").then((module) => ({ default: module.WorkspaceCommandPalette })));
const WorkspaceAssetsPanel = lazy(() => import("@/pages/assets/workspace-assets-panel").then((module) => ({ default: module.WorkspaceAssetsPanel })));
const AgentConnections = lazy(() => import("@/pages/agents"));

export function AppWorkspaceShell({ children }: { children: ReactNode }) {
    const { pathname, search, hash, state, key } = useLocation();
    const assetsLocation = state as WorkspaceAssetsLocation | null;
    const navigate = useNavigate();
    const [mobileSidebarExpanded, setMobileSidebarExpanded] = useState(false);
    const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(readWorkspaceSidebarCollapsed);
    const [paletteOpen, setPaletteOpen] = useState(false);
    const [showAgents, setShowAgents] = useState(false);
    const agentsRoute = useMatch("/agents");
    const agentsOpen = Boolean(agentsRoute) || showAgents;
    const [assetsPath, setAssetsPath] = useState<string | null>(null);
    const [assetsTab, setAssetsTab] = useState<AssetsTab>("personal");
    useDesktopUpdateBootstrap();

    const canvasEditor = isCanvasEditorPath(pathname);
    const canvasQuery = new URLSearchParams(search);
    const standaloneCanvas = canvasEditor && (isEmbeddedRuntime() || canvasQuery.has("fixture") || canvasQuery.get("libtvChrome") === "1");
    const nativeMac = isDesktopShellRuntime() && /Mac/.test(navigator.platform);
    const hideChrome = pathname.startsWith("/admin") || standaloneCanvas;
    const spatialWorkbench = isSpatialWorkbenchPath(pathname);
    const toolsWorkspace = pathname === "/tools";
    const assetsOpen = !hideChrome && pathname !== "/assets" && assetsPath === pathname;
    const sidebarCollapsed = desktopSidebarCollapsed && !mobileSidebarExpanded;

    useEffect(() => {
        const returned = takeWorkspaceAssetReturn(key);
        if (returned) {
            setAssetsTab(returned.tab);
            setAssetsPath(returned.reopen ? pathname : null);
            return;
        }
        if (!assetsLocation?.reopenWorkspaceAssets || pathname === "/assets") return;
        setAssetsTab(assetsLocation.workspaceAssetTab ?? "personal");
        setAssetsPath(pathname);
        navigate({ pathname, search, hash }, { replace: true, state: null });
    }, [assetsLocation, hash, key, navigate, pathname, search]);

    const isMobileViewport = () => window.innerWidth < 1024;

    const expandDesktopSidebar = () => {
        setDesktopSidebarCollapsed(false);
        writeWorkspaceSidebarCollapsed(false);
    };

    const collapseSidebar = () => {
        setMobileSidebarExpanded(false);
        if (isMobileViewport()) return;
        setDesktopSidebarCollapsed(true);
        writeWorkspaceSidebarCollapsed(true);
    };

    const openSearch = useCallback(() => {
        setMobileSidebarExpanded(false);
        setPaletteOpen(true);
    }, []);

    const openAgents = () => {
        setMobileSidebarExpanded(false);
        setShowAgents(true);
    };

    const closeAgents = () => {
        setShowAgents(false);
        if (agentsRoute) navigate("/", { replace: true });
    };

    useEffect(() => { setShowAgents(false); }, [pathname]);

    const handleNavClick = () => {
        if (isMobileViewport()) setMobileSidebarExpanded(false);
        setAssetsPath(null);
    };

    const toggleAssets = () => {
        setMobileSidebarExpanded(false);
        if (pathname === "/assets") {
            const tab = readAssetsTab(new URLSearchParams(search).get("tab"));
            if (returnToWorkspaceAssetDock(assetsLocation, tab, true, () => navigate(-1))) return;
            navigate(assetsLocation?.workspaceAssetReturn || "/", {
                replace: true,
                state: { reopenWorkspaceAssets: true, workspaceAssetTab: tab },
            });
        } else {
            if (!assetsOpen) setAssetsTab("personal");
            setAssetsPath(assetsOpen ? null : pathname);
        }
    };

    const expandAssets = (tab: AssetsTab) => {
        navigate(`/assets?tab=${tab}`, { state: { workspaceAssetReturn: `${pathname}${search}${hash}`, workspaceAssetOriginKey: key } });
    };

    // ⌘K / Ctrl+K 全局呼出搜索面板。
    useEffect(() => {
        const handler = (event: KeyboardEvent) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
                event.preventDefault();
                if (!agentsOpen) setPaletteOpen((open) => !open);
            }
        };
        window.addEventListener("keydown", handler);
        return () => window.removeEventListener("keydown", handler);
    }, [agentsOpen]);

    useEffect(() => {
        const handleWorkspaceNavigation = (rawEvent: Event) => {
            const event = rawEvent as CustomEvent<{ to?: string }>;
            if (!event.detail?.to) return;
            event.preventDefault();
            navigate(event.detail.to);
        };
        window.addEventListener("workspace:navigate", handleWorkspaceNavigation);
        return () => window.removeEventListener("workspace:navigate", handleWorkspaceNavigation);
    }, [navigate]);

    return (
        <>
            <div className={cn(nativeMac && "mac-workspace", "app-workspace-shell flex h-dvh min-h-0 w-full flex-col overflow-hidden", spatialWorkbench && "is-spatial", toolsWorkspace && "is-creation-workspace", canvasEditor && !hideChrome && "is-canvas-workbench")}>
                {!hideChrome && mobileSidebarExpanded ? <button type="button" className="app-workspace-sidebar-scrim lg:hidden" aria-label="收起侧栏" onClick={() => setMobileSidebarExpanded(false)} /> : null}

                <div className="app-workspace-main-row flex min-h-0 min-w-0 flex-1 overflow-hidden">
                    {!hideChrome ? (
                        <aside
                            id="app-workspace-sidebar"
                            aria-label={pathname === "/" || toolsWorkspace ? "工作区工具" : undefined}
                            className={cn(
                                "app-workspace-sidebar flex h-full shrink-0 flex-col overflow-hidden",
                                mobileSidebarExpanded && "is-mobile-expanded",
                                sidebarCollapsed && "is-collapsed",
                            )}
                        >
                            <WorkspaceSidebarNav
                                collapsed={sidebarCollapsed}
                                assetsOpen={assetsOpen}
                                onNavigate={handleNavClick}
                                onOpenAssets={toggleAssets}
                                onOpenAgents={openAgents}
                                onExpand={expandDesktopSidebar}
                                onCollapse={collapseSidebar}
                            />
                        </aside>
                    ) : null}

                    {assetsOpen ? (
                        <div className="app-workspace-assets-dock">
                            <Suspense fallback={<div className="app-workspace-assets-pending" role="status">正在读取素材库…</div>}>
                                <WorkspaceAssetsPanel activeTab={assetsTab} onTabChange={setAssetsTab} onClose={() => setAssetsPath(null)} onExpand={expandAssets} />
                            </Suspense>
                        </div>
                    ) : null}

                    <div className="app-workspace-stage relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                        {!hideChrome && !mobileSidebarExpanded ? (
                            <button type="button" className="app-workspace-mobile-menu app-workspace-topbar-icon-button app-workspace-floating-menu" aria-label="展开侧栏" onClick={() => setMobileSidebarExpanded(true)}>
                                <Menu className="size-4" strokeWidth={1.7} />
                            </button>
                        ) : null}
                        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden"><WorkspaceSearchContext.Provider value={openSearch}>{children}</WorkspaceSearchContext.Provider></div>
                    </div>
                </div>

                {paletteOpen ? <Suspense fallback={null}><WorkspaceCommandPalette open onClose={() => setPaletteOpen(false)} onOpenAssets={!hideChrome ? toggleAssets : undefined} onOpenAgents={openAgents} /></Suspense> : null}
                {agentsOpen && <Suspense fallback={null}><AgentConnections onClose={closeAgents} /></Suspense>}
            </div>
        </>
    );
}
