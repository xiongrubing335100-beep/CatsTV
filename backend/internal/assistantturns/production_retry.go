package assistantturns

import (
	"encoding/json"
	"slices"

	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
)

// ReplaceWaitingProductionOperation retargets the first-batch wake receipt in
// the same transaction as admission of the replacement. Later DAG tasks are
// tracked by the production order and are absent from this initial manifest.
func (s *Service) ReplaceWaitingProductionOperation(tx *gorm.DB, userID, id, sourceID, canvasID, proposalID, nodeID, oldKey, newKey string) error {
	var row model.AssistantContinuation
	if err := tx.First(&row, "id = ? AND user_id = ? AND canvas_id = ? AND source_turn_id = ? AND proposal_id = ?", id, userID, canvasID, sourceID, proposalID).Error; err != nil {
		return err
	}
	if row.State != "waiting" {
		return continuationError("cancelled")
	}
	if err := s.continuationScope(tx, &row); err != nil {
		return err
	}
	var sources []string
	if err := json.Unmarshal([]byte(row.SourceNodeIDs), &sources); err != nil {
		return err
	}
	if !slices.Contains(sources, nodeID) {
		return nil
	}
	var manifests map[string]ContinuationManifest
	if err := json.Unmarshal([]byte(row.ManifestJSON), &manifests); err != nil {
		return err
	}
	entry, ok := manifests[nodeID]
	if !ok || len(entry.Submissions) != 1 || entry.Submissions[0].OperationID != oldKey ||
		!slices.Equal(entry.Submissions[0].OutputNodeIDs, []string{nodeID}) {
		return continuationError("task_mismatch")
	}
	entry.Submissions[0].OperationID = newKey
	manifests[nodeID] = entry
	encoded, err := json.Marshal(manifests)
	if err != nil {
		return err
	}
	result := tx.Model(&row).Where("state = ? AND revision = ?", "waiting", row.Revision).
		Updates(map[string]any{"manifest_json": string(encoded), "revision": row.Revision + 1})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return continuationError("scope_changed")
	}
	return nil
}
