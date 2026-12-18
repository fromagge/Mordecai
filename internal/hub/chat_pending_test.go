package hub

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

type fakePersonalRouter struct {
	mu    sync.Mutex
	calls int
	gate  chan struct{} // when set, Route waits for it (or for ctx)
	pick  personalRoute
}

func (f *fakePersonalRouter) Route(
	ctx context.Context,
	in personalRouteInput,
) (personalRoute, error) {
	f.mu.Lock()
	f.calls++
	gate := f.gate
	f.mu.Unlock()
	if gate != nil {
		select {
		case <-gate:
		case <-ctx.Done():
			return personalRoute{}, ctx.Err()
		}
	}
	return f.pick, nil
}

func (f *fakePersonalRouter) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

func pendingSetup(t *testing.T) (*Hub, string, *http.Client, *ticketNode) {
	t.Helper()
	h, server, client := testHub(t)
	login(t, client, server.URL)
	ticketProject(t, h)
	metadataExec(t, h.db,
		`UPDATE nodes SET agents='[{"name":"claude","kind":"claude"}]' WHERE id='laptop'`)
	metadataExec(
		t,
		h.db,
		`INSERT OR IGNORE INTO nodes(id,agents) VALUES('laptop','[{"name":"claude","kind":"claude"}]')`,
	)
	node := fakeTicketNode(t, h)
	return h, server.URL, client, node
}

func (n *ticketNode) startCount() int {
	n.mu.Lock()
	defer n.mu.Unlock()
	return len(n.starts)
}

func (n *ticketNode) lastStart() map[string]string {
	for deadline := time.Now().Add(5 * time.Second); n.startCount() == 0 &&
		time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	m := n.starts[len(n.starts)-1]
	return map[string]string{"prompt": m.Prompt, "model": m.Model, "append": m.SystemAppend}
}

func storeAudio(t *testing.T, h *Hub) string {
	t.Helper()
	id, _, err := h.storeBlob(bytes.NewReader([]byte("fake audio")), "audio/webm", 1<<20)
	if err != nil {
		t.Fatal(err)
	}
	markUpload(id)
	return id
}

func sessionStatus(h *Hub, id string) string {
	s, err := h.session(id)
	if err != nil {
		return "gone"
	}
	return s.Status
}

func pendingError(t *testing.T, h *Hub, id string) string {
	t.Helper()
	s, err := h.session(id)
	if err != nil {
		t.Fatal(err)
	}
	var p struct {
		Error string `json:"error"`
		Kind  string `json:"kind"`
	}
	if err := json.Unmarshal(s.Pending, &p); err != nil {
		t.Fatalf("pending %q: %v", s.Pending, err)
	}
	return p.Error
}

func TestVoiceChatStartsAfterTranscription(t *testing.T) {
	h, url, c, node := pendingSetup(t)
	release := make(chan struct{})
	h.transcribeCall = func(ctx context.Context, id, blob, mt string) (string, error) {
		select {
		case <-release:
		case <-ctx.Done():
			return "", ctx.Err()
		}
		return "check the build", nil
	}
	audio := storeAudio(t, h)
	var s Session
	request(t, c, "POST", url+"/api/sessions", map[string]any{
		"project_id": "p", "audio_id": audio, "prompt": "typed first",
		"audio_peaks": []float64{0.1, 0.5, 2}, "audio_duration": 3.5,
	}, 201, &s)
	if s.Status != "transcribing" || len(s.Pending) == 0 || s.Title != "typed first" {
		t.Fatalf("session %+v pending %s", s, s.Pending)
	}
	var pend struct {
		Kind      string
		AudioID   string `json:"audio_id"`
		AudioType string `json:"audio_type"`
		Peaks     []float64
		Duration  float64
		Typed     string
	}
	if err := json.Unmarshal(s.Pending, &pend); err != nil {
		t.Fatal(err)
	}
	if pend.Kind != "transcribe" || pend.AudioID != audio || pend.AudioType != "audio/webm" ||
		len(pend.Peaks) != 3 || pend.Peaks[2] != 1 || pend.Duration != 3.5 ||
		pend.Typed != "typed first" {
		t.Fatalf("pending %+v", pend)
	}
	time.Sleep(50 * time.Millisecond)
	if node.startCount() != 0 {
		t.Fatal("agent started before the words were in")
	}
	close(release)
	eventually(t, func() bool { return sessionStatus(h, s.ID) == "running" })
	if got := node.lastStart()["prompt"]; got != "typed first check the build" {
		t.Fatalf("prompt %q", got)
	}
	got, _ := h.session(s.ID)
	if len(got.Pending) != 0 {
		t.Fatalf("still pending: %s", got.Pending)
	}
}

func TestVoiceChatNoSpeechKeepsAudioAndRetries(t *testing.T) {
	h, url, c, node := pendingSetup(t)
	var mu sync.Mutex
	text := ""
	h.transcribeCall = func(ctx context.Context, id, blob, mt string) (string, error) {
		mu.Lock()
		defer mu.Unlock()
		return text, nil
	}
	audio := storeAudio(t, h)
	var s Session
	request(t, c, "POST", url+"/api/sessions", map[string]any{
		"project_id": "p", "audio_id": audio,
	}, 201, &s)
	if s.Title != "Voice note" {
		t.Fatalf("title %q", s.Title)
	}
	eventually(t, func() bool { return sessionStatus(h, s.ID) == "failed" })
	if got := pendingError(t, h, s.ID); got != "No speech was heard" {
		t.Fatalf("error %q", got)
	}
	if _, err := os.Stat(filepath.Join(h.Config.DataDir, "images", audio)); err != nil {
		t.Fatal("audio not kept:", err)
	}
	uploads.Lock()
	delete(uploads.at, audio) // past the upload grace period
	uploads.Unlock()
	if err := h.cleanupImages(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(h.Config.DataDir, "images", audio)); err != nil {
		t.Fatal("cleanup took the audio of a failed chat:", err)
	}
	if node.startCount() != 0 {
		t.Fatal("started without words")
	}
	// A message to a chat that never started is refused.
	if _, err := h.command(context.Background(), proto.Message{Type: "session.input", SessionID: s.ID, Text: "hello"}); err == nil {
		t.Fatal("input accepted on a chat that has not started")
	}
	mu.Lock()
	text = "now with words"
	mu.Unlock()
	request(t, c, "POST", url+"/api/sessions/"+s.ID+"/retry", nil, 200, nil)
	eventually(t, func() bool { return sessionStatus(h, s.ID) == "running" })
	if got := node.lastStart()["prompt"]; got != "now with words" {
		t.Fatalf("prompt %q", got)
	}
	request(t, c, "POST", url+"/api/sessions/"+s.ID+"/retry", nil, 400, nil)
}

func TestVoiceChatRejectsBadAudio(t *testing.T) {
	h, url, c, _ := pendingSetup(t)
	h.transcribeCall = func(context.Context, string, string, string) (string, error) {
		return "x", nil
	}
	request(t, c, "POST", url+"/api/sessions", map[string]any{
		"project_id": "p", "audio_id": strings.Repeat("a", 64),
	}, 400, nil)
	h.transcribeCall = nil
	request(t, c, "POST", url+"/api/sessions", map[string]any{
		"project_id": "p", "audio_id": storeAudio(t, h),
	}, 400, nil) // no transcriber configured
}

func TestPersonalRoutingAppliesPicks(t *testing.T) {
	h, url, c, node := pendingSetup(t)
	metadataExec(t, h.db, `UPDATE projects SET route_with='qwen' WHERE id='p'`)
	metadataExec(
		t,
		h.db,
		`INSERT INTO roles(id,project_id,name,instructions_md,source,enabled,created_at,updated_at) VALUES('r1','p','Errands','','user',1,'','')`,
	)
	gate := make(chan struct{})
	router := &fakePersonalRouter{gate: gate, pick: personalRoute{
		RoleID: "r1", SkillHint: "Skill hint: consider the docs skill.", ModelTier: "haiku",
	}}
	h.personalRouter = router
	var s Session
	request(t, c, "POST", url+"/api/sessions", map[string]any{
		"project_id": "p", "prompt": "write a letter",
	}, 201, &s)
	if s.Status != "routing" {
		t.Fatalf("status %q", s.Status)
	}
	eventually(t, func() bool { return router.count() == 1 })
	if node.startCount() != 0 {
		t.Fatal("agent started before routing finished")
	}
	close(gate)
	eventually(t, func() bool { return sessionStatus(h, s.ID) == "running" })
	start := node.lastStart()
	got, _ := h.session(s.ID)
	if got.RoleID != "r1" || start["model"] != "haiku" ||
		!strings.Contains(start["append"], "docs skill") {
		t.Fatalf("role %q start %v", got.RoleID, start)
	}
}

func TestPersonalRoutingKeepsPickedModel(t *testing.T) {
	h, url, c, node := pendingSetup(t)
	metadataExec(t, h.db, `UPDATE projects SET route_with='qwen' WHERE id='p'`)
	h.personalRouter = &fakePersonalRouter{pick: personalRoute{ModelTier: "opus"}}
	var s Session
	request(t, c, "POST", url+"/api/sessions", map[string]any{
		"project_id": "p", "prompt": "hello", "model": "my-model",
	}, 201, &s)
	eventually(t, func() bool { return sessionStatus(h, s.ID) == "running" })
	if got := node.lastStart()["model"]; got != "my-model" {
		t.Fatalf("model %q", got)
	}
}

func TestPersonalRoutingTimeoutFallsBackToDefaults(t *testing.T) {
	h, url, c, node := pendingSetup(t)
	metadataExec(
		t,
		h.db,
		`UPDATE projects SET route_with='qwen',default_model='sonnet-x' WHERE id='p'`,
	)
	h.routeWait = 80 * time.Millisecond
	router := &fakePersonalRouter{gate: make(chan struct{})} // never answers
	h.personalRouter = router
	var s Session
	request(t, c, "POST", url+"/api/sessions", map[string]any{
		"project_id": "p", "prompt": "hello",
	}, 201, &s)
	if s.Status != "routing" {
		t.Fatalf("status %q", s.Status)
	}
	eventually(t, func() bool { return sessionStatus(h, s.ID) == "running" })
	if got := node.lastStart()["model"]; got != "sonnet-x" {
		t.Fatalf("model %q", got)
	}
}

func TestWorkProjectsKeepSynchronousStart(t *testing.T) {
	h, url, c, node := pendingSetup(t)
	router := &fakePersonalRouter{gate: make(chan struct{})}
	h.personalRouter = router // the project routes with jeff (the default)
	var s Session
	request(t, c, "POST", url+"/api/sessions", map[string]any{
		"project_id": "p", "prompt": "fix the bug",
	}, 201, &s)
	if s.Status != "running" || len(s.Pending) != 0 || node.startCount() != 1 {
		t.Fatalf("status %q starts %d", s.Status, node.startCount())
	}
	if router.count() != 0 {
		t.Fatal("work chat asked the personal router")
	}
}

func TestDeleteWhileWaitingStopsTheStart(t *testing.T) {
	h, url, c, node := pendingSetup(t)
	cancelled := make(chan struct{})
	h.transcribeCall = func(ctx context.Context, id, blob, mt string) (string, error) {
		<-ctx.Done()
		close(cancelled)
		return "", ctx.Err()
	}
	var s Session
	request(t, c, "POST", url+"/api/sessions", map[string]any{
		"project_id": "p", "audio_id": storeAudio(t, h),
	}, 201, &s)
	eventually(t, func() bool {
		h.pendingMu.Lock()
		defer h.pendingMu.Unlock()
		return len(h.pending) == 1
	})
	request(t, c, "DELETE", url+"/api/sessions/"+s.ID, nil, 200, nil)
	select {
	case <-cancelled:
	case <-time.After(5 * time.Second):
		t.Fatal("the wait was not cancelled")
	}
	eventually(t, func() bool { return sessionStatus(h, s.ID) == "gone" })
	var n int
	h.db.QueryRow("SELECT COUNT(*) FROM chat_pending").Scan(&n)
	if n != 0 || node.startCount() != 0 {
		t.Fatalf("pending rows %d starts %d", n, node.startCount())
	}
}

func TestBootResumesPendingChats(t *testing.T) {
	h, _, _, node := pendingSetup(t)
	h.personalRouter = &fakePersonalRouter{gate: make(chan struct{})}
	h.transcribeCall = func(ctx context.Context, id, blob, mt string) (string, error) {
		return "from the stored audio", nil
	}
	audio := storeAudio(t, h)
	add := func(id, status, kind string, body chatRequest) {
		body.ProjectID = "p"
		raw, _ := json.Marshal(body)
		metadataExec(t, h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,model)
			VALUES(?,?,?,?,?,?,?,?)`,
			id, "p", "laptop", "claude", "/tmp", "t", status, "m")
		metadataExec(t, h.db,
			`INSERT INTO chat_pending(session_id,kind,request,audio_id,audio_type)
			VALUES(?,?,?,?,?)`, id, kind, string(raw), body.AudioID, body.AudioType)
	}
	add("v1", "transcribing", "transcribe", chatRequest{AudioID: audio, AudioType: "audio/webm"})
	add("r1", "routing", "route", chatRequest{Prompt: "route me"})
	add("f1", "failed", "transcribe", chatRequest{AudioID: audio, AudioType: "audio/webm"})
	h.resumePending()
	eventually(t, func() bool {
		return sessionStatus(h, "v1") == "running" && sessionStatus(h, "r1") == "running"
	})
	if node.startCount() != 2 {
		t.Fatalf("starts %d", node.startCount())
	}
	if sessionStatus(h, "f1") != "failed" {
		t.Fatal("failed chat was resumed without a Retry")
	}
	if h.personalRouter.(*fakePersonalRouter).count() != 0 {
		t.Fatal("resume waited for the router")
	}
}

func TestPendingQueuePositionShowsInGPUSnapshot(t *testing.T) {
	h, url, c, _ := pendingSetup(t)
	sched, _, _ := newTestGPU()
	h.gpu = sched
	hold := make(chan struct{})
	go sched.Run(context.Background(), gpuJeff, prioWorkRoute, "", func(context.Context) error {
		<-hold
		return nil
	})
	gpuWait(t, "busy", func() bool { return sched.Snapshot().Running != nil })
	h.transcribeCall = func(ctx context.Context, id, blob, mt string) (string, error) {
		err := sched.Run(ctx, gpuWhisper, prioVoice, id, func(context.Context) error { return nil })
		return "words", err
	}
	var s Session
	request(t, c, "POST", url+"/api/sessions", map[string]any{
		"project_id": "p", "audio_id": storeAudio(t, h),
	}, 201, &s)
	gpuWait(t, "queued", func() bool { return sched.Position(s.ID) == 1 })
	close(hold)
	eventually(t, func() bool { return sessionStatus(h, s.ID) == "running" })
}
