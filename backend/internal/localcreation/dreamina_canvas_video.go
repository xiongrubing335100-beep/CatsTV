package localcreation

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

// The official canvas CLI has a different protocol from the dreamina text/image CLI.
// No frontend-supplied paths, command lines, credentials or remote URLs are accepted.
type CanvasVideoRequest struct {
	CanvasID    string `json:"canvasId"`
	ResourceID  string `json:"resourceId"`
	OperationID string `json:"operationId"`
	Tool        string `json:"tool"`
	Target      string `json:"target"`
	Model       string `json:"model,omitempty"`
	Action      string `json:"action"`
	Ceiling     *int64 `json:"ceiling,omitempty"`
}

type CanvasVideoResult struct {
	Phase      string `json:"phase"`
	ResourceID string `json:"resourceId,omitempty"`
	Ceiling    *int64 `json:"ceiling,omitempty"`
	Message    string `json:"message,omitempty"`
}

type videoReceipt struct {
	CanvasVideoResult
	Account                     string
	Project, Node, ImportID     string
	Tool, Target, Source, Model string
}

type canvasCommand func(context.Context, ...string) (canvasReply, error)
type canvasReply struct {
	OK    bool `json:"ok"`
	Error struct {
		Code  any
		Class string
	} `json:"error"`
	CreditConfirmation *struct {
		Minimum *int64 `json:"minimumCreditCeiling"`
	} `json:"creditConfirmation"`
	Data struct {
		UserID                        json.Number
		Items                         []struct{ Name, ProjectID string }
		HasMore                       bool
		NextCursor, ResourceID, State string
		Resources                     []struct{ State, ResourceID string }
		Nodes                         []struct {
			Result string
			Node   struct{ NodeID, Type, Status string }
		}
		AwaitingConfirmation *struct {
			Minimum *int64 `json:"minimumCreditCeiling"`
		}
	}
}

type CanvasVideoService struct {
	root     string
	open     func(string, string) (io.ReadCloser, error)
	save     SaveMedia
	command  canvasCommand
	locks    [32]sync.Mutex
	projects sync.Mutex
}

func NewCanvasVideoService(root string, open func(string, string) (io.ReadCloser, error), save SaveMedia) *CanvasVideoService {
	return &CanvasVideoService{root: root, open: open, save: save, command: runCanvasVideoCLI}
}

func canvasVideoExecutable() string {
	if path, err := exec.LookPath("dreamina-canvas"); err == nil && filepath.IsAbs(path) {
		return path
	}
	if home, err := os.UserHomeDir(); err == nil {
		for _, base := range []string{"bin", ".local/bin"} {
			for _, name := range []string{"dreamina-canvas", "dreamina-canvas.exe"} {
				path := filepath.Join(home, base, name)
				if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
					return path
				}
			}
		}
	}
	return ""
}

func runCanvasVideoCLI(ctx context.Context, args ...string) (canvasReply, error) {
	var reply canvasReply
	path := canvasVideoExecutable()
	if path == "" {
		return reply, errors.New("未检测到即梦画布 CLI（dreamina-canvas）。请安装并登录画布 CLI 后重试。")
	}
	ctx, cancel := context.WithTimeout(ctx, 180*time.Second)
	defer cancel()
	command := exec.CommandContext(ctx, path, append([]string{"--format=json", "--non-interactive", "--profile=default", "--region=cn"}, args...)...)
	var stderr strings.Builder
	command.Stderr = &stderr
	stdout, err := command.Output()
	// The CLI also writes structured quote/auth responses on stderr and exits non-zero.
	for _, raw := range [][]byte{stdout, []byte(stderr.String())} {
		var envelope struct {
			OK *bool `json:"ok"`
		}
		if json.Unmarshal(raw, &envelope) == nil && envelope.OK != nil && json.Unmarshal(raw, &reply) == nil {
			return reply, nil
		}
	}
	if err != nil {
		return reply, errors.New("即梦画布 CLI 未返回有效状态，请检查安装、登录和网络")
	}
	return reply, errors.New("无法读取即梦画布 CLI 的结果，请检查 CLI 版本")
}

func (s *CanvasVideoService) project(ctx context.Context) (string, error) {
	s.projects.Lock()
	defer s.projects.Unlock()
	const title = "Cat’s TV 视频工具"
	var cursor string
	for {
		args := []string{"canvas", "ls", "--limit=100"}
		if cursor != "" {
			args = append(args, "--cursor="+cursor)
		}
		result, err := s.command(ctx, args...)
		if err != nil || !result.OK {
			return "", errors.New("无法读取即梦画布，请检查画布授权")
		}
		for _, item := range result.Data.Items {
			if item.Name == title && uuid.Validate(item.ProjectID) == nil {
				return item.ProjectID, nil
			}
		}
		if !result.Data.HasMore {
			break
		}
		if result.Data.NextCursor == cursor || result.Data.NextCursor == "" {
			return "", errors.New("无法继续读取即梦画布列表")
		}
		cursor = result.Data.NextCursor
	}
	id := uuid.NewString()
	reply, err := s.command(ctx, "canvas", "create", title, "--project-id="+id)
	if err != nil || !reply.OK {
		return "", errors.New("创建即梦视频工具画布失败")
	}
	return id, nil
}

func (s *CanvasVideoService) importSource(ctx context.Context, owner string, job *videoReceipt) error {
	body, err := s.open(owner, job.Source)
	if err != nil {
		return errors.New("找不到当前用户的源视频，请先保存视频")
	}
	defer body.Close()
	scratch, err := os.MkdirTemp(s.root, "input-")
	if err != nil {
		return errors.New("无法准备临时目录")
	}
	defer os.RemoveAll(scratch)
	name := filepath.Join(scratch, "video.mp4")
	f, err := os.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return errors.New("无法读取本地源视频")
	}
	size, copyErr := io.Copy(f, body)
	if closeErr := f.Close(); copyErr != nil || closeErr != nil || size == 0 {
		return errors.New("本地视频读取失败")
	}
	project := "--project-id=" + job.Project
	reply, err := s.command(ctx, "resource", "upload", project, "--type=video", "--file="+name)
	if err != nil || !reply.OK || uuid.Validate(reply.Data.ResourceID) != nil {
		return errors.New("视频导入即梦失败，请检查文件格式和大小")
	}
	reply, err = s.command(ctx, "node", "create", "video", project, "--node-id="+job.Node, "--update-id="+job.ImportID,
		"--title=视频", "--import-kind=local_upload", "--resource-id="+reply.Data.ResourceID)
	if err != nil || !reply.OK {
		return errors.New("即梦导入未确认，尚未提交处理任务")
	}
	return nil
}

func saveCanvasVideoReceipt(path string, job *videoReceipt) error {
	data, err := json.Marshal(job)
	if err == nil {
		err = os.WriteFile(path+".new", data, 0600)
	}
	if err == nil {
		err = os.Rename(path+".new", path)
	}
	if err != nil {
		return errors.New("任务记录保存失败，请检查磁盘空间")
	}
	return nil
}

func (r CanvasVideoRequest) valid() bool {
	if r.ResourceID == "" || r.CanvasID == "" || len(r.OperationID) != 36 || uuid.Validate(r.OperationID) != nil {
		return false
	}
	if r.Action != "start" && r.Action != "confirm" && r.Action != "query" {
		return false
	}
	if r.Tool == "interpolate" {
		return r.Model == "" && (r.Target == "30" || r.Target == "60")
	}
	if r.Tool != "upscale" {
		return false
	}
	switch r.Model {
	case "":
		return r.Target == "2K" || r.Target == "4K"
	case "video_upscale_mediakit_fast", "video_upscale_mediakit_standard", "video_upscale_mediakit_professional", "video_upscale_mediakit_generative":
		return r.Target == "1080P" || r.Target == "2K" || r.Target == "4K" || r.Target == "6K" || r.Target == "8K"
	}
	return false
}

func (s *CanvasVideoService) Execute(ctx context.Context, owner string, r CanvasVideoRequest) (CanvasVideoResult, error) {
	var job videoReceipt
	if owner == "" || !r.valid() {
		return job.CanvasVideoResult, errors.New("无效的视频工具请求")
	}
	digest := sha256.Sum256([]byte(owner + "\x00" + r.CanvasID + "\x00" + r.OperationID))
	lock := &s.locks[int(digest[0])%len(s.locks)]
	lock.Lock()
	defer lock.Unlock()
	path := filepath.Join(s.root, fmt.Sprintf("%x.json", digest))
	data, err := os.ReadFile(path)
	fresh := os.IsNotExist(err)
	if fresh && r.Action != "start" {
		return job.CanvasVideoResult, errors.New("未找到已保存的即梦任务，未重新提交")
	}
	if !fresh {
		if err != nil || json.Unmarshal(data, &job) != nil || job.Source != r.ResourceID || job.Tool != r.Tool || job.Target != r.Target || job.Model != r.Model {
			return CanvasVideoResult{}, errors.New("任务和当前视频不匹配，未重新提交")
		}
		if job.Phase == "succeeded" || job.Phase == "failed" {
			return job.CanvasVideoResult, nil
		}
	}
	account, err := s.command(ctx, "auth", "account")
	if err != nil {
		return job.CanvasVideoResult, err
	}
	user := account.Data.UserID.String()
	if !account.OK || user == "" || user == "0" {
		return job.CanvasVideoResult, errors.New("请先登录即梦画布 CLI，再使用视频工具")
	}
	if fresh {
		if err := os.MkdirAll(s.root, 0700); err != nil {
			return job.CanvasVideoResult, errors.New("无法创建视频任务目录")
		}
		project, err := s.project(ctx)
		if err != nil {
			return job.CanvasVideoResult, err
		}
		job = videoReceipt{Account: user, Project: project, Node: "node_" + uuid.NewString()[:8] + uuid.NewString()[:2], ImportID: uuid.NewString(), Source: r.ResourceID, Tool: r.Tool, Target: r.Target, Model: r.Model}
		if err = s.importSource(ctx, owner, &job); err != nil {
			return job.CanvasVideoResult, err
		}
	} else if user != job.Account {
		return job.CanvasVideoResult, errors.New("当前即梦账号和任务账号不同，请切回原账号再查询")
	}

	if !fresh && job.Phase == "confirmation" && r.Action != "confirm" {
		return job.CanvasVideoResult, nil
	}
	if fresh || job.Phase == "confirmation" {
		var ceiling int64
		if !fresh {
			if r.Ceiling == nil || job.Ceiling == nil || *r.Ceiling != *job.Ceiling || *r.Ceiling < 0 {
				return job.CanvasVideoResult, errors.New("积分报价已变化，请重新确认")
			}
			ceiling = *r.Ceiling
		}
		// Persist the identity BEFORE dispatch. Any transport ambiguity is recovered
		// only through operation status, never by replaying a paid operation.
		job.CanvasVideoResult = CanvasVideoResult{Phase: "submitted"}
		if err := saveCanvasVideoReceipt(path, &job); err != nil {
			return CanvasVideoResult{}, err
		}
		target := "--fps=" + job.Target
		if job.Tool == "upscale" {
			target = "--resolution=" + job.Target
		}
		args := []string{"node", job.Tool, "video", "--project-id=" + job.Project, "--node-id=" + job.Node, "--submit-id=" + r.OperationID, target}
		if job.Model != "" {
			args = append(args, "--model="+job.Model)
		}
		reply, err := s.command(ctx, append(args, "--credit-ceiling="+strconv.FormatInt(ceiling, 10))...)
		if err != nil {
			return job.CanvasVideoResult, err
		}
		code := fmt.Sprint(reply.Error.Code)
		if code == "40018" || strings.HasSuffix(code, "confirmation_required") || reply.Error.Class == "confirmation_required" {
			quote := reply.CreditConfirmation
			if quote == nil || quote.Minimum == nil || *quote.Minimum < 0 {
				return job.CanvasVideoResult, errors.New("即梦未提供有效的积分上限")
			}
			job.Phase, job.Ceiling = "confirmation", quote.Minimum
		} else if !reply.OK {
			switch reply.Error.Class {
			case "invalid_input", "invalid_argument", "validation", "permission_denied", "auth_required", "region_unsupported":
				job.Phase, job.Message = "failed", "即梦拒绝了本次请求，请检查视频规格和账号权限"
			default:
				job.Message = "提交结果待确认，请查询原任务"
			}
		}
	} else {
		if err := s.query(ctx, owner, r.OperationID, fmt.Sprintf("%x", digest), &job); err != nil {
			return job.CanvasVideoResult, err
		}
	}
	return job.CanvasVideoResult, saveCanvasVideoReceipt(path, &job)
}

func videoFailed(state string) bool {
	switch state {
	case "failed", "canceled", "cancelled", "rejected":
		return true
	}
	return false
}

func (s *CanvasVideoService) query(ctx context.Context, owner, id, resultID string, job *videoReceipt) error {
	project := "--project-id=" + job.Project
	reply, err := s.command(ctx, "operation", "status", id, project)
	if err != nil || !reply.OK {
		return errors.New("暂时无法查询即梦进度，已保留原任务")
	}
	result := reply.Data
	job.Message = ""
	if q := result.AwaitingConfirmation; q != nil && q.Minimum != nil && *q.Minimum >= 0 {
		job.Phase, job.Ceiling = "confirmation", q.Minimum
		return nil
	}
	failed := videoFailed(result.State)
	ready := len(result.Resources) > 0 && (result.State == "success" || result.State == "succeeded")
	for _, res := range result.Resources {
		failed = failed || videoFailed(res.State)
		ready = ready && (res.State == "success" || res.State == "succeeded")
	}
	if failed {
		job.Phase, job.Message = "failed", "即梦任务失败或已取消"
		return nil
	}
	if !ready {
		return nil
	}
	resource := result.Resources[0].ResourceID
	if uuid.Validate(resource) != nil {
		return errors.New("即梦未返回有效视频编号，请重新查询")
	}
	scratch, err := os.MkdirTemp(s.root, "output-")
	if err != nil {
		return errors.New("无法创建视频下载目录")
	}
	defer os.RemoveAll(scratch)
	name := filepath.Join(scratch, "result.mp4")
	reply, err = s.command(ctx, "resource", "download", resource, project, "--output="+name)
	if err != nil || !reply.OK {
		return errors.New("即梦结果已生成，下载失败，请重新查询")
	}
	saved, err := s.save(owner, "canvas-video:"+resultID, "video", scratch, name)
	if err != nil || saved == "" {
		return errors.New("即梦结果已生成，保存失败，请重新查询")
	}
	job.Phase, job.ResourceID = "succeeded", saved
	return nil
}
