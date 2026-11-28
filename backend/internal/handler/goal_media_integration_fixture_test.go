package handler

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func harborMediaBinary(t *testing.T, env, program string) string {
	t.Helper()
	if configured := os.Getenv(env); configured != "" {
		return configured
	}
	binary, err := exec.LookPath(program)
	if err != nil {
		t.Skipf("%s is required for the local media integration test: %v", program, err)
	}
	return binary
}

func startHarborAgent(t *testing.T, ctx context.Context, env *assistantTestEnv, backendURL string) {
	t.Helper()
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	model := exec.CommandContext(ctx, "node", filepath.Join(root, "agent-host/test-support/goal-harbor-model.mjs"))
	pipe, err := model.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	model.Stderr = os.Stderr
	if err := model.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = model.Wait() })
	address, err := bufio.NewReader(pipe).ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	modelURL := strings.TrimSpace(address)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	hostAddr := listener.Addr().(*net.TCPAddr)
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	hostURL := "http://" + hostAddr.String()
	env.assistantHost.TestingUseOwnedEndpoint(hostURL, assistantTestNonce, "")
	host := exec.CommandContext(ctx, "node", filepath.Join(root, "agent-host/server.mjs"))
	host.Env = append(os.Environ(),
		"BEEFTV_AGENT_PORT="+fmt.Sprint(hostAddr.Port), "BEEFTV_AGENT_INSTANCE_NONCE="+assistantTestNonce,
		"BEEFTV_AGENT_DATA_DIR="+t.TempDir(), "BEEFTV_OPS_URL="+backendURL+"/api", "BEEFTV_AGENT_BASE_URL="+modelURL+"/v1",
		"BEEFTV_AGENT_MODEL=synthetic", "BEEFTV_AGENT_GOAL_REVIEWER_MODEL=synthetic-review",
		"BEEFTV_AGENT_API=openai-completions", "BEEFTV_AGENT_API_KEY=fixture-only",
		"BEEFTV_AGENT_TOTAL_REQUEST_BUDGET=0", "BEEFTV_AGENT_MAX_REQUESTS_PER_TURN=40")
	var logs bytes.Buffer
	host.Stdout, host.Stderr = &logs, &logs
	if err := host.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = host.Wait()
		if t.Failed() {
			t.Log(logs.String())
		}
	})
	probeCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(probeCtx, http.MethodGet, hostURL+"/health", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-Beeftv-Instance-Nonce", assistantTestNonce)
	client := &http.Client{Timeout: time.Second}
	for {
		response, err := client.Do(req)
		if err == nil {
			response.Body.Close()
			if response.StatusCode == http.StatusOK {
				return
			}
		}
		select {
		case <-probeCtx.Done():
			t.Fatal("official agent host did not become ready")
		case <-time.After(50 * time.Millisecond):
		}
	}
}

type harborMediaUpstream struct {
	t      *testing.T
	images map[string][]byte
	videos map[string][]byte
	audio  []byte
	mu     sync.Mutex
	counts map[string]int
}

func newHarborMediaUpstream(t *testing.T, ffmpeg string) *harborMediaUpstream {
	t.Helper()
	dir := t.TempDir()
	makeMedia := func(name string, args ...string) []byte {
		path := filepath.Join(dir, name)
		command := exec.Command(ffmpeg, append(append([]string{"-y", "-loglevel", "error"}, args...), path)...)
		if output, err := command.CombinedOutput(); err != nil {
			t.Fatalf("generate %s fixture: %v\n%s", name, err, output)
		}
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	p := &harborMediaUpstream{t: t, images: map[string][]byte{}, videos: map[string][]byte{}, counts: map[string]int{}}
	palette := []color.RGBA{{35, 92, 123, 255}, {79, 128, 143, 255}, {176, 119, 59, 255}}
	for i, shade := range palette {
		canvas := image.NewRGBA(image.Rect(0, 0, 320, 180))
		for y := range 180 {
			for x := range 320 {
				canvas.SetRGBA(x, y, shade)
			}
		}
		var buf bytes.Buffer
		if err := png.Encode(&buf, canvas); err != nil {
			t.Fatal(err)
		}
		p.images[harborImages[i]] = buf.Bytes()
		p.videos[harborVideos[i]] = makeMedia(harborVideos[i]+".mp4", "-f", "lavfi", "-i",
			fmt.Sprintf("color=c=0x%02x%02x%02x:s=320x180:d=5:r=24", shade.R, shade.G, shade.B), "-an", "-c:v", "libx264",
			"-pix_fmt", "yuv420p", "-movflags", "+faststart")
	}
	p.audio = makeMedia("harbor-bell.wav", "-f", "lavfi", "-i", "sine=frequency=740:duration=0.4",
		"-af", "adelay=7500,apad=whole_dur=15", "-t", "15", "-c:a", "pcm_s16le")
	return p
}

func (p *harborMediaUpstream) requestCounts() map[string]int {
	p.mu.Lock()
	defer p.mu.Unlock()
	result := make(map[string]int, len(p.counts))
	for id, count := range p.counts {
		result[id] = count
	}
	return result
}

func (p *harborMediaUpstream) record(id string) int {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.counts[id]++
	return p.counts[id]
}

func (p *harborMediaUpstream) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	writeJSON := func(status int, payload any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(payload)
	}
	writeMedia := func(kind string, data []byte) {
		w.Header().Set("Content-Type", kind)
		_, _ = w.Write(data)
	}
	invalid := func(err error) {
		p.t.Errorf("invalid local media request %s %s: %v", req.Method, req.URL.Path, err)
		http.Error(w, "invalid fixture request", http.StatusBadRequest)
	}
	switch {
	case req.Method == http.MethodPost && req.URL.Path == "/v1/images/generations":
		var body struct{ Prompt string }
		if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
			invalid(err)
			return
		}
		picture := p.images[body.Prompt]
		if picture == nil {
			invalid(fmt.Errorf("unknown image prompt %q", body.Prompt))
			return
		}
		if p.record(body.Prompt) == 1 && body.Prompt == harborImages[1] {
			writeJSON(http.StatusBadRequest, map[string]any{"error": map[string]string{
				"code": "harbor_fixture_terminal_image_failure", "message": "第二张首帧上游拒绝，本次请求已结束"}})
			return
		}
		writeJSON(http.StatusOK, map[string]any{"data": []any{map[string]string{"b64_json": base64.StdEncoding.EncodeToString(picture)}}})
	case req.Method == http.MethodPost && req.URL.Path == "/v1/audio/speech":
		var body struct{ Input string }
		if err := json.NewDecoder(req.Body).Decode(&body); err != nil || body.Input != harborAudio {
			invalid(fmt.Errorf("unexpected bell request %q: %v", body.Input, err))
			return
		}
		p.record(harborAudio)
		writeMedia("audio/wav", p.audio)
	case req.Method == http.MethodPost && req.URL.Path == "/v1/videos":
		if err := req.ParseMultipartForm(2 << 20); err != nil {
			invalid(err)
			return
		}
		defer req.MultipartForm.RemoveAll()
		prompt := req.FormValue("prompt")
		var still []byte
		for i, id := range harborVideos {
			if prompt == id {
				still = p.images[harborImages[i]]
			}
		}
		if still == nil || req.FormValue("seconds") != "5" {
			invalid(fmt.Errorf("unexpected video %q, seconds=%q", prompt, req.FormValue("seconds")))
			return
		}
		input, _, err := req.FormFile("input_reference")
		if err != nil {
			invalid(err)
			return
		}
		defer input.Close()
		actual, err := io.ReadAll(input)
		if err != nil || !bytes.Equal(actual, still) {
			invalid(fmt.Errorf("video %q did not use its exact saved still: %v", prompt, err))
			return
		}
		p.record(prompt)
		writeJSON(http.StatusOK, map[string]string{"id": prompt, "status": "completed",
			"url": "http://" + req.Host + "/v1/videos/" + prompt + "/content"})
	case req.Method == http.MethodGet && strings.HasPrefix(req.URL.Path, "/v1/videos/"):
		id, content := strings.CutSuffix(strings.TrimPrefix(req.URL.Path, "/v1/videos/"), "/content")
		if p.videos[id] == nil {
			invalid(fmt.Errorf("unknown video task %q", id))
			return
		}
		if content {
			writeMedia("video/mp4", p.videos[id])
			return
		}
		writeJSON(http.StatusOK, map[string]string{"id": id, "status": "completed", "url": "http://" + req.Host + req.URL.Path + "/content"})
	default:
		invalid(fmt.Errorf("unexpected route"))
	}
}
