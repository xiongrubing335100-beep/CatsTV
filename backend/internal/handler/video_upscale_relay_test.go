package handler

import (
	"net/url"
	"testing"
)

func TestVideoHDRelay(t *testing.T) {
	for _, row := range []struct {
		method, path string
		ok           bool
	}{
		{"POST", "https://gateway.example/fal/topaz/upscale/video/generative", true},
		{"GET", "https://gateway.example/fal/topaz/upscale/requests/test-1/status", true},
		{"POST", "https://gateway.example/fal/blackforestlabs/flux-video-upscale", true},
		{"POST", "https://www.runninghub.ai/openapi/v2/topazlabs/video-astra", true},
		{"POST", "https://www.runninghub.cn/openapi/v2/query", true},
		{"GET", "https://gateway.example/fal/other/requests/test-1/status", false},
		{"POST", "https://other.example/openapi/v2/query", false},
		{"POST", "https://www.runninghub.ai/openapi/v2/other", false},
		{"POST", "https://www.runninghub.ai/openapi/v2/query?token=example", false},
		{"GET", "https://www.runninghub.ai/openapi/v2/query", false},
		{"POST", "https://gateway.example/v1/upload", false},
		{"GET", "https://gateway.example/fal/topaz/upscale/requests/../status", false},
	} {
		u, err := url.Parse(row.path)
		if err != nil {
			t.Fatal(err)
		}
		if (authorizeVideoHD(row.method, u, "openai", "application/json") == nil) != row.ok {
			t.Fatalf("unexpected authorization: %s %s", row.method, row.path)
		}
		if authorizeCustomRelay(row.method, u, "openai", "application/json") == nil {
			t.Fatal("default relay changed")
		}
	}
}
