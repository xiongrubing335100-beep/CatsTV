package generation

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math/rand/v2"
	"net/http"
	"net/url"
	"strings"
	"time"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/modelcatalog"
	"infinite-canvas/backend/internal/outbound"
)

type ModelProbeRequest struct {
	ChannelModelsRequest
	Model string `json:"model"`
	Kind  string `json:"kind"`
}

type ModelProbeResult struct {
	Success  bool   `json:"success"`
	Detail   string `json:"detail"`
	TextOnly bool   `json:"textOnly,omitempty"`
}

// A one-shot check, independent of agent history, tool dispatch and task storage.
// The caller supplies the draft connection, never prompts, media or functions.
func ProbeChannelModel(ctx context.Context, input ModelProbeRequest) (ModelProbeResult, error) {
	base, key, _, err := modelcatalog.ValidateCatalogRequest(input.BaseURL, input.APIKey, input.APIFormat)
	if err != nil {
		return ModelProbeResult{}, err
	}
	model := strings.TrimSpace(input.Model)
	if input.CredentialRef != "" || model == "" || len(model) > 512 {
		return ModelProbeResult{}, kernel.BadAuthRequest("请选择自定义 API 的模型")
	}
	headers, err := outbound.NormalizeOutboundHeaders(input.Headers)
	if err != nil {
		return ModelProbeResult{}, kernel.BadAuthRequest("请检查自定义请求头")
	}
	source := CanonicalAgentRequest{ToolChoice: "auto"}
	var content any = "Reply with OK only."
	expected := ""
	switch input.Kind {
	case "chat":
	case "vision":
		data, colors := probeImage()
		expected = colors
		content = []any{
			map[string]any{"type": "text", "text": "Name the three solid colors from left to right. Reply only with three English color names separated by spaces."},
			map[string]any{"type": "image_url", "image_url": map[string]any{"url": data}},
		}
	case "tools":
		content = "Call catstv_probe once with value set to ok. Do not reply with text."
		source.Tools = []map[string]any{{"type": "function", "function": map[string]any{
			"name": "catstv_probe", "description": "Check the connection. No side effects.",
			"parameters": map[string]any{"type": "object", "properties": map[string]any{"value": map[string]any{"type": "string"}}, "required": []string{"value"}},
		}}}
	default:
		return ModelProbeResult{}, kernel.BadAuthRequest("请选择要测试的能力")
	}
	source.Messages = []map[string]any{{"role": "user", "content": content}}
	config := Config{BaseURL: base, APIKey: key, APIFormat: "openai", Model: model, Headers: headers}
	protocol := input.Protocol
	var body map[string]any
	target := TextRequestURLFor(base, input.APIFormat, protocol)
	switch protocol {
	case "chat-completion":
		body = CanonicalAgentChatBody(&source, false)
	case "responses", "openai-response":
		target = APIURL(base, ResponsesPath)
		protocol = "responses"
		body = CanonicalAgentResponsesBody(&source)
		body["store"] = false
	case "claude-api":
		config.APIFormat = "claude"
		body = ClaudeAgentBody(CanonicalAgentChatBody(&source, true))
		body["max_tokens"] = 256
	case "gemini-generate-content", "google-gemini-generate-content":
		config.APIFormat = "gemini"
		id := strings.TrimPrefix(model, "models/")
		if id == "" || id == "." || id == ".." || strings.ContainsAny(id, "/\\?#%") {
			return ModelProbeResult{}, kernel.BadAuthRequest("请检查模型 ID")
		}
		target = GeminiURL(base, "/models/"+url.PathEscape(id)+":generateContent")
		body = CanonicalAgentGeminiBody(&source)
	default:
		return ModelProbeResult{}, kernel.BadAuthRequest("此协议不支持分项测试")
	}
	if config.APIFormat != "gemini" {
		body["model"] = model
	}
	delete(body, "parallel_tool_calls")
	delete(body, "tool_choice")
	if input.Kind != "tools" {
		delete(body, "tools")
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	if _, err = outbound.ValidateOutboundURLContext(ctx, target); err != nil {
		return ModelProbeResult{}, kernel.BadAuthRequest("请检查 API 服务地址和协议")
	}
	req, err := newJSONRequest(context.WithValue(ctx, binaryNoRedirectContext{}, true), http.MethodPost, target, config, body)
	if err != nil {
		return ModelProbeResult{}, kernel.BadAuthRequest("无法创建测试请求")
	}
	req.GetBody = nil
	var payload map[string]any
	if err = DoJSON(req, &payload); err != nil {
		// Only return local category copy. Never echo remote messages, IDs or secrets.
		return ModelProbeResult{Detail: Failure{Category: ClassifyError(err).Category}.UserMessage()}, nil
	}
	return checkProbeResult(input.Kind, protocol, payload, expected), nil
}

func probeImage() (string, string) {
	colors := []struct {
		name  string
		value color.RGBA
	}{
		{"red", color.RGBA{255, 0, 0, 255}}, {"blue", color.RGBA{0, 0, 255, 255}},
		{"green", color.RGBA{0, 180, 0, 255}}, {"yellow", color.RGBA{255, 255, 0, 255}},
		{"black", color.RGBA{0, 0, 0, 255}}, {"white", color.RGBA{255, 255, 255, 255}},
	}
	img := image.NewRGBA(image.Rect(0, 0, 288, 96))
	var names []string
	for i, n := range rand.Perm(len(colors))[:3] {
		draw.Draw(img, image.Rect(i*96, 0, (i+1)*96, 96), image.NewUniform(colors[n].value), image.Point{}, draw.Src)
		names = append(names, colors[n].name)
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes()), strings.Join(names, " ")
}

func checkProbeResult(kind, protocol string, payload map[string]any, expected string) ModelProbeResult {
	var text, name string
	var args map[string]any
	if protocol == "gemini-generate-content" || protocol == "google-gemini-generate-content" {
		for _, candidate := range InterfaceSlice(payload["candidates"]) {
			item, _ := candidate.(map[string]any)
			content, _ := item["content"].(map[string]any)
			for _, part := range InterfaceSlice(content["parts"]) {
				block, _ := part.(map[string]any)
				text += stringField(block, "text")
				if fn, ok := block["functionCall"].(map[string]any); ok {
					name = stringField(fn, "name")
					args, _ = fn["args"].(map[string]any)
				}
			}
			break
		}
	} else if result, err := ParseAgentToolPayload(payload, protocol); err == nil {
		text = stringField(result, "text")
		calls := InterfaceSlice(result["toolCalls"])
		if len(calls) == 1 {
			call, _ := calls[0].(map[string]any)
			fn, _ := call["function"].(map[string]any)
			if stringField(call, "id") != "" && json.Unmarshal([]byte(stringField(fn, "arguments")), &args) == nil {
				name = stringField(fn, "name")
			}
		}
	}
	if kind == "tools" {
		if name == "catstv_probe" && len(args) == 1 && args["value"] == "ok" {
			return ModelProbeResult{Success: true, Detail: "已收到有效的工具调用，未执行工具。"}
		}
		if strings.TrimSpace(text) != "" && name == "" {
			return ModelProbeResult{TextOnly: true, Detail: "仅返回文本，未收到有效工具调用。"}
		}
		return ModelProbeResult{Detail: "未收到符合协议的工具名称和参数。"}
	}
	if strings.TrimSpace(text) == "" {
		return ModelProbeResult{Detail: "没有收到文本回复，请检查接口协议。"}
	}
	if kind == "vision" {
		answer := strings.FieldsFunc(strings.ToLower(text), func(r rune) bool { return r < 'a' || r > 'z' })
		if strings.Join(answer, " ") != expected {
			return ModelProbeResult{Detail: "未正确识别测试图的颜色顺序。"}
		}
		return ModelProbeResult{Success: true, Detail: "正确识别了测试图的三种颜色和顺序。"}
	}
	return ModelProbeResult{Success: true, Detail: "已收到文本回复。"}
}
