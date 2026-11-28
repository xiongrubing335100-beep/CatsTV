package handler

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"infinite-canvas/backend/internal/agentops"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/model"
	localtask "infinite-canvas/backend/internal/task"
)

// Exercise the same chat endpoint used by the canvas. Only the model is scripted.
// The host, operation receipts, workspace database and history projection are real.
func TestSuperAgentDeliversReviewedWorkToCanvas(t *testing.T) {
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	provider := exec.CommandContext(ctx, "node", filepath.Join(root, "agent-host/test-support/goal-canvas-model.mjs"))
	pipe, err := provider.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	provider.Stderr = os.Stderr
	if err := provider.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { cancel(); _ = provider.Wait() }()
	providerURL, err := bufio.NewReader(pipe).ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	providerURL = strings.TrimSpace(providerURL)
	env := newAssistantTestEnv(t, nil)
	backend := httptest.NewServer(env.router)
	defer backend.Close()
	port, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := port.Addr().(*net.TCPAddr)
	port.Close()
	hostURL := "http://" + addr.String()
	env.assistantHost.TestingUseOwnedEndpoint(hostURL, assistantTestNonce, "")
	host := exec.CommandContext(ctx, "node", filepath.Join(root, "agent-host/server.mjs"))
	dataDir := t.TempDir()
	host.Env = append(os.Environ(), "BEEFTV_AGENT_PORT="+fmt.Sprint(addr.Port), "BEEFTV_AGENT_INSTANCE_NONCE="+assistantTestNonce,
		"BEEFTV_AGENT_DATA_DIR="+dataDir, "BEEFTV_OPS_URL="+backend.URL+"/api", "BEEFTV_AGENT_BASE_URL="+providerURL+"/v1",
		"BEEFTV_AGENT_MODEL=synthetic", "BEEFTV_AGENT_GOAL_REVIEWER_MODEL=synthetic-review",
		"BEEFTV_AGENT_API=openai-completions", "BEEFTV_AGENT_API_KEY=fixture-only",
		"BEEFTV_AGENT_TOTAL_REQUEST_BUDGET=0", "BEEFTV_AGENT_MAX_REQUESTS_PER_TURN=8")
	var logs bytes.Buffer
	host.Stdout, host.Stderr = &logs, &logs
	if err := host.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		cancel()
		_ = host.Wait()
		if t.Failed() {
			t.Log(logs.String())
		}
	}()
	client := &http.Client{Timeout: time.Second}
	probe, err := http.NewRequestWithContext(ctx, http.MethodGet, hostURL+"/health", nil)
	if err != nil {
		t.Fatal(err)
	}
	probe.Header.Set("X-Beeftv-Instance-Nonce", assistantTestNonce)
	for {
		response, err := client.Do(probe)
		if err == nil {
			response.Body.Close()
			if response.StatusCode == http.StatusOK {
				break
			}
		}
		select {
		case <-ctx.Done():
			t.Fatal("assistant host did not become ready")
		case <-time.After(50 * time.Millisecond):
		}
	}
	type review struct {
		Version                        int
		Approved                       bool
		Feedback, Verification, Source string
		Unchecked                      []struct{ ID, Reason string }
	}
	type binding struct {
		NodeID, Kind string
		Revision     int
	}
	type task struct {
		ID, Status, Output string
		Version            int
		ReviewHistory      []review
		DependencyVersions map[string]int
		DeliveryRef        binding
	}
	type event struct {
		Type, TurnID, Reply, Error string
		GoalTeam                   struct {
			Status, SourceTurnID string
			Tasks                []task
		}
	}
	run := func(message string, revision map[string]any) (event, map[string]task) {
		t.Helper()
		input := map[string]any{"canvasId": env.canvasID, "agentMode": "super", "permissionMode": "canvas", "message": message}
		if revision != nil {
			input["goalRevision"] = revision
			if revision["editedNode"] != nil {
				input["permissionMode"] = "full-access"
			}
		}
		body, _ := json.Marshal(input)
		chat := env.call(t, http.MethodPost, "/assistant/chat", string(body))
		if chat.Code != http.StatusOK {
			t.Fatalf("chat: %d %s", chat.Code, chat.Body.String())
		}
		var last event
		sawLive := false
		for _, line := range strings.Split(strings.TrimSpace(chat.Body.String()), "\n") {
			var item event
			if err := json.Unmarshal([]byte(line), &item); err != nil {
				t.Fatal(err)
			}
			if item.Type == "lifecycle" && len(item.GoalTeam.Tasks) > 0 {
				sawLive = true
			}
			if item.Type == "turn_end" {
				last = item
			}
		}
		if !sawLive || last.Error != "" || last.GoalTeam.Status != "completed" || len(last.GoalTeam.Tasks) != 3 {
			t.Fatalf("missing settled team or live event: %#v; %s", last, chat.Body.String())
		}
		tasks := make(map[string]task)
		for _, item := range last.GoalTeam.Tasks {
			if item.Status != "completed" || len(item.ReviewHistory) == 0 || !item.ReviewHistory[len(item.ReviewHistory)-1].Approved ||
				item.DeliveryRef.NodeID == "" || item.DeliveryRef.Revision != item.Version {
				t.Fatalf("unreviewed delivery: %#v", item)
			}
			tasks[item.ID] = item
		}
		return last, tasks
	}
	readProjectNode := func(t *testing.T, title string, expectedNodes int) (map[string]any, int64) {
		t.Helper()
		owner, err := env.service.LocalWorkspaceOwner()
		if err != nil {
			t.Fatal(err)
		}
		raw, err := env.service.UserCanvasProject(owner.ID, env.canvasID)
		if err != nil {
			t.Fatal(err)
		}
		var canvas struct {
			Revision int64
			Nodes    []map[string]any
		}
		if err := json.Unmarshal(raw, &canvas); err != nil {
			t.Fatal(err)
		}
		if len(canvas.Nodes) != expectedNodes {
			t.Fatalf("expected %d nodes: %s", expectedNodes, raw)
		}
		for _, node := range canvas.Nodes {
			if node["title"] == title {
				return node, canvas.Revision
			}
		}
		t.Fatalf("missing saved node %s", title)
		return nil, 0
	}
	readNode := func(title string) (map[string]any, int64) { return readProjectNode(t, title, 4) }
	nodeContent := func(node map[string]any) string { return node["metadata"].(map[string]any)["content"].(string) }
	assertStoryboard := func(node map[string]any, approved task, cue string) {
		t.Helper()
		var draft struct {
			Rows []map[string]any
		}
		if err := json.Unmarshal([]byte(approved.Output), &draft); err != nil {
			t.Fatal(err)
		}
		rows := node["metadata"].(map[string]any)["storyboard"].(map[string]any)["rows"].([]any)
		if len(rows) != 3 || len(draft.Rows) != len(rows) || approved.DeliveryRef != (binding{node["id"].(string), "script", approved.Version}) {
			t.Fatalf("incorrect storyboard binding: %#v %#v", rows, approved)
		}
		for i, row := range draft.Rows {
			for key, value := range row {
				if !reflect.DeepEqual(rows[i].(map[string]any)[key], value) {
					t.Fatalf("row %d field %s differs from the approved draft: %v", i+1, key, rows[i])
				}
			}
		}
		if !strings.Contains(draft.Rows[1]["plotDescription"].(string), cue) {
			t.Fatalf("wrong cue in the approved draft: %s", approved.Output)
		}
	}
	firstTurn, first := run("为港口做一份十五秒的三镜分镜和色彩卡，潮铃在第 7.5 秒首响，放到画布。", nil)
	shots := first["shots"]
	if len(shots.ReviewHistory) != 3 || shots.ReviewHistory[0].Approved || shots.ReviewHistory[0].Source != "rules" ||
		shots.ReviewHistory[0].Verification != "failed" || !strings.Contains(shots.ReviewHistory[0].Feedback, "16") ||
		shots.ReviewHistory[1].Approved || shots.ReviewHistory[1].Source != "reviewer" || shots.ReviewHistory[2].Verification != "verified" ||
		shots.DependencyVersions["sound"] != first["sound"].Version {
		t.Fatalf("the rule and independent reviewer did not reject the correct drafts: %#v", shots)
	}
	initialNode, _ := readNode("三镜分镜")
	id := initialNode["id"].(string)
	assertStoryboard(initialNode, shots, "全片 7.5 秒，镜内 2.5 秒")
	lookNode, _ := readNode("港口色彩")
	look := first["look"]
	if nodeContent(lookNode) != look.Output || look.DeliveryRef != (binding{lookNode["id"].(string), "markdown", look.Version}) ||
		look.ReviewHistory[0].Verification != "unchecked" || len(look.ReviewHistory[0].Unchecked) != 1 || look.ReviewHistory[0].Unchecked[0].ID != "palette" {
		t.Fatalf("optional unchecked item did not survive markdown delivery: %#v", look)
	}
	secondTurn, second := run("把潮铃首响改到第 8.5 秒。", nil)
	secondNode, _ := readNode("三镜分镜")
	assertStoryboard(secondNode, second["shots"], "全片 8.5 秒，镜内 3.5 秒")
	if secondNode["id"] != id {
		t.Fatal("original storyboard node was replaced")
	}
	if second["sound"].Version <= first["sound"].Version || second["shots"].Version <= shots.Version ||
		second["shots"].DependencyVersions["sound"] != second["sound"].Version ||
		!reflect.DeepEqual(second["look"], first["look"]) {
		t.Fatalf("incorrect dependency invalidation: %#v", second)
	}
	// Match the editor's manual save: commit an actual node patch before the
	// follow-up, which carries only the binding. The host must re-read the body.
	soundNode, revision := readNode("声音卡")
	soundID := soundNode["id"].(string)
	if second["sound"].DeliveryRef != (binding{soundID, "text", second["sound"].Version}) {
		t.Fatalf("missing saved sound binding: %#v", second["sound"])
	}
	const manualText = "潮铃首次响起：全片 9 秒。"
	soundNode["metadata"].(map[string]any)["content"] = manualText
	router := gin.New()
	router.Use(RuntimeDependenciesMiddleware(RuntimeDependencies{DesktopTrust: func(r *http.Request) bool {
		return r.Header.Get("X-Desktop-Token") == "test-launch" && r.Header.Get("X-Beeftv-UI-Bootstrap") == "test-ui"
	}}))
	RegisterAgentOpsRoutes(router.Group("/api"), env.service, agentops.NewStore(env.service.Database()), env.clients)
	params, _ := json.Marshal(map[string]any{"canvasId": env.canvasID, "baseRevision": revision, "upsertNodes": []any{soundNode}})
	code, saved := postOps(t, router, "canvas.document.patch", "manual-sound-edit", map[string]string{
		"X-Desktop-Token": "test-launch", "X-Beeftv-UI-Bootstrap": "test-ui",
	}, string(params))
	if code != http.StatusOK {
		t.Fatalf("manual save failed: %d %s", code, saved)
	}
	persisted, _ := readNode("声音卡")
	if nodeContent(persisted) != manualText {
		t.Fatal("manual sound text was not committed before follow-up")
	}

	thirdTurn, third := run("我已手动保存文本节点，请审核原稿并更新受影响的分镜。", map[string]any{
		"sourceTurnId": secondTurn.TurnID, "taskIds": []string{"sound"}, "editedNode": map[string]string{"nodeId": soundID, "taskId": "sound"},
	})
	sound, storyboard := third["sound"], third["shots"]
	savedSound, _ := readNode("声音卡")
	savedShots, _ := readNode("三镜分镜")
	if sound.Output != manualText || nodeContent(savedSound) != manualText || sound.Version != second["sound"].Version+1 ||
		len(sound.ReviewHistory) != len(second["sound"].ReviewHistory)+1 || thirdTurn.GoalTeam.SourceTurnID != secondTurn.TurnID {
		t.Fatalf("manual draft was not approved verbatim: %#v", sound)
	}
	assertStoryboard(savedShots, storyboard, "全片 9 秒，镜内 4 秒")
	if savedShots["id"] != id ||
		storyboard.Version != second["shots"].Version+1 || storyboard.DependencyVersions["sound"] != sound.Version ||
		!reflect.DeepEqual(third["look"], second["look"]) {
		t.Fatalf("manual edit invalidated the wrong deliveries: %#v", third)
	}
	if sound.DeliveryRef != (binding{soundID, "text", sound.Version}) || storyboard.DeliveryRef != (binding{id, "script", storyboard.Version}) {
		t.Fatalf("trusted bindings did not advance to the reviewed versions: %#v", third)
	}
	history := decodeEnvelope(t, env.call(t, http.MethodGet, "/assistant/history?canvasId="+env.canvasID, ""))
	turns := history["turns"].([]any)
	if len(turns) != 3 {
		t.Fatalf("expected three turns: %v", history)
	}
	owned := map[string]bool{}
	for _, tr := range turns {
		turn := tr.(map[string]any)
		if turn["goalTeam"] == nil {
			t.Fatal("missing durable review")
		}
		owned[turn["turnId"].(string)] = true
	}
	spent, err := os.ReadFile(filepath.Join(dataDir, "agent-requests.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	lines := bytes.Split(bytes.TrimSpace(spent), []byte("\n"))
	firstReviews := 0
	for _, line := range lines {
		var entry struct{ TurnID, Model string }
		if json.Unmarshal(line, &entry) != nil || !owned[entry.TurnID] {
			t.Fatal("unattributed model request")
		}
		if entry.TurnID == firstTurn.TurnID && entry.Model == "synthetic-review" {
			firstReviews++
		}
	}
	if firstReviews != 6 {
		t.Fatalf("wanted six first-turn model reviews including two same-draft palette checks, got %d", firstReviews)
	}
	row := claimGoalMediaContinuation(t, env, history["sessionId"].(string), thirdTurn.TurnID)
	if err := AssistantContinuationSubmitter(env.service, env.assistantHost)(ctx, *row); err != nil {
		t.Fatal(err)
	}
	updated := decodeEnvelope(t, env.call(t, http.MethodGet, "/assistant/history?canvasId="+env.canvasID, ""))
	updatedTurns := updated["turns"].([]any)
	if len(updatedTurns) != len(turns)+1 {
		t.Fatalf("missing persisted continuation turn: got %d turns", len(updatedTurns))
	}
	resumed := updatedTurns[len(turns)].(map[string]any)
	reply, _ := resumed["reply"].(string)
	if resumed["turnId"] != row.TurnID || resumed["agentMode"] != "super" || resumed["goalSourceTurnId"] != thirdTurn.TurnID ||
		!strings.Contains(reply, "全片 9 秒，镜内 4 秒") || resumed["error"] != nil {
		t.Fatalf("media continuation lost the original Super Agent goal: %#v", resumed)
	}
	t.Run("scoped tools serialize writes and undo a single specialist draft", func(t *testing.T) {
		readNode := func(title string) (map[string]any, int64) { return readProjectNode(t, title, 5) }
		startSound, _ := readNode("声音卡")
		startShots, _ := readNode("三镜分镜")
		startLook, currentRevision := readNode("港口色彩")
		for index, node := range []map[string]any{startSound, startShots, startLook} {
			node["position"] = map[string]any{"x": float64(index * 100), "y": float64(index * 10)}
		}
		seed, _ := json.Marshal(map[string]any{"canvasId": env.canvasID, "baseRevision": currentRevision,
			"upsertNodes": []any{startSound, startShots, startLook}})
		if status, body := postOps(t, router, "canvas.document.patch", "seed-layout-positions", map[string]string{
			"X-Desktop-Token": "test-launch", "X-Beeftv-UI-Bootstrap": "test-ui",
		}, string(seed)); status != http.StatusOK {
			t.Fatalf("seed layout: %d %s", status, body)
		}
		_, before := readNode("声音卡")
		input, _ := json.Marshal(map[string]any{"canvasId": env.canvasID, "agentMode": "super", "permissionMode": "canvas", "message": "P2 排版验收"})
		chat := env.call(t, http.MethodPost, "/assistant/chat", string(input))
		var terminal struct {
			event
			SpecialistWrites []struct {
				OpID          string
				Actor         assistantturns.SpecialistActor
				NodeIDs       []string
				Undone        bool
				RevisionAfter int64
			}
		}
		for _, line := range strings.Split(strings.TrimSpace(chat.Body.String()), "\n") {
			var item event
			if json.Unmarshal([]byte(line), &item) == nil && item.Type == "turn_end" {
				if err := json.Unmarshal([]byte(line), &terminal); err != nil {
					t.Fatal(err)
				}
			}
		}
		writes := terminal.SpecialistWrites
		if chat.Code != http.StatusOK || terminal.Error != "" || terminal.GoalTeam.Status != "completed" ||
			len(terminal.GoalTeam.Tasks) != 3 || len(writes) != 2 || writes[0].OpID == writes[1].OpID ||
			writes[0].RevisionAfter != before+1 || writes[1].RevisionAfter != before+2 {
			t.Fatalf("parallel writes did not settle independently: %#v; %s", terminal, chat.Body.String())
		}
		for _, w := range writes {
			if w.Actor.Role != "layout" || w.Actor.Revision != 1 || w.Actor.DependencyVersions == nil || w.Undone {
				t.Fatalf("incomplete specialist receipt: %+v", w)
			}
		}
		position := func(node map[string]any, x, y float64) {
			t.Helper()
			if p := node["position"].(map[string]any); p["x"] != x || p["y"] != y {
				t.Fatalf("unexpected position for %v: %v, want (%v, %v)", node["title"], p, x, y)
			}
		}
		moved, _ := readNode("声音卡")
		aligned, _ := readNode("三镜分镜")
		position(moved, 37, 59)
		position(aligned, 200, 10)
		undoBody, _ := json.Marshal(map[string]any{"canvasId": env.canvasID, "revision": 1})
		undone := env.call(t, http.MethodPost, "/assistant/turns/"+terminal.TurnID+"/specialists/p2_move/undo", string(undoBody))
		if undone.Code != http.StatusOK {
			t.Fatalf("selective undo: %d %s", undone.Code, undone.Body.String())
		}
		restartedHistory := decodeEnvelope(t, env.call(t, http.MethodGet, "/assistant/history?canvasId="+env.canvasID, ""))
		all := restartedHistory["turns"].([]any)
		last := all[len(all)-1].(map[string]any)
		result := decodeEnvelope(t, undone)
		if last["turnId"] != terminal.TurnID || !reflect.DeepEqual(last["specialistWrites"], result["specialistWrites"]) ||
			!reflect.DeepEqual(result["restoredNodeIds"], []any{startSound["id"]}) {
			t.Fatalf("undo was not scoped in history: %v / %v", last, result)
		}
		for _, raw := range result["specialistWrites"].([]any) {
			write := raw.(map[string]any)
			if actor := write["actor"].(map[string]any); write["undone"] != (actor["taskId"] == "p2_move") {
				t.Fatalf("wrong specialist was marked undone: %v", write)
			}
		}
		restored, _ := readNode("声音卡")
		kept, _ := readNode("三镜分镜")
		position(restored, 0, 0)
		position(kept, 200, 10)
		if nodeContent(restored) != manualText {
			t.Fatal("selective undo also changed the text")
		}
	})
	t.Run("node handoff asks for direction then writes only the original card", func(t *testing.T) {
		const id = "node-handoff-text"
		const title = "临时港口文字卡"
		_, revision := readProjectNode(t, "声音卡", 5)
		seed, _ := json.Marshal(map[string]any{"canvasId": env.canvasID, "baseRevision": revision,
			"upsertNodes": []any{map[string]any{"id": id, "type": "text", "title": title,
				"position": map[string]int{"x": 503, "y": 71}, "width": 341, "height": 192}}})
		if status, body := postOps(t, router, "canvas.document.patch", "seed-handoff-card", map[string]string{
			"X-Desktop-Token": "test-launch", "X-Beeftv-UI-Bootstrap": "test-ui",
		}, string(seed)); status != http.StatusOK {
			t.Fatalf("seed handoff: %d %s", status, body)
		}
		original, before := readProjectNode(t, title, 6)
		invoke := func(message string) (event, string) {
			t.Helper()
			body, _ := json.Marshal(map[string]any{"canvasId": env.canvasID, "agentMode": "super", "permissionMode": "canvas",
				"nodeHandoff": "text", "selectedNodeIds": []string{id}, "message": message})
			chat := env.call(t, http.MethodPost, "/assistant/chat", string(body))
			var settled event
			for _, line := range strings.Split(strings.TrimSpace(chat.Body.String()), "\n") {
				var item event
				if json.Unmarshal([]byte(line), &item) == nil && item.Type == "turn_end" {
					settled = item
				}
			}
			if chat.Code != http.StatusOK || settled.Type != "turn_end" || settled.Error != "" {
				t.Fatalf("node handoff failed: %d %s", chat.Code, chat.Body.String())
			}
			return settled, chat.Body.String()
		}
		question, _ := invoke("原卡交接验收：请写这张文字卡。")
		_, afterQuestion := readProjectNode(t, title, 6)
		if !strings.Contains(question.Reply, "<user_action>这张卡想写给谁？") || afterQuestion != before {
			t.Fatalf("an incomplete brief changed the canvas or did not ask: %+v", question)
		}
		settled, raw := invoke("原卡交接验收：写一句给晚归旅客的话，提到雾灯。")
		saved, after := readProjectNode(t, title, 6)
		sibling, _ := readProjectNode(t, "声音卡", 6)
		for _, field := range []string{"id", "width", "height", "position"} {
			if !reflect.DeepEqual(saved[field], original[field]) {
				t.Fatalf("original card changed %s: %v", field, saved)
			}
		}
		if after != before+1 || nodeContent(saved) != "雾灯亮着，等晚归的人。" || nodeContent(sibling) != manualText ||
			len(settled.GoalTeam.Tasks) != 1 || settled.GoalTeam.Tasks[0].DeliveryRef.NodeID != id || !strings.Contains(raw, `"nodeHandoff":"text"`) {
			t.Fatalf("handoff did not deliver into original card: %+v / %s", saved, raw)
		}
	})
}

func claimGoalMediaContinuation(t *testing.T, env *assistantTestEnv, sessionID, sourceTurnID string) *assistantturns.ContinuationView {
	t.Helper()
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	const nodeID, taskID, resourceID, assetID = "continuation-image", "continuation-task", "continuation-resource", "continuation-asset"
	const proposalID = "gp-super-continuation"
	opID := "proposal:" + proposalID + ":" + nodeID
	db := env.service.Database()
	if err = db.Create(&model.Resource{ID: resourceID, UserID: owner.ID, Status: model.ResourceStatusReady}).Error; err != nil {
		t.Fatal(err)
	}
	asset, _ := json.Marshal(map[string]any{"id": assetID, "kind": "image", "title": "生成结果", "coverUrl": "", "source": "生成任务",
		"tags": []string{}, "status": "confirmed", "data": map[string]any{"dataUrl": "", "url": "", "storageKey": "resource:" + resourceID,
			"width": 1, "height": 1, "bytes": 1, "mimeType": "image/png"}})
	if _, err = env.service.UpsertUserAsset(owner.ID, asset); err != nil {
		t.Fatal(err)
	}
	raw, err := env.service.UserCanvasProject(owner.ID, env.canvasID)
	if err != nil {
		t.Fatal(err)
	}
	var canvas map[string]any
	if err = json.Unmarshal(raw, &canvas); err != nil {
		t.Fatal(err)
	}
	canvas["nodes"] = append(canvas["nodes"].([]any), map[string]any{"id": nodeID, "type": "image", "position": map[string]int{"x": 20, "y": 20},
		"metadata": map[string]any{"status": "success", "taskId": taskID, "taskStatus": "succeeded", "assetId": assetID, "storageKey": "resource:" + resourceID}})
	raw, _ = json.Marshal(canvas)
	if _, err = env.service.UpsertUserCanvasProject(owner.ID, raw); err != nil {
		t.Fatal(err)
	}
	row, err := env.service.AssistantTurns().ArmContinuation(owner.ID, assistantturns.ContinuationInput{CanvasID: env.canvasID,
		SessionID: sessionID, SourceTurnID: sourceTurnID, ProposalID: proposalID, Kind: "image", NodeIDs: []string{nodeID}})
	if err != nil {
		t.Fatal(err)
	}
	if err = env.service.AssistantTurns().RegisterContinuationManifest(owner.ID, row.ID, assistantturns.ContinuationManifest{
		SourceNodeID: nodeID, Submissions: []assistantturns.ContinuationSubmission{{OperationID: opID, OutputNodeIDs: []string{nodeID}}},
	}); err != nil {
		t.Fatal(err)
	}
	task := model.Task{ID: taskID, UserID: owner.ID, ProjectID: env.canvasID, ClientOperationID: &opID, Type: "canvas_image", Status: model.TaskStatusSucceeded,
		InputJSON: `{"metadata":{"sourceNodeId":"continuation-image","nodeId":"continuation-image","outputNodeIds":["continuation-image"]}}`}
	if err = db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	output, _ := json.Marshal(localtask.BindOutput(localtask.CanonicalOutput{OutputIndex: 0, MediaType: "image", ResourceID: resourceID},
		taskID, localtask.TargetBindingFromInput(task.InputJSON)))
	if err = db.Create(&model.Result{ID: "continuation-result", UserID: owner.ID, TaskID: taskID, Kind: localtask.ResultKindGenerationOutput, Payload: string(output)}).Error; err != nil {
		t.Fatal(err)
	}
	claimed, err := env.service.ClaimAssistantContinuation(owner.ID, row.ID)
	if err != nil {
		t.Fatal(err)
	}
	return claimed
}
