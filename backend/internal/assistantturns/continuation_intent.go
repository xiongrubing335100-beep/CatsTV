package assistantturns

import (
	"encoding/json"

	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
)

// StopContinuationsForIntent freezes running host identities before any HTTP
// cancellation. Host /complete may finalize a turn before /cancel returns; its
// acknowledgement must not erase the outstanding stop after a lost response.
func (s *Service) StopContinuationsForIntent(userID, canvasID, sessionID, handoffNodeID string) ([]ContinuationView, error) {
	var rows []model.AssistantContinuation
	err := s.store.DB().Transaction(func(tx *gorm.DB) error {
		preserved, err := independentHandoffSources(tx, userID, canvasID, sessionID, handoffNodeID)
		if err != nil {
			return err
		}
		if err := s.cancelContinuations(tx, userID, canvasID, sessionID, "", true, preserved...); err != nil {
			return err
		}
		query := tx.Model(&model.AssistantContinuation{}).Where("user_id = ? AND canvas_id = ? AND state = ?", userID, canvasID, "running")
		if sessionID != "" {
			query = query.Where("session_id = ?", sessionID)
		}
		if len(preserved) > 0 {
			query = query.Where("source_turn_id NOT IN ?", preserved)
		}
		if err := query.Updates(map[string]any{"state": "stopping", "revision": gorm.Expr("revision + 1"), "updated_at": s.now()}).Error; err != nil {
			return err
		}
		query = tx.Where("user_id = ? AND canvas_id = ? AND state = ?", userID, canvasID, "stopping")
		if sessionID != "" {
			query = query.Where("session_id = ?", sessionID)
		}
		return query.Order("created_at ASC").Find(&rows).Error
	})
	if err != nil {
		return nil, err
	}
	views := make([]ContinuationView, 0, len(rows))
	for _, row := range rows {
		views = append(views, continuationView(row))
	}
	return views, nil
}

// A node handoff supersedes work on that node. Other nodes keep their
// independent single-card proposals and any confirmed continuations.
// Everything else uses the session-wide fence.
func independentHandoffSources(tx *gorm.DB, userID, canvasID, sessionID, nodeID string) ([]string, error) {
	if sessionID == "" || nodeID == "" {
		return nil, nil
	}
	var turns []struct {
		TurnID, HandoffNodeID, GenerationAuthorizationJSON string
		HasContinuation                                    bool
	}
	if err := tx.Model(&model.AssistantTurn{}).
		Select("turn_id, handoff_node_id, generation_authorization_json, EXISTS (SELECT 1 FROM assistant_continuations AS c WHERE c.user_id = assistant_turns.user_id AND c.source_turn_id = assistant_turns.turn_id) AS has_continuation").
		Where("user_id = ? AND canvas_id = ? AND durable_session_id = ? AND state = ? AND NOT undone AND NOT continuation_invalidated", userID, canvasID, sessionID, StateSettled).
		Where("handoff_node_id <> '' AND handoff_node_id <> ? AND generation_authorization_json <> ''", nodeID).
		Find(&turns).Error; err != nil {
		return nil, err
	}
	var preserved []string
	for _, turn := range turns {
		var quote struct {
			SourceTurnID string           `json:"sourceTurnId"`
			ProposalID   string           `json:"proposalId"`
			Actor        *SpecialistActor `json:"actor"`
			Targets      []struct {
				NodeID string `json:"nodeId"`
			} `json:"targets"`
		}
		if json.Unmarshal([]byte(turn.GenerationAuthorizationJSON), &quote) != nil || quote.ProposalID == "" ||
			quote.Actor == nil || !quote.Actor.Valid() || !quote.Actor.CanCall("canvas.generation.propose") ||
			len(quote.Targets) != 1 || quote.Targets[0].NodeID != turn.HandoffNodeID {
			continue
		}
		if quote.SourceTurnID == turn.TurnID || (quote.SourceTurnID == "" && !turn.HasContinuation) {
			preserved = append(preserved, turn.TurnID)
		}
	}
	return preserved, nil
}

func (s *Service) AcknowledgeContinuationStop(userID, id string) error {
	return s.store.DB().Transaction(func(tx *gorm.DB) error {
		var row model.AssistantContinuation
		if err := tx.First(&row, "id = ? AND user_id = ?", id, userID).Error; err != nil {
			return err
		}
		if row.State == "cancelled" {
			return nil
		}
		if row.State != "stopping" {
			return continuationError("conflict")
		}
		if err := tx.Model(&row).Updates(map[string]any{"state": "cancelled", "revision": gorm.Expr("revision + 1"), "updated_at": s.now()}).Error; err != nil {
			return err
		}
		return tx.Model(&model.AssistantTurn{}).Where("turn_id = ? AND user_id = ?", row.TurnID, userID).Update("state", StateSettled).Error
	})
}
