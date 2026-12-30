package handler

import (
	"errors"
	"io"
	"net/http"
	"path/filepath"

	"github.com/gin-gonic/gin"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/asset"
	"infinite-canvas/backend/internal/localcreation"
)

func registerLocalVideoTools(r gin.IRouter, root string, assets *asset.Service, allow func(*gin.Context, string) bool) {
	service := localcreation.NewCanvasVideoService(filepath.Join(root, "local-creation", "canvas-video"), func(owner, id string) (io.ReadCloser, error) {
		resource, body, err := assets.Open(owner, id)
		if err != nil {
			return nil, err
		}
		if resource.Kind != "video" {
			_ = body.Close()
			return nil, errors.New("需要视频资源")
		}
		return body, nil
	}, saveLocalCreationMedia(assets))
	r.POST("/assistant/local-creation/canvas-video", func(c *gin.Context) {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16384)
		var req localcreation.CanvasVideoRequest
		if err := c.ShouldBindJSON(&req); err != nil || req.CanvasID == "" {
			fail(c, http.StatusBadRequest, app.BadAuthRequest("视频工具参数无效"))
			return
		}
		if !allow(c, req.CanvasID) {
			return
		}
		c.Header("Cache-Control", "no-store")
		result, err := service.Execute(c.Request.Context(), c.GetString("agentUserId"), req)
		if err != nil {
			result.Message = err.Error()
			if result.Phase == "" {
				result.Phase = "unavailable"
			}
		}
		ok(c, result)
	})
}
