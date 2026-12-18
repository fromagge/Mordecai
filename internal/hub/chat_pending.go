package hub

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"path/filepath"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// A chat can exist before it can start. A voice note is transcribed in the GPU queue first, and a
// Personal chat waits for the queued local router. The row is created at once with status
// "transcribing" or "routing"; a background job finishes the start, and the agent process is not
// launched until the words and the routing are in. chat_pending keeps what the job needs, so a
// hub restart or a Retry can pick the chat up again.

const (
	routeJeff = "jeff"
	routeQwen = "qwen"

	statusTranscribing = "transcribing"
	statusRouting      = "routing"
	statusFailed       = "failed"

	pendingTranscribe = "transcribe"
	pendingRoute      = "route"
	pendingStart      = "start"

	// personalRouteWait is how long a Personal chat waits for the router (queue and run).
	personalRouteWait = 2 * time.Minute

	errNoSpeech = "No speech was heard"
)

var errNotStarted = errors.New("This chat has not started yet")

// personalRouteInput is what the queued router sees about a new chat.
type personalRouteInput struct {
	Project          Project
	Cwd              string
	Prompt           string
	FolderWorkstream string // the workstream the folder rule found, "" if none
	WantRole         bool   // the UI left the role open
	WantWorkstream   bool
	Roles            []Role
	Workstreams      []Workstream
}

// personalRoute is the router's answer; empty fields mean no pick.
type personalRoute struct {
	RoleID       string
	WorkstreamID string
	SkillHint    string
	ModelTier    string // haiku, sonnet or opus; applied only when the UI picked no model
}

// personalRouter is the hook for the Qwen client. Hub.personalRouter is nil until it is set, and
// every chat then routes as it always did (Jeff when the GPU is free).
type personalRouter interface {
	Route(ctx context.Context, in personalRouteInput) (personalRoute, error)
}

// pendingCol is the sessions column that tells the UI a chat has not started yet.
const pendingCol = `COALESCE((SELECT json_object('kind',kind,'error',error,'audio_id',audio_id,
	'audio_type',audio_type,'peaks',json(peaks),'duration',duration,
	'typed',COALESCE(json_extract(request,'$.prompt'),''))
	FROM chat_pending WHERE session_id=sessions.id),'')`

type pendingRow struct {
	kind      string
	audioID   string
	audioType string
	duration  float64 // the browser's length of the voice note, seconds
}

func capitalizeFirst(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return s
	}
	r := []rune(s)
	r[0] = []rune(strings.ToUpper(string(r[0])))[0]
	return string(r)
}

// routesLocally says whether a new chat waits for the queued personal router.
func (h *Hub) routesLocally(body chatRequest) bool {
	if !body.Async || h.router() == nil || body.ResumeID != "" || body.NoRoute ||
		body.Queued {
		return false
	}
	p, err := h.project(body.ProjectID)
	return err == nil && p.RouteWith == routeQwen
}

// openPendingChat creates the chat row and starts its background job.
func (h *Hub) openPendingChat(
	ctx context.Context, body chatRequest,
) (result Session, bad bool, err error) {
	if err = validateImages(body.Images); err != nil {
		return result, true, err
	}
	if err = h.validateFiles(body.Files, body.Images); err != nil {
		return result, true, err
	}
	p, err := h.project(body.ProjectID)
	if err != nil {
		return result, errors.Is(err, sql.ErrNoRows), err
	}
	if e := h.validateRole(p.ID, body.RoleID); e != nil {
		return result, true, e
	}
	kind, status := pendingRoute, statusRouting
	if body.AudioID != "" {
		if !body.Async {
			return result, true, errors.New("audio_id is only for chats started from the app")
		}
		mediaType, _, e := h.blobInfo(body.AudioID)
		if e != nil {
			return result, true, e
		}
		if body.AudioType == "" {
			body.AudioType = mediaType
		}
		if !strings.HasPrefix(body.AudioType, "audio/") {
			return result, true, errors.New("audio_type must be an audio type")
		}
		if h.transcribeCall == nil && !h.transcribeEnabled() {
			return result, true, errNoTranscriber
		}
		kind, status = pendingTranscribe, statusTranscribing
	}
	peaks := make([]float64, 0, len(body.AudioPeaks))
	for _, v := range body.AudioPeaks {
		if len(peaks) < 240 {
			peaks = append(peaks, min(1, max(0, v)))
		}
	}
	if body.AudioDuration < 0 || body.AudioDuration > 36000 {
		body.AudioDuration = 0
	}
	request, err := json.Marshal(body)
	if err != nil {
		return result, false, err
	}
	agent, cwd, model, mode := body.Agent, body.Cwd, body.Model, body.PermissionMode
	agent, cwd = firstNonEmptyString(agent, p.DefaultAgent), firstNonEmptyString(cwd, p.DefaultCwd)
	model = firstNonEmptyString(model, p.DefaultModel)
	mode = firstNonEmptyString(mode, p.DefaultPermissionMode)
	label := firstNonEmptyString(body.Title, title(body.Prompt))
	if label == "" {
		label = "Voice note"
	}
	id := newID()
	if _, err = h.execMetadata(
		false, id,
		"INSERT INTO sessions("+sessionInsertCols+") VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
		id, p.ID, p.NodeID, agent, cwd, label, "", status, false, model, mode, "",
	); err != nil {
		return result, false, err
	}
	if _, err = h.execMetadata(
		false, id,
		`INSERT INTO chat_pending(session_id,kind,request,audio_id,audio_type,peaks,duration)
		VALUES(?,?,?,?,?,?,?)`,
		id, kind, string(request), body.AudioID, body.AudioType, string(proto.Raw(peaks)),
		body.AudioDuration,
	); err != nil {
		h.db.Exec("DELETE FROM sessions WHERE id=?", id)
		return result, false, err
	}
	h.startPending(id, false)
	result, err = h.session(id)
	return result, false, err
}

// jobCtx is the context background chat jobs run under: it ends when the hub closes.
func (h *Hub) jobCtx() context.Context {
	if h.knowledgeJobs.ctx != nil {
		return h.knowledgeJobs.ctx
	}
	return context.Background()
}

// startPending runs a pending chat's job, unless one is running for it already.
func (h *Hub) startPending(id string, resume bool) {
	h.pendingMu.Lock()
	if _, busy := h.pending[id]; busy {
		h.pendingMu.Unlock()
		return
	}
	if h.pending == nil {
		h.pending = map[string]context.CancelFunc{}
	}
	ctx, cancel := context.WithCancel(h.jobCtx())
	h.pending[id] = cancel
	h.pendingWG.Add(1)
	h.pendingMu.Unlock()
	go func() {
		defer h.pendingWG.Done()
		defer func() {
			h.pendingMu.Lock()
			delete(h.pending, id)
			h.pendingMu.Unlock()
			cancel()
		}()
		defer recoverJob("pending chat")
		h.runPending(ctx, id, resume)
	}()
}

// cancelPending stops a chat's wait (it is being deleted).
func (h *Hub) cancelPending(id string) {
	h.pendingMu.Lock()
	cancel := h.pending[id]
	h.pendingMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

func (h *Hub) loadPending(id string) (pendingRow, chatRequest, error) {
	var row pendingRow
	var raw string
	var body chatRequest
	err := h.db.QueryRow(
		"SELECT kind,request,audio_id,audio_type,duration FROM chat_pending WHERE session_id=?", id,
	).Scan(&row.kind, &raw, &row.audioID, &row.audioType, &row.duration)
	if err == nil {
		err = json.Unmarshal([]byte(raw), &body)
	}
	body.Async = true
	return row, body, err
}

// runPending finishes a pending chat: words, then routing, then the agent. resume is a restart:
// routing that was waiting is skipped and the chat starts on its defaults.
func (h *Hub) runPending(ctx context.Context, id string, resume bool) {
	row, body, err := h.loadPending(id)
	if err != nil {
		return // deleted, or already started
	}
	if row.kind == pendingTranscribe {
		h.setStatus(id, statusTranscribing)
		spoken, err := h.transcribePending(ctx, id, row)
		if ctx.Err() != nil {
			return
		}
		spoken = strings.TrimSpace(spoken)
		if err == nil && spoken == "" && strings.TrimSpace(body.Prompt) == "" {
			err = errors.New(errNoSpeech)
		}
		if err != nil {
			h.failPending(id, err)
			return
		}
		body.Prompt = strings.TrimSpace(strings.TrimSpace(body.Prompt) + " " + spoken)
		row.kind = pendingStart
		if h.routesLocally(body) {
			row.kind = pendingRoute
		}
		request, _ := json.Marshal(body)
		if _, err = h.execMetadata(
			false, id, "UPDATE chat_pending SET kind=?,request=?,error='' WHERE session_id=?",
			row.kind, string(request), id,
		); err != nil {
			h.failPending(id, err)
			return
		}
		if body.Title == "" {
			h.execMetadata(false, id, "UPDATE sessions SET title=? WHERE id=?",
				title(body.Prompt), id)
		}
	}
	var route chatRouter
	if row.kind == pendingRoute {
		if resume {
			route = func(
				_ context.Context, _ Project, _ chatRequest, workstream string, _, _ bool,
			) routeOutcome {
				return folderOutcome(workstream, true)
			}
		} else {
			h.setStatus(id, statusRouting)
			route = func(
				ctx context.Context, p Project, body chatRequest, workstream string, wr, ww bool,
			) routeOutcome {
				return h.personalRouteChat(ctx, id, p, body, workstream, wr, ww)
			}
		}
	}
	if ctx.Err() != nil {
		return
	}
	if _, _, err = h.launchChat(ctx, body, id, route); err != nil {
		if ctx.Err() != nil {
			return
		}
		if _, e := h.session(id); e != nil {
			return // deleted meanwhile
		}
		h.failPending(id, err)
		return
	}
	h.execMetadata(false, id, "DELETE FROM chat_pending WHERE session_id=?", id)
}

func (h *Hub) setStatus(id, status string) {
	h.execMetadata(false, id, "UPDATE sessions SET status=? WHERE id=?", status, id)
}

// transcribePending turns the chat's stored voice note into text through the GPU queue.
func (h *Hub) transcribePending(ctx context.Context, id string, row pendingRow) (string, error) {
	if h.transcribeCall != nil {
		return h.transcribeCall(ctx, id, row.audioID, row.audioType)
	}
	ctx = gpuHintAudio(ctx, int64(row.duration*1000))
	return h.transcribeFileFor(
		ctx, id, filepath.Join(h.Config.DataDir, "images", row.audioID), row.audioType,
	)
}

// failPending shows the error on the chat and keeps what it needs for a Retry.
func (h *Hub) failPending(id string, cause error) {
	slog.Warn("chat did not start", "session", id, "error", cause)
	h.execMetadata(false, id, "UPDATE chat_pending SET error=? WHERE session_id=?",
		capitalizeFirst(cause.Error()), id)
	h.setStatus(id, statusFailed)
}

// retryPending runs a failed chat's job again.
func (h *Hub) retryPending(id string) (Session, error) {
	s, err := h.session(id)
	if err != nil {
		return s, err
	}
	row, _, err := h.loadPending(id)
	if err != nil || s.Status != statusFailed {
		return s, errors.New("This chat has nothing to retry")
	}
	status := "starting"
	switch row.kind {
	case pendingTranscribe:
		status = statusTranscribing
	case pendingRoute:
		status = statusRouting
	}
	if _, err = h.execMetadata(false, id, "UPDATE chat_pending SET error='' WHERE session_id=?",
		id); err != nil {
		return s, err
	}
	h.setStatus(id, status)
	h.startPending(id, false)
	return h.session(id)
}

// resumePending picks up the chats a restart interrupted. Failed chats wait for their Retry.
func (h *Hub) resumePending() {
	rows, err := h.records(
		`SELECT p.session_id AS id FROM chat_pending p JOIN sessions s ON s.id=p.session_id
		WHERE s.delete_pending=0 AND s.status IN ('transcribing','routing','starting')`,
	)
	if err != nil {
		slog.Error("resume pending chats", "error", err)
		return
	}
	for _, r := range rows {
		h.startPending(r["id"].(string), true)
	}
}

// chatNotStarted rejects a message to a chat whose agent has not been launched.
func (h *Hub) chatNotStarted(s Session) error {
	if len(s.Pending) > 0 {
		return errNotStarted
	}
	return nil
}

// folderOutcome is routing that changed nothing: the folder rule's workstream, if any.
func folderOutcome(folderWS string, wantWorkstream bool) routeOutcome {
	out := routeOutcome{WorkstreamID: folderWS, Rec: sessionRouting{WorkstreamSource: "none"}}
	if folderWS != "" {
		out.Rec.WorkstreamID = folderWS
		out.Rec.WorkstreamSource = "folder"
		out.Record = wantWorkstream
	}
	return out
}

// personalRouteChat asks the queued router for a Personal chat. It waits in the GPU queue at most
// personalRouteWait; on a timeout or an error the chat starts on its defaults, never fails.
func (h *Hub) personalRouteChat(
	ctx context.Context, sessionID string, p Project, body chatRequest, folderWS string,
	wantRole, wantWorkstream bool,
) routeOutcome {
	out := folderOutcome(folderWS, wantWorkstream)
	router := h.router()
	if router == nil || strings.TrimSpace(body.Prompt) == "" {
		return out
	}
	roles, err := h.roles(p.ID)
	if err != nil {
		return out
	}
	var wss []Workstream
	if wantWorkstream && folderWS == "" {
		if wss, err = h.workstreams(p.ID); err != nil {
			return out
		}
	}
	in := personalRouteInput{
		Project: p, Cwd: body.Cwd, Prompt: body.Prompt, FolderWorkstream: folderWS,
		WantRole: wantRole, WantWorkstream: wantWorkstream && folderWS == "",
		Roles: roles, Workstreams: wss,
	}
	wait := h.routeWait
	if wait <= 0 {
		wait = personalRouteWait
	}
	rctx, cancel := context.WithTimeout(ctx, wait)
	defer cancel()
	var pick personalRoute
	started := time.Now()
	err = h.gpu.Run(rctx, gpuQwen, prioPersonalRoute, sessionID, func(ctx context.Context) error {
		var e error
		pick, e = router.Route(ctx, in)
		return e
	})
	if err != nil {
		slog.Warn("personal routing: starting on defaults", "session", sessionID, "error", err)
		return out
	}
	out.Rec.JeffMS = time.Since(started).Milliseconds()
	if wantWorkstream && folderWS == "" {
		for _, w := range wss {
			if w.ID == pick.WorkstreamID {
				out.WorkstreamID = w.ID
				out.Rec.WorkstreamID, out.Rec.WorkstreamSource = w.ID, "qwen"
				out.Record = true
			}
		}
	}
	if wantRole {
		for _, r := range roles {
			if r.ID == pick.RoleID && r.Enabled {
				out.RoleID, out.Rec.RoleID = r.ID, r.ID
				out.Record = true
			}
		}
	}
	if hint := strings.TrimSpace(pick.SkillHint); hint != "" {
		out.SkillHint = hint
	}
	if tier := strings.ToLower(strings.TrimSpace(pick.ModelTier)); tier == "haiku" ||
		tier == "opus" {
		out.ModelTier = tier // sonnet is the project default already
	}
	return out
}
