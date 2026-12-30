package localcreation

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestCanvasVideoReceipt(t *testing.T) {
	for _, tool := range []string{"interpolate", "upscale"} {
		t.Run(tool, func(t *testing.T) {
			root := t.TempDir()
			ctx := context.Background()
			req := CanvasVideoRequest{CanvasID: "canvas", OperationID: uuid.NewString(), ResourceID: "source", Tool: tool, Target: "60", Action: "start"}
			if tool == "upscale" {
				req.Target = "6K"
				req.Model = "video_upscale_mediakit_fast"
			}
			user := "951753"
			project, source, result := uuid.NewString(), uuid.NewString(), uuid.NewString()
			var uploads, submissions, queries, downloads, saves int
			var node string
			stub := func(_ context.Context, args ...string) (canvasReply, error) {
				var r canvasReply
				reply := func(raw string) (canvasReply, error) {
					if err := json.Unmarshal([]byte(raw), &r); err != nil {
						t.Fatal(err)
					}
					return r, nil
				}
				has := func(value string) {
					if !slices.Contains(args, value) {
						t.Fatalf("missing %s: %v", value, args)
					}
				}
				value := func(prefix string) string {
					for _, arg := range args {
						if strings.HasPrefix(arg, prefix) {
							return strings.TrimPrefix(arg, prefix)
						}
					}
					t.Fatalf("missing %s", prefix)
					return ""
				}
				switch strings.Join(args[:2], " ") {
				case "auth account":
					return reply(`{"ok":true,"data":{"userId":"` + user + `"}}`)
				case "canvas ls":
					return reply(`{"ok":true,"data":{"items":[{"name":"Cat’s TV 视频工具","projectId":"` + project + `"}]}}`)
				case "resource upload":
					has("--project-id=" + project)
					b, err := os.ReadFile(value("--file="))
					if err != nil || string(b) != "source video" {
						t.Fatalf("wrong input %v", err)
					}
					uploads++
					return reply(`{"ok":true,"data":{"resourceId":"` + source + `"}}`)
				case "node create":
					has("--resource-id=" + source)
					node = value("--node-id=")
					return reply(`{"ok":true}`)
				case "node " + tool:
					has("video")
					has("--node-id=" + node)
					has("--submit-id=" + req.OperationID)
					if tool == "upscale" {
						has("--resolution=6K")
						has("--model=" + req.Model)
					} else {
						has("--fps=60")
					}
					submissions++
					if submissions == 1 {
						has("--credit-ceiling=0")
						return reply(`{"ok":false,"error":{"code":40018},"creditConfirmation":{"minimumCreditCeiling":12}}`)
					}
					has("--credit-ceiling=12")
					return canvasReply{}, errors.New("lost acknowledgement")
				case "operation status":
					has(req.OperationID)
					queries++
					if queries == 1 {
						return reply(`{"ok":true,"data":{"state":"success","resources":[{"state":"pending","resourceId":"` + result + `"}]}}`)
					}
					return reply(`{"ok":true,"data":{"state":"success","resources":[{"state":"success","resourceId":"` + result + `"}]}}`)
				case "resource download":
					has(result)
					downloads++
					if err := os.WriteFile(value("--output="), []byte("processed video"), 0600); err != nil {
						t.Fatal(err)
					}
					return reply(`{"ok":true}`)
				}
				t.Fatalf("unexpected: %v", args)
				return r, nil
			}
			open := func(owner, id string) (io.ReadCloser, error) {
				if owner != "owner" || id != "source" {
					t.Fatal("wrong scope")
				}
				return io.NopCloser(strings.NewReader("source video")), nil
			}
			save := func(owner, id, kind, dir, path string) (string, error) {
				data, err := os.ReadFile(path)
				if err != nil || string(data) != "processed video" || kind != "video" || owner != "owner" || filepath.Dir(path) != dir {
					t.Fatalf("invalid file %v", err)
				}
				saves++
				return "output", nil
			}
			// A new service on every call simulates a client/backend restart.
			run := func() (CanvasVideoResult, error) {
				service := NewCanvasVideoService(root, open, save)
				service.command = stub
				return service.Execute(ctx, "owner", req)
			}
			got, err := run()
			if err != nil || got.Phase != "confirmation" || got.Ceiling == nil || *got.Ceiling != 12 {
				t.Fatalf("quote %#v %v", got, err)
			}
			if got, err = run(); err != nil || got.Phase != "confirmation" || submissions != 1 {
				t.Fatal("replayed initial submission")
			}
			req.Action = "confirm"
			wrong := int64(13)
			req.Ceiling = &wrong
			if _, err = run(); err == nil {
				t.Fatal("wrong credit amount accepted")
			}
			req.Ceiling = got.Ceiling
			user = "12"
			if _, err = run(); err == nil {
				t.Fatal("wrong account accepted")
			}
			user = "951753"
			if got, err = run(); err == nil || got.Phase != "submitted" {
				t.Fatalf("lost task %#v", got)
			}
			if got, err = run(); err != nil || got.Phase != "submitted" || downloads != 0 {
				t.Fatal("downloaded nonterminal output")
			}
			req.Action = "query"
			for range 2 {
				if got, err = run(); err != nil || got.ResourceID != "output" || got.Phase != "succeeded" {
					t.Fatalf("lost output: %#v %v", got, err)
				}
			}
			if uploads != 1 || submissions != 2 || queries != 2 || downloads != 1 || saves != 1 {
				t.Fatalf("replay %d %d %d %d %d", uploads, submissions, queries, downloads, saves)
			}
			req.ResourceID = "different"
			if _, err = run(); err == nil {
				t.Fatal("accepted different source")
			}
			entries, _ := os.ReadDir(root)
			if len(entries) != 1 || filepath.Ext(entries[0].Name()) != ".json" {
				t.Fatal("scratch files left behind")
			}
		})
	}
}

func TestCanvasVideoRequest(t *testing.T) {
	for _, row := range []struct {
		tool, target, model string
		ok                  bool
	}{
		{"upscale", "4K", "", true}, {"upscale", "6K", "", false},
		{"upscale", "8K", "video_upscale_mediakit_generative", true}, {"upscale", "4K", "other", false},
		{"interpolate", "30", "", true}, {"interpolate", "60", "", true}, {"interpolate", "90", "", false}, {"interpolate", "30", "other", false},
		{"exec", "60", "", false},
	} {
		r := CanvasVideoRequest{CanvasID: "test", ResourceID: "clip", OperationID: uuid.NewString(), Action: "start", Tool: row.tool, Target: row.target, Model: row.model}
		if r.valid() != row.ok {
			t.Fatalf("unexpected validation: %+v", row)
		}
	}
}
