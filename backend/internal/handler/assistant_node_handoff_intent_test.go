package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
)

func TestAssistantNodeHandoffKeepsIndependentQuotesPending(t *testing.T) {
	e, _, chat := nodeHandoffIntentFixture(t, false)
	check := func(turn, proposal string, want int) {
		t.Helper()
		response := e.call(t, http.MethodPost, "/assistant/turns/"+turn+"/proposals/"+proposal+"/run", fmt.Sprintf(`{"canvasId":%q}`, e.canvasID))
		if response.Code != want {
			t.Fatalf("quote %s gate: got %d, want %d: %s", proposal, response.Code, want, response.Body)
		}
	}

	ordinaryTurn, ordinaryQuote := chat("audio", "")
	imageTurn, imageQuote := chat("image", "image")
	videoTurn, videoQuote := chat("video", "video")
	audioTurn, audioQuote := chat("audio", "audio")
	check(ordinaryTurn, ordinaryQuote, http.StatusConflict)
	check(imageTurn, imageQuote, http.StatusOK)
	check(videoTurn, videoQuote, http.StatusOK)
	check(audioTurn, audioQuote, http.StatusOK)

	newImageTurn, newImageQuote := chat("image", "image")
	check(imageTurn, imageQuote, http.StatusConflict)
	check(newImageTurn, newImageQuote, http.StatusOK)
	check(videoTurn, videoQuote, http.StatusOK)
	check(audioTurn, audioQuote, http.StatusOK)

	chat("", "")
	check(newImageTurn, newImageQuote, http.StatusConflict)
	check(videoTurn, videoQuote, http.StatusConflict)
	check(audioTurn, audioQuote, http.StatusConflict)
	var created int64
	if err := e.service.Database().Model(&model.Task{}).Count(&created).Error; err != nil || created != 0 {
		t.Fatalf("preparing quotes created generation tasks: %d, %v", created, err)
	}
}

func nodeHandoffIntentFixture(t *testing.T, continues bool) (*assistantTestEnv, string, func(string, string) (string, string)) {
	t.Helper()
	const session = "durable:ab21ff35-2222-3333-4444-555555555555"
	var ownerID string
	e := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/cancel" {
				_ = json.NewEncoder(w).Encode(map[string]any{"accepted": true, "state": "stopped"})
				return
			}
			var request struct {
				TurnID          string   `json:"turnId"`
				SelectedNodeIDs []string `json:"selectedNodeIds"`
			}
			if err := json.NewDecoder(r.Body).Decode(&request); r.URL.Path != "/chat" || err != nil {
				http.Error(w, "unexpected host request", http.StatusBadRequest)
				return
			}
			if err := env.service.AssistantTurns().BindDurableSession(ownerID, request.TurnID, session, false); err != nil {
				t.Errorf("bind session: %v", err)
				http.Error(w, "bind failed", http.StatusInternalServerError)
				return
			}
			if len(request.SelectedNodeIDs) == 1 {
				kind := request.SelectedNodeIDs[0]
				actor := `{"taskId":"prepare","role":"visual","revision":1,"dependencyVersions":{}}`
				input := map[string]any{"canvasId": env.canvasID, "nodeIds": []string{kind}, "kind": kind}
				if continues && kind == "image" {
					input["productionNodeIds"] = []string{kind}
				}
				quote := specialistOp(t, env, request.TurnID, actor, "canvas.generation.propose", "quote-"+request.TurnID,
					string(harborJSON(t, input)))
				if quote.Code != http.StatusOK {
					t.Errorf("quote %s: %d %s", kind, quote.Code, quote.Body)
					http.Error(w, "quote failed", http.StatusInternalServerError)
					return
				}
			}
			w.Header().Set("Content-Type", "application/x-ndjson")
			_ = json.NewEncoder(w).Encode(map[string]any{"type": "turn_end", "turnId": request.TurnID, "sessionId": session})
		})
	})
	owner, err := e.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	ownerID = owner.ID
	if err := e.service.SaveLocalModelConfig(harborModelConfig(t, "https://example.invalid/v1")); err != nil {
		t.Fatal(err)
	}
	canvas := `{"id":"assistant-canvas","revision":1,"title":"准备原卡","nodes":[
		{"id":"image","type":"image","title":"图","metadata":{"composerContent":"雾灯"}},
		{"id":"video","type":"video","title":"视频","metadata":{"composerContent":"镜头前推"}},
		{"id":"audio","type":"audio","title":"音频","metadata":{"composerContent":"灯还亮着"}}],"connections":[]}`
	if _, err := e.service.UpsertUserCanvasProject(ownerID, []byte(canvas)); err != nil {
		t.Fatal(err)
	}
	chat := func(kind, handoff string) (turnID, proposalID string) {
		t.Helper()
		input := map[string]any{"canvasId": e.canvasID, "sessionId": session, "message": "准备原卡", "agentMode": "super", "permissionMode": "canvas"}
		if kind != "" {
			input["selectedNodeIds"] = []string{kind}
		}
		if handoff != "" {
			input["nodeHandoff"] = handoff
		}
		body, _ := json.Marshal(input)
		response := e.call(t, http.MethodPost, "/assistant/chat", string(body))
		var terminal struct {
			Type      string `json:"type"`
			TurnID    string `json:"turnId"`
			Proposals []struct {
				ID     string `json:"proposalId"`
				Status string `json:"status"`
			} `json:"proposals"`
		}
		if response.Code != http.StatusOK || json.Unmarshal([]byte(strings.TrimSpace(response.Body.String())), &terminal) != nil || terminal.Type != "turn_end" {
			t.Fatalf("handoff %s: %d %s", kind, response.Code, response.Body)
		}
		if kind != "" {
			if len(terminal.Proposals) != 1 || terminal.Proposals[0].Status != "pending" {
				t.Fatalf("missing pending %s order: %s", kind, response.Body)
			}
			proposalID = terminal.Proposals[0].ID
		}
		return terminal.TurnID, proposalID
	}
	return e, ownerID, chat
}

func TestAssistantNodeHandoffKeepsConfirmedIndependentContinuation(t *testing.T) {
	e, owner, chat := nodeHandoffIntentFixture(t, true)
	source, proposal := chat("image", "image")
	turnPath := "/assistant/turns/" + source
	proposalPath := turnPath + "/proposals/" + proposal
	approval := e.call(t, http.MethodPost, proposalPath+"/production", `{"canvasId":"assistant-canvas","kind":"image","nodeIds":["image"],"continuePlan":true}`)
	if approval.Code != http.StatusOK {
		t.Fatalf("confirm: %d %s", approval.Code, approval.Body)
	}
	approved := decodeEnvelope(t, approval)
	continuationID := approved["continuationId"].(string)
	taskID := approved["taskIds"].([]any)[0].(string)
	if err := e.service.Database().Model(&model.Task{}).Where("id = ?", taskID).Updates(map[string]any{
		"status": model.TaskStatusFailed, "stage": "请求尚未提交",
	}).Error; err != nil {
		t.Fatal(err)
	}
	checkState := func(want string, invalidated bool) {
		t.Helper()
		var turn model.AssistantTurn
		if err := e.service.Database().First(&turn, "turn_id = ?", source).Error; err != nil {
			t.Fatal(err)
		}
		var continuation model.AssistantContinuation
		if err := e.service.Database().First(&continuation, "id = ?", continuationID).Error; err != nil {
			t.Fatal(err)
		}
		if continuation.State != want || turn.ContinuationInvalidated != invalidated {
			t.Fatalf("image continuation = %s, invalidated = %t; want %s, %t", continuation.State, turn.ContinuationInvalidated, want, invalidated)
		}
	}
	checkState("waiting", false)
	chat("video", "video")
	checkState("waiting", false)

	response := e.call(t, http.MethodGet, turnPath+"/production-status?canvasId="+e.canvasID, "")
	var status struct{ Data operations.ProductionStatus }
	if err := json.Unmarshal(response.Body.Bytes(), &status); err != nil || response.Code != http.StatusOK ||
		len(status.Data.Proposals) != 1 || len(status.Data.Proposals[0].Targets) != 1 ||
		status.Data.Proposals[0].ProposalID != proposal || !status.Data.Proposals[0].Targets[0].RetryAllowed {
		t.Fatalf("image proposal lost lookup or retry permission: %d %s (decode %v)", response.Code, response.Body, err)
	}
	retryBody := fmt.Sprintf(`{"canvasId":%q,"taskId":%q}`, e.canvasID, taskID)
	retry := e.call(t, http.MethodPost, proposalPath+"/retry", retryBody)
	if retry.Code != http.StatusOK {
		t.Fatalf("image retry after video handoff: %d %s", retry.Code, retry.Body)
	}
	replacement := decodeEnvelope(t, retry)["taskId"].(string)
	if replacement == "" || replacement == taskID {
		t.Fatalf("retry did not create a replacement: %s", retry.Body)
	}

	// Finalize the fixture task so the real continuation moves to the host.
	if err := e.service.Database().Model(&model.Task{}).Where("id = ?", replacement).Update("status", model.TaskStatusCancelled).Error; err != nil {
		t.Fatal(err)
	}
	claim, err := e.service.ClaimAssistantContinuation(owner, continuationID)
	if err != nil || claim.State != "claimed" {
		t.Fatalf("claim image continuation: %+v %v", claim, err)
	}
	if err := e.service.AssistantTurns().VerifyContinuation(owner, claim.ID, claim.TurnID, claim.SessionID); err != nil {
		t.Fatal(err)
	}
	chat("audio", "audio")
	checkState("running", false)
	if err := e.service.AssistantTurns().VerifyContinuation(owner, claim.ID, claim.TurnID, claim.SessionID); err != nil {
		t.Fatalf("independent handoff fenced the running host: %v", err)
	}
	chat("image", "image")
	checkState("cancelled", true)
	if denied := e.call(t, http.MethodPost, proposalPath+"/run", `{"canvasId":"assistant-canvas"}`); denied.Code != http.StatusConflict {
		t.Fatalf("old proposal after same-node handoff: %d %s", denied.Code, denied.Body)
	}
}
