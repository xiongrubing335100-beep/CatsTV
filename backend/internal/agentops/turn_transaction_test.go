package agentops_test

import (
	"context"
	"testing"

	"gorm.io/gorm"
	"infinite-canvas/backend/internal/agentops"
	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/operations"
)

func TestSettledTurnRejectsWriteAfterSuccessfulPreflight(t *testing.T) {
	h := newHarness(t)
	const turnID = "abcd1234"
	if _, err := h.service.BeginAssistantTurn(h.userID, h.canvasID, turnID, app.AssistantTurnInput{}); err != nil {
		t.Fatal(err)
	}
	if _, open, err := h.service.AssistantTurns().ScopeForHost(h.userID, turnID); err != nil || !open {
		t.Fatalf("preflight: %v %v", open, err)
	}
	// Finalization wins after HTTP scope validation but before the write TX.
	if err := h.service.FinalizeAssistantTurn(turnID); err != nil {
		t.Fatal(err)
	}
	before := mustJSON(t, h.canvas(t))
	_, err := h.registry.Execute(agentops.Request{Op: "canvas.node.update", OpID: "late-write", UserID: h.userID, TurnID: turnID,
		Params: mustRaw(t, map[string]any{"canvasId": h.canvasID, "nodeId": "n1", "expectedRevision": h.revision, "patch": map[string]any{"title": "too late"}})})
	if err == nil {
		t.Fatal("settled turn accepted a new write")
	}
	if after := mustJSON(t, h.canvas(t)); after != before {
		t.Fatal("rejected turn changed canvas")
	}
	if countOpRecords(t, h, "late-write") != 0 {
		t.Fatal("rejected turn retained a receipt")
	}
}

func TestCommittedTurnWriteIsIncludedByFinalization(t *testing.T) {
	h := newHarness(t)
	const turnID = "abcd1235"
	if _, err := h.service.BeginAssistantTurn(h.userID, h.canvasID, turnID, app.AssistantTurnInput{}); err != nil {
		t.Fatal(err)
	}
	_, err := h.registry.Execute(agentops.Request{Op: "canvas.node.update", OpID: "owned-write", UserID: h.userID, TurnID: turnID,
		Params: mustRaw(t, map[string]any{"canvasId": h.canvasID, "nodeId": "n1", "expectedRevision": h.revision, "patch": map[string]any{"title": "owned"}})})
	if err != nil {
		t.Fatal(err)
	}
	if err := h.service.FinalizeAssistantTurn(turnID); err != nil {
		t.Fatal(err)
	}
	state, err := h.service.ReadAssistantTurnHistoryState(h.userID, h.canvasID, turnID)
	if err != nil || state == nil || state.Change == nil || len(state.Change.OperationIDs) != 1 || state.Change.OperationIDs[0] != "owned-write" {
		t.Fatalf("missing committed effect: %+v %v", state, err)
	}
}

func TestTurnAttributedStoreCannotBypassGuard(t *testing.T) {
	h := newHarness(t)
	called := false
	_, err := operations.NewStore(h.service.Database()).Run(context.Background(), operations.RunRequest{UserID: h.userID, OpID: "unguarded", TurnID: "abcd1236"}, func(*gorm.DB) ([]byte, error) {
		called = true
		return []byte(`{}`), nil
	})
	if err == nil || called || countOpRecords(t, h, "unguarded") != 0 {
		t.Fatalf("unguarded turn write: called=%v error=%v", called, err)
	}
}

func TestConcurrentSpecialistWritesHaveOneCASWinnerAndOneUndoableReceipt(t *testing.T) {
	h := newHarness(t)
	const turn = "bb001788"
	if _, err := h.service.BeginAssistantTurn(h.userID, h.canvasID, turn, app.AssistantTurnInput{}); err != nil {
		t.Fatal(err)
	}
	type outcome struct {
		id     string
		result agentops.Result
		err    error
	}
	done := make(chan outcome, 2)
	start := make(chan struct{})
	for i, taskID := range []string{"first-layout", "second-layout"} {
		caller := agentops.AssistantCaller(&agentops.AssistantScope{PermissionMode: "canvas", CanvasID: h.canvasID}, false)
		caller.Specialist = &assistantturns.SpecialistActor{TaskID: taskID, Role: "layout", Revision: 1, DependencyVersions: map[string]int{}}
		params := mustRaw(t, map[string]any{"canvasId": h.canvasID, "nodeId": "n1", "position": map[string]int{"x": 11 + i, "y": 9}, "expectedRevision": h.revision})
		req := agentops.Request{Op: "canvas.node.move", OpID: taskID, TurnID: turn, UserID: h.userID, Caller: caller, Params: params}
		go func() { <-start; result, err := h.registry.Execute(req); done <- outcome{taskID, result, err} }()
	}
	close(start)
	var winner string
	var conflict int
	for range 2 {
		r := <-done
		if r.err == nil {
			if r.result.Replayed {
				t.Fatal("unexpected replay")
			}
			winner = r.id
		} else if operations.AsError(r.err).Reason == "stale_revision" {
			conflict++
		} else {
			t.Fatal(r.err)
		}
	}
	if winner == "" || conflict != 1 {
		t.Fatalf("winner %q, conflicts %d", winner, conflict)
	}
	if err := h.service.FinalizeAssistantTurn(turn); err != nil {
		t.Fatal(err)
	}
	state, err := h.service.AssistantTurns().History(h.userID, h.canvasID, turn)
	if err != nil || len(state.SpecialistWrites) != 1 || state.SpecialistWrites[0].OpID != winner || state.SpecialistWrites[0].Actor.TaskID != winner {
		t.Fatalf("receipt %v %v", state, err)
	}
}
