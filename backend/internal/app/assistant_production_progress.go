package app

import (
	"context"

	"gorm.io/gorm"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
)

func (s *Service) prepareAssistantProduction(receipt *model.AssistantContinuation) (assistantturns.ContinuationPreparation, error) {
	media, err := operations.ObserveContinuationMedia(s.repo.DB(), s.productionRun, receipt)
	if err != nil {
		return nil, err
	}
	return func(tx *gorm.DB, current *model.AssistantContinuation) (bool, error) {
		domain := s.BindDomain(tx).(*operationSession)
		return s.productionRun(tx).Prepare(tx, current, media, func(plan operations.GenerationAuthorization, targets []operations.GenerationTarget) (any, error) {
			return domain.admitProductionTargets(current.UserID, current.CanvasID, plan, targets)
		})
	}, nil
}

func (s *Service) productionRun(tx *gorm.DB) operations.ProductionRun {
	return operations.ProductionRun{Domain: s.BindDomain(tx), Continuations: assistantturns.New(assistantturns.NewStore(s.repo), assistantCanvasFactory{s}, s.assistantTurnDir()), DataDir: s.dataDir}
}

func (s *Service) AssistantProductionStatus(ctx context.Context, userID, canvasID, sourceID, currentTurnID string) (out operations.ProductionStatus, err error) {
	err = s.repo.DB().WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var readErr error
		out, readErr = s.productionRun(tx).Status(tx, userID, canvasID, sourceID, currentTurnID)
		return readErr
	})
	if err == nil {
		out.ObserveMedia(ctx, s.dataDir)
	}
	return
}

func (s *Service) RetryAssistantProduction(userID, sourceID, proposalID string, input operations.ProductionRetryInput) (out operations.ProductionRetryReceipt, err error) {
	err = s.repo.DB().Transaction(func(tx *gorm.DB) error {
		domain := s.BindDomain(tx).(*operationSession)
		var retryErr error
		out, retryErr = s.productionRun(tx).Retry(tx, userID, sourceID, proposalID, input, func(plan operations.GenerationAuthorization, target operations.GenerationTarget, key string) (string, int64, error) {
			result, err := domain.admitProduction(userID, input.CanvasID, plan, []operations.GenerationTarget{target}, key)
			if err != nil {
				return "", 0, err
			}
			return result["taskIds"].([]string)[0], result["revision"].(int64), nil
		})
		return retryErr
	})
	return
}
