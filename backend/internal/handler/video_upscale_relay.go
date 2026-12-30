package handler

import (
	"errors"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

// An opt-in set of video HD calls. All channel auth, request limits, feature
// checks, DNS validation, and response filtering still run in the custom relay.
var falVideoJobPath = regexp.MustCompile("^/fal/(topaz/(upscale(/video(/(precision|generative|creative))?)?|denoise(/video)?)|blackforestlabs/flux-video-upscale)/requests/[A-Za-z0-9_-]{1,128}(/status)?$")
var falVideoSubmitPath = regexp.MustCompile("^/fal/(topaz/(upscale/video/(precision|generative|creative)|denoise/video)|blackforestlabs/flux-video-upscale)$")

func authorizeVideoHD(method string, target *url.URL, format, contentType string) error {
	denied := errors.New("不支持的视频超清请求")
	path, err := normalizedCustomRelayPath(target.EscapedPath())
	if err != nil || path != target.EscapedPath() || target.RawQuery != "" || format != "openai" || target.Scheme != "https" {
		return denied
	}
	if method == http.MethodGet && falVideoJobPath.MatchString(path) {
		return nil
	}
	if method != http.MethodPost {
		return denied
	}
	kind, _, err := mime.ParseMediaType(contentType)
	if err != nil {
		return denied
	}
	if path == "/v1/upload" && kind == "multipart/form-data" {
		return nil
	}
	if kind == "application/json" && falVideoSubmitPath.MatchString(path) {
		return nil
	}
	switch strings.ToLower(target.Hostname()) {
	case "runninghub.ai", "runninghub.cn", "www.runninghub.ai", "www.runninghub.cn":
		if path == "/openapi/v2/media/upload/binary" && kind == "multipart/form-data" {
			return nil
		}
		if kind != "application/json" || !strings.HasPrefix(path, "/openapi/v2/") {
			return denied
		}
		switch strings.TrimPrefix(path, "/openapi/v2/") {
		case "query", "arklin/video-super-resolution", "rhart-video/video-fps-increaser", "rhart-video/video-upscaler",
			"topazlabs/video-astra", "topazlabs/video-denoise", "topazlabs/video-frame-interpolation", "topazlabs/video-proteus", "topazlabs/video-starlight",
			"volc-enhance-fast/video", "volc-enhance-generative/video", "volc-enhance/video":
			return nil
		}
	}
	return denied
}
