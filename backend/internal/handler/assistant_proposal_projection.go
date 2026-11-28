package handler

import "infinite-canvas/backend/internal/operations"

// Only Go can attribute a proposal to a specialist. Ordinary host cards
// retain their original order, including cards from older conversations.
func overlaySpecialistProposals(event map[string]any, svc assistantOutputsService, userID, canvasID, turnID string) error {
	cards, err := operations.TurnSpecialistProposals(svc.Database(), userID, canvasID, turnID)
	verified := make(map[string]map[string]any, len(cards))
	for _, card := range cards {
		id, _ := card["proposalId"].(string)
		verified[id] = card
	}
	previous, hadCards := event["proposals"].([]any)
	merged := make([]any, 0, len(previous)+len(cards))
	seen := map[string]bool{}
	for _, entry := range previous {
		p, _ := entry.(map[string]any)
		id, _ := p["proposalId"].(string)
		if v, ok := verified[id]; ok {
			if !seen[id] {
				merged = append(merged, v)
				seen[id] = true
			}
			continue
		}
		order, _ := p["order"].(map[string]any)
		if p["specialist"] != nil || order["actor"] != nil {
			continue
		}
		merged = append(merged, entry)
	}
	for _, card := range cards {
		id, _ := card["proposalId"].(string)
		if !seen[id] {
			merged = append(merged, card)
		}
	}
	if hadCards || len(merged) > 0 {
		event["proposals"] = merged
	}
	return err
}
