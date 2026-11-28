package operations

import (
	"reflect"

	"infinite-canvas/backend/internal/assistantturns"
)

type canvasNodeDiff struct {
	created, updated, deleted []string
	modified                  []CanvasNodeRef
	positions                 []assistantturns.PositionDelta
}

func (d canvasNodeDiff) changedIDs() []string {
	ids := make([]string, 0, len(d.created)+len(d.updated)+len(d.deleted))
	seen := map[string]bool{}
	for _, list := range [][]string{d.created, d.updated, d.deleted} {
		for _, id := range list {
			if !seen[id] {
				ids = append(ids, id)
				seen[id] = true
			}
		}
	}
	return ids
}

func diffCanvasNodes(beforeDoc, afterDoc map[string]any, trackPositions bool) canvasNodeDiff {
	var d canvasNodeDiff
	beforeByID := map[string]map[string]any{}
	beforeOrder := []string{}
	for _, raw := range canvasNodes(beforeDoc) {
		node, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		id, _ := node["id"].(string)
		if id == "" {
			continue
		}
		beforeByID[id] = node
		beforeOrder = append(beforeOrder, id)
	}
	afterByID := map[string]map[string]any{}
	for _, raw := range canvasNodes(afterDoc) {
		node, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		id, _ := node["id"].(string)
		if id == "" {
			continue
		}
		afterByID[id] = node
		prev, existed := beforeByID[id]
		if !existed {
			d.created = append(d.created, id)
			d.modified = append(d.modified, nodeRefFromMap(node, "created"))
		} else if !reflect.DeepEqual(prev, node) {
			d.updated = append(d.updated, id)
			if trackPositions {
				if delta, changed := assistantturns.ChangedPosition(id, prev, node); changed {
					d.positions = append(d.positions, delta)
				}
			}
			d.modified = append(d.modified, nodeRefFromMap(node, "updated"))
		}
	}
	for _, id := range beforeOrder {
		if _, exists := afterByID[id]; !exists {
			d.deleted = append(d.deleted, id)
			d.modified = append(d.modified, nodeRefFromMap(beforeByID[id], "deleted"))
		}
	}
	return d
}
