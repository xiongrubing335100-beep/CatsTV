package assistantturns

import (
	"encoding/json"
	"reflect"
	"sort"
	"time"

	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
)

const CanvasWriteJournalOp = "canvas.external.write"
const SpecialistJournalStatus = "write:specialist"

// nil denotes an absent position; explicit JSON null is retained on undo.
type PositionDelta struct {
	NodeID string          `json:"nodeId"`
	Before json.RawMessage `json:"before,omitempty"`
	After  json.RawMessage `json:"after,omitempty"`
}

func ChangedPosition(id string, before, after map[string]any) (PositionDelta, bool) {
	previous, hadPrevious := before["position"]
	next, hasNext := after["position"]
	if hadPrevious == hasNext && reflect.DeepEqual(previous, next) {
		return PositionDelta{}, false
	}
	delta := PositionDelta{NodeID: id}
	if hadPrevious {
		delta.Before, _ = json.Marshal(previous)
	}
	if hasNext {
		delta.After, _ = json.Marshal(next)
	}
	return delta, true
}

type SpecialistWrite struct {
	OpID          string          `json:"opId"`
	Actor         SpecialistActor `json:"actor"`
	RevisionAfter int64           `json:"revisionAfter"`
	Undone        bool            `json:"undone"`
	NodeIDs       []string        `json:"nodeIds"`
}

type specialistJournal struct {
	SpecialistWrite
	Op        string          `json:"op"`
	CanvasID  string          `json:"canvasId"`
	TurnID    string          `json:"turnId"`
	Positions []PositionDelta `json:"positions"`
	recordID  string
}

func specialistJournals(tx *gorm.DB, userID, canvasID, turnID string) ([]specialistJournal, error) {
	return readSpecialistJournals(specialistJournalQuery(tx, userID, canvasID).Where("agent_op_records.turn_id = ?", turnID), canvasID)
}

func specialistJournalQuery(tx *gorm.DB, userID, canvasID string) *gorm.DB {
	return tx.Model(&model.AgentOpRecord{}).Where("agent_op_records.user_id = ? AND payload_hash = ? AND op = ? AND status = ? AND caller_kind = ?",
		userID, canvasID, CanvasWriteJournalOp, SpecialistJournalStatus, "assistant")
}

func readSpecialistJournals(query *gorm.DB, canvasID string) ([]specialistJournal, error) {
	var rows []model.AgentOpRecord
	err := query.Select("agent_op_records.op_id", "agent_op_records.result_json", "agent_op_records.turn_id").Find(&rows).Error
	if err != nil {
		return nil, err
	}
	entries := make([]specialistJournal, 0, len(rows))
	for _, row := range rows {
		var e specialistJournal
		if json.Unmarshal([]byte(row.ResultJSON), &e) != nil ||
			e.CanvasID != canvasID || e.TurnID != row.TurnID ||
			!e.Actor.Valid() || e.Actor.Role != "layout" || (e.Op != "canvas.node.move" && e.Op != "canvas.nodes.align") ||
			len(e.Positions) == 0 || e.OpID == "" || e.RevisionAfter <= 0 {
			return nil, errCorruptStored()
		}
		e.recordID = row.OpID
		for _, p := range e.Positions {
			e.NodeIDs = append(e.NodeIDs, p.NodeID)
		}
		entries = append(entries, e)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].RevisionAfter < entries[j].RevisionAfter })
	return entries, nil
}

func specialistWriteViews(entries []specialistJournal, turnUndone bool) []SpecialistWrite {
	views := make([]SpecialistWrite, 0, len(entries))
	for _, e := range entries {
		view := e.SpecialistWrite
		view.Undone = view.Undone || turnUndone
		views = append(views, view)
	}
	return views
}

type SpecialistUndoResult struct {
	Revision         int64             `json:"revision"`
	RestoredNodeIDs  []string          `json:"restoredNodeIds"`
	SpecialistWrites []SpecialistWrite `json:"specialistWrites"`
}

func (s *Service) UndoSpecialist(userID, canvasID, turnID, taskID string, revision int) (SpecialistUndoResult, error) {
	var out SpecialistUndoResult
	if err := requireActor(userID, canvasID); err != nil {
		return out, err
	}
	if !specialistTaskID.MatchString(taskID) || revision < 1 {
		return out, &Error{Reason: "invalid_params", Message: "专员任务或版本无效"}
	}
	id := NormalizeTurnID(turnID)
	if id == "" {
		return out, errNotFound()
	}
	if !s.storeReady() {
		return out, storeUnavailable()
	}
	err := s.store.DB().Transaction(func(tx *gorm.DB) error {
		rec, err := s.load(tx, id)
		if err != nil {
			if isMissing(err) {
				return errNotFound()
			}
			return err
		}
		if rec.UserID != userID || rec.CanvasID != canvasID {
			return errNotFound()
		}
		if rec.Undone {
			return &Error{Reason: ReasonAlreadyUndone, Message: "这一轮已经撤销"}
		}
		if rec.effectiveState() != StateSettled {
			return &Error{Reason: "turn_not_settled", Message: "请等本轮结束后撤销专员改动"}
		}
		entries, err := specialistJournals(tx, userID, canvasID, id)
		if err != nil {
			return err
		}
		matches := func(e specialistJournal) bool {
			return e.TurnID == id && e.Actor.TaskID == taskID && e.Actor.Revision == revision
		}
		var firstRevision int64
		matched := false
		for _, entry := range entries {
			if matches(entry) {
				matched = true
				if !entry.Undone && firstRevision == 0 {
					firstRevision = entry.RevisionAfter
				}
			}
		}
		if !matched {
			return &Error{Reason: "specialist_write_not_found", Message: "未找到该专员版本的布局改动"}
		}
		if firstRevision == 0 {
			return &Error{Reason: "specialist_already_undone", Message: "该专员版本的布局改动已经撤销"}
		}
		later, err := readSpecialistJournals(specialistJournalQuery(tx, userID, canvasID).
			Joins("JOIN assistant_turns AS owner ON owner.turn_id = agent_op_records.turn_id AND owner.user_id = agent_op_records.user_id").
			Where("owner.undone = ? AND json_extract(agent_op_records.result_json, '$.revisionAfter') > ?", false, firstRevision), canvasID)
		if err != nil {
			return err
		}
		type ownedPosition struct {
			revision int64
			fields   map[string]bool
		}
		laterPositions := make(map[string][]ownedPosition)
		for _, entry := range later {
			if matches(entry) || entry.Undone {
				continue
			}
			for _, p := range entry.Positions {
				change, err := readPositionDelta(p)
				if err != nil {
					return err
				}
				laterPositions[p.NodeID] = append(laterPositions[p.NodeID], ownedPosition{entry.RevisionAfter, change.fields})
			}
		}
		session := s.canvas.BoundTo(tx)
		raw, err := session.UserCanvasProject(userID, canvasID)
		if err != nil {
			return err
		}
		var doc map[string]any
		if err = json.Unmarshal(raw, &doc); err != nil {
			return err
		}
		nodes := map[string]map[string]any{}
		for _, n := range docItems(doc["nodes"]) {
			nodeID, _ := n["id"].(string)
			nodes[nodeID] = n
		}
		var changedRows []string
		for i := len(entries) - 1; i >= 0; i-- {
			entry := &entries[i]
			if !matches(*entry) || entry.Undone {
				continue
			}
			for _, p := range entry.Positions {
				change, err := readPositionDelta(p)
				if err != nil {
					return err
				}
				for _, owned := range laterPositions[p.NodeID] {
					if owned.revision > entry.RevisionAfter && positionFieldsOverlap(change.fields, owned.fields) {
						return &Error{Reason: ReasonCanvasChanged, Message: "后续专员已调整同一节点坐标，当前稿次未撤销"}
					}
				}
				if err := restorePosition(nodes[p.NodeID], p, change); err != nil {
					return err
				}
				out.RestoredNodeIDs = append(out.RestoredNodeIDs, p.NodeID)
			}
			changedRows = append(changedRows, entry.recordID)
			entry.Undone = true
		}
		encoded, err := json.Marshal(doc)
		if err != nil {
			return err
		}
		out.Revision, err = session.UpsertUserCanvasProject(userID, encoded)
		if err != nil {
			return err
		}
		updated := tx.Model(&model.AgentOpRecord{}).Where("user_id = ? AND op_id IN ? AND status = ?", userID, changedRows, SpecialistJournalStatus).Update("result_json", gorm.Expr("json_set(result_json, '$.undone', json('true'), '$.undoneRevision', ?, '$.updatedAt', ?)", out.Revision, s.now().UTC().Format(time.RFC3339)))
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected != int64(len(changedRows)) {
			return errCorruptStored()
		}
		out.RestoredNodeIDs = uniqueSorted(out.RestoredNodeIDs)
		out.SpecialistWrites = specialistWriteViews(entries, false)
		return nil
	})
	if err != nil {
		return SpecialistUndoResult{}, err
	}
	return out, nil
}

type decodedPositionDelta struct {
	before, after any
	// nil means the position object itself was replaced, created or removed.
	fields map[string]bool
}

func readPositionDelta(p PositionDelta) (decodedPositionDelta, error) {
	var change decodedPositionDelta
	if (len(p.Before) > 0 && json.Unmarshal(p.Before, &change.before) != nil) ||
		(len(p.After) > 0 && json.Unmarshal(p.After, &change.after) != nil) {
		return change, errCorruptStored()
	}
	before, beforeOK := change.before.(map[string]any)
	after, afterOK := change.after.(map[string]any)
	if beforeOK && afterOK {
		change.fields = make(map[string]bool)
		for key := range before {
			if !samePositionField(before, after, key) {
				change.fields[key] = true
			}
		}
		for key := range after {
			if _, exists := before[key]; !exists {
				change.fields[key] = true
			}
		}
	}
	return change, nil
}

func samePositionField(a, b map[string]any, key string) bool {
	left, existsLeft := a[key]
	right, existsRight := b[key]
	return existsLeft == existsRight && reflect.DeepEqual(left, right)
}

func positionFieldsOverlap(a, b map[string]bool) bool {
	if a == nil || b == nil {
		return true
	}
	for field := range a {
		if b[field] {
			return true
		}
	}
	return false
}

func restorePosition(node map[string]any, p PositionDelta, change decodedPositionDelta) error {
	conflict := &Error{Reason: ReasonCanvasChanged, Message: "节点已移动或删除，专员改动未撤销"}
	if node == nil {
		return conflict
	}
	current, ok := node["position"]
	if change.fields != nil {
		position, ok := current.(map[string]any)
		if !ok {
			return conflict
		}
		before, after := change.before.(map[string]any), change.after.(map[string]any)
		for field := range change.fields {
			if !samePositionField(position, after, field) {
				return conflict
			}
			if value, present := before[field]; present {
				position[field] = value
			} else {
				delete(position, field)
			}
		}
		return nil
	}
	if ok != (len(p.After) > 0) || !reflect.DeepEqual(current, change.after) {
		return conflict
	}
	if len(p.Before) == 0 {
		delete(node, "position")
		return nil
	}
	node["position"] = change.before
	return nil
}
