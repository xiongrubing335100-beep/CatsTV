package operations

import (
	"encoding/json"
	"strings"
)

func alignCanvasNodes(ctx *Context, raw json.RawMessage) (any, error) {
	var args struct {
		CanvasID         string   `json:"canvasId"`
		ExpectedRevision *int64   `json:"expectedRevision"`
		NodeIDs          []string `json:"nodeIds"`
		Axis             string   `json:"axis"`
	}
	if err := decodeParams(raw, &args); err != nil {
		return nil, err
	}
	if strings.TrimSpace(args.CanvasID) == "" || args.ExpectedRevision == nil || *args.ExpectedRevision < 0 || len(args.NodeIDs) < 2 || (args.Axis != "x" && args.Axis != "y") {
		return nil, InvalidArg("invalid_params", "对齐需要画布、当前版本、至少两个节点及 x 或 y 轴")
	}
	data, err := ctx.Domain.UserCanvasProject(ctx.UserID, args.CanvasID)
	if err != nil {
		return nil, mapDomainError(err)
	}
	var doc map[string]any
	if err = json.Unmarshal(data, &doc); err != nil {
		return nil, AsError(err)
	}
	selected := make(map[string]map[string]any, len(args.NodeIDs))
	for _, id := range args.NodeIDs {
		if _, seen := selected[id]; seen || strings.TrimSpace(id) == "" {
			return nil, InvalidArg("invalid_params", "节点 ID 必须有效且不能重复")
		}
		selected[id] = nil
	}
	for _, item := range canvasNodes(doc) {
		node, _ := item.(map[string]any)
		id, _ := node["id"].(string)
		if _, wanted := selected[id]; wanted {
			selected[id] = node
		}
	}
	updated := []string{}
	var anchor float64
	for index, id := range args.NodeIDs {
		node := selected[id]
		if node == nil {
			return nil, NotFound("node_not_in_canvas", "节点不属于这个画布")
		}
		pos, _ := node["position"].(map[string]any)
		value, ok := pos[args.Axis].(float64)
		if !ok || !finitePosition(value) {
			return nil, InvalidArg("invalid_position", "节点缺少有效坐标")
		}
		if index == 0 {
			anchor = value
		} else if value != anchor {
			pos[args.Axis] = anchor
			updated = append(updated, id)
		}
	}
	encoded, err := json.Marshal(doc)
	if err != nil {
		return nil, AsError(err)
	}
	summary, _, err := ctx.Domain.CommitUserCanvasDocument(ctx.UserID, args.CanvasID, *args.ExpectedRevision, encoded)
	if err != nil {
		return nil, mapDomainError(err)
	}
	return map[string]any{"canvasId": args.CanvasID, "revision": summary.Revision, "updatedNodeIds": updated}, nil
}
