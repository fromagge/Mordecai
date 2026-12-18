package hub

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"mime/multipart"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/example/switchboard/internal/proto"
)

const (
	maxTicketAudioBytes = 25 << 20
	maxTicketImageBytes = 5 << 20
	maxTicketFiles      = 20
	maxTicketForm       = 120 << 20
	maxTicketText       = 32768
	maxTicketBody       = 65536
)

var (
	ticketColumns    = []string{"backlog", "ready", "in_progress", "done"}
	ticketTypes      = []string{"bug", "feature", "task", "chore"}
	ticketPriorities = []string{"low", "medium", "high", "urgent"}
)

func nowNano() string { return time.Now().UTC().Format(time.RFC3339Nano) }

type WorkTicketInput struct {
	ID               string  `json:"id"`
	TicketID         string  `json:"ticket_id"`
	Kind             string  `json:"kind"`
	BlobID           string  `json:"blob_id"`
	MediaType        string  `json:"media_type"`
	Duration         float64 `json:"duration"`
	Transcript       string  `json:"transcript"`
	TranscriptStatus string  `json:"transcript_status"`
	TranscriptError  string  `json:"transcript_error"`
	Text             string  `json:"text"`
	CreatedAt        string  `json:"created_at"`
}

type WorkTicket struct {
	ID           string            `json:"id"`
	ProjectID    string            `json:"project_id"`
	Key          string            `json:"key"`
	Title        string            `json:"title"`
	Type         string            `json:"type"`
	Priority     string            `json:"priority"`
	Labels       []string          `json:"labels"`
	Column       string            `json:"column"`
	Position     int               `json:"position"`
	BodyMD       string            `json:"body_md"`
	Status       string            `json:"status"`
	Error        string            `json:"error"`
	SessionID    string            `json:"session_id"`
	CreatedAt    string            `json:"created_at"`
	UpdatedAt    string            `json:"updated_at"`
	AudioCount   int               `json:"audio_count"`
	AudioSeconds float64           `json:"audio_seconds"`
	ImageCount   int               `json:"image_count"`
	Inputs       []WorkTicketInput `json:"inputs,omitempty"`
}

const workTicketCols = "t.id,t.project_id,t.key,t.title,t.type,t.priority,t.labels,t.board_column," +
	"t.position,t.body_md,t.status,t.error,t.session_id,t.created_at,t.updated_at," +
	"(SELECT COUNT(*) FROM work_ticket_inputs i WHERE i.ticket_id=t.id AND i.kind='audio')," +
	"(SELECT COALESCE(SUM(duration),0) FROM work_ticket_inputs i " +
	"WHERE i.ticket_id=t.id AND i.kind='audio')," +
	"(SELECT COUNT(*) FROM work_ticket_inputs i WHERE i.ticket_id=t.id AND i.kind='image')"

const workInputCols = "id,ticket_id,kind,blob_id,media_type,duration,transcript,transcript_status," +
	"transcript_error,text,created_at"

func scanWorkTicket(row interface{ Scan(...any) error }) (WorkTicket, error) {
	var t WorkTicket
	var labels string
	err := row.Scan(
		&t.ID, &t.ProjectID, &t.Key, &t.Title, &t.Type, &t.Priority, &labels, &t.Column,
		&t.Position, &t.BodyMD, &t.Status, &t.Error, &t.SessionID, &t.CreatedAt, &t.UpdatedAt,
		&t.AudioCount, &t.AudioSeconds, &t.ImageCount,
	)
	json.Unmarshal([]byte(labels), &t.Labels)
	if t.Labels == nil {
		t.Labels = []string{}
	}
	return t, err
}

func (h *Hub) workTicket(id string) (WorkTicket, error) {
	return scanWorkTicket(
		h.db.QueryRow("SELECT "+workTicketCols+" FROM work_tickets t WHERE t.id=?", id),
	)
}

func (h *Hub) workTickets(project string) ([]WorkTicket, error) {
	rows, err := h.db.Query(
		"SELECT "+workTicketCols+" FROM work_tickets t WHERE (?='' OR t.project_id=?) "+
			"ORDER BY t.project_id,t.board_column,t.position,t.created_at DESC",
		project, project,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []WorkTicket{}
	for rows.Next() {
		t, err := scanWorkTicket(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (h *Hub) workTicketInputs(ticket string) ([]WorkTicketInput, error) {
	rows, err := h.db.Query(
		"SELECT "+workInputCols+" FROM work_ticket_inputs WHERE ticket_id=? ORDER BY created_at,rowid",
		ticket,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []WorkTicketInput{}
	for rows.Next() {
		var in WorkTicketInput
		if err = rows.Scan(
			&in.ID, &in.TicketID, &in.Kind, &in.BlobID, &in.MediaType, &in.Duration,
			&in.Transcript, &in.TranscriptStatus, &in.TranscriptError, &in.Text, &in.CreatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, in)
	}
	return out, rows.Err()
}

func (h *Hub) workTicketDetail(project, id string) (WorkTicket, error) {
	t, err := h.workTicket(id)
	if err != nil {
		return t, err
	}
	if t.ProjectID != project {
		return t, sql.ErrNoRows
	}
	t.Inputs, err = h.workTicketInputs(id)
	return t, err
}

func (h *Hub) broadcastWorkTicket(id string) {
	if t, err := h.workTicket(id); err == nil && !h.closed {
		h.broadcast(proto.Message{Type: "work_ticket.updated", WorkTicket: proto.Raw(t)})
	}
}

func (h *Hub) publishWorkTicket(id string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.broadcastWorkTicket(id)
}

func (h *Hub) touchWorkTicket(id string) {
	h.db.Exec("UPDATE work_tickets SET updated_at=? WHERE id=?", nowNano(), id)
}

func ticketPrefix(name string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(name) {
		if r < unicode.MaxASCII && (unicode.IsLetter(r) || unicode.IsDigit(r)) {
			b.WriteRune(r)
			if b.Len() == 3 {
				break
			}
		}
	}
	if b.Len() < 2 {
		return "TKT"
	}
	return b.String()
}

func oneOf(value string, allowed []string) bool {
	for _, a := range allowed {
		if a == value {
			return true
		}
	}
	return false
}

func cleanLabels(in []string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, l := range in {
		l = strings.ToLower(strings.TrimSpace(l))
		if l == "" || len(l) > 40 || seen[l] || len(out) >= 10 {
			continue
		}
		seen[l] = true
		out = append(out, l)
	}
	return out
}

type ticketUpload struct {
	kind      string
	blobID    string
	mediaType string
	duration  float64
	text      string
}

func baseMediaType(sent, name string, head []byte) string {
	t := fileMediaType(name, sent, head)
	if base, _, err := mime.ParseMediaType(t); err == nil {
		return base
	}
	return t
}

func (h *Hub) storeTicketFile(
	part *multipart.FileHeader,
	kind string,
	duration float64,
) (ticketUpload, error) {
	f, err := part.Open()
	if err != nil {
		return ticketUpload{}, err
	}
	defer f.Close()
	head := make([]byte, 512)
	n, _ := f.Read(head)
	head = head[:n]
	if n == 0 {
		return ticketUpload{}, fmt.Errorf("empty file")
	}
	if _, err = f.Seek(0, 0); err != nil {
		return ticketUpload{}, err
	}
	mediaType := baseMediaType(part.Header.Get("Content-Type"), part.Filename, head)
	limit := int64(maxTicketImageBytes)
	switch kind {
	case "image":
		if !oneOf(mediaType, []string{"image/png", "image/jpeg", "image/gif", "image/webp"}) {
			return ticketUpload{}, fmt.Errorf("unsupported image type %s", mediaType)
		}
	case "audio":
		limit = maxTicketAudioBytes
		if mediaType == "video/webm" || mediaType == "video/mp4" {
			mediaType = "audio/" + strings.TrimPrefix(mediaType, "video/")
		}
		if !strings.HasPrefix(mediaType, "audio/") {
			return ticketUpload{}, fmt.Errorf("unsupported audio type %s", mediaType)
		}
	}
	id, _, err := h.storeBlob(f, mediaType, limit)
	if err != nil {
		if errors.Is(err, errBlobTooLarge) {
			return ticketUpload{}, fmt.Errorf("%s is larger than %d MB", part.Filename, limit>>20)
		}
		return ticketUpload{}, err
	}
	markUpload(id)
	return ticketUpload{kind: kind, blobID: id, mediaType: mediaType, duration: duration}, nil
}

func (h *Hub) readTicketForm(w http.ResponseWriter, r *http.Request) ([]ticketUpload, error) {
	if h.lowDisk() {
		return nil, errBlobLowDisk
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxTicketForm)
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		return nil, fmt.Errorf("invalid form: %v", err)
	}
	defer r.MultipartForm.RemoveAll()
	form := r.MultipartForm
	audio, images := form.File["audio"], form.File["images"]
	if len(audio)+len(images) > maxTicketFiles {
		return nil, fmt.Errorf("at most %d files per request", maxTicketFiles)
	}
	out := []ticketUpload{}
	for i, part := range audio {
		var secs float64
		if d := form.Value["audio_duration"]; i < len(d) {
			secs, _ = strconv.ParseFloat(d[i], 64)
		}
		if secs < 0 || secs > 36000 {
			secs = 0
		}
		u, err := h.storeTicketFile(part, "audio", secs)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	for _, part := range images {
		u, err := h.storeTicketFile(part, "image", 0)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	for _, text := range form.Value["context"] {
		text = strings.TrimSpace(text)
		if text == "" {
			continue
		}
		if len(text) > maxTicketText {
			return nil, fmt.Errorf("context must be at most %d bytes", maxTicketText)
		}
		out = append(out, ticketUpload{kind: "text", text: text})
	}
	return out, nil
}

func insertTicketInputs(tx *sql.Tx, ticket string, uploads []ticketUpload) error {
	for _, u := range uploads {
		status := ""
		if u.kind == "audio" {
			status = "pending"
		}
		if _, err := tx.Exec(
			`INSERT INTO work_ticket_inputs(
			id,ticket_id,kind,blob_id,media_type,duration,transcript_status,text,created_at
			) VALUES(?,?,?,?,?,?,?,?,?)`,
			newID(), ticket, u.kind, u.blobID, u.mediaType, u.duration, status, u.text, nowNano(),
		); err != nil {
			return err
		}
	}
	return nil
}

func draftTitle(uploads []ticketUpload) string {
	for _, u := range uploads {
		if u.kind == "text" {
			return title(u.text)
		}
	}
	for _, u := range uploads {
		if u.kind == "audio" {
			return "Voice note"
		}
	}
	return "Screenshot"
}

func (h *Hub) createWorkTicket(project string, uploads []ticketUpload) (WorkTicket, error) {
	var t WorkTicket
	p, err := h.project(project)
	if err != nil {
		return t, err
	}
	if len(uploads) == 0 {
		return t, fmt.Errorf("record a voice note, add a screenshot or write some context")
	}
	id := newID()
	h.mu.Lock()
	tx, err := h.db.Begin()
	if err != nil {
		h.mu.Unlock()
		return t, err
	}
	var prefix string
	err = tx.QueryRow("SELECT prefix FROM work_ticket_counters WHERE project_id=?", project).
		Scan(&prefix)
	var next int
	if errors.Is(err, sql.ErrNoRows) {
		prefix = ticketPrefix(p.Name)
		_, err = tx.Exec(
			"INSERT INTO work_ticket_counters(project_id,prefix,next) VALUES(?,?,1)",
			project, prefix,
		)
	}
	if err == nil {
		err = tx.QueryRow("SELECT next FROM work_ticket_counters WHERE project_id=?", project).
			Scan(&next)
	}
	if err == nil {
		_, err = tx.Exec("UPDATE work_ticket_counters SET next=next+1 WHERE project_id=?", project)
	}
	if err == nil {
		_, err = tx.Exec(
			`INSERT INTO work_tickets(id,project_id,key,title,position,created_at,updated_at)
			VALUES(?,?,?,?,
			(SELECT COALESCE(MIN(position),0)-1 FROM work_tickets
			 WHERE project_id=? AND board_column='backlog'),?,?)`,
			id, project, fmt.Sprintf("%s-%d", prefix, next), draftTitle(uploads), project,
			nowNano(), nowNano(),
		)
	}
	if err == nil {
		err = insertTicketInputs(tx, id, uploads)
	}
	if err == nil {
		err = tx.Commit()
	} else {
		tx.Rollback()
	}
	if err == nil {
		h.broadcastWorkTicket(id)
	}
	h.mu.Unlock()
	if err != nil {
		return t, err
	}
	h.startTicketJob(id)
	return h.workTicketDetail(project, id)
}

func (h *Hub) addWorkTicketInputs(project, id string, uploads []ticketUpload) (WorkTicket, error) {
	if len(uploads) == 0 {
		return WorkTicket{}, fmt.Errorf("nothing to add")
	}
	if _, err := h.workTicketDetail(project, id); err != nil {
		return WorkTicket{}, err
	}
	h.mu.Lock()
	tx, err := h.db.Begin()
	if err == nil {
		err = insertTicketInputs(tx, id, uploads)
		if err == nil {
			err = tx.Commit()
		} else {
			tx.Rollback()
		}
	}
	if err == nil {
		h.touchWorkTicket(id)
		h.broadcastWorkTicket(id)
	}
	h.mu.Unlock()
	if err != nil {
		return WorkTicket{}, err
	}
	return h.workTicketDetail(project, id)
}

type ticketPatch struct {
	Title    *string   `json:"title"`
	Type     *string   `json:"type"`
	Priority *string   `json:"priority"`
	Labels   *[]string `json:"labels"`
	Column   *string   `json:"column"`
	Position *int      `json:"position"`
	BodyMD   *string   `json:"body_md"`
}

func (h *Hub) patchWorkTicket(project, id string, p ticketPatch) (WorkTicket, error) {
	t, err := h.workTicketDetail(project, id)
	if err != nil {
		return t, err
	}
	oldColumn := t.Column
	if p.Title != nil {
		name := strings.TrimSpace(*p.Title)
		if name == "" || len(name) > 300 {
			return t, fmt.Errorf("title must contain 1-300 bytes")
		}
		t.Title = name
	}
	if p.Type != nil {
		if !oneOf(*p.Type, ticketTypes) {
			return t, fmt.Errorf("type must be bug, feature, task or chore")
		}
		t.Type = *p.Type
	}
	if p.Priority != nil {
		if !oneOf(*p.Priority, ticketPriorities) {
			return t, fmt.Errorf("priority must be low, medium, high or urgent")
		}
		t.Priority = *p.Priority
	}
	if p.Labels != nil {
		t.Labels = cleanLabels(*p.Labels)
	}
	if p.BodyMD != nil {
		if len(*p.BodyMD) > maxTicketBody {
			return t, fmt.Errorf("body must be at most %d bytes", maxTicketBody)
		}
		t.BodyMD = *p.BodyMD
	}
	column := t.Column
	if p.Column != nil {
		if !oneOf(*p.Column, ticketColumns) {
			return t, fmt.Errorf("unknown column")
		}
		column = *p.Column
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	tx, err := h.db.Begin()
	if err != nil {
		return t, err
	}
	_, err = tx.Exec(
		`UPDATE work_tickets SET title=?,type=?,priority=?,labels=?,body_md=?,updated_at=?
		WHERE id=?`,
		t.Title, t.Type, t.Priority, string(proto.Raw(t.Labels)), t.BodyMD, nowNano(), id,
	)
	if err == nil && (p.Column != nil || p.Position != nil) {
		err = placeWorkTicket(tx, project, id, column, p.Position)
	}
	if err == nil {
		err = tx.Commit()
	} else {
		tx.Rollback()
	}
	if err != nil {
		return t, err
	}
	rows, err := h.db.Query(
		"SELECT id FROM work_tickets WHERE project_id=? AND board_column IN (?,?)",
		project, oldColumn, column,
	)
	if err != nil {
		return t, err
	}
	ids := []string{}
	for rows.Next() {
		var other string
		if err = rows.Scan(&other); err == nil {
			ids = append(ids, other)
		}
	}
	rows.Close()
	for _, other := range ids {
		h.broadcastWorkTicket(other)
	}
	return h.workTicketDetail(project, id)
}

func placeWorkTicket(tx *sql.Tx, project, id, column string, position *int) error {
	rows, err := tx.Query(
		`SELECT id FROM work_tickets
		WHERE project_id=? AND board_column=? AND id<>?
		ORDER BY position,created_at DESC`,
		project, column, id,
	)
	if err != nil {
		return err
	}
	order := []string{}
	for rows.Next() {
		var other string
		if err = rows.Scan(&other); err != nil {
			rows.Close()
			return err
		}
		order = append(order, other)
	}
	rows.Close()
	at := len(order)
	if position != nil && *position >= 0 && *position < at {
		at = *position
	}
	order = append(order, "")
	copy(order[at+1:], order[at:])
	order[at] = id
	for i, other := range order {
		if _, err = tx.Exec(
			"UPDATE work_tickets SET board_column=?,position=? WHERE id=?", column, i, other,
		); err != nil {
			return err
		}
	}
	return nil
}

func (h *Hub) deleteWorkTicket(project, id string) error {
	if _, err := h.workTicketDetail(project, id); err != nil {
		return err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, err := h.db.Exec("DELETE FROM work_tickets WHERE id=?", id); err != nil {
		return err
	}
	h.broadcast(proto.Message{Type: "work_ticket.deleted", ID: id})
	return nil
}

func (h *Hub) editWorkTicketInput(
	project, id, input string,
	fields map[string]json.RawMessage,
) (WorkTicket, error) {
	if _, err := h.workTicketDetail(project, id); err != nil {
		return WorkTicket{}, err
	}
	var kind string
	if err := h.db.QueryRow(
		"SELECT kind FROM work_ticket_inputs WHERE id=? AND ticket_id=?", input, id,
	).Scan(&kind); err != nil {
		return WorkTicket{}, err
	}
	column, extra := "", ""
	switch {
	case kind == "text" && fields["text"] != nil:
		column = "text"
	case kind == "audio" && fields["transcript"] != nil:
		column = "transcript"
		extra = ",transcript_status='edited',transcript_error=''"
	default:
		return WorkTicket{}, fmt.Errorf("only context text and transcripts are editable")
	}
	var text string
	if err := json.Unmarshal(fields[column], &text); err != nil {
		return WorkTicket{}, err
	}
	if len(text) > maxTicketText {
		return WorkTicket{}, fmt.Errorf("text must be at most %d bytes", maxTicketText)
	}
	h.mu.Lock()
	_, err := h.db.Exec(
		"UPDATE work_ticket_inputs SET "+column+"=?"+extra+" WHERE id=?", text, input,
	)
	if err == nil {
		h.touchWorkTicket(id)
		h.broadcastWorkTicket(id)
	}
	h.mu.Unlock()
	if err != nil {
		return WorkTicket{}, err
	}
	return h.workTicketDetail(project, id)
}

func (h *Hub) deleteWorkTicketInput(project, id, input string) (WorkTicket, error) {
	if _, err := h.workTicketDetail(project, id); err != nil {
		return WorkTicket{}, err
	}
	h.mu.Lock()
	res, err := h.db.Exec("DELETE FROM work_ticket_inputs WHERE id=? AND ticket_id=?", input, id)
	if err == nil {
		if n, _ := res.RowsAffected(); n == 0 {
			err = sql.ErrNoRows
		} else {
			h.touchWorkTicket(id)
			h.broadcastWorkTicket(id)
		}
	}
	h.mu.Unlock()
	if err != nil {
		return WorkTicket{}, err
	}
	return h.workTicketDetail(project, id)
}

func (h *Hub) workTicketAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	if len(parts) < 3 || parts[0] != "projects" || parts[2] != "tickets" {
		return false
	}
	project := parts[1]
	var result any
	var err error
	status := 200
	switch {
	case len(parts) == 3 && r.Method == "GET":
		if _, err = h.project(project); err == nil {
			result, err = h.workTickets(project)
		}
	case len(parts) == 3 && r.Method == "POST":
		var uploads []ticketUpload
		if _, err = h.project(project); err == nil {
			uploads, err = h.readTicketForm(w, r)
		}
		if err == nil {
			result, err = h.createWorkTicket(project, uploads)
			status = 201
		}
	case len(parts) == 4 && r.Method == "GET":
		result, err = h.workTicketDetail(project, parts[3])
	case len(parts) == 4 && r.Method == "PATCH":
		var p ticketPatch
		if err = decode(w, r, &p); err == nil {
			result, err = h.patchWorkTicket(project, parts[3], p)
		}
	case len(parts) == 4 && r.Method == "DELETE":
		err = h.deleteWorkTicket(project, parts[3])
		result = map[string]bool{"ok": err == nil}
	case len(parts) == 5 && parts[4] == "inputs" && r.Method == "POST":
		var uploads []ticketUpload
		if _, err = h.workTicketDetail(project, parts[3]); err == nil {
			uploads, err = h.readTicketForm(w, r)
		}
		if err == nil {
			result, err = h.addWorkTicketInputs(project, parts[3], uploads)
			status = 201
		}
	case len(parts) == 6 && parts[4] == "inputs" && r.Method == "PATCH":
		var fields map[string]json.RawMessage
		if err = decode(w, r, &fields); err == nil {
			result, err = h.editWorkTicketInput(project, parts[3], parts[5], fields)
		}
	case len(parts) == 6 && parts[4] == "inputs" && r.Method == "DELETE":
		result, err = h.deleteWorkTicketInput(project, parts[3], parts[5])
	case len(parts) == 5 && parts[4] == "reprocess" && r.Method == "POST":
		result, err = h.reprocessWorkTicket(project, parts[3])
		status = 202
	case len(parts) == 5 && parts[4] == "start-chat" && r.Method == "POST":
		result, err = h.startWorkTicketChat(r.Context(), project, parts[3])
		status = 201
	default:
		return false
	}
	if err != nil {
		status = 400
		var tooBig *http.MaxBytesError
		switch {
		case errors.Is(err, sql.ErrNoRows):
			status = 404
		case errors.Is(err, errBlobLowDisk):
			status = 507
		case errors.As(err, &tooBig):
			status = 413
		}
		fail(w, status, err)
	} else {
		respond(w, status, result)
	}
	return true
}
