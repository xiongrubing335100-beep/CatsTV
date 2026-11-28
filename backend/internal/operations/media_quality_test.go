package operations

import (
	"testing"
)

func pointer[T any](value T) *T { return &value }

func TestMediaQualityDoesNotApproveWithoutDeclaredRules(t *testing.T) {
	if q := CheckMediaQuality(MediaAcceptance{}, MediaFacts{Width: 640, Height: 360}); q.Verification != "unchecked" || len(q.Unchecked) != 1 {
		t.Fatalf("empty rules must not certify a saved asset: %+v", q)
	}
}

func TestMediaQualityKeepsUnverifiedRequirementsEvenWhenDimensionsPass(t *testing.T) {
	rules := MediaAcceptance{Width: pointer(640), UncheckedChecks: []string{"visual-match"}}
	quality := CheckMediaQuality(rules, MediaFacts{Width: 640})
	if quality.Verification != "unchecked" || len(quality.Reasons) != 0 || len(quality.Unchecked) != 1 || quality.Unchecked[0].ID != "visual-match" {
		t.Fatalf("unverified requirements must survive objective checks: %+v", quality)
	}
}

func TestMediaQualityUsesActualMetadataAndTreatsMissingFactsAsUnchecked(t *testing.T) {
	rules := MediaAcceptance{DurationMs: pointer(int64(15000)), DurationToleranceMs: pointer(int64(100)),
		Width: pointer(640), Height: pointer(360), AspectRatio: "16:9", HasAudio: pointer(true)}
	if q := CheckMediaQuality(rules, MediaFacts{DurationMs: 15067, Width: 640, Height: 360, HasAudio: pointer(true)}); q.Verification != "verified" {
		t.Fatalf("verified quality: %+v", q)
	}
	if q := CheckMediaQuality(rules, MediaFacts{DurationMs: 14000, Width: 360, Height: 640, HasAudio: pointer(false)}); q.Verification != "failed" || len(q.Reasons) != 5 {
		t.Fatalf("known failures: %+v", q)
	}
	if q := CheckMediaQuality(rules, MediaFacts{}); q.Verification != "unchecked" || len(q.Unchecked) != 5 {
		t.Fatalf("unavailable quality: %+v", q)
	}
	if err := validateMediaAcceptance(MediaAcceptance{AspectRatio: "16:0"}, "video"); err == nil {
		t.Fatal("zero aspect component accepted")
	}
}

func TestMediaQualityAcceptsOnlyMatchingSeedanceNativeFrame(t *testing.T) {
	target := GenerationTarget{Kind: "video", ModelKey: "beeftv::seedance-2.0-mini",
		Parameters: map[string]string{"size": "16:9", "vquality": "480p"}}
	rules := MediaAcceptance{AspectRatio: "16:9", DurationMs: pointer(int64(5000)),
		DurationToleranceMs: pointer(int64(50)), HasAudio: pointer(false)}
	actual := MediaFacts{Width: 864, Height: 496, DurationMs: 5041, HasAudio: pointer(false)}
	quality := checkMediaQuality(rules, actual, nativeProductionFrame(target))
	if quality.Verification != "verified" {
		t.Fatalf("native frame should satisfy the advertised ratio: %+v", quality)
	}
	corrected := actual
	corrected.Height = 486
	if q := checkMediaQuality(rules, corrected, nativeProductionFrame(target)); q.Verification != "verified" {
		t.Fatalf("local 864×486 crop should satisfy the same rules: %+v", q)
	}
	for _, other := range []GenerationTarget{
		{Kind: "video", ModelKey: "custom::seedance-2.0-mini", Parameters: target.Parameters},
		{Kind: "video", ModelKey: target.ModelKey, Parameters: map[string]string{"size": "16:9", "vquality": "720p"}},
		{Kind: "video", ModelKey: target.ModelKey, Parameters: map[string]string{"size": "9:16", "vquality": "480p"}},
	} {
		if q := checkMediaQuality(rules, actual, nativeProductionFrame(other)); q.Verification != "failed" || len(q.Reasons) != 1 {
			t.Fatalf("different model, resolution or aspect passed the native exception: %+v", q)
		}
	}
}
