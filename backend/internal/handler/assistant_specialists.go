package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"infinite-canvas/backend/internal/assistantturns"
)

func registerSpecialistUndo(r gin.IRouter, svc agentProxyService, guard func(*gin.Context, bool) bool, owned func(*gin.Context, string) (json.RawMessage, bool)) {
	r.POST("/assistant/turns/:turnId/specialists/:taskId/undo", func(c *gin.Context) {
		if !guard(c, true) {
			return
		}
		if strings.TrimSpace(c.GetHeader("X-Beeftv-Client")) != "" || isAssistantHostRequest(c, svc) {
			c.JSON(http.StatusForbidden, gin.H{"code": 403, "reason": "owner_required", "msg": "撤销专员改动需要工作区界面身份"})
			return
		}
		_, body, okBody := readAssistantBody(c, struct {
			CanvasID string `json:"canvasId"`
			Revision int    `json:"revision"`
		}{})
		if !okBody {
			return
		}
		if _, ok := owned(c, body.CanvasID); !ok {
			return
		}
		result, err := svc.AssistantTurns().UndoSpecialist(c.GetString("agentUserId"), body.CanvasID, c.Param("turnId"), c.Param("taskId"), body.Revision)
		if err != nil {
			var e *assistantturns.Error
			if errors.As(err, &e) {
				status := http.StatusConflict
				switch e.Reason {
				case assistantturns.ReasonNotFound, "specialist_write_not_found":
					status = http.StatusNotFound
				case "invalid_params":
					status = http.StatusBadRequest
				}
				c.JSON(status, gin.H{"code": status, "reason": e.Reason, "msg": e.Message})
				return
			}
			failService(c, err)
			return
		}
		ok(c, result)
	})
}
