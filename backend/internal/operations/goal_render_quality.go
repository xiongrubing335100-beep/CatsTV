package operations

import (
	"context"

	"gorm.io/gorm"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/model"
)

type GoalRenderQualityInput struct {
	CanvasID     string          `json:"canvasId"`
	NodeID       string          `json:"nodeId"`
	TaskID       string          `json:"taskId"`
	RenderTurnID string          `json:"renderTurnId,omitempty"`
	SessionID    string          `json:"sessionId,omitempty"`
	Rules        MediaAcceptance `json:"rules"`
}

// CheckGoalRender verifies the owned render output in the exact node named by
// the completed timeline delivery. The caller must verify its turn receipt.
func (run ProductionRun) CheckGoalRender(ctx context.Context, db *gorm.DB, userID string, input GoalRenderQualityInput, task model.Task) (ProductionTargetStatus, error) {
	if err := validateMediaAcceptance(input.Rules, "video"); err != nil {
		return ProductionTargetStatus{}, err
	}
	_, nodes, err := run.canvas(userID, input.CanvasID)
	if err != nil {
		return ProductionTargetStatus{}, err
	}
	metadata := productionNodeMeta(nodes, input.NodeID)
	if metadata == nil || nodes[input.NodeID]["type"] != "video" || metadata["taskId"] != input.TaskID || metadata["status"] != "success" {
		return ProductionTargetStatus{}, Conflict("render_binding_changed", "成片节点与本轮渲染任务不匹配", nil)
	}
	projection, outputs, resources, err := assistantturns.ProjectTaskInTx(db, userID, task)
	if err != nil {
		return ProductionTargetStatus{}, err
	}
	output, exists := outputs[0]
	if !exists || output.MediaType != "video" || !resources[output.ResourceID] ||
		metadata["storageKey"] != "resource:"+output.ResourceID || projection.Outcome.Phase != "ready" {
		return ProductionTargetStatus{}, Conflict("render_output_unavailable", "成片尚无可核实的本地视频", nil)
	}
	facts := run.MediaFacts(ctx, userID, metadata, "video")
	var values MediaFacts
	if facts != nil {
		values = *facts
	}
	quality := CheckMediaQuality(input.Rules, values)
	return ProductionTargetStatus{NodeID: input.NodeID, TaskID: task.ID, Kind: "video", Outcome: &projection.Outcome, Media: facts, Quality: &quality}, nil
}
