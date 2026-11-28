import { Pencil, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { canShowCanvasMediaStarter } from "@/lib/canvas/canvas-node-semantics";
import type { CanvasNodeData } from "@/types/canvas";
import { useCanvasNodeActions } from "./canvas-node-action-context";
import "./canvas-node-media-starter.css";

export function CanvasNodeStarter({ node, readOnly, media, children }: {
    node: CanvasNodeData; readOnly?: boolean; media?: boolean; children: ReactNode;
}) {
    const { askAboutNode, editGenerationInput } = useCanvasNodeActions();
    if (readOnly || (media && !canShowCanvasMediaStarter(node))) return children;
    const writePrompt = media && editGenerationInput;
    if (!askAboutNode && !writePrompt) return children;
    return <div className="canvas-node-media-starter" data-canvas-no-zoom data-text-starter={!media || undefined}>
        {children}
        {askAboutNode ? <button type="button" onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}
            onClick={event => { event.stopPropagation(); askAboutNode(node); }}>
            <Sparkles size={15} aria-hidden="true" />交给 Agent
        </button> : null}
        {writePrompt ? <button type="button" onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}
            onClick={event => { event.stopPropagation(); writePrompt(node); }}>
            <Pencil size={14} aria-hidden="true" />写提示词
        </button> : null}
    </div>;
}
