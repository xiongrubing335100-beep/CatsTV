package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"infinite-canvas/backend/internal/app"
)

// Opt-in P4 evaluation. The isolated Go service and official agent host run the
// same UI, specialist, review and canvas paths as the product. Model
// credentials remain in the Node parent's environment and never enter Go data.
func TestSuperAgentLocalEvaluation(t *testing.T) {
	if os.Getenv("BEEFTV_SUPER_AGENT_EVAL") != "1" {
		t.Skip("opt-in real model evaluation")
	}
	runSuperAgentEvaluation(t, "")
}

func TestSuperAgentEvalUsesRealHostAndMetersFixture(t *testing.T) {
	if testing.Short() {
		t.Skip("spawns the official agent host")
	}
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/chat/completions" {
			http.Error(w, "unknown fixture route", http.StatusNotFound)
			return
		}
		var body struct {
			StreamOptions map[string]any `json:"stream_options"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil || body.StreamOptions["include_usage"] != true {
			http.Error(w, "usage requested", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = fmt.Fprint(w, "data: {\"id\":\"fixture\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"本地验收夹具。\"},\"finish_reason\":\"stop\"}]}\n\n")
		_, _ = fmt.Fprint(w, "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":11,\"completion_tokens\":7}}\n\ndata: [DONE]\n\n")
	}))
	t.Cleanup(provider.Close)
	out := t.TempDir()
	t.Setenv("BEEFTV_SUPER_AGENT_EVAL_OUT", out)
	t.Setenv("BEEFTV_SUPER_AGENT_EVAL_SCENARIO", "short-drama-storyboard")
	t.Setenv("BEEFTV_SUPER_AGENT_EVAL_RUNS", "1")
	t.Setenv("BEEFTV_SUPER_AGENT_EVAL_MAX_REQUESTS", "1")
	t.Setenv("BEEFTV_SUPER_AGENT_EVAL_BUDGET_CNY", "")
	runSuperAgentEvaluation(t, provider.URL)
	raw, err := os.ReadFile(filepath.Join(out, "super-agent-p4.json"))
	if err != nil {
		t.Fatal(err)
	}
	var report struct {
		Mode         string
		RequestCount int
		Usage        struct{ PromptTokens, CompletionTokens int }
	}
	if err := json.Unmarshal(raw, &report); err != nil || report.Mode != "fixture" || report.RequestCount != 1 ||
		report.Usage.PromptTokens != 11 || report.Usage.CompletionTokens != 7 || strings.Contains(string(raw), "本地验收夹具") {
		t.Fatalf("unexpected metered and sanitized fixture report: %s", raw)
	}
}

func runSuperAgentEvaluation(t *testing.T, fixtureURL string) {
	t.Helper()
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	out := os.Getenv("BEEFTV_SUPER_AGENT_EVAL_OUT")
	if out == "" {
		out = filepath.Join(root, ".local", "super-agent-p4")
	} else if out, err = filepath.Abs(out); err != nil {
		t.Fatal(err)
	}
	env := newAssistantTestEnv(t, nil)
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	// The cheapest authorized paid video model must be selected separately.
	// Until one is configured, the product can still register a non-submitted
	// proposal without network access to the synthetic catalog endpoint.
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", buildE2EProtocolPackages(t))
	if err = env.service.SaveLocalModelConfig(harborModelConfig(t, "http://127.0.0.1:9/v1")); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/__eval/canvases/{canvasId}", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Beeftv-Ui-Session") != env.uiToken {
			http.Error(w, "unauthorized", http.StatusForbidden)
			return
		}
		id := r.PathValue("canvasId")
		if !strings.HasPrefix(id, "p4-") || len(id) > 90 {
			http.Error(w, "invalid fixture canvas", http.StatusBadRequest)
			return
		}
		canvas, err := superAgentEvalCanvasRequest(env.service, owner.ID, id, r)
		if err != nil {
			http.Error(w, "fixture canvas request failed", http.StatusConflict)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(canvas)
	})
	mux.Handle("/", env.router)
	backend := httptest.NewServer(mux)
	t.Cleanup(backend.Close)

	address, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := address.Addr().(*net.TCPAddr).Port
	address.Close()
	env.assistantHost.TestingUseOwnedEndpoint(fmt.Sprintf("http://127.0.0.1:%d", port), assistantTestNonce, "")
	privateDir := t.TempDir()
	config, _ := json.Marshal(map[string]any{"backend": backend.URL, "uiToken": env.uiToken, "hostToken": assistantTestHostToken,
		"nonce": assistantTestNonce, "port": port, "dataDir": privateDir, "fixture": fixtureURL != ""})
	configPath := filepath.Join(privateDir, "eval.json")
	if err := os.WriteFile(configPath, config, 0600); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if deadline, ok := t.Deadline(); ok {
		limited, cancel := context.WithDeadline(ctx, deadline.Add(-12*time.Second))
		defer cancel()
		ctx = limited
	}
	args := []string{filepath.Join(root, "agent-host", "eval", "super-agent-eval.mjs"), "--config", configPath, "--out", out}
	for _, entry := range []struct{ env, flag string }{
		{"BEEFTV_SUPER_AGENT_EVAL_SCENARIO", "--scenario"}, {"BEEFTV_SUPER_AGENT_EVAL_RUNS", "--runs"},
		{"BEEFTV_SUPER_AGENT_EVAL_MAX_REQUESTS", "--max-requests"}, {"BEEFTV_SUPER_AGENT_EVAL_BUDGET_CNY", "--budget-cny"},
	} {
		if value := os.Getenv(entry.env); value != "" {
			args = append(args, entry.flag, value)
		}
	}
	if fixtureURL != "" {
		t.Setenv("BEEFTV_SUPER_AGENT_EVAL_URL", fixtureURL+"/v1")
		t.Setenv("BEEFTV_SUPER_AGENT_EVAL_MODEL", "synthetic")
	}
	if fixtureURL != "" || os.Getenv("BEEFTV_SUPER_AGENT_EVAL_FREE_LOCAL") == "1" {
		args = append(args, "--free-local")
	}
	cmd := exec.CommandContext(ctx, harborMediaBinary(t, "BEEFTV_SUPER_AGENT_EVAL_NODE", "node"), args...)
	cmd.Dir = root
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	cmd.Cancel = func() error { return cmd.Process.Signal(os.Interrupt) }
	cmd.WaitDelay = 6 * time.Second
	if err := cmd.Run(); err != nil {
		t.Fatalf("evaluation stopped, see the local aggregate report if available: %v", err)
	}
}

func superAgentEvalCanvasRequest(svc *app.Service, owner, id string, r *http.Request) (json.RawMessage, error) {
	if r.Method == http.MethodGet {
		return svc.UserCanvasProject(owner, id)
	}
	var edit struct {
		Create   bool   `json:"create"`
		NodeID   string `json:"nodeId"`
		Kind     string `json:"kind"`
		Content  string `json:"content"`
		Revision int64  `json:"revision"`
	}
	if r.Method != http.MethodPost || json.NewDecoder(r.Body).Decode(&edit) != nil {
		return nil, fmt.Errorf("invalid fixture canvas request")
	}
	if edit.Create {
		raw, _ := json.Marshal(map[string]any{"id": id, "title": id, "revision": 0, "nodes": []any{}, "connections": []any{}})
		if _, err := svc.UpsertUserCanvasProject(owner, raw); err != nil {
			return nil, err
		}
		return svc.UserCanvasProject(owner, id)
	}
	current, err := svc.UserCanvasProject(owner, id)
	if err != nil {
		return nil, err
	}
	var doc map[string]any
	if err := json.Unmarshal(current, &doc); err != nil {
		return nil, err
	}
	nodes, _ := doc["nodes"].([]any)
	for _, rawNode := range nodes {
		node, _ := rawNode.(map[string]any)
		if node["id"] == edit.NodeID && node["type"] == "text" && edit.Kind == "text" {
			metadata, _ := node["metadata"].(map[string]any)
			if metadata == nil {
				return nil, fmt.Errorf("missing text node metadata")
			}
			metadata["content"] = edit.Content
			body, _ := json.Marshal(doc)
			_, committed, err := svc.CanvasService().CommitUserCanvasDocument(owner, id, edit.Revision, body)
			return committed, err
		}
	}
	return nil, fmt.Errorf("unknown text node")
}
