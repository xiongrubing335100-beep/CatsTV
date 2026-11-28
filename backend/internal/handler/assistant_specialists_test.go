package handler

import (
	"encoding/json"
	"fmt"
	"infinite-canvas/backend/internal/agentops"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
)

const layoutActor = `{"taskId":"arrange","role":"layout","revision":1,"dependencyVersions":{"plan":1}}`

func specialistOp(t *testing.T, e *assistantTestEnv, turn, actor, op, id, params string) *httptest.ResponseRecorder {
	t.Helper()
	return e.callWithHeaders(t, http.MethodPost, "/ops/"+op, `{"specialist":`+actor+`,"opId":"`+id+`","params":`+params+`}`, map[string]string{"X-Beeftv-Agent-Turn": turn, "X-Beeftv-Agent-Token": assistantTestHostToken})
}

func TestSpecialistIdentityAndScope(t *testing.T) {
	e := newAssistantTestEnv(t, nil)
	const turn = "face1234"
	in := assistantTurnInput(nil, nil)
	in.PermissionMode = "full-access"
	e.beginTurn(t, turn, in)
	read := `{"canvasId":"` + e.canvasID + `"}`
	ownerToken, err := agentops.EnsureOwnerToken(e.service.DataDir())
	if err != nil {
		t.Fatal(err)
	}
	for _, actor := range []string{layoutActor, "null"} {
		fake := e.callWithHeaders(t, http.MethodPost, "/ops/canvas.get", `{"specialist":`+actor+`,"params":`+read+`}`, map[string]string{"X-Beeftv-Owner": ownerToken})
		if fake.Code != 403 {
			t.Errorf("owner supplied specialist: %d %s", fake.Code, fake.Body)
		}
	}
	for _, test := range []struct {
		actor, op, id, params string
		status                int
	}{
		{layoutActor, "canvas.get", "", read, 200},
		{"null", "canvas.get", "", read, 400},
		{`{"taskId":"a","role":"layout","revision":1,"dependencyVersions":{},"permissionMode":"full-access"}`, "canvas.get", "", read, 400},
		{layoutActor, "canvas.get", "", `{"canvasId":"other"}`, 403},
		{`{"taskId":"../a","role":"layout","revision":1,"dependencyVersions":{}}`, "canvas.get", "", read, 400},
		{`{"taskId":"a","role":"writer","revision":0,"dependencyVersions":{}}`, "canvas.get", "", read, 400},
		{`{"taskId":"a","role":"writer","revision":1,"dependencyVersions":{"dep":0}}`, "canvas.get", "", read, 400},
		{`{"taskId":"a","role":"writer","revision":1,"dependencyVersions":{}}`, "canvas.node.move", "no-move", `{"canvasId":"` + e.canvasID + `","expectedRevision":1,"nodeId":"n1","position":{"x":4,"y":5}}`, 403},
		{layoutActor, "canvas.generation.submit", "no-charge", read, 403},
		{layoutActor, "canvas.get", "", `{"canvasId":"` + e.canvasID + `","specialist":{}}`, 400},
	} {
		got := specialistOp(t, e, turn, test.actor, test.op, test.id, test.params)
		if got.Code != test.status {
			t.Errorf("%s %s: %d want %d: %s", test.actor, test.op, got.Code, test.status, got.Body)
		}
	}
}

func TestSpecialistUndoRestoresPositionsAndRetainsSubsequentEdits(t *testing.T) {
	e := newAssistantTestEnv(t, nil)
	const turn = "feed1000"
	e.beginTurn(t, turn, assistantTurnInput(nil, nil))
	move := func(id, actor string, rev int64, x int) *httptest.ResponseRecorder {
		return specialistOp(t, e, turn, actor, "canvas.node.move", id, fmt.Sprintf(`{"canvasId":%q,"nodeId":"n1","expectedRevision":%d,"position":{"x":%d,"y":3}}`, e.canvasID, rev, x))
	}
	rev, _ := e.canvasSnapshot(t)
	if got := move("first", layoutActor, rev, 2); got.Code != 200 {
		t.Fatal(got.Body)
	}
	if got := move("first", layoutActor, rev, 2); got.Code != 200 || decodeEnvelope(t, got)["replayed"] != true {
		t.Fatal("replay:", got.Body)
	}
	other := `{"taskId":"other","role":"layout","revision":1,"dependencyVersions":{}}`
	if got := move("first", other, rev, 2); got.Code != 409 {
		t.Errorf("actor collision: %d %s", got.Code, got.Body)
	}
	if got := move("second", layoutActor, rev+1, 9); got.Code != 200 {
		t.Fatal(got.Body)
	}
	undo := func() *httptest.ResponseRecorder {
		return e.call(t, http.MethodPost, "/assistant/turns/"+turn+"/specialists/arrange/undo", `{"canvasId":"`+e.canvasID+`","revision":1}`)
	}
	if got := undo(); got.Code != 409 {
		t.Errorf("open turn: %d", got.Code)
	}
	if err := e.service.FinalizeAssistantTurn(turn); err != nil {
		t.Fatal(err)
	}
	owner, err := e.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	edit := func(change func(map[string]any)) {
		raw, err := e.service.UserCanvasProject(owner.ID, e.canvasID)
		if err != nil {
			t.Fatal(err)
		}
		var doc map[string]any
		if err := json.Unmarshal(raw, &doc); err != nil {
			t.Fatal(err)
		}
		change(doc["nodes"].([]any)[0].(map[string]any))
		raw, err = json.Marshal(doc)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := e.service.UpsertUserCanvasProject(owner.ID, raw); err != nil {
			t.Fatal(err)
		}
	}
	edit(func(n map[string]any) { n["title"] = "manual"; n["position"].(map[string]any)["x"] = 11 })
	if got := undo(); got.Code != 409 {
		t.Errorf("same-position conflict: %d %s", got.Code, got.Body)
	}
	edit(func(n map[string]any) { n["position"].(map[string]any)["x"] = 9 })
	got := undo()
	if got.Code != 200 {
		t.Fatalf("undo: %d %s", got.Code, got.Body)
	}
	data := decodeEnvelope(t, got)
	w := data["specialistWrites"].([]any)
	if len(w) != 2 || len(data["restoredNodeIds"].([]any)) != 1 {
		t.Fatalf("undo receipts: %v", data)
	}
	for _, item := range w {
		if item.(map[string]any)["undone"] != true {
			t.Fatalf("marker: %v", w)
		}
	}
	raw, err := e.service.UserCanvasProject(owner.ID, e.canvasID)
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Nodes []struct {
			Title    string
			Position struct{ X, Y float64 }
		}
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if doc.Nodes[0].Title != "manual" || doc.Nodes[0].Position.X != 0 || doc.Nodes[0].Position.Y != 0 {
		t.Fatal("wrong restore", string(raw))
	}
}

func TestSpecialistAlignUndoKeepsOtherActorWriteAndReportsCurrentHistory(t *testing.T) {
	const turn = "abcd4400"
	e := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_ = json.NewEncoder(w).Encode(map[string]any{"turns": []any{map[string]any{"turnId": turn, "specialistWrites": []string{"forged"}}}})
		})
	})
	owner, err := e.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	_, err = e.service.UpsertUserCanvasProject(owner.ID, json.RawMessage(`{"id":"assistant-canvas","revision":1,"title":"A","nodes":[{"id":"n1","type":"text","position":{"x":12,"y":3}},{"id":"n2","type":"text","position":{"x":1,"y":8}}],"connections":[]}`))
	if err != nil {
		t.Fatal(err)
	}
	e.beginTurn(t, turn, assistantTurnInput(nil, nil))
	rev, _ := e.canvasSnapshot(t)
	align := specialistOp(t, e, turn, layoutActor, "canvas.nodes.align", "align-this-pair", fmt.Sprintf(`{"canvasId":%q,"expectedRevision":%d,"nodeIds":["n1","n2"],"axis":"y"}`, e.canvasID, rev))
	if align.Code != 200 {
		t.Fatal(align.Body)
	}
	other := `{"taskId":"other","role":"layout","revision":2,"dependencyVersions":{}}`
	move := specialistOp(t, e, turn, other, "canvas.node.move", "move-anchor", fmt.Sprintf(`{"canvasId":%q,"expectedRevision":%d,"nodeId":"n1","position":{"x":7,"y":20}}`, e.canvasID, rev+1))
	if move.Code != 200 {
		t.Fatal(move.Body)
	}
	if err := e.service.FinalizeAssistantTurn(turn); err != nil {
		t.Fatal(err)
	}
	response := e.call(t, http.MethodPost, "/assistant/turns/"+turn+"/specialists/arrange/undo", `{"canvasId":"assistant-canvas","revision":1}`)
	if response.Code != 200 {
		t.Fatalf("align undo %d: %s", response.Code, response.Body)
	}
	state := decodeEnvelope(t, response)
	writes := state["specialistWrites"].([]any)
	if len(writes) != 2 || writes[0].(map[string]any)["undone"] != true || writes[1].(map[string]any)["undone"] != false {
		t.Fatal("wrong undo scope", state)
	}
	var terminal map[string]any
	line := assistantOutputsLine([]byte(`{"type":"turn_end","turnId":"abcd4400","specialistWrites":["forged"]}`), e.service, owner.ID, e.canvasID, turn)
	if err := json.Unmarshal(line, &terminal); err != nil {
		t.Fatal(err)
	}
	h := decodeEnvelope(t, e.call(t, http.MethodGet, "/assistant/history?canvasId="+e.canvasID, ""))
	history := h["turns"].([]any)[0].(map[string]any)
	if !reflect.DeepEqual(history["specialistWrites"], writes) || !reflect.DeepEqual(terminal["specialistWrites"], writes) {
		t.Fatalf("projection mismatch: %v %s", h, line)
	}
	raw, err := e.service.UserCanvasProject(owner.ID, e.canvasID)
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Nodes []struct{ Position struct{ X, Y int } }
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if doc.Nodes[0].Position.X != 7 || doc.Nodes[0].Position.Y != 20 || doc.Nodes[1].Position.X != 1 || doc.Nodes[1].Position.Y != 8 {
		t.Fatal(string(raw))
	}
}
