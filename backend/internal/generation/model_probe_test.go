package generation

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestProbeChannelModel(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	var count atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		count.Add(1)
		var body map[string]any
		if r.Method != "POST" || json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Error("bad request")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/v1beta/models/mock:generateContent" && r.Header.Get("x-goog-api-key") == "test-key" && body["tools"] != nil {
			fmt.Fprint(w, `{"candidates":[{"content":{"parts":[{"functionCall":{"name":"catstv_probe","args":{"value":"ok"}}}]}}]}`)
			return
		}
		if body["model"] != "mock" {
			t.Error("model missing")
		}
		if r.URL.Path == "/v1/messages" && r.Header.Get("x-api-key") == "test-key" && body["tools"] != nil {
			fmt.Fprint(w, `{"content":[{"type":"tool_use","id":"a","name":"catstv_probe","input":{"value":"ok"}}]}`)
			return
		}
		if r.Header.Get("Authorization") != "Bearer test-key" {
			t.Error("unexpected auth")
		}
		switch r.URL.Path {
		case "/v1/responses":
			fmt.Fprint(w, `{"output":[{"type":"function_call","name":"catstv_probe","arguments":"{\"value\":\"ok\"}","call_id":"a"}]}`)
		case "/v1/chat/completions":
			if body["tools"] != nil {
				fmt.Fprint(w, `{"choices":[{"message":{"tool_calls":[{"id":"a","function":{"name":"catstv_probe","arguments":"{\"value\":\"ok\"}"}}]}}]}`)
				return
			}
			answer := "OK"
			content := body["messages"].([]any)[0].(map[string]any)["content"]
			if parts, ok := content.([]any); ok {
				data := parts[1].(map[string]any)["image_url"].(map[string]any)["url"].(string)
				raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(data, "data:image/png;base64,"))
				if err != nil {
					t.Error(err)
					return
				}
				im, err := png.Decode(bytes.NewReader(raw))
				if err != nil {
					t.Error(err)
					return
				}
				names := map[uint32]string{0xff0000: "red", 0x00b400: "green", 255: "blue", 0xffff00: "yellow", 0: "black", 0xffffff: "white"}
				answer = ""
				for x := 48; x < 288; x += 96 {
					r, g, b, _ := im.At(x, 48).RGBA()
					answer += names[(r>>8)<<16|(g>>8)<<8|b>>8] + " "
				}
			}
			fmt.Fprintf(w, `{"choices":[{"message":{"content":%q}}]}`, answer)
		case "/fail/v1/chat/completions":
			w.WriteHeader(402)
			fmt.Fprint(w, `{"error":{"message":"sk-secret","type":"insufficient_quota"}}`)
		case "/redirect/v1/chat/completions":
			http.Redirect(w, r, "/v1/chat/completions", 307)
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
		}
	}))
	defer server.Close()
	for _, tc := range []struct {
		protocol, kind, path string
		ok                   bool
	}{
		{"chat-completion", "chat", "", true}, {"chat-completion", "vision", "", true}, {"chat-completion", "tools", "", true},
		{"openai-response", "tools", "", true}, {"responses", "tools", "", true}, {"claude-api", "tools", "", true}, {"gemini-generate-content", "tools", "", true},
		{"chat-completion", "chat", "/fail", false}, {"chat-completion", "chat", "/redirect", false},
	} {
		before := count.Load()
		got, err := ProbeChannelModel(t.Context(), ModelProbeRequest{ChannelModelsRequest: ChannelModelsRequest{
			Protocol: tc.protocol, BaseURL: server.URL + tc.path, APIFormat: "openai", APIKey: "test-key"}, Model: "mock", Kind: tc.kind})
		if err != nil || got.Success != tc.ok || strings.Contains(got.Detail, "secret") || count.Load() != before+1 {
			t.Errorf("%+v: got %+v, err %v; requests %d", tc, got, err, count.Load()-before)
		}
	}
}
func TestProbeRejectsTextAndMalformedCalls(t *testing.T) {
	for _, message := range []string{`{"content":"OK"}`, `{"tool_calls":[{"id":"1","function":{"name":"delete","arguments":"{\"value\":\"ok\"}"}}]}`, `{"tool_calls":[{"id":"1","function":{"name":"catstv_probe","arguments":"{}"}}]}`} {
		var payload map[string]any
		if err := json.Unmarshal([]byte(`{"choices":[{"message":`+message+`}]}`), &payload); err != nil {
			t.Fatal(err)
		}
		for _, kind := range []string{"vision", "tools"} {
			if checkProbeResult(kind, "chat-completion", payload, "red green blue").Success {
				t.Fatalf("%s accepted %s", kind, message)
			}
		}
	}
}
