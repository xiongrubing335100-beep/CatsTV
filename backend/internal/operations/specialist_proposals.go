package operations

import (
	"encoding/json"
	"reflect"
	"slices"

	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
)

// Recover quotes from the frozen operation result. The order provides the live
// approval status and must agree with the receipt's turn, canvas and specialist.
func TurnSpecialistProposals(db *gorm.DB, userID, canvasID, turnID string) ([]map[string]any, error) {
	if db == nil || userID == "" || canvasID == "" || turnID == "" {
		return nil, nil
	}
	var rows []model.AgentOpRecord
	if err := db.Select("result_json").Where("user_id = ? AND turn_id = ? AND status = ? AND op = ? AND caller_kind = ?", userID, turnID, "succeeded", "canvas.generation.propose", CallerAssistant).Order("created_at, op_id").Find(&rows).Error; err != nil {
		return nil, err
	}
	var cards []map[string]any
	for _, row := range rows {
		var frozen struct {
			ProposalID string          `json:"proposalId"`
			Order      GenerationOrder `json:"order"`
		}
		if err := json.Unmarshal([]byte(row.ResultJSON), &frozen); err != nil {
			return nil, err
		}
		if frozen.Order.Actor == nil || !frozen.Order.Actor.Valid() || !frozen.Order.Actor.CanCall("canvas.generation.propose") ||
			frozen.Order.SourceTurnID != turnID || frozen.Order.CanvasID != canvasID || frozen.ProposalID != frozen.Order.ProposalID {
			continue
		}
		order, err := LookupGenerationOrderInTx(db, userID, frozen.ProposalID)
		if err != nil {
			return nil, err
		}
		if order == nil || order.ProposalID != frozen.ProposalID || order.CallerKind != CallerAssistant ||
			order.CanvasID != canvasID || order.SourceTurnID != turnID || !reflect.DeepEqual(order.Actor, frozen.Order.Actor) {
			continue
		}
		var card map[string]any
		if err = json.Unmarshal([]byte(row.ResultJSON), &card); err != nil {
			return nil, err
		}
		card["order"] = order
		card["status"] = order.Status
		card["specialist"] = order.Actor
		cards = append(cards, card)
	}
	return cards, nil
}

type GenerationConfirmation struct {
	CanvasID     string             `json:"canvasId"`
	ProposalID   string             `json:"proposalId"`
	Kind         string             `json:"kind"`
	NodeIDs      []string           `json:"nodeIds"`
	Targets      []GenerationTarget `json:"targets"`
	ContinuePlan bool               `json:"continuePlan,omitempty"`
}

func (input GenerationConfirmation) ExpectedTargets(stored string, order *GenerationOrder) ([]GenerationTarget, error) {
	var existing GenerationAuthorization
	if stored != "" {
		if err := json.Unmarshal([]byte(stored), &existing); err != nil {
			return nil, Conflict("production_changed", "制作方案记录无效", nil)
		}
	}
	if existing.Actor != nil && (order == nil || existing.ProposalID != input.ProposalID) {
		return nil, Conflict("production_changed", "专员生成单与轮次记录不一致", nil)
	}
	if order != nil {
		return order.Targets, nil
	}
	if len(input.Targets) > 0 {
		return input.Targets, nil
	}
	if existing.ProposalID != "" && existing.ProposalID != input.ProposalID {
		return nil, Conflict("production_changed", "这一轮已确认了不同的制作方案", nil)
	}
	return existing.Targets, nil
}

// Specialist approval always uses the stored paid scope. Position changes do
// not affect inputs; changed model configuration and changed target data do.
func (input GenerationConfirmation) SpecialistOrder(db *gorm.DB, domain Domain, userID, turnID string, doc map[string]any) (*GenerationOrder, error) {
	order, err := LookupGenerationOrderInTx(db, userID, input.ProposalID)
	if err != nil || order == nil || order.Actor == nil {
		return nil, err
	}
	if order.CanvasID != input.CanvasID || order.SourceTurnID != turnID || order.CallerKind != CallerAssistant || order.Kind != input.Kind ||
		!slices.Equal(order.NodeIDs, input.NodeIDs) ||
		(input.ContinuePlan && len(order.ProductionNodeIDs) == 0) || (len(input.Targets) > 0 && (len(order.ProductionNodeIDs) == 0 || !GenerationTargetsEqual(order.Targets, input.Targets))) {
		return nil, Conflict("production_changed", "专员生成单与本次确认不一致", nil)
	}
	if order.Status == GenerationOrderSubmitted {
		return order, nil
	}
	if order.Status != GenerationOrderPending {
		return nil, Conflict("production_changed", "专员生成单已失效", nil)
	}
	choice, err := domain.ResolveAssistantGenerationModel(order.Kind, order.ModelKey)
	if err != nil {
		return nil, err
	}
	if choice.Revision != order.ModelConfigRevision || choice.ModelKey != order.ModelKey || choice.KindMismatch {
		return nil, Conflict("generation_config_changed", "模型配置已变化，请重新提议后再确认", nil)
	}
	hash, err := order.firstBatchReferenceHash(domain, userID, CanvasNodesByID(doc))
	if err != nil {
		return nil, err
	}
	if hash != order.FirstBatchReferenceHash {
		return nil, Conflict("production_changed", "专员生成单的参考素材已变化，请重新提议后再确认", nil)
	}
	return order, nil
}
