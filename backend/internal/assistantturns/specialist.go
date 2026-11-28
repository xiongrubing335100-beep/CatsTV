package assistantturns

import "regexp"

type SpecialistActor struct {
	TaskID             string         `json:"taskId"`
	Role               string         `json:"role"`
	Revision           int            `json:"revision"`
	DependencyVersions map[string]int `json:"dependencyVersions"`
}

var specialistTaskID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`)

func (a SpecialistActor) Valid() bool {
	if !specialistTaskID.MatchString(a.TaskID) || a.Revision < 1 || a.DependencyVersions == nil {
		return false
	}
	for id, v := range a.DependencyVersions {
		if !specialistTaskID.MatchString(id) || id == a.TaskID || v < 1 {
			return false
		}
	}
	switch a.Role {
	case "director", "writer", "reviewer", "sound", "visual", "editor", "layout", "generalist":
		return true
	}
	return false
}

func (a SpecialistActor) CanCall(op string) bool {
	switch op {
	case "canvas.get":
		return true
	case "canvas.generation.propose":
		return a.Role == "visual" || a.Role == "editor" || a.Role == "sound"
	case "canvas.node.move", "canvas.nodes.align":
		return a.Role == "layout"
	}
	return false
}
