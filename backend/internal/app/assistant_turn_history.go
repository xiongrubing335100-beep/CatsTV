package app

import "infinite-canvas/backend/internal/assistantturns"

// AssistantTurnHistoryState supplements pi history with authoritative business receipts.
type AssistantTurnHistoryState = assistantturns.HistoryState

func (s *Service) ReadAssistantTurnHistoryState(userID, canvasID, turnID string) (*AssistantTurnHistoryState, error) {
	return s.assistantTurnsOrInit().History(userID, canvasID, turnID)
}

// CheckAssistantProposalRunnable rejects undone rounds and invalidated intents.

func (s *Service) CheckAssistantProposalRunnable(userID, canvasID, turnID string) error {
	return s.assistantTurnsOrInit().CheckProposalRunnable(userID, canvasID, turnID)
}
