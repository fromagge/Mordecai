package hub

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

var tinyPNG, _ = base64.StdEncoding.DecodeString(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
)

type ticketFile struct{ field, name, mediaType string }

func ticketForm(t *testing.T, files map[ticketFile][]byte, context string) (*bytes.Buffer, string) {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	for f, data := range files {
		h := textproto.MIMEHeader{}
		h.Set("Content-Disposition", `form-data; name="`+f.field+`"; filename="`+f.name+`"`)
		h.Set("Content-Type", f.mediaType)
		part, _ := mw.CreatePart(h)
		part.Write(data)
		if f.field == "audio" {
			mw.WriteField("audio_duration", "42.5")
		}
	}
	if context != "" {
		mw.WriteField("context", context)
	}
	mw.Close()
	return &body, mw.FormDataContentType()
}

func postTicketForm(
	t *testing.T,
	c *http.Client,
	url string,
	files map[ticketFile][]byte,
	text string,
	want int,
	out any,
) {
	t.Helper()
	body, kind := ticketForm(t, files, text)
	req, _ := http.NewRequest("POST", url, body)
	req.Header.Set("Content-Type", kind)
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	if res.StatusCode != want {
		t.Fatalf("POST %s: got %d want %d: %s", url, res.StatusCode, want, b)
	}
	if out != nil {
		if err = json.Unmarshal(b, out); err != nil {
			t.Fatal(err)
		}
	}
}

type ticketNode struct {
	mu       sync.Mutex
	analyses []map[string]any
	starts   []proto.Message
	result   map[string]any
	fail     string
}

func fakeTicketNode(t *testing.T, h *Hub) *ticketNode {
	t.Helper()
	p := &peer{
		send:    make(chan proto.Message, 100),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Lock()
	h.nodes["laptop"] = p
	h.mu.Unlock()
	n := &ticketNode{result: map[string]any{
		"title":    "Login loops after OIDC",
		"type":     "bug",
		"priority": "high",
		"labels":   []string{"auth", "Auth", "oidc"},
		"body_md":  "## Summary\nLogin loops.\n\n## Acceptance criteria\n- [ ] fixed\n",
	}}
	stop := make(chan struct{})
	t.Cleanup(func() {
		close(stop)
		h.mu.Lock()
		delete(h.nodes, "laptop")
		h.mu.Unlock()
	})
	go func() {
		for {
			select {
			case m := <-p.send:
				if m.Type != "rpc" && m.Type != "session.start" {
					continue
				}
				reply := proto.Message{Type: "reply", ID: m.ID, OK: true}
				n.mu.Lock()
				switch {
				case m.Method == "analyze":
					var params map[string]any
					json.Unmarshal(m.Params, &params)
					n.analyses = append(n.analyses, params)
					if n.fail != "" {
						reply.OK, reply.Error = false, n.fail
					} else {
						reply.Result = proto.Raw(map[string]any{"result": n.result})
					}
				case m.Type == "session.start":
					n.starts = append(n.starts, m)
				}
				n.mu.Unlock()
				h.mu.Lock()
				h.nodeMessage("laptop", p, reply)
				h.mu.Unlock()
			case <-stop:
				return
			}
		}
	}()
	return n
}

func (n *ticketNode) analysisCount() int {
	n.mu.Lock()
	defer n.mu.Unlock()
	return len(n.analyses)
}

func ticketProject(t *testing.T, h *Hub) {
	t.Helper()
	metadataExec(
		t, h.db,
		`INSERT INTO projects(id,name,node_id,default_agent,default_cwd)
		VALUES('p','Mordecai','laptop','claude','/tmp')`,
	)
}

func waitTicket(t *testing.T, h *Hub, id string, status string) WorkTicket {
	t.Helper()
	eventually(t, func() bool {
		tk, err := h.workTicket(id)
		return err == nil && tk.Status == status
	})
	tk, _ := h.workTicket(id)
	return tk
}

func TestWorkTicketsStoreAndAPI(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	ticketProject(t, h)
	node := fakeTicketNode(t, h)
	base := server.URL + "/api/projects/p/tickets"

	postTicketForm(t, client, base, nil, "", 400, nil)
	postTicketForm(
		t, client, base,
		map[ticketFile][]byte{{"images", "x.svg", "image/svg+xml"}: []byte("<svg/>")}, "", 400, nil,
	)

	var first WorkTicket
	postTicketForm(
		t, client, base,
		map[ticketFile][]byte{{"images", "shot.png", "image/png"}: tinyPNG},
		"The login page keeps redirecting", 201, &first,
	)
	if first.Key != "MOR-1" || first.Status != "processing" || first.Column != "backlog" ||
		first.ImageCount != 1 || len(first.Inputs) != 2 {
		t.Fatalf("created %+v", first)
	}
	done := waitTicket(t, h, first.ID, "ready")
	if done.Title != "Login loops after OIDC" || done.Type != "bug" || done.Priority != "high" ||
		done.Column != "ready" || strings.Join(done.Labels, ",") != "auth,oidc" ||
		!strings.Contains(done.BodyMD, "Acceptance criteria") {
		t.Fatalf("processed %+v", done)
	}
	if node.analysisCount() != 1 {
		t.Fatal("expected one model call")
	}

	var second WorkTicket
	postTicketForm(t, client, base, nil, "Second thing", 201, &second)
	if second.Key != "MOR-2" {
		t.Fatalf("key %s", second.Key)
	}
	waitTicket(t, h, second.ID, "ready")

	var list []WorkTicket
	request(t, client, "GET", base, nil, 200, &list)
	if len(list) != 2 {
		t.Fatalf("list %d", len(list))
	}
	var state struct {
		WorkTickets []WorkTicket `json:"work_tickets"`
	}
	request(t, client, "GET", server.URL+"/api/state", nil, 200, &state)
	if len(state.WorkTickets) != 2 {
		t.Fatalf("state %d", len(state.WorkTickets))
	}

	var moved WorkTicket
	request(
		t, client, "PATCH", base+"/"+second.ID,
		map[string]any{"column": "ready", "position": 0, "title": "Renamed", "priority": "urgent"},
		200, &moved,
	)
	if moved.Title != "Renamed" || moved.Priority != "urgent" || moved.Position != 0 {
		t.Fatalf("moved %+v", moved)
	}
	again, _ := h.workTicket(first.ID)
	if again.Position != 1 {
		t.Fatalf("neighbour position %d", again.Position)
	}
	request(t, client, "PATCH", base+"/"+second.ID, map[string]any{"column": "nowhere"}, 400, nil)
	request(t, client, "PATCH", base+"/"+second.ID, map[string]any{"type": "epic"}, 400, nil)
	request(t, client, "PATCH", base+"/"+second.ID, map[string]any{"title": " "}, 400, nil)
	request(t, client, "GET", server.URL+"/api/projects/other/tickets/"+first.ID, nil, 404, nil)

	var detail WorkTicket
	request(t, client, "GET", base+"/"+first.ID, nil, 200, &detail)
	var textInput WorkTicketInput
	for _, in := range detail.Inputs {
		if in.Kind == "text" {
			textInput = in
		}
	}
	request(
		t, client, "PATCH", base+"/"+first.ID+"/inputs/"+textInput.ID,
		map[string]string{"text": "Edited context"}, 200, &detail,
	)
	request(t, client, "POST", base+"/"+first.ID+"/reprocess", nil, 202, nil)
	waitTicket(t, h, first.ID, "ready")
	eventually(t, func() bool { return node.analysisCount() == 3 })
	node.mu.Lock()
	input, _ := node.analyses[2]["input"].(string)
	node.mu.Unlock()
	if !strings.Contains(input, "Edited context") {
		t.Fatalf("reprocess ignored the edit: %s", input)
	}
	request(t, client, "DELETE", base+"/"+first.ID+"/inputs/"+textInput.ID, nil, 200, &detail)
	if len(detail.Inputs) != 1 {
		t.Fatalf("inputs %d", len(detail.Inputs))
	}

	request(t, client, "DELETE", base+"/"+second.ID, nil, 200, nil)
	request(t, client, "GET", base+"/"+second.ID, nil, 404, nil)
	if err := h.cleanupImages(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(h.Config.DataDir, "images")); err != nil {
		t.Fatal(err)
	}
	blob := detail.Inputs[0].BlobID
	if _, err := os.Stat(filepath.Join(h.Config.DataDir, "images", blob)); err != nil {
		t.Fatalf("a ticket's screenshot was cleaned up: %v", err)
	}
}

func TestWorkTicketAudioSizeAndType(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	ticketProject(t, h)
	base := server.URL + "/api/projects/p/tickets"
	postTicketForm(
		t, client, base,
		map[ticketFile][]byte{{"audio", "note.txt", "text/plain"}: []byte("hello")}, "", 400, nil,
	)
	big := make([]byte, maxTicketAudioBytes+1)
	postTicketForm(
		t,
		client,
		base,
		map[ticketFile][]byte{{"audio", "note.webm", "audio/webm"}: big},
		"",
		400,
		nil,
	)
	var tk WorkTicket
	postTicketForm(
		t,
		client,
		base,
		map[ticketFile][]byte{
			{"audio", "note.webm", "audio/webm;codecs=opus"}: []byte("opus bytes"),
		},
		"",
		201,
		&tk,
	)
	if tk.AudioCount != 1 || tk.AudioSeconds != 42.5 || tk.Inputs[0].MediaType != "audio/webm" {
		t.Fatalf("%+v", tk)
	}
	res, err := client.Get(server.URL + "/api/images/" + tk.Inputs[0].BlobID)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.Header.Get("Content-Type") != "audio/webm" {
		t.Fatalf("audio not playable: %s", res.Header.Get("Content-Type"))
	}
}

func TestWorkTicketTranscriptionMissing(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	ticketProject(t, h)
	node := fakeTicketNode(t, h)
	base := server.URL + "/api/projects/p/tickets"
	audio := map[ticketFile][]byte{{"audio", "n.webm", "audio/webm"}: []byte("opus")}

	var only WorkTicket
	postTicketForm(t, client, base, audio, "", 201, &only)
	failed := waitTicket(t, h, only.ID, "failed")
	if !strings.Contains(failed.Error, "Transcription not set up") || node.analysisCount() != 0 {
		t.Fatalf("%+v", failed)
	}
	detail, _ := h.workTicketDetail("p", only.ID)
	if detail.Inputs[0].TranscriptStatus != "unavailable" {
		t.Fatalf("%+v", detail.Inputs[0])
	}

	var mixed WorkTicket
	postTicketForm(t, client, base, audio, "Some written context", 201, &mixed)
	waitTicket(t, h, mixed.ID, "ready")
	detail, _ = h.workTicketDetail("p", mixed.ID)
	for _, in := range detail.Inputs {
		if in.Kind == "audio" && in.TranscriptStatus != "unavailable" {
			t.Fatalf("%+v", in)
		}
	}
	node.mu.Lock()
	input, _ := node.analyses[0]["input"].(string)
	node.mu.Unlock()
	if !strings.Contains(input, "could not be transcribed") {
		t.Fatalf("input %s", input)
	}
}

func TestWorkTicketTranscriptionURL(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	ticketProject(t, h)
	node := fakeTicketNode(t, h)
	base := server.URL + "/api/projects/p/tickets"
	audio := map[ticketFile][]byte{{"audio", "n.webm", "audio/webm"}: []byte("opus bytes")}

	var mu sync.Mutex
	var gotModel, gotFormat, gotName, gotType string
	var gotBytes []byte
	status := 200
	reply := `{"text":" the login page loops "}`
	stt := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
		gotModel = r.FormValue("model")
		gotFormat = r.FormValue("response_format")
		f, header, err := r.FormFile("file")
		if err != nil {
			http.Error(w, "no file", 400)
			return
		}
		gotName, gotType = header.Filename, header.Header.Get("Content-Type")
		gotBytes, _ = io.ReadAll(f)
		w.WriteHeader(status)
		io.WriteString(w, reply)
	}))
	defer stt.Close()
	h.Config.Transcribe = Transcribe{URL: stt.URL + "/inference", Model: "large-v3-turbo"}

	var tk WorkTicket
	postTicketForm(t, client, base, audio, "", 201, &tk)
	waitTicket(t, h, tk.ID, "ready")
	detail, _ := h.workTicketDetail("p", tk.ID)
	in := detail.Inputs[0]
	if in.Transcript != "the login page loops" || in.TranscriptStatus != "done" {
		t.Fatalf("%+v", in)
	}
	mu.Lock()
	if gotModel != "large-v3-turbo" || gotFormat != "json" || gotName != "audio.webm" ||
		gotType != "audio/webm" || string(gotBytes) != "opus bytes" {
		t.Fatalf("request: %q %q %q %q %q", gotModel, gotFormat, gotName, gotType, gotBytes)
	}
	mu.Unlock()
	node.mu.Lock()
	input, _ := node.analyses[0]["input"].(string)
	node.mu.Unlock()
	if !strings.Contains(input, "the login page loops") {
		t.Fatalf("transcript missing from model input: %s", input)
	}

	mu.Lock()
	status, reply = 500, "gpu on fire"
	mu.Unlock()
	var bad WorkTicket
	postTicketForm(t, client, base, audio, "", 201, &bad)
	failed := waitTicket(t, h, bad.ID, "failed")
	if !strings.Contains(failed.Error, "500") || !strings.Contains(failed.Error, "gpu on fire") {
		t.Fatalf("%+v", failed)
	}

	mu.Lock()
	status, reply = 200, `{"error":"model not loaded"}`
	mu.Unlock()
	if _, err := transcribeURL(
		t.Context(), h.Config.Transcribe, filepath.Join(h.Config.DataDir, "images", detail.Inputs[0].BlobID),
		"audio/webm",
	); err == nil || !strings.Contains(err.Error(), "model not loaded") {
		t.Fatalf("error reply: %v", err)
	}

	mu.Lock()
	reply = `not json`
	mu.Unlock()
	if _, err := transcribeURL(
		t.Context(), h.Config.Transcribe, filepath.Join(h.Config.DataDir, "images", detail.Inputs[0].BlobID),
		"audio/webm",
	); err == nil {
		t.Fatal("non-JSON reply accepted")
	}
}

func TestWorkTicketTranscriptionCommandAndFallback(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	ticketProject(t, h)
	node := fakeTicketNode(t, h)
	base := server.URL + "/api/projects/p/tickets"
	audio := map[ticketFile][]byte{{"audio", "n.webm", "audio/webm"}: []byte("opus bytes")}
	script := filepath.Join(t.TempDir(), "stt.sh")
	os.WriteFile(
		script,
		[]byte("#!/bin/sh\necho \" heard from $2 \"\ncase \"$1\" in *.webm) ;; *) exit 3;; esac\n"),
		0700,
	)
	h.Config.Transcribe = Transcribe{Cmd: []string{script, "{file}"}}

	var tk WorkTicket
	postTicketForm(t, client, base, audio, "", 201, &tk)
	waitTicket(t, h, tk.ID, "ready")
	detail, _ := h.workTicketDetail("p", tk.ID)
	if !strings.HasPrefix(detail.Inputs[0].Transcript, "heard from") {
		t.Fatalf("%+v", detail.Inputs[0])
	}

	broken := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "down", 503)
	}))
	defer broken.Close()
	h.Config.Transcribe = Transcribe{URL: broken.URL, Cmd: []string{script, "{file}"}}
	var fell WorkTicket
	postTicketForm(t, client, base, audio, "", 201, &fell)
	waitTicket(t, h, fell.ID, "ready")
	detail, _ = h.workTicketDetail("p", fell.ID)
	if detail.Inputs[0].TranscriptStatus != "done" || detail.Inputs[0].Transcript == "" {
		t.Fatalf("no fallback to the command: %+v", detail.Inputs[0])
	}

	h.Config.Transcribe = Transcribe{Cmd: []string{"/bin/false"}}
	var bad WorkTicket
	postTicketForm(t, client, base, audio, "and context", 201, &bad)
	waitTicket(t, h, bad.ID, "ready")
	detail, _ = h.workTicketDetail("p", bad.ID)
	for _, in := range detail.Inputs {
		if in.Kind == "audio" && (in.TranscriptStatus != "failed" || in.TranscriptError == "") {
			t.Fatalf("%+v", in)
		}
	}
	if node.analysisCount() != 3 {
		t.Fatalf("calls %d", node.analysisCount())
	}
}

func TestWorkTicketImagesReachTheModel(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	ticketProject(t, h)
	node := fakeTicketNode(t, h)
	base := server.URL + "/api/projects/p/tickets"
	metadataExec(
		t,
		h.db,
		"INSERT INTO notes(project_id,notes_md) VALUES('p','Auth lives in internal/auth.')",
	)
	var tk WorkTicket
	postTicketForm(
		t,
		client,
		base,
		map[ticketFile][]byte{
			{"images", "a.png", "image/png"}: tinyPNG,
		},
		"see screenshot",
		201,
		&tk,
	)
	waitTicket(t, h, tk.ID, "ready")
	node.mu.Lock()
	params := node.analyses[0]
	node.mu.Unlock()
	images, _ := params["images"].([]any)
	if len(images) != 1 {
		t.Fatalf("images %v", params["images"])
	}
	img := images[0].(map[string]any)
	if img["media_type"] != "image/png" ||
		img["data_b64"] != base64.StdEncoding.EncodeToString(tinyPNG) {
		t.Fatalf("image %v", img)
	}
	input := params["input"].(string)
	if !strings.Contains(input, "image-1") || !strings.Contains(input, "internal/auth") ||
		!strings.Contains(input, "see screenshot") {
		t.Fatalf("input %s", input)
	}
	if params["system"] != ticketPrompt || params["model"] == "" {
		t.Fatalf("params %v", params)
	}
}

func TestWorkTicketModelFailureAndOfflineNode(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	ticketProject(t, h)
	base := server.URL + "/api/projects/p/tickets"

	var waiting WorkTicket
	postTicketForm(t, client, base, nil, "node is away", 201, &waiting)
	eventually(t, func() bool {
		tk, _ := h.workTicket(waiting.ID)
		return tk.Status == "processing" && strings.Contains(tk.Error, "Waiting for laptop")
	})

	node := fakeTicketNode(t, h)
	node.mu.Lock()
	node.fail = "analysis: boom"
	node.mu.Unlock()
	h.resumeTickets()
	failed := waitTicket(t, h, waiting.ID, "failed")
	if !strings.Contains(failed.Error, "boom") {
		t.Fatalf("%+v", failed)
	}

	node.mu.Lock()
	node.fail = ""
	node.mu.Unlock()
	var retried WorkTicket
	request(t, client, "POST", base+"/"+waiting.ID+"/reprocess", nil, 202, &retried)
	ready := waitTicket(t, h, waiting.ID, "ready")
	if ready.Error != "" || ready.Column != "ready" {
		t.Fatalf("%+v", ready)
	}
}

func TestWorkTicketStartChat(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	ticketProject(t, h)
	node := fakeTicketNode(t, h)
	base := server.URL + "/api/projects/p/tickets"
	var tk WorkTicket
	postTicketForm(
		t, client, base,
		map[ticketFile][]byte{{"images", "a.png", "image/png"}: tinyPNG}, "context", 201, &tk,
	)
	waitTicket(t, h, tk.ID, "ready")

	var session Session
	request(t, client, "POST", base+"/"+tk.ID+"/start-chat", nil, 201, &session)
	if session.ID == "" || session.ProjectID != "p" || !strings.HasPrefix(session.Title, "MOR-1") {
		t.Fatalf("session %+v", session)
	}
	node.mu.Lock()
	if len(node.starts) != 1 {
		node.mu.Unlock()
		t.Fatalf("starts %d", len(node.starts))
	}
	start := node.starts[0]
	node.mu.Unlock()
	if !strings.HasPrefix(start.Prompt, "# MOR-1: Login loops after OIDC") ||
		!strings.Contains(start.Prompt, "Acceptance criteria") || len(start.Images) != 1 {
		t.Fatalf("prompt %q images %d", start.Prompt, len(start.Images))
	}
	linked, _ := h.workTicket(tk.ID)
	if linked.SessionID != session.ID || linked.Column != "in_progress" {
		t.Fatalf("not linked: %+v", linked)
	}

	var busy WorkTicket
	postTicketForm(t, client, base, nil, "another", 201, &busy)
	h.db.Exec("UPDATE work_tickets SET status='processing',body_md='' WHERE id=?", busy.ID)
	request(t, client, "POST", base+"/"+busy.ID+"/start-chat", nil, 400, nil)
}
