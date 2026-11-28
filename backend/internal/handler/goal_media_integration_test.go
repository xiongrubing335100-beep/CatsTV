package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"
)

var harborImages = []string{"harbor-image-1", "harbor-image-2", "harbor-image-3"}
var harborVideos = []string{"harbor-video-1", "harbor-video-2", "harbor-video-3"}

const harborAudio = "harbor-audio"

// The model and paid media providers are scripted. The owner routes, official
// Pi host, SQLite, task worker, canvas binding and FFmpeg render are real.
func TestSuperAgentHarborMediaEndToEnd(t *testing.T) {
	if testing.Short() {
		t.Skip("starts the official agent host and renders a 15-second clip locally")
	}
	ffmpeg := harborMediaBinary(t, "CANVAS_FFMPEG_PATH", "ffmpeg")
	ffprobe := harborMediaBinary(t, "CANVAS_FFPROBE_PATH", "ffprobe")
	t.Setenv("CANVAS_FFMPEG_PATH", ffmpeg)
	t.Setenv("CANVAS_FFPROBE_PATH", ffprobe)
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", buildE2EProtocolPackages(t, "openai-audio"))
	upstream := newHarborMediaUpstream(t, ffmpeg)
	mediaServer := httptest.NewServer(upstream)
	defer mediaServer.Close()

	env := newAssistantTestEnv(t, nil)
	db, err := env.service.Database().DB()
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	for _, query := range []string{"PRAGMA busy_timeout = 10000", "PRAGMA journal_mode = WAL"} {
		if err := env.service.Database().Exec(query).Error; err != nil {
			t.Fatal(err)
		}
	}
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	harborSeedCanvas(t, env, owner.ID)
	if err := env.service.SaveLocalModelConfig(harborModelConfig(t, mediaServer.URL+"/v1")); err != nil {
		t.Fatal(err)
	}
	backend := httptest.NewServer(env.router)
	defer backend.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 140*time.Second)
	defer cancel()
	startHarborAgent(t, ctx, env, backend.URL)
	env.service.SetAssistantContinuationSubmitter(AssistantContinuationSubmitter(env.service, env.assistantHost))
	env.service.StartWorker()
	defer func() {
		stopCtx, stop := context.WithTimeout(context.Background(), 10*time.Second)
		defer stop()
		if err := env.service.StopWorker(stopCtx); err != nil {
			t.Errorf("stop task worker: %v", err)
		}
	}()

	input := harborJSON(t, map[string]any{"canvasId": env.canvasID, "permissionMode": "canvas", "agentMode": "super",
		"message": "为港口制作十五秒三镜短片。潮铃在全片 7.5 秒首响。先审核结构化分镜并写到画布，再提交生成确认。"})
	chat := env.callWithTimeout(t, 40*time.Second, http.MethodPost, "/assistant/chat", string(input))
	if chat.Code != http.StatusOK {
		t.Fatalf("open Super Agent chat: HTTP %d\n%s", chat.Code, chat.Body.String())
	}
	var turn struct {
		TurnID    string
		Error     string
		Proposals []struct{ ProposalID string }
		GoalTeam  struct {
			Tasks []struct {
				ID, Status  string
				DeliveryRef struct{ NodeID string }
			}
		}
	}
	for _, line := range strings.Split(strings.TrimSpace(chat.Body.String()), "\n") {
		var event struct{ Type string }
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			t.Fatal(err)
		}
		if event.Type == "turn_end" {
			if err := json.Unmarshal([]byte(line), &turn); err != nil {
				t.Fatal(err)
			}
		}
	}
	if turn.TurnID == "" || turn.Error != "" || len(turn.Proposals) != 1 {
		t.Fatalf("wanted a single unconfirmed production plan: HTTP %d\n%s", chat.Code, chat.Body.String())
	}
	var storyboardID string
	for _, task := range turn.GoalTeam.Tasks {
		if task.ID == "storyboard" && task.Status == "completed" {
			storyboardID = task.DeliveryRef.NodeID
		}
	}
	before := harborReadCanvas(t, env, owner.ID)
	scriptCount := 0
	for _, node := range before.Nodes {
		if node.Type == "script" {
			scriptCount++
		}
	}
	if scriptCount != 1 {
		t.Fatalf("mixed request and repeated save must leave exactly one storyboard, got %d", scriptCount)
	}
	storyboard := before.nodeMetadata(storyboardID)
	script, _ := storyboard["storyboard"].(map[string]any)
	rows, _ := script["rows"].([]any)
	if storyboardID == "" || len(rows) != 3 {
		t.Fatalf("reviewed storyboard not saved before media approval: %s", harborJSON(t, before))
	}
	if !strings.Contains(rows[1].(map[string]any)["plotDescription"].(string), "7.5 秒") {
		t.Fatal("reviewed storyboard lost the harbor bell timing")
	}
	for _, row := range rows {
		if row.(map[string]any)["durationSeconds"] != float64(5) {
			t.Fatal("approved storyboard must be three five-second shots")
		}
	}
	var tasks int64
	if err := env.service.Database().Model(&model.Task{}).Count(&tasks).Error; err != nil || tasks != 0 || len(upstream.requestCounts()) != 0 {
		t.Fatalf("opening a production proposal dispatched tasks without approval: count=%d err=%v", tasks, err)
	}

	proposalID := turn.Proposals[0].ProposalID
	turnPath := "/assistant/turns/" + turn.TurnID
	proposalPath := turnPath + "/proposals/" + proposalID
	approval := string(harborJSON(t, map[string]any{"canvasId": env.canvasID, "kind": "image",
		"nodeIds": harborImages, "continuePlan": true}))
	agentHeaders := map[string]string{"X-Beeftv-Ui-Session": env.uiToken, "X-Beeftv-Client": "fixture-agent"}
	if rejected := env.callWithHeaders(t, http.MethodPost, proposalPath+"/production", approval, agentHeaders); rejected.Code != http.StatusForbidden {
		t.Fatalf("agent was able to confirm its own proposal: %d %s", rejected.Code, rejected.Body.String())
	}
	confirm := env.call(t, http.MethodPost, proposalPath+"/production", approval)
	confirmed := decodeEnvelope(t, confirm)
	if confirmed["continuationId"] == nil {
		t.Fatalf("confirmation did not create a continuation: %s", confirm.Body.String())
	}
	t.Log("owner confirmed a single 7-target production plan without earlier spend")

	statusPath := turnPath + "/production-status?canvasId=" + env.canvasID
	partialDeadline := time.After(30 * time.Second)
	var partialReports map[string]map[string]any
	for {
		status := decodeEnvelope(t, env.call(t, http.MethodGet, statusPath, ""))
		partialReports = harborProductionReports(t, status, proposalID)
		if partialReports[harborImages[1]]["retryAllowed"] == true &&
			partialReports[harborImages[0]]["media"] != nil && partialReports[harborImages[2]]["media"] != nil {
			break
		}
		select {
		case <-partialDeadline:
			t.Fatalf("failed image did not become eligible for an explicit retry: %s", harborJSON(t, status))
		case <-ctx.Done():
			t.Fatalf("failed image did not become eligible for an explicit retry: %s", harborJSON(t, status))
		case <-time.After(200 * time.Millisecond):
		}
	}
	history := decodeEnvelope(t, env.call(t, http.MethodGet, "/assistant/history?canvasId="+env.canvasID, ""))
	if turns := history["turns"].([]any); len(turns) != 1 || history["active"] != nil {
		t.Fatalf("recoverable image failure unexpectedly woke the original goal before owner retry: %s", harborJSON(t, history))
	}
	partial := harborReadCanvas(t, env, owner.ID)
	first, failedImage, third := partial.binding(harborImages[0]), partial.binding(harborImages[1]), partial.binding(harborImages[2])
	if first.AssetID == "" || failedImage.TaskID == "" || failedImage.AssetID != "" || third.AssetID == "" {
		t.Fatalf("expected exactly one unbound image before retry: %#v %#v %#v", first, failedImage, third)
	}
	if counts := upstream.requestCounts(); counts[harborImages[0]] != 1 || counts[harborImages[1]] != 1 ||
		counts[harborImages[2]] != 1 || counts[harborVideos[1]] != 0 {
		t.Fatalf("failed image was retried automatically or its dependent video started: %v", counts)
	}
	if report := partialReports[harborImages[1]]; report["taskId"] != failedImage.TaskID || report["media"] != nil ||
		report["outcome"].(map[string]any)["phase"] != "failed" {
		t.Fatalf("production status did not identify the failed image without a saved artifact: %v", report)
	}
	if report := partialReports[harborImages[0]]; report["taskId"] != first.TaskID || report["media"] == nil {
		t.Fatalf("production status omitted a successful sibling: %v", report)
	}
	for _, target := range []string{first.TaskID, third.TaskID} {
		body := string(harborJSON(t, map[string]string{"canvasId": env.canvasID, "taskId": target}))
		if rejected := env.call(t, http.MethodPost, proposalPath+"/retry", body); rejected.Code < http.StatusBadRequest {
			t.Fatalf("retry accepted a successful sibling %s: %s", target, rejected.Body.String())
		}
	}
	retryBody := string(harborJSON(t, map[string]string{"canvasId": env.canvasID, "taskId": failedImage.TaskID}))
	if rejected := env.callWithHeaders(t, http.MethodPost, proposalPath+"/retry", retryBody, agentHeaders); rejected.Code != http.StatusForbidden {
		t.Fatalf("agent was able to retry a paid production task: %d %s", rejected.Code, rejected.Body.String())
	}
	retried := decodeEnvelope(t, env.call(t, http.MethodPost, proposalPath+"/retry", retryBody))
	if retried["continuationId"] != confirmed["continuationId"] || retried["nodeId"] != harborImages[1] ||
		retried["taskId"] == nil || retried["taskId"] == failedImage.TaskID {
		t.Fatalf("retry did not replace only the failed task on the original continuation: %v", retried)
	}
	t.Log("owner retried the failed middle image while retaining the original goal continuation")
	finished := harborWaitForTurn(t, ctx, env, turn.TurnID, "十五秒港口成片已保存")
	if team, _ := finished["goalTeam"].(map[string]any); team["status"] != "completed" {
		t.Fatalf("the original goal was not completed after its scoped retry and render: %s", harborJSON(t, finished))
	}
	final := harborReadCanvas(t, env, owner.ID)
	if final.binding(harborImages[0]) != first || final.binding(harborImages[2]) != third ||
		final.binding(harborImages[1]).AssetID == "" || final.binding(harborImages[1]).TaskID != retried["taskId"] {
		t.Fatalf("scoped retry changed an already saved sibling or left the failed image unbound: %s", harborJSON(t, final))
	}
	wantRequests := map[string]int{harborImages[0]: 1, harborImages[1]: 2, harborImages[2]: 1, harborAudio: 1,
		harborVideos[0]: 1, harborVideos[1]: 1, harborVideos[2]: 1}
	if actual := upstream.requestCounts(); !reflect.DeepEqual(actual, wantRequests) {
		t.Fatalf("unexpected generation requests: got %v want %v", actual, wantRequests)
	}
	status := decodeEnvelope(t, env.call(t, http.MethodGet, statusPath, ""))
	for nodeID, target := range harborProductionReports(t, status, proposalID) {
		quality, _ := target["quality"].(map[string]any)
		if target["taskId"] != final.binding(nodeID).TaskID || target["media"] == nil ||
			quality["verification"] != "verified" || target["retryAllowed"] != false {
			t.Fatalf("ready target did not retain its verified saved binding: %s: %v", nodeID, target)
		}
	}
	harborAssertTimeline(t, final)
	harborAssertRenderedClip(t, env, final, owner.ID, ffmpeg, ffprobe)
	t.Logf("reviewed storyboard and seven media outputs saved; scoped retry generated only the failed image; finished clip is 15 seconds with audio")
}

type harborCanvas struct {
	Nodes []struct {
		ID, Type, Title string
		Metadata        map[string]any
	}
	Timeline struct {
		DurationMs int
		Clips      []struct {
			NodeID, Kind        string
			StartMs, DurationMs int
			DirectMedia         struct{ AssetID, StorageKey string }
		}
	}
}

type harborBinding struct{ TaskID, AssetID, StorageKey string }

func (c harborCanvas) nodeMetadata(id string) map[string]any {
	for _, node := range c.Nodes {
		if node.ID == id {
			return node.Metadata
		}
	}
	return nil
}

func (c harborCanvas) binding(id string) harborBinding {
	meta := c.nodeMetadata(id)
	taskID, _ := meta["taskId"].(string)
	assetID, _ := meta["assetId"].(string)
	storageKey, _ := meta["storageKey"].(string)
	return harborBinding{taskID, assetID, storageKey}
}

func harborReadCanvas(t *testing.T, env *assistantTestEnv, ownerID string) harborCanvas {
	t.Helper()
	raw, err := env.service.UserCanvasProject(ownerID, env.canvasID)
	if err != nil {
		t.Fatal(err)
	}
	var doc harborCanvas
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	return doc
}

func harborJSON(t *testing.T, value any) []byte {
	t.Helper()
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func harborSeedCanvas(t *testing.T, env *assistantTestEnv, ownerID string) {
	t.Helper()
	raw, err := env.service.UserCanvasProject(ownerID, env.canvasID)
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	var nodes, edges []map[string]any
	node := func(id, kind, title string, metadata map[string]any) {
		nodes = append(nodes, map[string]any{"id": id, "type": kind, "title": title, "metadata": metadata,
			"position": map[string]any{"x": 100 + len(nodes)*120, "y": 100}})
	}
	for i, id := range harborImages {
		node(id, "image", fmt.Sprintf("港口镜头 %d 首帧", i+1), map[string]any{"prompt": id, "size": "16:9", "count": 1})
	}
	node(harborAudio, "audio", "潮铃声", map[string]any{"prompt": harborAudio, "audioVoice": "alloy", "audioFormat": "wav"})
	for i, id := range harborVideos {
		node(id, "video", fmt.Sprintf("港口镜头 %d", i+1), map[string]any{"prompt": id, "size": "16:9", "seconds": 5, "generateAudio": false})
		edges = append(edges, map[string]any{"id": "ref-" + id, "fromNodeId": harborImages[i], "toNodeId": id})
	}
	doc["title"], doc["nodes"], doc["connections"] = "十五秒港口短片", nodes, edges
	if _, err := env.service.UpsertUserCanvasProject(ownerID, harborJSON(t, doc)); err != nil {
		t.Fatal(err)
	}
}

func harborModelConfig(t *testing.T, baseURL string) []byte {
	t.Helper()
	return harborJSON(t, map[string]any{"assistantModel": "harbor::synthetic", "imageModel": "harbor::image",
		"videoModel": "harbor::video", "audioModel": "harbor::speech", "channels": []any{
			map[string]any{"id": "harbor", "enabled": true, "apiFormat": "openai", "baseUrl": baseURL, "apiKey": "fixture-only",
				"models": []string{"image", "video", "speech", "synthetic"}, "modelProfiles": []any{
					map[string]any{"model": "image", "capability": "image", "protocol": "openai-image"},
					map[string]any{"model": "video", "capability": "video", "protocol": "openai-videos"},
					map[string]any{"model": "speech", "capability": "audio", "protocol": "openai-audio"},
					map[string]any{"model": "synthetic", "capability": "text", "protocol": "chat-completion"},
				}},
		}})
}

func harborWaitForTurn(t *testing.T, ctx context.Context, env *assistantTestEnv, sourceTurnID, expectedReply string) map[string]any {
	t.Helper()
	for {
		history := decodeEnvelope(t, env.call(t, http.MethodGet, "/assistant/history?canvasId="+env.canvasID, ""))
		for _, item := range history["turns"].([]any) {
			turn := item.(map[string]any)
			if turn["goalSourceTurnId"] != sourceTurnID {
				continue
			}
			if turn["error"] != nil {
				t.Fatalf("automatic continuation errored: %s", harborJSON(t, turn))
			}
			if turn["reply"] == expectedReply {
				return turn
			}
			t.Fatalf("continuation settled with an unexpected reply: %s", harborJSON(t, turn))
		}
		select {
		case <-ctx.Done():
			t.Fatalf("automatic continuation did not return %q", expectedReply)
		case <-time.After(250 * time.Millisecond):
		}
	}
}

func harborProductionReports(t *testing.T, status map[string]any, proposalID string) map[string]map[string]any {
	t.Helper()
	reports := map[string]map[string]any{}
	proposals, _ := status["proposals"].([]any)
	for _, item := range proposals {
		proposal := item.(map[string]any)
		if proposal["proposalId"] != proposalID {
			continue
		}
		for _, item := range proposal["targets"].([]any) {
			target := item.(map[string]any)
			reports[target["nodeId"].(string)] = target
		}
	}
	if len(reports) != 7 {
		t.Fatalf("expected the seven confirmed media nodes: %s", harborJSON(t, status))
	}
	return reports
}

func harborAssertTimeline(t *testing.T, doc harborCanvas) {
	t.Helper()
	if doc.Timeline.DurationMs != 15000 || len(doc.Timeline.Clips) != 4 {
		t.Fatalf("incorrect saved timeline: %#v", doc.Timeline)
	}
	seen := map[string]bool{}
	for _, clip := range doc.Timeline.Clips {
		wantStart, wantDuration := 0, 15000
		if clip.Kind == "video" {
			wantDuration = 5000
			for i, id := range harborVideos {
				if clip.NodeID == id {
					wantStart = i * wantDuration
				}
			}
		}
		binding := doc.binding(clip.NodeID)
		if clip.StartMs != wantStart || clip.DurationMs != wantDuration || binding.AssetID == "" ||
			clip.DirectMedia.AssetID != binding.AssetID || clip.DirectMedia.StorageKey != binding.StorageKey || seen[clip.NodeID] {
			t.Fatalf("wrong media or timing in saved timeline: %#v, binding %#v", clip, binding)
		}
		seen[clip.NodeID] = true
	}
	for _, nodeID := range append(append([]string{}, harborVideos...), harborAudio) {
		if !seen[nodeID] {
			t.Fatalf("saved timeline omitted %s", nodeID)
		}
	}
}

func harborAssertRenderedClip(t *testing.T, env *assistantTestEnv, doc harborCanvas, ownerID, ffmpeg, ffprobe string) {
	t.Helper()
	var nodeID string
	for _, node := range doc.Nodes {
		if node.Title == "十五秒港口成片" && node.Type == "video" {
			nodeID = node.ID
		}
	}
	binding := doc.binding(nodeID)
	resourceID, ok := strings.CutPrefix(binding.StorageKey, "resource:")
	if nodeID == "" || binding.AssetID == "" || !ok {
		t.Fatalf("finished film was not bound to a canvas node: %#v", binding)
	}
	resource, stream, err := env.service.OpenResource(ownerID, resourceID)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	path := filepath.Join(t.TempDir(), "harbor.mp4")
	file, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	_, copyErr := io.Copy(file, stream)
	closeErr := file.Close()
	if copyErr != nil || closeErr != nil {
		t.Fatalf("save rendered artifact for probing: %v %v", copyErr, closeErr)
	}
	raw, err := exec.Command(ffprobe, "-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", path).CombinedOutput()
	if err != nil {
		t.Fatalf("probe rendered artifact: %v\n%s", err, raw)
	}
	var probe struct {
		Format  struct{ Duration string }
		Streams []struct {
			CodecType     string `json:"codec_type"`
			Width, Height int
		}
	}
	if err := json.Unmarshal(raw, &probe); err != nil {
		t.Fatal(err)
	}
	var video, audio bool
	for _, stream := range probe.Streams {
		video = video || stream.CodecType == "video" && stream.Width == 320 && stream.Height == 180
		audio = audio || stream.CodecType == "audio"
	}
	if resource.DurationMs != 15000 || probe.Format.Duration != "15.000000" || !video || !audio {
		t.Fatalf("saved film should be a 15-second 320x180 video with audio: resource=%#v\n%s", resource, raw)
	}
	silence, err := exec.Command(ffmpeg, "-hide_banner", "-i", path, "-vn", "-af", "silencedetect=noise=-40dB:d=0.1",
		"-f", "null", "-").CombinedOutput()
	if err != nil {
		t.Fatalf("measure audible tide bell in the finished clip: %v\n%s", err, silence)
	}
	_, end, found := strings.Cut(string(silence), "silence_end: ")
	fields := strings.Fields(end)
	if !found || len(fields) == 0 {
		t.Fatalf("the clip did not start with silence before the tide bell:\n%s", silence)
	}
	cue, err := strconv.ParseFloat(fields[0], 64)
	if err != nil || cue < 7.45 || cue > 7.55 {
		t.Fatalf("tide bell should start at 7.5 seconds, detected %q:\n%s", fields[0], silence)
	}
}
