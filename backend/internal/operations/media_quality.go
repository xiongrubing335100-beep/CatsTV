package operations

import (
	"fmt"
	"strconv"
	"strings"
)

type MediaAcceptance struct {
	DurationMs          *int64   `json:"durationMs,omitempty"`
	DurationToleranceMs *int64   `json:"durationToleranceMs,omitempty"`
	Width               *int     `json:"width,omitempty"`
	Height              *int     `json:"height,omitempty"`
	AspectRatio         string   `json:"aspectRatio,omitempty"`
	HasAudio            *bool    `json:"hasAudio,omitempty"`
	UncheckedChecks     []string `json:"uncheckedChecks,omitempty"`
}

type MediaFacts struct {
	DurationMs int64 `json:"durationMs,omitempty"`
	Width      int   `json:"width,omitempty"`
	Height     int   `json:"height,omitempty"`
	HasAudio   *bool `json:"hasAudio,omitempty"`
}

type MediaUnchecked struct {
	ID     string `json:"id"`
	Reason string `json:"reason"`
}

type MediaQuality struct {
	Verification string           `json:"verification"`
	Reasons      []string         `json:"reasons"`
	Unchecked    []MediaUnchecked `json:"unchecked"`
}

type nativeVideoFrame struct {
	width, height int
	ratio         string
}

// The documented Seedance 2.0 480p profiles can use a coded frame whose
// pixels do not exactly match the nominal ratio. Only the documented frame
// for the frozen order's profile qualifies as that ratio.
// https://docs.volcengine.com/docs/ark/create-video-generation-task-api
func nativeProductionFrame(target GenerationTarget) nativeVideoFrame {
	if target.Kind != "video" || !strings.EqualFold(target.Parameters["vquality"], "480p") {
		return nativeVideoFrame{}
	}
	switch target.ModelKey {
	case "beeftv::seedance-2.0", "beeftv::seedance-2.0-fast", "beeftv::seedance-2.0-mini":
	default:
		return nativeVideoFrame{}
	}
	switch target.Parameters["size"] {
	case "16:9":
		return nativeVideoFrame{864, 496, "16:9"}
	case "4:3":
		return nativeVideoFrame{752, 560, "4:3"}
	case "3:4":
		return nativeVideoFrame{560, 752, "3:4"}
	case "9:16":
		return nativeVideoFrame{496, 864, "9:16"}
	case "21:9":
		return nativeVideoFrame{992, 432, "21:9"}
	default:
		return nativeVideoFrame{}
	}
}

func mediaRatio(value string) (int64, int64, bool) {
	left, right, found := strings.Cut(value, ":")
	w, errW := strconv.ParseInt(left, 10, 32)
	h, errH := strconv.ParseInt(right, 10, 32)
	return w, h, found && errW == nil && errH == nil && w > 0 && h > 0 && w <= 9999 && h <= 9999 && value == fmt.Sprintf("%d:%d", w, h)
}

func validateMediaAcceptance(r MediaAcceptance, kind string) error {
	const dayMs = 24 * 60 * 60 * 1000
	if r.DurationMs != nil && (*r.DurationMs <= 0 || *r.DurationMs > dayMs || kind == "image") {
		return InvalidArg("invalid_media_checks", "仅音频和视频可声明有效的毫秒时长")
	}
	if r.DurationToleranceMs != nil && (r.DurationMs == nil || *r.DurationToleranceMs < 0 || *r.DurationToleranceMs > *r.DurationMs) {
		return InvalidArg("invalid_media_checks", "时长容差须介于零与目标时长之间")
	}
	for _, size := range []*int{r.Width, r.Height} {
		if size != nil && (*size <= 0 || *size > 16384 || kind == "audio") {
			return InvalidArg("invalid_media_checks", "仅图片和视频可声明有效的分辨率")
		}
	}
	if _, _, valid := mediaRatio(r.AspectRatio); r.AspectRatio != "" && (!valid || kind == "audio") {
		return InvalidArg("invalid_media_checks", "仅图片和视频可声明有效的宽高比")
	}
	if r.HasAudio != nil && kind == "image" {
		return InvalidArg("invalid_media_checks", "仅音频和视频可声明音轨要求")
	}
	if len(r.UncheckedChecks) > 12 {
		return InvalidArg("invalid_media_checks", "最多可声明 12 项待核实检查")
	}
	seen := map[string]bool{}
	for _, id := range r.UncheckedChecks {
		if strings.TrimSpace(id) != id || id == "" || len(id) > 64 || seen[id] {
			return InvalidArg("invalid_media_checks", "待核实检查的 ID 须有效且唯一")
		}
		seen[id] = true
	}
	return nil
}

func validateProductionMediaChecks(rules map[string]MediaAcceptance, targets []GenerationTarget) error {
	for id, rule := range rules {
		var kind string
		for _, target := range targets {
			if target.NodeID == id {
				kind = target.Kind
				break
			}
		}
		if kind == "" {
			return InvalidArg("invalid_media_checks", "媒体验收规则须对应生成单内的节点")
		}
		if err := validateMediaAcceptance(rule, kind); err != nil {
			return err
		}
	}
	return nil
}

// CheckMediaQuality runs exclusively against delivered resource metadata.
// A missing observation is not evidence of either success or failure.
func CheckMediaQuality(r MediaAcceptance, f MediaFacts) MediaQuality {
	return checkMediaQuality(r, f, nativeVideoFrame{})
}

func checkMediaQuality(r MediaAcceptance, f MediaFacts, native nativeVideoFrame) MediaQuality {
	q := MediaQuality{Verification: "verified", Reasons: []string{}, Unchecked: []MediaUnchecked{}}
	if r.DurationMs == nil && r.Width == nil && r.Height == nil && r.AspectRatio == "" && r.HasAudio == nil && len(r.UncheckedChecks) == 0 {
		q.Verification = "unchecked"
		q.Unchecked = append(q.Unchecked, MediaUnchecked{ID: "media", Reason: "未声明可核对的媒体规则"})
		return q
	}
	for _, id := range r.UncheckedChecks {
		q.Unchecked = append(q.Unchecked, MediaUnchecked{ID: id, Reason: "尚未核实此项媒体要求"})
	}
	check := func(id, label string, observed, pass bool, expectation string) {
		if !observed {
			q.Unchecked = append(q.Unchecked, MediaUnchecked{id, "缺少可核实的" + label + "信息"})
		} else if !pass {
			q.Reasons = append(q.Reasons, expectation)
		}
	}
	if r.DurationMs != nil {
		var tolerance int64
		if r.DurationToleranceMs != nil {
			tolerance = *r.DurationToleranceMs
		}
		delta := f.DurationMs - *r.DurationMs
		check("duration", "时长", f.DurationMs > 0, delta >= -tolerance && delta <= tolerance,
			fmt.Sprintf("实际 %d 毫秒，要求 %d 毫秒，容差 %d 毫秒", f.DurationMs, *r.DurationMs, tolerance))
	}
	if r.Width != nil {
		check("width", "宽度", f.Width > 0, f.Width == *r.Width, fmt.Sprintf("实际宽度 %d，要求 %d", f.Width, *r.Width))
	}
	if r.Height != nil {
		check("height", "高度", f.Height > 0, f.Height == *r.Height, fmt.Sprintf("实际高度 %d，要求 %d", f.Height, *r.Height))
	}
	if r.AspectRatio != "" {
		w, h, valid := mediaRatio(r.AspectRatio)
		exact := valid && int64(f.Width)*h == int64(f.Height)*w
		matchesNative := native.ratio == r.AspectRatio && native.width == f.Width && native.height == f.Height
		expectation := fmt.Sprintf("实际分辨率 %d×%d，要求宽高比 %s", f.Width, f.Height, r.AspectRatio)
		check("aspectRatio", "宽高比", f.Width > 0 && f.Height > 0, exact || matchesNative, expectation)
	}
	if r.HasAudio != nil {
		want := "素材应包含音轨"
		if !*r.HasAudio {
			want = "素材应为无音轨版本"
		}
		check("audioTrack", "音轨", f.HasAudio != nil, f.HasAudio != nil && *f.HasAudio == *r.HasAudio, want)
	}
	if len(q.Reasons) > 0 {
		q.Verification = "failed"
	} else if len(q.Unchecked) > 0 {
		q.Verification = "unchecked"
	}
	return q
}
