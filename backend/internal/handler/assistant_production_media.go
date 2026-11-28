package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/operations"
)

type assistantProductionMediaService interface {
	AssistantProductionStatus(ctx context.Context, userID, canvasID, sourceID, currentTurnID string) (operations.ProductionStatus, error)
	RetryAssistantProduction(userID, sourceID, proposalID string, input operations.ProductionRetryInput) (operations.ProductionRetryReceipt, error)
}

func registerAssistantProductionMediaRoutes(
	r gin.IRouter,
	svc agentProxyService,
	guard func(*gin.Context, bool) bool,
	requireOwnedCanvas func(*gin.Context, string) (json.RawMessage, bool),
) {
	r.GET("/assistant/turns/:turnId/production-status", func(c *gin.Context) {
		if !guard(c, false) {
			return
		}
		canvasID := strings.TrimSpace(c.Query("canvasId"))
		if _, allowed := requireOwnedCanvas(c, canvasID); !allowed {
			return
		}
		result, err := svc.AssistantProductionStatus(c.Request.Context(), c.GetString("agentUserId"), canvasID, c.Param("turnId"), "")
		if err != nil {
			failAssistantProposal(c, err)
			return
		}
		ok(c, result)
	})

	r.POST("/assistant/turns/:turnId/proposals/:proposalId/retry", func(c *gin.Context) {
		if strings.TrimSpace(c.GetHeader("X-Beeftv-Client")) != "" || isAssistantHostRequest(c, svc) {
			c.JSON(http.StatusForbidden, gin.H{"code": http.StatusForbidden, "reason": "agent_token_cannot_approve", "msg": "重试生成需要工作区所有者确认"})
			return
		}
		if !guard(c, true) {
			return
		}
		_, input, read := readAssistantBody(c, operations.ProductionRetryInput{})
		if !read {
			return
		}
		proposalID := c.Param("proposalId")
		if !assistantProposalIDPattern.MatchString(proposalID) {
			fail(c, http.StatusBadRequest, app.BadAuthRequest("生成建议标识无效"))
			return
		}
		if _, allowed := requireOwnedCanvas(c, input.CanvasID); !allowed {
			return
		}
		result, err := svc.RetryAssistantProduction(c.GetString("agentUserId"), c.Param("turnId"), proposalID, input)
		if err != nil {
			failAssistantProposal(c, err)
			return
		}
		ok(c, result)
	})

	r.GET("/assistant/runtime/turns/:turnId/production-status", func(c *gin.Context) {
		if !isLoopbackRequest(c.Request) || !isAssistantHostRequest(c, svc) {
			fail(c, http.StatusForbidden, app.Forbidden("仅内置助手宿主可以读取本轮制作状态"))
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		canvasID := strings.TrimSpace(c.Query("canvasId"))
		currentTurnID := c.Param("turnId")
		runtime, err := svc.AssistantTurns().RuntimeState(user.ID, currentTurnID)
		if err != nil || !runtime.Open || runtime.CanvasID != canvasID {
			fail(c, http.StatusForbidden, app.Forbidden("此轮无法读取该制作记录"))
			return
		}
		sourceTurnID := strings.TrimSpace(c.Query("sourceTurnId"))
		if sourceTurnID == "" {
			sourceTurnID = currentTurnID
		}
		result, err := svc.AssistantProductionStatus(c.Request.Context(), user.ID, canvasID, sourceTurnID, currentTurnID)
		if err != nil {
			failAssistantProposal(c, err)
			return
		}
		ok(c, result)
	})
}
