package operations

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"infinite-canvas/backend/internal/taskbinding"
)

func CanvasNodesByID(doc map[string]any) map[string]map[string]any {
	nodes := map[string]map[string]any{}
	for _, item := range canvasNodes(doc) {
		node, _ := item.(map[string]any)
		if id, _ := node["id"].(string); id != "" {
			nodes[id] = node
		}
	}
	return nodes
}

// ProductionReferenceInputs materializes the exact ordered media arguments used by task admission.
func ProductionReferenceInputs(domain Domain, userID string, target GenerationTarget, nodes map[string]map[string]any) (map[string][]any, error) {
	inputs := map[string][]any{}
	for _, id := range target.ReferenceNodeIDs {
		node := nodes[id]
		meta := dependencyMetadata(node)
		if meta["status"] == "loading" || meta["taskStatus"] == "queued" || meta["taskStatus"] == "running" || meta["generationSubmissionState"] == "submitting" {
			return nil, PreconditionFailed("generation_dependencies_not_ready", "参考素材仍在生成，请等待原任务保存", nil)
		}
		key, _ := meta["storageKey"].(string)
		resourceID, saved := strings.CutPrefix(key, "resource:")
		if !saved || resourceID == "" || strings.TrimSpace(resourceID) != resourceID {
			return nil, PreconditionFailed("generation_dependencies_not_ready", "参考素材尚未保存", nil)
		}
		resource, err := domain.OwnedReadyResource(userID, resourceID)
		if err != nil {
			var material *taskbinding.Error
			if errors.As(err, &material) {
				return nil, PreconditionFailed("generation_dependencies_not_ready", "参考素材尚未就绪或不属于当前工作区", nil)
			}
			return nil, err
		}
		var field string
		switch node["type"] {
		case "image":
			field = "referenceImages"
		case "video":
			field = "referenceVideos"
		case "audio":
			field = "referenceAudios"
		default:
			return nil, InvalidArg("unsupported_reference", "本次制作只支持已保存的图片、视频和声音参考")
		}
		inputs[field] = append(inputs[field], map[string]any{"id": id, "storageKey": key, "mimeType": resource.MimeType, "width": resource.Width, "height": resource.Height, "durationMs": resource.DurationMs})
	}
	return inputs, nil
}

// Later production stages may legitimately wait for outputs that do not exist at quote time.
func (order GenerationOrder) firstBatchReferenceHash(domain Domain, userID string, nodes map[string]map[string]any) (string, error) {
	batch := map[string]map[string][]any{}
	for _, target := range order.Targets {
		if len(target.ReferenceNodeIDs) == 0 || !slices.Contains(order.NodeIDs, target.NodeID) {
			continue
		}
		inputs, err := ProductionReferenceInputs(domain, userID, target, nodes)
		if err != nil {
			return "", err
		}
		batch[target.NodeID] = inputs
	}
	if len(batch) == 0 {
		return "", nil
	}
	raw, err := json.Marshal(batch)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%x", sha256.Sum256(raw)), nil
}
