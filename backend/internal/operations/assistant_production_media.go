package operations

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"

	"gorm.io/gorm"
	localasset "infinite-canvas/backend/internal/asset"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/mediatools"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
	localtask "infinite-canvas/backend/internal/task"
)

type ProductionRun struct {
	Domain
	Continuations *assistantturns.Service
	DataDir       string
}

func ProductionTaskKey(proposalID, nodeID string) string {
	return "proposal:" + proposalID + ":" + nodeID
}

func currentProductionTask(tx *gorm.DB, userID string, order *GenerationOrder, proposalID, nodeID string) (*model.Task, error) {
	repo := repository.New(tx)
	task, err := repo.TaskByClientOperation(userID, ProductionTaskKey(proposalID, nodeID))
	if err != nil || task == nil || order == nil {
		return task, err
	}
	seen := map[string]bool{}
	for order.RetryTaskIDs[task.ID] != "" {
		if seen[task.ID] {
			return nil, Conflict("production_task_changed", "制作重试记录无效", nil)
		}
		seen[task.ID] = true
		priorID := task.ID
		task, err = repo.TaskForUser(userID, order.RetryTaskIDs[priorID])
		if err != nil {
			return nil, err
		}
		if task.ClientOperationID == nil || *task.ClientOperationID != productionRetryKey(proposalID, nodeID, priorID) {
			return nil, Conflict("production_task_changed", "制作重试记录与原目标不一致", nil)
		}
	}
	return task, nil
}

func productionRetryKey(proposalID, nodeID, taskID string) string {
	return fmt.Sprintf("production-retry:%x", sha256.Sum256([]byte(ProductionTaskKey(proposalID, nodeID)+"\x00"+taskID)))
}

func productionCanRetry(task model.Task, outcome model.TaskOutcome) bool {
	return task.Status == model.TaskStatusFailed && localtask.RegenerableFailure(outcome)
}

type ProductionRetryInput struct {
	CanvasID string `json:"canvasId"`
	TaskID   string `json:"taskId"`
}

type ProductionRetryReceipt struct {
	CanvasID       string `json:"canvasId"`
	NodeID         string `json:"nodeId"`
	TaskID         string `json:"taskId"`
	ContinuationID string `json:"continuationId,omitempty"`
	Revision       int64  `json:"revision"`
}

type AdmitProductionRetry func(plan GenerationAuthorization, target GenerationTarget, key string) (string, int64, error)

func (run ProductionRun) Retry(tx *gorm.DB, userID, sourceID, proposalID string, input ProductionRetryInput, admit AdmitProductionRetry) (ProductionRetryReceipt, error) {
	var receipt ProductionRetryReceipt
	if strings.TrimSpace(input.TaskID) == "" {
		return receipt, InvalidArg("production_task_required", "请选择要重试的制作任务")
	}
	source, err := productionSource(tx, userID, input.CanvasID, sourceID)
	if err != nil {
		return receipt, err
	}
	order, err := LookupGenerationOrderInTx(tx, userID, proposalID)
	if err != nil {
		return receipt, err
	}
	if order == nil || order.Actor == nil || !order.Actor.Valid() || !order.Actor.CanCall("canvas.generation.propose") || order.SourceTurnID != sourceID || order.CanvasID != input.CanvasID || order.Status != GenerationOrderSubmitted {
		return receipt, NotFound("production_not_found", "找不到对应的已确认制作方案")
	}
	doc, nodes, err := run.canvas(userID, input.CanvasID)
	if err != nil {
		return receipt, err
	}
	receipt.CanvasID, receipt.ContinuationID, receipt.Revision = input.CanvasID, order.ContinuationID, assistantturns.DocumentRevision(doc)
	if replacement := order.RetryTaskIDs[input.TaskID]; replacement != "" {
		for _, target := range order.Targets {
			key := productionRetryKey(proposalID, target.NodeID, input.TaskID)
			replayed, err := repository.New(tx).TaskByClientOperation(userID, key)
			if err != nil {
				return receipt, err
			}
			if replayed != nil && replayed.ID == replacement {
				receipt.TaskID, receipt.NodeID = replacement, target.NodeID
				return receipt, nil
			}
		}
		return receipt, productionNotRetryable()
	}
	if source.Undone || source.ContinuationInvalidated {
		return receipt, productionRevoked()
	}
	var plan GenerationAuthorization
	if err := json.Unmarshal([]byte(source.GenerationAuthorizationJSON), &plan); err != nil {
		return receipt, productionRevoked()
	}
	if !productionRetryAuthorized(order, source, plan) {
		return receipt, productionRevoked()
	}
	if err := checkProductionTargets(run.Domain, doc, plan.Targets); err != nil {
		return receipt, err
	}
	for _, target := range plan.Targets {
		task, err := currentProductionTask(tx, userID, order, proposalID, target.NodeID)
		if err != nil {
			return receipt, err
		}
		if task == nil || task.ID != input.TaskID {
			continue
		}
		if err := ValidateProductionTask(task, input.CanvasID, target); err != nil {
			return receipt, err
		}
		projection, _, _, err := assistantturns.ProjectTaskInTx(tx, userID, *task)
		if err != nil {
			return receipt, err
		}
		if err := run.checkProductionRetry(userID, target, nodes, task, projection.Outcome, order.ModelConfigRevision); err != nil {
			return receipt, err
		}
		key := productionRetryKey(proposalID, target.NodeID, task.ID)
		if order.ContinuationID != "" {
			if err := run.Continuations.ReplaceWaitingProductionOperation(tx, userID, order.ContinuationID, sourceID, input.CanvasID, proposalID, target.NodeID, *task.ClientOperationID, key); err != nil {
				var continuationErr *assistantturns.Error
				if errors.As(err, &continuationErr) || errors.Is(err, gorm.ErrRecordNotFound) {
					return receipt, productionRevoked()
				}
				return receipt, err
			}
		}
		replacement, revision, err := admit(plan, target, key)
		if err != nil {
			return receipt, err
		}
		if order.RetryTaskIDs == nil {
			order.RetryTaskIDs = map[string]string{}
		}
		order.RetryTaskIDs[task.ID] = replacement
		if i := slices.Index(order.TaskIDs, task.ID); i >= 0 {
			order.TaskIDs[i] = replacement
		}
		if err := UpsertGenerationOrderInTx(tx, userID, *order); err != nil {
			return receipt, err
		}
		receipt.TaskID, receipt.NodeID, receipt.Revision = replacement, target.NodeID, revision
		return receipt, nil
	}
	return receipt, productionNotRetryable()
}

func productionRetryAuthorized(order *GenerationOrder, source *model.AssistantTurn, plan GenerationAuthorization) bool {
	return order != nil && order.Actor != nil && order.Actor.Valid() && order.Actor.CanCall("canvas.generation.propose") &&
		order.Status == GenerationOrderSubmitted && order.SourceTurnID == source.TurnID && order.CanvasID == source.CanvasID &&
		!source.Undone && !source.ContinuationInvalidated && plan.SourceTurnID == source.TurnID &&
		plan.ProposalID == order.ProposalID && GenerationTargetsEqual(plan.Targets, order.Targets)
}

func (run ProductionRun) checkProductionRetry(userID string, target GenerationTarget, nodes map[string]map[string]any, task *model.Task, outcome model.TaskOutcome, modelConfigRevision int64) error {
	if !productionCanRetry(*task, outcome) || !productionRetryBinding(productionNodeMeta(nodes, target.NodeID), *task) {
		return productionNotRetryable()
	}
	return run.checkRetryInputs(userID, target, nodes, task, modelConfigRevision)
}

func productionRetryBinding(meta map[string]any, task model.Task) bool {
	return meta["taskId"] == task.ID && task.ClientOperationID != nil && meta["taskClientOperationId"] == *task.ClientOperationID &&
		(meta["storageKey"] == nil || meta["storageKey"] == "")
}

func productionNotRetryable() error {
	return Conflict("production_not_retryable", "当前制作任务不能重新生成", nil)
}

func productionRevoked() error {
	return PreconditionFailed("production_revoked", "本次制作授权已停止", nil)
}

func (run ProductionRun) checkRetryInputs(userID string, target GenerationTarget, nodes map[string]map[string]any, task *model.Task, revision int64) error {
	choice, err := run.ResolveAssistantGenerationModel(target.Kind, target.ModelKey)
	if err != nil {
		return err
	}
	if choice.KindMismatch || choice.ModelKey != target.ModelKey || (revision > 0 && choice.Revision != revision) {
		return Conflict("production_changed", "模型配置已变化，请重新确认", nil)
	}
	if err := checkProductionRetryReferences(run.Domain, userID, target, nodes, task.InputJSON); err != nil {
		return err
	}
	for _, nodeID := range target.ReferenceNodeIDs {
		kind, _ := nodes[nodeID]["type"].(string)
		resource := run.productionResource(userID, productionNodeMeta(nodes, nodeID), kind)
		file := openProductionAsset(run.DataDir, resource)
		if file == nil {
			return PreconditionFailed("generation_dependencies_not_ready", "参考素材已不在本地，请重新确认", nil)
		}
		_ = file.Close()
	}
	return nil
}

func checkProductionRetryReferences(domain Domain, userID string, target GenerationTarget, nodes map[string]map[string]any, raw string) error {
	var original map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &original); err != nil {
		return err
	}
	now, err := ProductionReferenceInputs(domain, userID, target, nodes)
	if err != nil {
		return err
	}
	for _, field := range []string{"referenceImages", "referenceVideos", "referenceAudios"} {
		var prior []map[string]any
		if len(original[field]) != 0 {
			if err := json.Unmarshal(original[field], &prior); err != nil {
				return err
			}
		}
		// Dimensions may be backfilled for the same asset; its immutable resource identity must match.
		if len(prior) != len(now[field]) {
			return Conflict("production_changed", "参考素材已变化，请重新确认", nil)
		}
		for i, value := range now[field] {
			ref := value.(map[string]any)
			if prior[i]["id"] != ref["id"] || prior[i]["storageKey"] != ref["storageKey"] {
				return Conflict("production_changed", "参考素材已变化，请重新确认", nil)
			}
		}
	}
	return nil
}

func productionSource(tx *gorm.DB, userID, canvasID, turnID string) (*model.AssistantTurn, error) {
	var source model.AssistantTurn
	err := tx.First(&source, "turn_id = ? AND user_id = ? AND canvas_id = ?", turnID, userID, canvasID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, NotFound("production_not_found", "找不到所属的制作轮次")
	}
	return &source, err
}

func (run ProductionRun) canvas(userID, canvasID string) (map[string]any, map[string]map[string]any, error) {
	var doc map[string]any
	raw, err := run.UserCanvasProject(userID, canvasID)
	if err == nil {
		err = json.Unmarshal(raw, &doc)
	}
	return doc, CanvasNodesByID(doc), err
}

func productionNodeMeta(nodes map[string]map[string]any, id string) map[string]any {
	meta, _ := nodes[id]["metadata"].(map[string]any)
	return meta
}

func checkProductionTargets(domain Domain, doc map[string]any, targets []GenerationTarget) error {
	ids := make([]string, 0, len(targets))
	for _, target := range targets {
		ids = append(ids, target.NodeID)
	}
	current, err := GenerationTargets(domain, doc, ids)
	if err != nil {
		return err
	}
	if !GenerationTargetsEqual(current, targets) {
		return Conflict("production_changed", "制作方案已变化，请重新确认", nil)
	}
	return nil
}

type ProductionStatus struct {
	Proposals []ProductionProposalStatus `json:"proposals"`
}

type ProductionProposalStatus struct {
	ProposalID        string                   `json:"proposalId"`
	Targets           []ProductionTargetStatus `json:"targets"`
	AwaitingAdmission bool                     `json:"awaitingAdmission"`
	Status            GenerationOrderStatus    `json:"status"`
}

type ProductionTargetStatus struct {
	BindingState assistantturns.TargetBindingState `json:"bindingState,omitempty"`
	NodeID       string                            `json:"nodeId"`
	Kind         string                            `json:"kind"`
	TaskID       string                            `json:"taskId,omitempty"`
	Outcome      *model.TaskOutcome                `json:"outcome,omitempty"`
	Media        *MediaFacts                       `json:"media,omitempty"`
	Quality      *MediaQuality                     `json:"quality,omitempty"`
	RetryAllowed bool                              `json:"retryAllowed"`
	resource     *model.Resource
	rules        *MediaAcceptance
	nativeFrame  nativeVideoFrame
}

func (run ProductionRun) Status(tx *gorm.DB, userID, canvasID, sourceID, currentTurnID string) (ProductionStatus, error) {
	return run.status(tx, userID, canvasID, sourceID, currentTurnID, false)
}

func (run ProductionRun) status(tx *gorm.DB, userID, canvasID, sourceID, currentTurnID string, continuationSnapshot bool) (ProductionStatus, error) {
	status := ProductionStatus{Proposals: []ProductionProposalStatus{}}
	source, err := productionSource(tx, userID, canvasID, sourceID)
	if err != nil {
		return status, err
	}
	if currentTurnID != "" && (source.Undone || source.ContinuationInvalidated) {
		return status, productionRevoked()
	}
	if currentTurnID != "" && currentTurnID != sourceID {
		var count int64
		if err := tx.Model(&model.AssistantContinuation{}).Where("turn_id = ? AND source_turn_id = ? AND user_id = ? AND canvas_id = ? AND state IN ?", currentTurnID, sourceID, userID, canvasID, []string{"claimed", "running"}).Count(&count).Error; err != nil {
			return status, err
		}
		if count != 1 {
			return status, PermissionDenied("production_scope_mismatch", "此轮无法读取该制作记录")
		}
	}
	var plan GenerationAuthorization
	if source.GenerationAuthorizationJSON == "" {
		return status, nil
	}
	if err := json.Unmarshal([]byte(source.GenerationAuthorizationJSON), &plan); err != nil {
		return status, err
	}
	if continuationSnapshot && (plan.Actor == nil || plan.SourceTurnID != sourceID || source.Undone || source.ContinuationInvalidated) {
		return status, nil
	}
	order, err := LookupGenerationOrderInTx(tx, userID, plan.ProposalID)
	if err != nil || order == nil || order.SourceTurnID != sourceID || order.CanvasID != canvasID {
		return status, err
	}
	doc, nodes, err := run.canvas(userID, canvasID)
	if err != nil {
		return status, err
	}
	proposal := ProductionProposalStatus{ProposalID: order.ProposalID, Status: order.Status, Targets: []ProductionTargetStatus{}}
	hasWaitingContinuation := false
	if !continuationSnapshot && order.Status == GenerationOrderSubmitted && order.ContinuationID != "" && !source.Undone && !source.ContinuationInvalidated {
		var count int64
		if err := tx.Model(&model.AssistantContinuation{}).
			Where("id = ? AND user_id = ? AND canvas_id = ? AND source_turn_id = ? AND proposal_id = ? AND state = ?", order.ContinuationID, userID, canvasID, sourceID, order.ProposalID, "waiting").
			Count(&count).Error; err != nil {
			return status, err
		}
		hasWaitingContinuation = count == 1
	}
	mayRetry := !continuationSnapshot && productionRetryAuthorized(order, source, plan) &&
		(order.ContinuationID == "" || hasWaitingContinuation) && checkProductionTargets(run.Domain, doc, plan.Targets) == nil
	for _, target := range order.Targets {
		item := ProductionTargetStatus{NodeID: target.NodeID, Kind: target.Kind}
		if order.Status == GenerationOrderSubmitted {
			task, err := currentProductionTask(tx, userID, order, order.ProposalID, target.NodeID)
			if err != nil {
				return status, err
			}
			if task == nil {
				proposal.AwaitingAdmission = hasWaitingContinuation
			} else {
				if err := ValidateProductionTask(task, canvasID, target); err != nil {
					return status, err
				}
				item.TaskID = task.ID
				inspection, err := inspectProductionTask(tx, userID, *task, target, nodes)
				if err != nil {
					return status, err
				}
				item.BindingState = inspection.State
				if inspection.State == assistantturns.TargetBindingReady {
					item.resource = run.productionResource(userID, productionNodeMeta(nodes, target.NodeID), target.Kind)
					if rules, ok := order.MediaChecks[target.NodeID]; ok {
						item.rules = &rules
						item.nativeFrame = nativeProductionFrame(target)
					}
				}
				if !continuationSnapshot {
					if inspection.Projection.Outcome.Phase != "" {
						item.Outcome = &inspection.Projection.Outcome
					} else {
						proj, _, _, err := assistantturns.ProjectTaskInTx(tx, userID, *task)
						if err != nil {
							return status, err
						}
						item.Outcome = &proj.Outcome
					}
					item.RetryAllowed = mayRetry && inspection.State == assistantturns.TargetBindingFailed &&
						run.checkProductionRetry(userID, target, nodes, task, *item.Outcome, order.ModelConfigRevision) == nil
				}
			}
		}
		proposal.Targets = append(proposal.Targets, item)
	}
	status.Proposals = append(status.Proposals, proposal)
	return status, nil
}

func inspectProductionTask(tx *gorm.DB, userID string, task model.Task, target GenerationTarget, nodes map[string]map[string]any) (assistantturns.TaskTargetInspection, error) {
	return assistantturns.InspectTaskTargetsInTx(tx, userID, task, target.Kind, target.NodeID, []string{target.NodeID}, func(id string) (map[string]any, bool) {
		meta := productionNodeMeta(nodes, id)
		return meta, meta != nil
	})
}

// ObserveMedia probes file-backed facts after the status snapshot transaction has released SQLite.
func (status *ProductionStatus) ObserveMedia(ctx context.Context, dataDir string) {
	for i := range status.Proposals {
		for j := range status.Proposals[i].Targets {
			target := &status.Proposals[i].Targets[j]
			target.Media = probeProductionResource(ctx, dataDir, target.Kind, target.resource)
			if target.BindingState == assistantturns.TargetBindingReady && target.Media == nil {
				target.BindingState = assistantturns.TargetBindingTargetChanged
			}
			if target.rules != nil {
				var facts MediaFacts
				if target.Media != nil {
					facts = *target.Media
				}
				quality := checkMediaQuality(*target.rules, facts, target.nativeFrame)
				target.Quality = &quality
			}
			target.resource, target.rules = nil, nil
		}
	}
}

// MediaFacts inspects a ready owned resource after the caller verifies its task and node binding.
func (run ProductionRun) MediaFacts(ctx context.Context, userID string, meta map[string]any, kind string) *MediaFacts {
	return probeProductionResource(ctx, run.DataDir, kind, run.productionResource(userID, meta, kind))
}

func (run ProductionRun) productionResource(userID string, meta map[string]any, kind string) *model.Resource {
	key, _ := meta["storageKey"].(string)
	id, ok := strings.CutPrefix(key, "resource:")
	if !ok {
		return nil
	}
	resource, err := run.OwnedReadyResource(userID, id)
	if err != nil || resource == nil || (resource.Kind != "" && resource.Kind != kind) {
		return nil
	}
	return resource
}

func probeProductionResource(ctx context.Context, dataDir, kind string, resource *model.Resource) *MediaFacts {
	file := openProductionAsset(dataDir, resource)
	if file == nil {
		return nil
	}
	defer file.Close()
	facts := &MediaFacts{DurationMs: resource.DurationMs, Width: resource.Width, Height: resource.Height}
	if kind == "image" {
		return facts
	}
	observed, err := mediatools.ProbeLocal(ctx, file.Name())
	if err == nil {
		facts.HasAudio = &observed.HasAudio
		facts.DurationMs = observed.DurationMs
		if observed.HasVideo {
			facts.Width, facts.Height = observed.DisplayDimensions()
		}
	}
	return facts
}

func openProductionAsset(dataDir string, resource *model.Resource) *os.File {
	if resource == nil {
		return nil
	}
	file, err := localasset.NewFileStore(dataDir).Open(resource.ObjectKey)
	if err != nil {
		return nil
	}
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
		_ = file.Close()
		return nil
	}
	return file
}

func CurrentProductionTask(tx *gorm.DB, userID, proposalID, nodeID string) (*model.Task, error) {
	order, err := LookupGenerationOrderInTx(tx, userID, proposalID)
	if err != nil {
		return nil, err
	}
	return currentProductionTask(tx, userID, order, proposalID, nodeID)
}
