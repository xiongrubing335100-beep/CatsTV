package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
)

func TestAssistantProductionRetryOwnerAndOriginalOutcome(t *testing.T) {
	const source = "aa780098"
	e := newAssistantTestEnv(t, nil)
	owner, err := e.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	if err := e.service.SaveLocalModelConfig([]byte(specialistTestImageConfig)); err != nil {
		t.Fatal(err)
	}
	if _, err := e.service.UpsertUserCanvasProject(owner.ID, json.RawMessage(`{"id":"assistant-canvas","revision":1,"title":"Harbor","nodes":[{"id":"harbor","type":"image","metadata":{"prompt":"morning mist"}}],"connections":[]}`)); err != nil {
		t.Fatal(err)
	}
	e.beginTurn(t, source, assistantTurnInput(nil, nil))
	quote := specialistOp(t, e, source, `{"taskId":"visual","role":"visual","revision":1,"dependencyVersions":{}}`, "canvas.generation.propose", "retry-harbor", `{"canvasId":"assistant-canvas","nodeIds":["harbor"],"kind":"image"}`)
	if quote.Code != http.StatusOK {
		t.Fatal(quote.Body)
	}
	proposalID := decodeEnvelope(t, quote)["result"].(map[string]any)["proposalId"].(string)
	if err := e.service.FinalizeAssistantTurn(source); err != nil {
		t.Fatal(err)
	}
	base := "/assistant/turns/" + source
	proposal := base + "/proposals/" + proposalID
	approve := e.call(t, http.MethodPost, proposal+"/production", `{"canvasId":"assistant-canvas","kind":"image","nodeIds":["harbor"]}`)
	if approve.Code != http.StatusOK {
		t.Fatalf("approval: %d %s", approve.Code, approve.Body)
	}
	failedID := decodeEnvelope(t, approve)["taskIds"].([]any)[0].(string)
	body := fmt.Sprintf(`{"canvasId":"assistant-canvas","taskId":%q}`, failedID)
	status := func() operations.ProductionTargetStatus {
		t.Helper()
		reply := e.call(t, http.MethodGet, base+"/production-status?canvasId="+e.canvasID, "")
		var envelope struct {
			Data operations.ProductionStatus `json:"data"`
		}
		if err := json.Unmarshal(reply.Body.Bytes(), &envelope); err != nil || reply.Code != http.StatusOK ||
			len(envelope.Data.Proposals) != 1 || len(envelope.Data.Proposals[0].Targets) != 1 {
			t.Fatalf("status: %d %s err=%v", reply.Code, reply.Body, err)
		}
		return envelope.Data.Proposals[0].Targets[0]
	}
	host := map[string]string{assistantHostTokenHeader: assistantTestHostToken, "X-Beeftv-Ui-Session": e.uiToken}
	if blocked := e.callWithHeaders(t, http.MethodPost, proposal+"/retry", body, host); blocked.Code != http.StatusForbidden {
		t.Fatalf("host self-approved retry: %d %s", blocked.Code, blocked.Body)
	}
	if err := e.service.Database().Model(&model.Task{}).Where("id = ?", failedID).Updates(map[string]any{
		"status": model.TaskStatusFailed, "provider_request_id": "upstream-1",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if target := status(); target.TaskID != failedID || target.Outcome == nil || target.Outcome.Phase != "retrievable" || target.Media != nil || target.RetryAllowed {
		t.Fatalf("unexpected retrievable task status: %+v", target)
	}
	if denied := e.call(t, http.MethodPost, proposal+"/retry", body); denied.Code != http.StatusConflict || envelopeReason(t, denied.Body.String()) != "production_not_retryable" {
		t.Fatalf("retrievable retry: %d %s", denied.Code, denied.Body)
	}
	if err := e.service.Database().Model(&model.Task{}).Where("id = ?", failedID).Updates(map[string]any{
		"provider_request_id": "", "stage": "请求尚未提交",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if target := status(); target.Outcome == nil || target.Outcome.Phase != "failed" || !target.RetryAllowed {
		t.Fatalf("unexpected true failure status: %+v", target)
	}
	var replacementID string
	for range 2 {
		retry := e.call(t, http.MethodPost, proposal+"/retry", body)
		if retry.Code != http.StatusOK {
			t.Fatalf("owner retry: %d %s", retry.Code, retry.Body)
		}
		receipt := decodeEnvelope(t, retry)
		got := receipt["taskId"].(string)
		if got == "" || got == failedID || receipt["nodeId"] != "harbor" || (replacementID != "" && got != replacementID) {
			t.Fatalf("unexpected retry receipt: %+v", receipt)
		}
		replacementID = got
	}
	if target := status(); target.TaskID != replacementID || target.Outcome.Phase != "running" || target.RetryAllowed {
		t.Fatalf("unexpected replacement status: %+v", target)
	}

	const unrelated = "aa780099"
	e.beginTurn(t, unrelated, assistantTurnInput(nil, nil))
	runtime := "/assistant/runtime/turns/" + unrelated + "/production-status?canvasId=" + e.canvasID + "&sourceTurnId=" + source
	if denied := e.call(t, http.MethodGet, runtime, ""); denied.Code != http.StatusForbidden {
		t.Fatalf("UI read host-only status: %d %s", denied.Code, denied.Body)
	}
	if denied := e.callWithHeaders(t, http.MethodGet, runtime, "", host); denied.Code != http.StatusForbidden {
		t.Fatalf("unrelated host turn read source: %d %s", denied.Code, denied.Body)
	}
}
