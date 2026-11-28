package app

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"strings"
	"testing"

	"gorm.io/gorm"
	localasset "infinite-canvas/backend/internal/asset"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
)

const progressProductionUser, progressProductionSource, progressProductionProposal = "local", "11223344aabbccdd", "gp-progress"

func specializeProgressProduction(t *testing.T, svc *Service, checks map[string]operations.MediaAcceptance) {
	t.Helper()
	const userID, sourceID, proposalID = progressProductionUser, progressProductionSource, progressProductionProposal
	order, err := operations.LookupGenerationOrderInTx(svc.Database(), userID, proposalID)
	if err != nil {
		t.Fatal(err)
	}
	actor := &assistantturns.SpecialistActor{TaskID: "harbor", Role: "visual", Revision: 1, DependencyVersions: map[string]int{}}
	order.Actor, order.MediaChecks = actor, checks
	if err := operations.UpsertGenerationOrderInTx(svc.Database(), userID, *order); err != nil {
		t.Fatal(err)
	}
	var source model.AssistantTurn
	if err := svc.Database().First(&source, "turn_id = ?", sourceID).Error; err != nil {
		t.Fatal(err)
	}
	var plan operations.GenerationAuthorization
	if err := json.Unmarshal([]byte(source.GenerationAuthorizationJSON), &plan); err != nil {
		t.Fatal(err)
	}
	plan.Actor, plan.MediaChecks = actor, checks
	frozen, err := json.Marshal(plan)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.Database().Model(&source).Update("generation_authorization_json", string(frozen)).Error; err != nil {
		t.Fatal(err)
	}
}

func progressProductionChecks() map[string]operations.MediaAcceptance {
	width, duration := 108, int64(4000)
	return map[string]operations.MediaAcceptance{
		"image": {Width: &width}, "speech": {DurationMs: &duration}, "video": {DurationMs: &duration},
	}
}

func TestSpecialistProductionRetryAdvancesOnlyReplacement(t *testing.T) {
	svc, canvasID, continuationID := productionProgressFixture(t)
	specializeProgressProduction(t, svc, progressProductionChecks())
	const userID, sourceID, proposalID = progressProductionUser, progressProductionSource, progressProductionProposal

	expectProgressWaiting(t, svc, continuationID, 2)
	completeSpecialistMaterial(t, svc, canvasID, "speech")
	speech := progressTask(t, svc, "speech")
	failed := progressTask(t, svc, "image")
	if err := svc.Database().Model(&failed).Updates(map[string]any{"status": model.TaskStatusFailed, "stage": "请求尚未提交", "error": "local fixture"}).Error; err != nil {
		t.Fatal(err)
	}
	expectProgressWaiting(t, svc, continuationID, 2)
	// Opening the main chat records the admitted job on the waiting receipt.
	var waiting model.AssistantContinuation
	if err := svc.Database().First(&waiting, "id = ?", continuationID).Error; err != nil {
		t.Fatal(err)
	}
	items, err := svc.AssistantTurns().ListContinuations(userID, canvasID, waiting.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || len(items[0].TaskIDs) != 1 || items[0].TaskIDs[0] != failed.ID {
		t.Fatalf("waiting receipt omitted the first job: %+v", items)
	}

	request := operations.ProductionRetryInput{CanvasID: canvasID, TaskID: failed.ID}
	retry, err := svc.RetryAssistantProduction(userID, sourceID, proposalID, request)
	if err != nil || retry.TaskID == "" || retry.TaskID == failed.ID || retry.NodeID != "image" || retry.ContinuationID != continuationID {
		t.Fatalf("retry=%+v err=%v", retry, err)
	}
	replay, err := svc.RetryAssistantProduction(userID, sourceID, proposalID, request)
	if err != nil || replay.TaskID != retry.TaskID {
		t.Fatalf("replay=%+v err=%v", replay, err)
	}
	_, err = svc.RetryAssistantProduction(userID, sourceID, proposalID, operations.ProductionRetryInput{CanvasID: canvasID, TaskID: speech.ID})
	if err == nil {
		t.Fatal("successful sibling was accepted for retry")
	}
	expectProgressWaiting(t, svc, continuationID, 3)
	status, err := svc.AssistantProductionStatus(context.Background(), userID, canvasID, sourceID, "")
	if err != nil || len(status.Proposals) != 1 || status.Proposals[0].Targets[0].TaskID != retry.TaskID {
		t.Fatalf("status=%+v err=%v", status, err)
	}
	var replacement model.Task
	if err := svc.Database().First(&replacement, "id = ?", retry.TaskID).Error; err != nil {
		t.Fatal(err)
	}
	completeSpecialistTaskMaterial(t, svc, canvasID, "image", replacement)
	expectProgressWaiting(t, svc, continuationID, 4)
	if progressTask(t, svc, "speech").ID != speech.ID {
		t.Fatal("successful sibling changed")
	}
	completeSpecialistMaterial(t, svc, canvasID, "video")
	wake, err := svc.ClaimAssistantContinuation(userID, continuationID)
	if err != nil || len(wake.TaskIDs) != 1 || wake.TaskIDs[0] != retry.TaskID {
		t.Fatalf("wake=%+v err=%v", wake, err)
	}
}

func TestSpecialistProductionChecksCurrentBoundMediaBeforeAdmittingDependents(t *testing.T) {
	svc, canvasID, continuationID := productionProgressFixture(t)
	checks := progressProductionChecks()
	checks["image"] = operations.MediaAcceptance{AspectRatio: "16:9"}
	specializeProgressProduction(t, svc, checks)
	expectProgressWaiting(t, svc, continuationID, 2)
	completeSpecialistMaterial(t, svc, canvasID, "speech")
	completeSpecialistMaterial(t, svc, canvasID, "image")
	if _, err := svc.ClaimAssistantContinuation(progressProductionUser, continuationID); err != nil {
		t.Fatalf("QC mismatch did not wake the receipt for an explanation: %v", err)
	}
	var tasks int64
	if err := svc.Database().Model(&model.Task{}).Count(&tasks).Error; err != nil || tasks != 2 {
		t.Fatalf("wrong aspect ratio admitted dependent: tasks=%d err=%v", tasks, err)
	}
	status, err := svc.AssistantProductionStatus(context.Background(), progressProductionUser, canvasID, progressProductionSource, "")
	if err != nil || len(status.Proposals) != 1 || len(status.Proposals[0].Targets) != 3 {
		t.Fatalf("status=%+v err=%v", status, err)
	}
	target := status.Proposals[0].Targets[0]
	if target.Quality == nil || target.Quality.Verification != "failed" || target.Media == nil || target.Media.Width != 108 || target.RetryAllowed {
		t.Fatalf("unexpected resulting QC facts: %+v", target)
	}
	order, err := operations.LookupGenerationOrderInTx(svc.Database(), progressProductionUser, progressProductionProposal)
	if err != nil {
		t.Fatal(err)
	}
	err = svc.Database().Transaction(func(tx *gorm.DB) error {
		domain := svc.BindDomain(tx).(operations.AuthorizedGenerationAdmission)
		_, err := domain.SubmitAuthorizedGeneration(progressProductionUser, progressProductionSource, canvasID, []operations.GenerationTarget{order.Targets[1]})
		return err
	})
	if err == nil || operations.AsError(err).Reason != "generation_dependencies_not_ready" {
		t.Fatalf("direct assistant submission bypassed QC: %v", err)
	}
	if err := localasset.NewFileStore(svc.DataDir()).Delete("tests/production/image"); err != nil {
		t.Fatal(err)
	}
	status, err = svc.AssistantProductionStatus(context.Background(), progressProductionUser, canvasID, progressProductionSource, "")
	if err != nil {
		t.Fatal(err)
	}
	target = status.Proposals[0].Targets[0]
	if target.Media != nil || target.Quality == nil || target.Quality.Verification != "unchecked" || target.BindingState == "ready" {
		t.Fatalf("missing local artifact produced positive catalog facts: %+v", target)
	}
	if err := svc.Database().Create(&model.Resource{ID: "foreign-binding", UserID: progressProductionUser, Kind: "image", Status: model.ResourceStatusReady, Width: 1920, Height: 1080}).Error; err != nil {
		t.Fatal(err)
	}
	mutateProgressNode(t, svc, canvasID, "image", func(meta map[string]any) {
		meta["storageKey"] = "resource:foreign-binding"
	})
	status, err = svc.AssistantProductionStatus(context.Background(), progressProductionUser, canvasID, progressProductionSource, "")
	if err != nil {
		t.Fatal(err)
	}
	target = status.Proposals[0].Targets[0]
	if target.Media != nil || target.Quality != nil {
		t.Fatalf("substituted media masqueraded as canonical output: %+v", target)
	}
}

func TestSpecialistProductionRetryRejectsChangedReferenceResource(t *testing.T) {
	svc, canvasID, continuationID := productionProgressFixture(t)
	specializeProgressProduction(t, svc, progressProductionChecks())
	expectProgressWaiting(t, svc, continuationID, 2)
	completeSpecialistMaterial(t, svc, canvasID, "image")
	completeSpecialistMaterial(t, svc, canvasID, "speech")
	expectProgressWaiting(t, svc, continuationID, 3)
	failed := progressTask(t, svc, "video")
	if err := svc.Database().Model(&failed).Updates(map[string]any{"status": model.TaskStatusFailed, "stage": "请求尚未提交"}).Error; err != nil {
		t.Fatal(err)
	}
	expectProgressWaiting(t, svc, continuationID, 3)
	if err := svc.Database().Create(&model.Resource{ID: "replacement-reference", UserID: progressProductionUser, Kind: "image", Status: model.ResourceStatusReady}).Error; err != nil {
		t.Fatal(err)
	}
	mutateProgressNode(t, svc, canvasID, "image", func(meta map[string]any) { meta["storageKey"] = "resource:replacement-reference" })
	req := operations.ProductionRetryInput{CanvasID: canvasID, TaskID: failed.ID}
	if _, err := svc.RetryAssistantProduction(progressProductionUser, progressProductionSource, progressProductionProposal, req); operations.AsError(err) == nil || operations.AsError(err).Reason != "production_changed" {
		t.Fatalf("changed reference accepted: %v", err)
	}
	mutateProgressNode(t, svc, canvasID, "image", func(meta map[string]any) { meta["storageKey"] = "resource:material-image" })
	retry, err := svc.RetryAssistantProduction(progressProductionUser, progressProductionSource, progressProductionProposal, req)
	if err != nil || retry.TaskID == "" || retry.TaskID == failed.ID || retry.NodeID != "video" {
		t.Fatalf("unchanged reference not reusable: %+v %v", retry, err)
	}
	if err := svc.Database().Model(&model.Task{}).Where("id = ?", retry.TaskID).Updates(map[string]any{"status": model.TaskStatusFailed, "stage": "请求尚未提交"}).Error; err != nil {
		t.Fatal(err)
	}
	mutateProgressNode(t, svc, canvasID, "image", func(meta map[string]any) { meta["storageKey"] = "resource:replacement-reference" })
	if _, err := svc.ClaimAssistantContinuation(progressProductionUser, continuationID); err == nil {
		t.Fatal("changed upstream binding left the scheduler running")
	}
	var continuation model.AssistantContinuation
	if err := svc.Database().First(&continuation, "id = ?", continuationID).Error; err != nil || continuation.State != "cancelled" {
		t.Fatalf("changed upstream binding still waiting: state=%q err=%v", continuation.State, err)
	}
}

func TestSpecialistProductionDoesNotSubmitDependentsOfUncheckedMedia(t *testing.T) {
	svc, canvasID, continuationID := productionProgressFixture(t)
	checks := progressProductionChecks()
	image := checks["image"]
	image.UncheckedChecks = []string{"subject_match"}
	checks["image"] = image
	specializeProgressProduction(t, svc, checks)
	expectProgressWaiting(t, svc, continuationID, 2)
	completeSpecialistMaterial(t, svc, canvasID, "image")
	completeSpecialistMaterial(t, svc, canvasID, "speech")
	if _, err := svc.ClaimAssistantContinuation(progressProductionUser, continuationID); err != nil {
		t.Fatalf("expected an explanation round for unchecked media: %v", err)
	}
	var count int64
	if err := svc.Database().Model(&model.Task{}).Count(&count).Error; err != nil || count != 2 {
		t.Fatalf("unchecked image admitted dependent: jobs=%d err=%v", count, err)
	}
}

func TestSpecialistProductionSettlesWhenFrozenRetryModelChanged(t *testing.T) {
	svc, canvasID, continuationID := productionProgressFixture(t)
	specializeProgressProduction(t, svc, nil)
	const userID, sourceID, proposalID = progressProductionUser, progressProductionSource, progressProductionProposal
	order, err := operations.LookupGenerationOrderInTx(svc.Database(), userID, proposalID)
	if err != nil {
		t.Fatal(err)
	}
	_, _, revision, _, err := svc.ResolveAssistantGenerationModel("image", order.Targets[0].ModelKey)
	if err != nil || revision <= 0 {
		t.Fatalf("expected versioned model config: %d, %v", revision, err)
	}
	order.ModelConfigRevision = revision
	if err := operations.UpsertGenerationOrderInTx(svc.Database(), userID, *order); err != nil {
		t.Fatal(err)
	}
	expectProgressWaiting(t, svc, continuationID, 2)
	completeSpecialistMaterial(t, svc, canvasID, "speech")
	failed := progressTask(t, svc, "image")
	if err := svc.Database().Model(&failed).Updates(map[string]any{"status": model.TaskStatusFailed, "stage": "请求尚未提交"}).Error; err != nil {
		t.Fatal(err)
	}
	expectProgressWaiting(t, svc, continuationID, 2)
	config, err := svc.ReadLocalModelConfig()
	if err != nil {
		t.Fatal(err)
	}
	changed := strings.Replace(string(config), "https://example.invalid/v1", "https://changed.invalid/v1", 1)
	if changed == string(config) {
		t.Fatal("model URL was missing from local fixture")
	}
	if err := svc.SaveLocalModelConfig([]byte(changed)); err != nil {
		t.Fatal(err)
	}
	status, err := svc.AssistantProductionStatus(context.Background(), userID, canvasID, sourceID, "")
	if err != nil || len(status.Proposals) != 1 || status.Proposals[0].Targets[0].RetryAllowed {
		t.Fatalf("stale retry should be disabled: %+v %v", status, err)
	}
	wake, err := svc.ClaimAssistantContinuation(userID, continuationID)
	if err != nil || wake.State != "claimed" {
		t.Fatalf("plan should wake for the settled failure: %+v %v", wake, err)
	}
	status, err = svc.AssistantProductionStatus(context.Background(), userID, canvasID, sourceID, "")
	if err != nil || len(status.Proposals) != 1 || status.Proposals[0].AwaitingAdmission || status.Proposals[0].Status != operations.GenerationOrderSubmitted {
		t.Fatalf("settled status: %+v %v", status, err)
	}
	var count int64
	if err := svc.Database().Model(&model.Task{}).Count(&count).Error; err != nil || count != 2 {
		t.Fatalf("stale retry or dependency was submitted: %d %v", count, err)
	}
}

func completeSpecialistMaterial(t *testing.T, svc *Service, canvasID, nodeID string) {
	t.Helper()
	completeSpecialistTaskMaterial(t, svc, canvasID, nodeID, progressTask(t, svc, nodeID))
}

func completeSpecialistTaskMaterial(t *testing.T, svc *Service, canvasID, nodeID string, task model.Task) {
	t.Helper()
	completeProgressTaskMaterial(t, svc, canvasID, nodeID, task)
	objectKey := "tests/production/" + nodeID
	var body bytes.Buffer
	values := map[string]any{"object_key": objectKey, "provider": "local"}
	if nodeID == "image" {
		if err := png.Encode(&body, image.NewGray(image.Rect(0, 0, 108, 192))); err != nil {
			t.Fatal(err)
		}
		values["width"], values["height"] = 108, 192
	} else {
		body.WriteString("fixture payload")
		values["duration_ms"] = 4000
	}
	if err := localasset.NewFileStore(svc.DataDir()).Write(objectKey, &body); err != nil {
		t.Fatal(err)
	}
	if err := svc.Database().Model(&model.Resource{}).Where("id = ?", "material-"+nodeID).Updates(values).Error; err != nil {
		t.Fatal(err)
	}
}
