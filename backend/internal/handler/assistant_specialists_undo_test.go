package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
)

func TestSpecialistUndoRespectsLaterCoordinateOwnership(t *testing.T) {
	for _, scenario := range []struct {
		name           string
		laterTurn      bool
		returnsToSameX bool
		wantStatus     int
		wantX, wantY   float64
	}{
		{"preserves a later write on the other axis", false, false, http.StatusOK, 1, 30},
		{"keeps a later draft occupying the same coordinates", false, true, http.StatusConflict, 12, 30},
		{"keeps a later turn occupying the same coordinates", true, true, http.StatusConflict, 12, 30},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			e := newAssistantTestEnv(t, nil)
			owner, err := e.service.LocalWorkspaceOwner()
			if err != nil {
				t.Fatal(err)
			}
			_, err = e.service.UpsertUserCanvasProject(owner.ID, json.RawMessage(`{"id":"assistant-canvas","revision":1,"title":"A","nodes":[{"id":"n1","type":"text","position":{"x":12,"y":3}},{"id":"n2","type":"text","position":{"x":1,"y":8}}],"connections":[]}`))
			if err != nil {
				t.Fatal(err)
			}
			const turn = "ab012233"
			e.beginTurn(t, turn, assistantTurnInput(nil, nil))
			revision, _ := e.canvasSnapshot(t)
			alignArgs := fmt.Sprintf(`{"canvasId":%q,"expectedRevision":%d,"nodeIds":["n1","n2"],"axis":"x"}`, e.canvasID, revision)
			if res := specialistOp(t, e, turn, layoutActor, "canvas.nodes.align", "align-x", alignArgs); res.Code != 200 {
				t.Fatal(res.Body)
			}
			commit := func(turnID string) {
				t.Helper()
				if err := e.service.FinalizeAssistantTurn(turnID); err != nil {
					t.Fatal(err)
				}
			}
			later := turn
			if scenario.laterTurn {
				commit(turn)
				later = "ab012299"
				e.beginTurn(t, later, assistantTurnInput(nil, nil))
			}
			move := func(op string, rev int64, x int) {
				t.Helper()
				const actor = `{"taskId":"later","role":"layout","revision":1,"dependencyVersions":{}}`
				params := fmt.Sprintf(`{"canvasId":%q,"nodeId":"n2","expectedRevision":%d,"position":{"x":%d,"y":30}}`, e.canvasID, rev, x)
				if response := specialistOp(t, e, later, actor, "canvas.node.move", op, params); response.Code != 200 {
					t.Fatal(response.Body)
				}
			}
			if scenario.returnsToSameX {
				move("move-to-another-x", revision+1, 20)
				revision++
			}
			move("move-to-x-12", revision+1, 12)
			commit(later)
			response := e.call(t, http.MethodPost, "/assistant/turns/"+turn+"/specialists/arrange/undo", `{"canvasId":"assistant-canvas","revision":1}`)
			if response.Code != scenario.wantStatus {
				t.Fatalf("undo status %d want %d: %s", response.Code, scenario.wantStatus, response.Body)
			}
			raw, err := e.service.UserCanvasProject(owner.ID, e.canvasID)
			if err != nil {
				t.Fatal(err)
			}
			var canvas struct {
				Nodes []struct {
					ID       string
					Position struct{ X, Y float64 }
				}
			}
			if err := json.Unmarshal(raw, &canvas); err != nil {
				t.Fatal(err)
			}
			for _, node := range canvas.Nodes {
				if node.ID == "n2" {
					if node.Position.X != scenario.wantX || node.Position.Y != scenario.wantY {
						t.Fatalf("wrong position: %+v", node.Position)
					}
					return
				}
			}
			t.Fatal("missing n2")
		})
	}
}
