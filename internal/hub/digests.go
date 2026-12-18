package hub

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"

	"github.com/example/switchboard/internal/proto"
)

type digestTarget struct {
	kind, id, name, description, status, hash, digest string
}

func digestSessions(t digestTarget, sessions []Session) ([]Session, bool) {
	matched := []Session{}
	primary := false
	for _, s := range sessions {
		match := s.WorkstreamID == t.id
		if t.kind == "ticket" {
			var keys []string
			json.Unmarshal(s.TicketKeys, &keys)
			match = false
			for i, key := range keys {
				if key == t.id {
					match = true
					if i == 0 {
						primary = true
					}
					break
				}
			}
		}
		if match {
			matched = append(matched, s)
		}
	}
	sort.Slice(matched, func(i, j int) bool {
		if matched[i].UpdatedAt == matched[j].UpdatedAt {
			return matched[i].ID < matched[j].ID
		}
		return matched[i].UpdatedAt > matched[j].UpdatedAt
	})
	return matched, t.kind == "workstream" || primary || len(matched) >= 2
}
func deterministicDigest(t digestTarget, sessions []Session) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# %s\n\n", t.name)
	if t.description != "" {
		fmt.Fprintf(&b, "%s\n\n", t.description)
	}
	if t.status != "" {
		fmt.Fprintf(&b, "Status: %s\n\n", t.status)
	}
	b.WriteString("## Chats\n\n")
	if len(sessions) == 0 {
		b.WriteString("No chats yet.\n")
	}
	for _, s := range sessions {
		date := clip(s.UpdatedAt, 10)
		fmt.Fprintf(&b, "- %s — %s (%s)", date, s.Title, s.ID)
		if s.Summary != "" {
			fmt.Fprintf(&b, ": %s", s.Summary)
		}
		b.WriteByte('\n')
	}
	return b.String()
}
func (h *Hub) digestTargets(project string) ([]digestTarget, error) {
	ws, err := h.workstreams(project)
	if err != nil {
		return nil, err
	}
	targets := []digestTarget{}
	for _, w := range ws {
		var hash string
		if err = h.db.QueryRow(
			"SELECT digest_input_hash FROM workstreams WHERE id=?",
			w.ID,
		).Scan(&hash); err != nil {
			return nil, err
		}
		targets = append(
			targets,
			digestTarget{
				kind:        "workstream",
				id:          w.ID,
				name:        w.Name,
				description: w.Description,
				hash:        hash,
				digest:      w.DigestMD,
			},
		)
	}
	tickets, err := h.records(
		`SELECT key,summary,status,digest_md,digest_input_hash
		FROM tickets
		WHERE project_id=?
		ORDER BY key`,
		project,
	)
	if err != nil {
		return nil, err
	}
	for _, t := range tickets {
		targets = append(
			targets,
			digestTarget{
				kind:        "ticket",
				id:          t["key"].(string),
				name:        t["key"].(string),
				description: t["summary"].(string),
				status:      t["status"].(string),
				hash:        t["digest_input_hash"].(string),
				digest:      t["digest_md"].(string),
			},
		)
	}
	return targets, nil
}
func (h *Hub) digestOne(ctx context.Context, p Project, t digestTarget, sessions []Session) error {
	matched, llm := digestSessions(t, sessions)
	fallback := deterministicDigest(t, matched)
	agent := p.DefaultAgent
	var b strings.Builder
	b.WriteString(fallback)
	analyzed := false
	for _, s := range matched {
		var raw string
		err := h.db.QueryRow(
			"SELECT result FROM session_analysis WHERE session_id=? AND status='done'",
			s.ID,
		).
			Scan(&raw)
		if err == nil {
			fmt.Fprintf(&b, "\nChat %s\n%s\n", s.ID, raw)
			agent = s.Agent
			analyzed = true
		} else if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
	}
	useLLM := llm && analyzed
	input := headTail(b.String(), 60000)
	sum := sha256.Sum256(proto.Raw([]any{b.String(), useLLM, p.DigestModel, agent, digestPrompt}))
	hash := hex.EncodeToString(sum[:])
	if hash == t.hash && strings.TrimSpace(t.digest) != "" {
		return nil
	}
	digest := fallback
	if useLLM {
		raw, e := h.analyzeCall(
			withUsage(ctx, p.ID, "digest"),
			p.NodeID,
			proto.Message{
				Type:   "rpc",
				Method: "analyze",
				Params: proto.Raw(
					map[string]any{
						"agent":  agent,
						"model":  p.DigestModel,
						"system": digestPrompt,
						"input":  input,
						"json_schema": json.RawMessage(
							`{"type":"object","properties":{"digest_md":{"type":"string"}},` +
								`"required":["digest_md"],"additionalProperties":false}`,
						),
					},
				),
			},
		)
		if e != nil {
			return e
		}
		var response struct {
			Result struct {
				Digest string `json:"digest_md"`
			} `json:"result"`
		}
		if e = json.Unmarshal(raw, &response); e != nil {
			return e
		}
		if strings.TrimSpace(response.Result.Digest) == "" {
			return fmt.Errorf("empty digest for %s", t.name)
		}
		digest = response.Result.Digest
	}
	table, key := "workstreams", "id"
	if t.kind == "ticket" {
		table, key = "tickets", "key"
	}
	_, err := h.db.Exec(
		"UPDATE "+table+" SET digest_md=?,digest_updated_at=?,digest_input_hash=? "+
			"WHERE "+key+"=? AND project_id=?",
		digest,
		now(),
		hash,
		t.id,
		p.ID,
	)
	return err
}
func (h *Hub) digestProject(ctx context.Context, project string, j *Job) error {
	p, err := h.project(project)
	if err != nil {
		return err
	}
	sessions, err := h.sessionList(project, "")
	if err != nil {
		return err
	}
	targets, err := h.digestTargets(project)
	if err != nil {
		return err
	}
	if err = h.writeKnowledge(project); err != nil {
		return err
	}
	j.Total = len(targets)
	h.publishJob(*j)
	var wg sync.WaitGroup
	var mu sync.Mutex
	var firstErr error
	queue := make(chan digestTarget)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for t := range queue {
				e := h.digestOne(ctx, p, t, sessions)
				mu.Lock()
				if e != nil && firstErr == nil {
					firstErr = e
				}
				j.Done++
				h.publishJob(*j)
				mu.Unlock()
			}
		}()
	}
	for _, t := range targets {
		queue <- t
	}
	close(queue)
	wg.Wait()
	if err = h.writeKnowledge(project); err != nil {
		return err
	}
	return firstErr
}
