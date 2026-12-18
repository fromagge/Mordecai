package hub

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

const (
	maxModelImages     = 5
	maxModelImageBytes = 5 << 20
	maxModelImageTotal = 20 << 20
	knowledgeForTicket = 4000
)

func (h *Hub) startTicketJob(id string) {
	k := &h.knowledgeJobs
	t, err := h.workTicket(id)
	if err != nil || t.Status != "processing" {
		return
	}
	p, err := h.project(t.ProjectID)
	if err != nil {
		return
	}
	h.mu.Lock()
	online := h.nodes[p.NodeID] != nil
	h.mu.Unlock()
	k.mu.Lock()
	if k.ctx == nil || k.ctx.Err() != nil {
		k.mu.Unlock()
		return
	}
	if k.tickets[id] > 0 {
		k.tickets[id] = 2
		k.mu.Unlock()
		return
	}
	if !online {
		k.mu.Unlock()
		h.setTicketNote(id, "Waiting for "+p.NodeID+" to come online")
		return
	}
	k.tickets[id] = 1
	j := Job{
		created:   time.Now().UnixNano(),
		ID:        newID(),
		Kind:      "ticket",
		ProjectID: t.ProjectID,
		Status:    "running",
		Message:   t.Key,
	}
	k.jobs[j.ID] = j
	k.wg.Add(1)
	k.mu.Unlock()
	h.publishJob(j)
	go func(j Job) {
		defer k.wg.Done()
		defer recoverJob("ticket job")
		err := h.processWorkTicket(context.WithValue(k.ctx, usageJobID{}, j.ID), id)
		if err != nil && k.ctx.Err() == nil {
			slog.Warn("ticket processing failed", "ticket", id, "error", err)
			h.failWorkTicket(id, err)
		}
		k.mu.Lock()
		again := k.tickets[id] == 2
		delete(k.tickets, id)
		k.mu.Unlock()
		if k.ctx.Err() != nil {
			err = nil
		}
		h.finishJob(&j, err)
		if again && k.ctx.Err() == nil {
			h.db.Exec("UPDATE work_tickets SET status='processing',error='' WHERE id=?", id)
			h.publishWorkTicket(id)
			h.startTicketJob(id)
		}
	}(j)
}

func (h *Hub) resumeTickets() {
	rows, err := h.db.Query("SELECT id FROM work_tickets WHERE status='processing'")
	if err != nil {
		return
	}
	ids := []string{}
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	for _, id := range ids {
		h.startTicketJob(id)
	}
}

func (h *Hub) setTicketNote(id, note string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	res, err := h.db.Exec(
		"UPDATE work_tickets SET error=?,updated_at=? WHERE id=? AND status='processing' AND error<>?",
		note,
		nowNano(),
		id,
		note,
	)
	if err == nil {
		if n, _ := res.RowsAffected(); n > 0 {
			h.broadcastWorkTicket(id)
		}
	}
}

func (h *Hub) failWorkTicket(id string, cause error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, err := h.db.Exec(
		"UPDATE work_tickets SET status='failed',error=?,updated_at=? WHERE id=?",
		cause.Error(), nowNano(), id,
	); err == nil {
		h.broadcastWorkTicket(id)
	}
}

func (h *Hub) reprocessWorkTicket(project, id string) (WorkTicket, error) {
	t, err := h.workTicketDetail(project, id)
	if err != nil {
		return t, err
	}
	if len(t.Inputs) == 0 {
		return t, fmt.Errorf("this ticket has no inputs to process")
	}
	h.mu.Lock()
	_, err = h.db.Exec(
		"UPDATE work_tickets SET status='processing',error='',updated_at=? WHERE id=?",
		nowNano(), id,
	)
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

func (h *Hub) blobBytes(id string) ([]byte, error) {
	return os.ReadFile(filepath.Join(h.Config.DataDir, "images", id))
}

func (h *Hub) transcribeInputs(ctx context.Context, inputs []WorkTicketInput) error {
	for _, in := range inputs {
		if in.Kind != "audio" || in.Transcript != "" {
			continue
		}
		text, err := h.transcribe(ctx, in.BlobID, in.MediaType)
		status, detail := "done", ""
		switch {
		case ctx.Err() != nil:
			return ctx.Err()
		case errors.Is(err, errNoTranscriber):
			status, detail = "unavailable", "Transcription not set up"
		case err != nil:
			status, detail = "failed", err.Error()
		}
		h.mu.Lock()
		h.db.Exec(
			`UPDATE work_ticket_inputs
			SET transcript=?,transcript_status=?,transcript_error=? WHERE id=?`,
			text, status, detail, in.ID,
		)
		h.touchWorkTicket(in.TicketID)
		h.broadcastWorkTicket(in.TicketID)
		h.mu.Unlock()
	}
	return nil
}

func ticketModelInput(
	p Project, t WorkTicket, inputs []WorkTicketInput, knowledge string, images []string,
) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Project: %s\nTicket key: %s\n", p.Name, t.Key)
	if strings.TrimSpace(knowledge) != "" {
		fmt.Fprintf(&b, "\nProject knowledge:\n%s\n", clip(knowledge, knowledgeForTicket))
	}
	for _, in := range inputs {
		switch {
		case in.Kind == "text":
			fmt.Fprintf(&b, "\nWritten context:\n%s\n", in.Text)
		case in.Kind == "audio" && strings.TrimSpace(in.Transcript) != "":
			fmt.Fprintf(&b, "\nVoice note transcript (%.0f s):\n%s\n", in.Duration, in.Transcript)
		case in.Kind == "audio":
			fmt.Fprintf(&b, "\nA voice note was recorded but could not be transcribed.\n")
		}
	}
	if len(images) > 0 {
		b.WriteString("\nScreenshots (view each with the Read tool):\n")
		for _, name := range images {
			fmt.Fprintf(&b, "- %s\n", name)
		}
	}
	if strings.TrimSpace(t.BodyMD) != "" {
		fmt.Fprintf(
			&b, "\nCurrent version of the ticket, which the person may have edited; "+
				"keep their changes unless the capture contradicts them:\nTitle: %s\n%s\n",
			t.Title, clip(t.BodyMD, 12000),
		)
	}
	return b.String()
}

func modelImageNames(h *Hub, inputs []WorkTicketInput) ([]proto.Image, []string, error) {
	images := []proto.Image{}
	names := []string{}
	total := 0
	for _, in := range inputs {
		if in.Kind != "image" || len(images) >= maxModelImages {
			continue
		}
		b, err := h.blobBytes(in.BlobID)
		if err != nil {
			return nil, nil, err
		}
		if len(b) > maxModelImageBytes || total+len(b) > maxModelImageTotal {
			continue
		}
		total += len(b)
		images = append(images, proto.Image{
			MediaType: in.MediaType,
			DataB64:   base64.StdEncoding.EncodeToString(b),
		})
		names = append(names, fmt.Sprintf("image-%d", len(images)))
	}
	return images, names, nil
}

type ticketResult struct {
	Title    string   `json:"title"`
	Type     string   `json:"type"`
	Priority string   `json:"priority"`
	Labels   []string `json:"labels"`
	BodyMD   string   `json:"body_md"`
}

func (h *Hub) processWorkTicket(ctx context.Context, id string) error {
	t, err := h.workTicket(id)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return err
	}
	p, err := h.project(t.ProjectID)
	if err != nil {
		return err
	}
	inputs, err := h.workTicketInputs(id)
	if err != nil {
		return err
	}
	if err = h.transcribeInputs(ctx, inputs); err != nil {
		return err
	}
	if inputs, err = h.workTicketInputs(id); err != nil {
		return err
	}
	usable, audioProblem := 0, ""
	for _, in := range inputs {
		switch {
		case in.Kind == "audio" && strings.TrimSpace(in.Transcript) != "":
			usable++
		case in.Kind == "audio" && in.TranscriptStatus == "failed":
			audioProblem = in.TranscriptError
		case in.Kind == "audio" && in.TranscriptStatus == "unavailable":
			audioProblem = "Transcription not set up"
		case in.Kind == "image", in.Kind == "text" && strings.TrimSpace(in.Text) != "":
			usable++
		}
	}
	if usable == 0 {
		if audioProblem != "" {
			return fmt.Errorf("%s; add a screenshot or some context and reprocess", audioProblem)
		}
		return fmt.Errorf("nothing to process")
	}
	images, names, err := modelImageNames(h, inputs)
	if err != nil {
		return err
	}
	var knowledge string
	h.db.QueryRow("SELECT notes_md FROM notes WHERE project_id=?", p.ID).Scan(&knowledge)
	params := map[string]any{
		"agent":       h.analysisAgent(p.NodeID, p.DefaultAgent, p.DefaultAgent),
		"model":       p.AnalysisModel,
		"system":      ticketPrompt,
		"input":       ticketModelInput(p, t, inputs, knowledge, names),
		"json_schema": ticketSchema,
	}
	if len(images) > 0 {
		params["images"] = images
	}
	raw, err := h.analyzeCall(
		withUsage(ctx, p.ID, "ticket"),
		p.NodeID,
		proto.Message{Type: "rpc", Method: "analyze", Params: proto.Raw(params)},
	)
	if err != nil {
		return err
	}
	var reply struct {
		Result ticketResult `json:"result"`
	}
	if err = json.Unmarshal(raw, &reply); err != nil {
		return err
	}
	r := reply.Result
	r.Title = strings.TrimSpace(r.Title)
	if r.Title == "" || strings.TrimSpace(r.BodyMD) == "" {
		return fmt.Errorf("the model returned an empty ticket")
	}
	r.Title = clip(r.Title, 300)
	r.BodyMD = clip(r.BodyMD, maxTicketBody)
	if !oneOf(r.Type, ticketTypes) {
		r.Type = "task"
	}
	if !oneOf(r.Priority, ticketPriorities) {
		r.Priority = "medium"
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	tx, err := h.db.Begin()
	if err != nil {
		return err
	}
	_, err = tx.Exec(
		`UPDATE work_tickets
		SET title=?,type=?,priority=?,labels=?,body_md=?,status='ready',error='',updated_at=?
		WHERE id=?`,
		r.Title, r.Type, r.Priority, string(proto.Raw(cleanLabels(r.Labels))), r.BodyMD,
		nowNano(), id,
	)
	if err == nil && t.BodyMD == "" && t.Column == "backlog" {
		err = placeWorkTicket(tx, t.ProjectID, id, "ready", nil)
	}
	if err == nil {
		err = tx.Commit()
	} else {
		tx.Rollback()
	}
	if err != nil {
		return err
	}
	h.broadcastWorkTicket(id)
	return nil
}

func ticketMarkdown(t WorkTicket) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# %s: %s\n\n", t.Key, t.Title)
	fmt.Fprintf(&b, "Type: %s · Priority: %s", t.Type, t.Priority)
	if len(t.Labels) > 0 {
		fmt.Fprintf(&b, " · Labels: %s", strings.Join(t.Labels, ", "))
	}
	b.WriteString("\n\n")
	b.WriteString(strings.TrimSpace(t.BodyMD))
	return b.String()
}

func (h *Hub) startWorkTicketChat(ctx context.Context, project, id string) (Session, error) {
	t, err := h.workTicketDetail(project, id)
	if err != nil {
		return Session{}, err
	}
	if t.Status == "processing" {
		return Session{}, fmt.Errorf("the ticket is still being processed")
	}
	if strings.TrimSpace(t.BodyMD) == "" {
		return Session{}, fmt.Errorf("the ticket has no description yet")
	}
	images, _, err := modelImageNames(h, t.Inputs)
	if err != nil {
		return Session{}, err
	}
	prompt := ticketMarkdown(t)
	if len(images) > 0 {
		prompt += fmt.Sprintf(
			"\n\nThe %d screenshot(s) from the original capture are attached.",
			len(images),
		)
	}
	s, bad, err := h.openChat(ctx, chatRequest{
		ProjectID: project,
		Prompt:    prompt,
		Images:    images,
		Title:     t.Key + ": " + t.Title,
	})
	if err != nil {
		if bad || s.ID == "" {
			return s, err
		}
	}
	if s.ID == "" {
		return s, err
	}
	h.mu.Lock()
	tx, e := h.db.Begin()
	if e == nil {
		_, e = tx.Exec(
			"UPDATE work_tickets SET session_id=?,updated_at=? WHERE id=?",
			s.ID,
			nowNano(),
			id,
		)
		if e == nil {
			e = placeWorkTicket(tx, project, id, "in_progress", nil)
		}
		if e == nil {
			e = tx.Commit()
		} else {
			tx.Rollback()
		}
	}
	if e == nil {
		h.broadcastWorkTicket(id)
	}
	h.mu.Unlock()
	if e != nil {
		return s, e
	}
	return s, err
}
