package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// Compress replaces a chat and every chat started from it with ONE fresh chat that carries a
// short brief of them all. The chat is asked to write the brief once the whole tree is idle
// (nothing is interrupted); when the replacement exists and the chat's turn ends, the old tree
// is deleted the normal way (restorable from Deleted).
//
// compress_state: '' none, queued (waiting for the tree to be idle), asked (the chat is writing
// the brief), done (the replacement exists; delete the tree when the turn ends).

const (
	compressQueued = "queued"
	compressAsked  = "asked"
	compressDone   = "done"
	// A chat that ends its turn within this time of being asked is not judged to have skipped
	// the tool: the end may be an earlier turn's.
	compressAskGrace = 20 * time.Second
	maxCompressBytes = 32 << 10
)

// compressChat is one chat of the tree as the ask and the card list it.
type compressChat struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Status  string `json:"status"`
	OneLine string `json:"one_line,omitempty"`
	Busy    bool   `json:"-"`
}

// compressTree lists the chat's live descendants, oldest first.
func (h *Hub) compressTree(id string) ([]compressChat, error) {
	rows, err := h.db.Query(
		`WITH RECURSIVE t(id) AS (
		SELECT id FROM sessions WHERE parent_id=? AND id<>? AND delete_pending=0
		UNION
		SELECT s.id FROM sessions s JOIN t ON s.parent_id=t.id
		WHERE s.id<>s.parent_id AND s.delete_pending=0)
		SELECT s.id,s.title,s.status,COALESCE(a.result,'{}'),
		(s.task_state IN ('queued','working') AND COALESCE(p.plan_state,'')='running')
		FROM sessions s JOIN t ON t.id=s.id
		LEFT JOIN session_analysis a ON a.session_id=s.id
		LEFT JOIN sessions p ON p.id=s.parent_id
		ORDER BY s.created_at,s.rowid`, id, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []compressChat{}
	for rows.Next() {
		var c compressChat
		var raw string
		var task bool
		if err = rows.Scan(&c.ID, &c.Title, &c.Status, &raw, &task); err != nil {
			return nil, err
		}
		var a Analysis
		json.Unmarshal([]byte(raw), &a)
		c.OneLine = a.OneLine
		c.Busy = task || chatBusy(c.Status)
		out = append(out, c)
	}
	return out, rows.Err()
}

func chatBusy(status string) bool { return status == "running" || status == "starting" }

// compressBusy counts the busy chats among the chat itself and its descendants.
func (h *Hub) compressBusy(s Session) (int, []compressChat, error) {
	tree, err := h.compressTree(s.ID)
	if err != nil {
		return 0, nil, err
	}
	var rootTask bool
	h.db.QueryRow(
		`SELECT s.task_state IN ('queued','working') AND COALESCE(p.plan_state,'')='running'
		FROM sessions s LEFT JOIN sessions p ON p.id=s.parent_id WHERE s.id=?`, s.ID).Scan(&rootTask)
	n := 0
	if chatBusy(s.Status) || rootTask {
		n++
	}
	for _, c := range tree {
		if c.Busy {
			n++
		}
	}
	return n, tree, nil
}

func (h *Hub) setCompress(id, state, into string) error {
	if _, err := h.execMetadata(
		false, id, "UPDATE sessions SET compress_state=?,compress_into=? WHERE id=?",
		state, into, id); err != nil {
		return err
	}
	h.scheduleMetadata(metadataKey{id: id})
	return nil
}

func compressAsk(title string, tree []compressChat) string {
	var b strings.Builder
	fmt.Fprintf(&b, "[Switchboard] Compress this chat (%q). It and the %d sub-chat(s) below "+
		"will be replaced by ONE fresh chat that carries a brief of all of them.\n", title, len(tree))
	for _, c := range tree {
		fmt.Fprintf(&b, "- %s | %s | %s | %s\n", c.ID, c.Title, c.Status, c.OneLine)
	}
	b.WriteString("\nFor each sub-chat, call read_chat (summary mode; recent if you need " +
		"detail). Then write ONE brief under 60 lines of bullet points for an agent that has " +
		"none of this context: goal, current state, what each part has done (point to files, " +
		"commits, branches and worktrees by path instead of pasting content), decisions made, " +
		"open questions, next steps. Don't paste secrets. " +
		"Then call the switchboard `compress` tool with a short title and the brief as " +
		"brief_md. Do nothing else.")
	return b.String()
}

// tryCompress asks a queued chat for its brief when the whole tree is idle. It returns the
// number of busy chats; 0 means the ask went out (or there was nothing to do).
func (h *Hub) tryCompress(id string) int {
	h.compressMu.Lock()
	defer h.compressMu.Unlock()
	s, err := h.session(id)
	if err != nil || s.CompressState != compressQueued {
		return 0
	}
	busy, tree, err := h.compressBusy(s)
	if err != nil || busy > 0 {
		return busy
	}
	res, err := h.execMetadata(false, id,
		"UPDATE sessions SET compress_state=? WHERE id=? AND compress_state=?",
		compressAsked, id, compressQueued)
	if err != nil {
		return 0
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return 0
	}
	if h.compressAsked == nil {
		h.compressAsked = map[string]time.Time{}
	}
	h.compressAsked[id] = time.Now()
	h.scheduleMetadata(metadataKey{id: id})
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	if _, err = h.command(
		ctx,
		proto.Message{Type: "session.input", SessionID: id, Text: compressAsk(s.Title, tree)},
	); err != nil {
		slog.Warn("compress not asked", "chat", id, "error", err)
		h.setCompress(id, compressQueued, "")
	}
	return 0
}

// compressTurnEnded runs after any chat's turn: it may free the tree of a queued ancestor, end
// a chat's brief-writing turn, or let a compressed chat's tree go.
func (h *Hub) compressTurnEnded(id string) {
	defer recoverJob("compressTurnEnded")
	for cur, depth := id, 0; cur != "" && depth < 64; depth++ {
		s, err := h.session(cur)
		if err != nil {
			return
		}
		switch s.CompressState {
		case compressQueued:
			h.tryCompress(cur)
		case compressAsked:
			if cur == id {
				h.compressAskEnded(s)
			}
		case compressDone:
			h.finishCompress(cur)
		}
		if s.ParentID == cur {
			return
		}
		cur = s.ParentID
	}
}

// compressAskEnded handles a chat whose turn ended without calling compress: give up, so the
// banner does not stay forever.
func (h *Hub) compressAskEnded(s Session) {
	if chatBusy(s.Status) {
		return
	}
	h.compressMu.Lock()
	at := h.compressAsked[s.ID]
	h.compressMu.Unlock()
	if !at.IsZero() && time.Since(at) < compressAskGrace {
		return
	}
	if err := h.setCompress(s.ID, "", ""); err == nil {
		h.logActivity(systemActor("compress"), "compress_failed", "chat", s.ID, s.Title,
			map[string]string{"why": "the chat ended its turn without calling compress"})
	}
}

// finishCompress deletes a compressed chat's tree once everything in it is idle again.
func (h *Hub) finishCompress(id string) {
	h.compressMu.Lock()
	defer h.compressMu.Unlock()
	s, err := h.session(id)
	if err != nil || s.CompressState != compressDone {
		return
	}
	busy, tree, err := h.compressBusy(s)
	if err != nil || busy > 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	if err = h.deleteSession(ctx, id, false); err != nil {
		slog.Warn("compress: delete failed", "chat", id, "error", err)
		return
	}
	delete(h.compressAsked, id)
	h.logActivity(agentActor(s), "compress", "chat", id, s.Title, map[string]any{
		"replacement": s.CompressInto, "sub_chats": len(tree),
	})
	if s.Spawn == "task" && s.ParentID != "" {
		go h.runPlan(s.ParentID)
	}
}

// sweepCompress catches compresses a missed event or a restart left waiting.
func (h *Hub) sweepCompress() {
	rows, err := h.records(
		"SELECT id,compress_state FROM sessions WHERE compress_state<>'' AND delete_pending=0")
	if err != nil {
		return
	}
	for _, r := range rows {
		id := r["id"].(string)
		switch r["compress_state"] {
		case compressQueued:
			h.tryCompress(id)
		case compressAsked:
			if s, err := h.session(id); err == nil {
				h.compressAskEnded(s)
			}
		case compressDone:
			h.finishCompress(id)
		}
	}
}

// compressAPI serves POST (start or queue) and DELETE (cancel) on /api/sessions/<id>/compress.
// The browser's confirm dialog is the user's approval.
func (h *Hub) compressAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	if len(parts) != 3 || parts[0] != "sessions" || parts[2] != "compress" ||
		(r.Method != http.MethodPost && r.Method != http.MethodDelete) {
		return false
	}
	s, err := h.session(parts[1])
	if err != nil {
		code := 400
		if err.Error() == "sql: no rows in result set" {
			code = 404
		}
		fail(w, code, err)
		return true
	}
	if r.Method == http.MethodDelete {
		if s.CompressState != compressQueued && s.CompressState != compressAsked {
			fail(w, http.StatusConflict, fmt.Errorf("nothing to cancel"))
			return true
		}
		if err = h.setCompress(s.ID, "", ""); err != nil {
			fail(w, 400, err)
			return true
		}
		respond(w, 200, map[string]bool{"ok": true})
		return true
	}
	if err = h.compressStart(s); err != nil {
		fail(w, http.StatusConflict, err)
		return true
	}
	busy := h.tryCompress(s.ID)
	respond(w, 200, map[string]any{"ok": true, "busy": busy})
	return true
}

// compressStart queues a compress for the chat.
func (h *Hub) compressStart(s Session) error {
	if s.CompressState != "" {
		return fmt.Errorf("this chat is already being compressed")
	}
	var pending bool
	h.db.QueryRow("SELECT delete_pending FROM sessions WHERE id=?", s.ID).Scan(&pending)
	if pending {
		return fmt.Errorf("this chat is being deleted")
	}
	return h.setCompress(s.ID, compressQueued, "")
}

// compressCall serves the compress tool for a chat's agent. The node asks the user on a card
// ("preview", then "confirmed") unless the chat was asked to compress by the hub; "confirmed"
// is never reachable from the chat's socket.
func (h *Hub) compressCall(s Session, method string, raw json.RawMessage) (any, error) {
	var p struct {
		Title   string `json:"title"`
		BriefMD string `json:"brief_md"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, fmt.Errorf("invalid arguments")
	}
	p.Title, p.BriefMD = strings.TrimSpace(p.Title), strings.TrimSpace(p.BriefMD)
	if method == "compress_preview" {
		if s.CompressState == compressAsked {
			return map[string]bool{"asked": true}, nil
		}
		if s.CompressState != "" {
			return nil, fmt.Errorf("this chat is already being compressed")
		}
		tree, err := h.compressTree(s.ID)
		if err != nil {
			return nil, err
		}
		chats := []map[string]any{{"id": s.ID, "title": s.Title, "status": s.Status}}
		for _, c := range tree {
			chats = append(chats, map[string]any{"id": c.ID, "title": c.Title, "status": c.Status})
		}
		return map[string]any{"chats": chats}, nil
	}
	if s.CompressState != compressAsked {
		// The user confirmed on the card: queue it; it runs after this turn ends.
		if err := h.compressStart(s); err != nil {
			return nil, err
		}
		return map[string]string{
			"next": "Compress is queued; end your turn now. This chat will be asked for its " +
				"brief once it and its sub-chats are idle.",
		}, nil
	}
	if p.BriefMD == "" {
		return nil, fmt.Errorf("brief_md is required")
	}
	if len(p.BriefMD) > maxCompressBytes {
		return nil, fmt.Errorf("brief_md must be at most %d bytes; point to files instead",
			maxCompressBytes)
	}
	return h.compressReplace(s, p.Title, p.BriefMD)
}

// compressReplace starts the replacement chat in the old chat's place in the tree.
func (h *Hub) compressReplace(s Session, title, brief string) (any, error) {
	if title == "" {
		title = s.Title
	}
	tree, err := h.compressTree(s.ID)
	if err != nil {
		return nil, err
	}
	var keys []string
	json.Unmarshal(s.TicketKeys, &keys)
	var deps []string
	task := s.Spawn == "task" && s.ParentID != ""
	if task {
		json.Unmarshal(s.DependsOn, &deps)
	}
	child, _, err := h.openChat(
		context.Background(),
		chatRequest{
			ProjectID:      s.ProjectID,
			Agent:          s.Agent,
			Cwd:            s.Cwd,
			Model:          s.Model,
			PermissionMode: s.PermissionMode,
			WorkstreamID:   s.WorkstreamID,
			TicketKeys:     keys,
			RoleID:         s.RoleID,
			MemoryOff:      s.MemoryOff,
			UseMemory:      boolPtr(!s.MemoryOff),
			Title:          title,
			ParentID:       s.ParentID,
			Spawn:          s.Spawn,
			DependsOn:      deps,
			NoRoute:        true,
			Prompt: fmt.Sprintf(
				"This chat replaces %q and its %d sub-chats, which were compressed into this "+
					"brief:\n\n%s\n\nDon't start work. Reply with a 3-line summary of where "+
					"things stand and wait for the user.", s.Title, len(tree), brief),
		},
	)
	if err != nil {
		return nil, err
	}
	if task {
		// The replacement is the task now: same progress, same place in the plan.
		h.planMu.Lock()
		h.execMetadata(false, child.ID,
			"UPDATE sessions SET task_state=?,task_report=? WHERE id=?",
			s.TaskState, s.TaskReport, child.ID)
		h.execMetadata(false, s.ParentID,
			`UPDATE sessions SET depends_on=REPLACE(depends_on,?,?)
			WHERE parent_id=? AND spawn='task'`,
			`"`+s.ID+`"`, `"`+child.ID+`"`, s.ParentID)
		h.planMu.Unlock()
	}
	// The replacement takes the old chat's place: its star, and its spot in the sidebar,
	// which orders chats by creation time.
	h.execMetadata(false, child.ID,
		"UPDATE sessions SET starred=?,created_at=? WHERE id=?",
		s.Starred, s.CreatedAt, child.ID)
	h.scheduleMetadata(metadataKey{id: child.ID})
	if err = h.setCompress(s.ID, compressDone, child.ID); err != nil {
		return nil, err
	}
	return map[string]string{
		"chat_id": child.ID,
		"next":    "Stop here; this chat and its sub-chats will be deleted.",
	}, nil
}
