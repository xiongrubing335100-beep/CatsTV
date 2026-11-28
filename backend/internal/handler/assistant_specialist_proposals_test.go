package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/model"
)

const specialistTestImageConfig = `{"imageModel":"custom::image","channels":[{"id":"custom","enabled":true,"baseUrl":"https://example.invalid/v1","apiKey":"test-only","models":["image"],"modelProfiles":[{"model":"image","capability":"image","protocol":"openai-image"}]}]}`

func TestSpecialistProposalRecoveryAndOwnerConfirmation(t *testing.T) {
	const turn = "aa780079"
	var hostProposals []any
	e := newAssistantTestEnv(t, func(_ *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_ = json.NewEncoder(w).Encode(map[string]any{"turns": []any{map[string]any{"turnId": turn, "proposals": hostProposals}}})
		})
	})
	if err := e.service.SaveLocalModelConfig([]byte(specialistTestImageConfig)); err != nil {
		t.Fatal(err)
	}
	owner, err := e.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = e.service.UpsertUserCanvasProject(owner.ID, json.RawMessage(`{"id":"assistant-canvas","revision":1,"title":"A","nodes":[{"id":"n1","type":"image","title":"first","metadata":{"prompt":"frozen"},"position":{"x":12,"y":3}}],"connections":[]}`)); err != nil {
		t.Fatal(err)
	}
	e.beginTurn(t, turn, assistantTurnInput(nil, nil))
	actor := `{"taskId":"visual1","role":"visual","revision":2,"dependencyVersions":{"plan":1}}`
	op := specialistOp(t, e, turn, actor, "canvas.generation.propose", "visual-card", `{"canvasId":"assistant-canvas","nodeIds":["n1"],"kind":"image"}`)
	if op.Code != 200 {
		t.Fatal(op.Body)
	}
	receipt := decodeEnvelope(t, op)["result"].(map[string]any)
	id := receipt["proposalId"].(string)
	ordinary := map[string]any{"proposalId": "gp-ordinary", "kind": "image"}
	hostProposals = []any{ordinary, map[string]any{"proposalId": id, "model": "wrong"}, map[string]any{"proposalId": "gp-invented", "specialist": map[string]any{"role": "visual"}}}
	rev, _ := e.canvasSnapshot(t)
	m := specialistOp(t, e, turn, layoutActor, "canvas.node.move", "layout-after-quote", fmt.Sprintf(`{"canvasId":"assistant-canvas","expectedRevision":%d,"nodeId":"n1","position":{"x":5,"y":8}}`, rev))
	if m.Code != 200 {
		t.Fatal(m.Body)
	}
	if err = e.service.FinalizeAssistantTurn(turn); err != nil {
		t.Fatal(err)
	}
	h := decodeEnvelope(t, e.call(t, http.MethodGet, "/assistant/history?canvasId="+e.canvasID, ""))
	history := h["turns"].([]any)[0].(map[string]any)
	line := assistantOutputsLine([]byte(`{"type":"turn_end","turnId":"aa780079","proposals":[{"proposalId":"gp-ordinary","kind":"image"}]}`), e.service, owner.ID, e.canvasID, turn)
	var terminal map[string]any
	if err = json.Unmarshal(line, &terminal); err != nil {
		t.Fatal(err)
	}
	for _, view := range []map[string]any{history, terminal} {
		cards, _ := view["proposals"].([]any)
		if len(cards) != 2 {
			t.Fatalf("missing/forged cards: %+v", cards)
		}
		card := cards[1].(map[string]any)
		if !reflect.DeepEqual(cards[0], ordinary) || card["model"] != receipt["model"] || !reflect.DeepEqual(card["targets"], receipt["targets"]) || !reflect.DeepEqual(card["estimate"], receipt["estimate"]) || card["specialist"].(map[string]any)["taskId"] != "visual1" {
			t.Fatalf("wrong recovered card: %+v", cards)
		}
	}
	production := "/assistant/turns/" + turn + "/proposals/" + id + "/production"
	body := `{"canvasId":"assistant-canvas","kind":"image","nodeIds":["n1"]}`
	forged := e.call(t, http.MethodPost, production, `{"canvasId":"assistant-canvas","kind":"image","nodeIds":["n1"],"continuePlan":true}`)
	if forged.Code != 409 || envelopeReason(t, forged.Body.String()) != "production_changed" {
		t.Fatalf("changed authorization scope: %d %s", forged.Code, forged.Body)
	}
	// Changing the real paid inputs must reject the original quote. Restoring them
	// is safe even though the canvas has advanced several revisions.
	for _, prompt := range []string{"edited", "frozen"} {
		rev, _ := e.canvasSnapshot(t)
		if _, err := e.service.CanvasService().UpdateUserCanvasNodeFields(owner.ID, e.canvasID, "n1", map[string]any{"content": prompt}, rev); err != nil {
			t.Fatal(err)
		}
		if prompt == "edited" {
			stale := e.call(t, http.MethodPost, production, body)
			if stale.Code != 409 || envelopeReason(t, stale.Body.String()) != "production_changed" {
				t.Fatalf("changed prompt accepted: %d %s", stale.Code, stale.Body)
			}
		}
	}
	approved := e.call(t, http.MethodPost, production, body)
	if approved.Code != 200 {
		t.Fatalf("layout-only edit blocked confirmation: %d %s", approved.Code, approved.Body)
	}
	first := decodeEnvelope(t, approved)
	replay := e.call(t, http.MethodPost, production, body)
	if replay.Code != 200 || !reflect.DeepEqual(first["taskIds"], decodeEnvelope(t, replay)["taskIds"]) {
		t.Fatalf("confirmation replay: %d %s", replay.Code, replay.Body)
	}
	// A fresh quote catches model configuration drift even when the pinned model still exists.
	const next = "aa780080"
	e.beginTurn(t, next, assistantTurnInput(nil, nil))
	fresh := specialistOp(t, e, next, actor, "canvas.generation.propose", "next-visual-card", `{"canvasId":"assistant-canvas","nodeIds":["n1"],"kind":"image"}`)
	if fresh.Code != 200 {
		t.Fatal(fresh.Body)
	}
	nextID := decodeEnvelope(t, fresh)["result"].(map[string]any)["proposalId"].(string)
	if err := e.service.FinalizeAssistantTurn(next); err != nil {
		t.Fatal(err)
	}
	newConfig := strings.Replace(specialistTestImageConfig, "https://example.invalid/v1", "https://changed.invalid/v1", 1)
	if err := e.service.SaveLocalModelConfig([]byte(newConfig)); err != nil {
		t.Fatal(err)
	}
	stale := e.call(t, http.MethodPost, "/assistant/turns/"+next+"/proposals/"+nextID+"/production", body)
	if stale.Code != 409 || envelopeReason(t, stale.Body.String()) != "generation_config_changed" {
		t.Fatalf("configuration drift: %d %s", stale.Code, stale.Body)
	}

}

func TestSpecialistApprovalBindsReadyReferenceMaterial(t *testing.T) {
	const turn = "fed10032"
	e := newAssistantTestEnv(t, nil)
	if err := e.service.SaveLocalModelConfig([]byte(specialistTestImageConfig)); err != nil {
		t.Fatal(err)
	}
	owner, err := e.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"first-resource", "new-resource"} {
		if err := e.service.Database().Create(&model.Resource{ID: id, UserID: owner.ID, Status: model.ResourceStatusReady, MimeType: "image/png", Width: 100, Height: 50}).Error; err != nil {
			t.Fatal(err)
		}
	}
	save := func(resource string, x int) {
		t.Helper()
		revision, _ := e.canvasSnapshot(t)
		doc := fmt.Sprintf(`{"id":%q,"revision":%d,"title":"A","nodes":[{"id":"ref","type":"image","metadata":{"storageKey":"resource:%s"}},{"id":"n1","type":"image","title":"target","metadata":{"prompt":"frozen"},"position":{"x":%d,"y":3}}],"connections":[{"id":"edge","fromNodeId":"ref","toNodeId":"n1"}]}`, e.canvasID, revision, resource, x)
		if _, err := e.service.UpsertUserCanvasProject(owner.ID, json.RawMessage(doc)); err != nil {
			t.Fatal(err)
		}
	}
	save("first-resource", 12)
	e.beginTurn(t, turn, assistantTurnInput(nil, nil))
	actor := `{"taskId":"refs","role":"visual","revision":1,"dependencyVersions":{}}`
	quote := specialistOp(t, e, turn, actor, "canvas.generation.propose", "freeze-ready-ref", `{"canvasId":"assistant-canvas","nodeIds":["n1"],"kind":"image"}`)
	if quote.Code != 200 {
		t.Fatal(quote.Body)
	}
	id := decodeEnvelope(t, quote)["result"].(map[string]any)["proposalId"].(string)
	if err := e.service.FinalizeAssistantTurn(turn); err != nil {
		t.Fatal(err)
	}
	url := "/assistant/turns/" + turn + "/proposals/" + id + "/production"
	body := `{"canvasId":"assistant-canvas","nodeIds":["n1"],"kind":"image"}`
	save("new-resource", 22)
	refused := e.call(t, http.MethodPost, url, body)
	if refused.Code != 409 || envelopeReason(t, refused.Body.String()) != "production_changed" {
		t.Fatalf("same node with replacement reference accepted: %d %s", refused.Code, refused.Body)
	}
	var count int64
	if err := e.service.Database().Model(&model.Task{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("rejected reference created %d tasks: %v", count, err)
	}
	save("first-resource", 84)
	approved := e.call(t, http.MethodPost, url, body)
	if approved.Code != 200 {
		t.Fatalf("layout change blocked approved material: %d %s", approved.Code, approved.Body)
	}
	taskID := decodeEnvelope(t, approved)["taskIds"].([]any)[0].(string)
	var task model.Task
	if err := e.service.Database().First(&task, "id = ?", taskID).Error; err != nil {
		t.Fatal(err)
	}
	var input struct {
		ReferenceImages []struct{ ID, StorageKey string }
	}
	if err := json.Unmarshal([]byte(task.InputJSON), &input); err != nil || len(input.ReferenceImages) != 1 || input.ReferenceImages[0].ID != "ref" || input.ReferenceImages[0].StorageKey != "resource:first-resource" {
		t.Fatalf("admitted reference %+v %v", input, err)
	}
}
