import { planBatchConnections, type BatchConnectionPlanOptions } from "@/lib/canvas/canvas-batch-connection";
import { canNodeAcceptInputConnection, canNodeOutputConnection } from "@/lib/canvas/node-registry";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";

function visualOrder(nodes: CanvasNodeData[]) {
    return [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
}

// A single source fans out. Equal groups pair by row, never by selection order.
export function batchPairs(sources: CanvasNodeData[], targets: CanvasNodeData[], graph: Pick<BatchConnectionPlanOptions, "nodes" | "connections" | "config">) {
    if (!sources.length || !targets.length || (sources.length !== 1 && sources.length !== targets.length)) return { edges: [], reason: "请框选与来源数量相同的目标节点" };
    const sorted = visualOrder(sources);
    const edges: CanvasConnection[] = [];
    let reason = "";
    for (const [i, target] of visualOrder(targets).entries()) {
        const source = sorted.length === 1 ? sorted[0] : sorted[i];
        if (!canNodeAcceptInputConnection(target) || !canNodeOutputConnection(source) || target.id === source.id) {
            reason ||= "包含不支持连接的节点";
            continue;
        }
        const connections = [...graph.connections, ...edges];
        if (connections.some((edge) => edge.fromNodeId === source.id && edge.toNodeId === target.id)) {
            reason ||= "已有连线";
            continue;
        }
        const plan = planBatchConnections({ ...graph, connections, sourceNodeIds: [source.id], targetNodeId: target.id });
        edges.push(...plan.connections);
        reason ||= plan.skipped[0]?.reason || "";
    }
    return { edges, reason };
}
