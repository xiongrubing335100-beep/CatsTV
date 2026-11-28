package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/operations"
)

func registerAssistantGoalRenderQuality(r gin.IRouter, svc assistantRuntimeRouteService) {
	r.POST("/assistant/runtime/turns/:turnId/goal-render-quality", func(c *gin.Context) {
		if !isLoopbackRequest(c.Request) || !isAssistantHostRequest(c, svc) {
			fail(c, http.StatusForbidden, app.Forbidden("仅内置助手宿主可以核对本轮渲染结果"))
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		_, input, okInput := readAssistantBody(c, operations.GoalRenderQualityInput{})
		if !okInput {
			return
		}
		turnID := c.Param("turnId")
		runtime, err := svc.AssistantTurns().RuntimeState(user.ID, turnID)
		if err != nil || !runtime.Open || runtime.CanvasID != input.CanvasID {
			fail(c, http.StatusForbidden, app.Forbidden("此轮无法读取该成片"))
			return
		}
		result, err := svc.AssistantGoalRenderQuality(c.Request.Context(), user.ID, turnID, input)
		if err != nil {
			failAssistantProposal(c, err)
			return
		}
		ok(c, result)
	})
}
