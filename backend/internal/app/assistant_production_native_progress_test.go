package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	localasset "infinite-canvas/backend/internal/asset"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/mediatools"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
)

const nativeProgressObjectKey = "tests/production/native.mp4"

func nativeVideoProgressFixture(t *testing.T, height int, rule operations.MediaAcceptance) (*Service, string, string) {
	t.Helper()
	ffmpeg, err := mediatools.ResolveFFmpeg()
	if err != nil {
		t.Skipf("ffmpeg required for native frame fixture: %v", err)
	}
	svc, canvasID, revision := newAssistantTurnService(t)
	if err := svc.SaveLocalModelConfig([]byte(`{"videoModel":"beeftv::seedance-2.0","channels":[{"id":"beeftv","enabled":true,"baseUrl":"https://example.invalid/v1","apiKey":"test-only","models":["seedance-2.0"],"modelProfiles":[{"model":"seedance-2.0","capability":"video","protocol":"volcengine-media"}]}]}`)); err != nil {
		t.Fatal(err)
	}
	raw := []byte(`{"id":"canvas-1","title":"原生编码画幅","nodes":[
		{"id":"video","type":"video","metadata":{"prompt":"点亮灯","size":"16:9","seconds":5,"vquality":"480p"}},
		{"id":"next","type":"video","metadata":{"prompt":"继续摇镜","size":"16:9","seconds":5,"vquality":"480p"}}
	],"connections":[{"id":"reference","fromNodeId":"video","toNodeId":"next"}]}`)
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	doc["revision"] = revision
	raw, err = json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.UpsertUserCanvasProject(progressProductionUser, raw); err != nil {
		t.Fatal(err)
	}
	continuationID := confirmProgressFixture(t, svc, canvasID, doc, []string{"video", "next"}, "video")
	order, err := operations.LookupGenerationOrderInTx(svc.Database(), progressProductionUser, progressProductionProposal)
	if err != nil || order.Targets[0].ModelKey != "beeftv::seedance-2.0" {
		t.Fatalf("native profile fixture: %v %v", order, err)
	}
	specializeProgressProduction(t, svc, map[string]operations.MediaAcceptance{"video": rule})
	path := filepath.Join(t.TempDir(), "native.mp4")
	output, err := exec.CommandContext(t.Context(), ffmpeg, "-v", "error", "-f", "lavfi", "-i", fmt.Sprintf("color=black:s=864x%d:r=1", height), "-t", "1", "-c:v", "mpeg4", path).CombinedOutput()
	if err != nil {
		t.Fatalf("create native encoded video: %v %s", err, output)
	}
	completeProgressMaterial(t, svc, canvasID, "video")
	file, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if err := localasset.NewFileStore(svc.DataDir()).Write(nativeProgressObjectKey, file); err != nil {
		t.Fatal(err)
	}
	if err := svc.Database().Model(&model.Resource{}).Where("id = ?", "material-video").Updates(map[string]any{
		"object_key": nativeProgressObjectKey, "provider": "local", "kind": "video", "mime_type": "video/mp4",
	}).Error; err != nil {
		t.Fatal(err)
	}
	return svc, canvasID, continuationID
}

func TestSpecialistProductionProgressAgreesWithNativeVideoStatus(t *testing.T) {
	if _, err := mediatools.ResolveFFprobe(); err != nil {
		t.Skipf("ffprobe required to observe native video: %v", err)
	}
	svc, canvasID, receiptID := nativeVideoProgressFixture(t, 496, operations.MediaAcceptance{AspectRatio: "16:9"})
	assertProductionAdvancesFromFileFacts(t, svc, canvasID, receiptID, 496)
}

func TestSpecialistProductionProgressPrefersObservedVideoOverCatalogSize(t *testing.T) {
	if _, err := mediatools.ResolveFFprobe(); err != nil {
		t.Skipf("ffprobe required to observe video: %v", err)
	}
	svc, canvasID, receiptID := nativeVideoProgressFixture(t, 486, operations.MediaAcceptance{AspectRatio: "16:9"})
	if err := svc.Database().Model(&model.Resource{}).Where("id = ?", "material-video").Updates(map[string]any{
		"width": 864, "height": 496, "duration_ms": 1000,
	}).Error; err != nil {
		t.Fatal(err)
	}
	assertProductionAdvancesFromFileFacts(t, svc, canvasID, receiptID, 486)
}

func assertProductionAdvancesFromFileFacts(t *testing.T, svc *Service, canvasID, receiptID string, height int) {
	t.Helper()
	status, err := svc.AssistantProductionStatus(t.Context(), progressProductionUser, canvasID, progressProductionSource, "")
	if err != nil || len(status.Proposals) != 1 || len(status.Proposals[0].Targets) != 2 {
		t.Fatalf("read production status: %+v %v", status, err)
	}
	target := status.Proposals[0].Targets[0]
	if target.Quality == nil || target.Quality.Verification != "verified" || target.Media == nil || target.Media.Width != 864 || target.Media.Height != height {
		t.Fatalf("status did not verify the actual 864x%d frame: %+v (%+v, %+v)", height, target, target.Quality, target.Media)
	}
	_, err = svc.ClaimAssistantContinuation(progressProductionUser, receiptID)
	var waiting *assistantturns.Error
	if !errors.As(err, &waiting) || waiting.Reason != "continuation_waiting" {
		t.Fatalf("status verified 864x%d, but claim did not admit the dependent and wait: state=%s error=%v", height, backgroundReceiptState(t, svc, receiptID), err)
	}
	task := progressTask(t, svc, "next")
	if task.Status != model.TaskStatusQueued {
		t.Fatalf("dependent task state: %s", task.Status)
	}
}

func TestSpecialistProductionProgressProbeReleasesSQLiteAndDiscardsStaleFacts(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("ffprobe fixture uses a POSIX shell wrapper")
	}
	ffprobe, err := mediatools.ResolveFFprobe()
	if err != nil {
		t.Skipf("ffprobe required to observe native video: %v", err)
	}
	audio := false
	svc, _, receiptID := nativeVideoProgressFixture(t, 496, operations.MediaAcceptance{AspectRatio: "16:9", HasAudio: &audio})
	pool, err := svc.Database().DB()
	if err != nil {
		t.Fatal(err)
	}
	pool.SetMaxOpenConns(1)
	dir := t.TempDir()
	started, release := filepath.Join(dir, "started"), filepath.Join(dir, "release")
	t.Setenv("BEEFTV_TEST_START", started)
	t.Setenv("BEEFTV_TEST_RELEASE", release)
	t.Setenv("BEEFTV_TEST_FFPROBE", ffprobe)
	wrapper := filepath.Join(dir, "ffprobe")
	if err := os.WriteFile(wrapper, []byte(`#!/bin/sh
: > "$BEEFTV_TEST_START"
while [ ! -f "$BEEFTV_TEST_RELEASE" ]; do sleep 0.02; done
exec "$BEEFTV_TEST_FFPROBE" "$@"
`), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv(mediatools.FFprobePathEnv, wrapper)
	done := make(chan error, 1)
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		_, err := svc.ClaimAssistantContinuation(progressProductionUser, receiptID)
		done <- err
	}()
	t.Cleanup(func() {
		if err := os.WriteFile(release, nil, 0o600); err != nil {
			t.Error(err)
		}
		<-finished
	})
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(started); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("ffprobe did not reach the write test barrier")
		}
		time.Sleep(10 * time.Millisecond)
	}
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	resource := svc.Database().Model(&model.Resource{}).Where("id = ?", "material-video")
	if err := resource.WithContext(ctx).Update("object_key", "tests/production/replaced.mp4").Error; err != nil {
		t.Fatalf("SQLite write blocked while ffprobe was running: %v", err)
	}
	if err := os.WriteFile(release, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	var waiting *assistantturns.Error
	if err := <-done; !errors.As(err, &waiting) || waiting.Reason != "continuation_waiting" {
		t.Fatalf("claim accepted stale file evidence: %v", err)
	}
	var count int64
	if err := svc.Database().Model(&model.Task{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("stale file admitted the dependent: tasks=%d err=%v", count, err)
	}
	if err := resource.Update("object_key", nativeProgressObjectKey).Error; err != nil {
		t.Fatal(err)
	}
	expectProgressWaiting(t, svc, receiptID, 2)
}
