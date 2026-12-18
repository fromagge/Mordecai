package hub

import (
	"database/sql"
	"fmt"
	"net/http"
	"strings"
)

func (h *Hub) youAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	method := r.Method
	var result any
	var err error
	status := 200
	mutation := false
	switch {
	case len(parts) == 1 && parts[0] == "you" && method == "GET":
		result, err = h.youState()
	case len(parts) == 1 && parts[0] == "you" && method == "POST":
		var body struct {
			Kind   string `json:"kind"`
			Title  string `json:"title"`
			BodyMD string `json:"body_md"`
		}
		if err = decode(w, r, &body); err != nil {
			break
		}
		var m YouMemory
		var created bool
		m, created, err = h.youInsert(
			YouMemory{Kind: body.Kind, Title: body.Title, BodyMD: body.BodyMD, Source: "user"},
		)
		if err == nil && !created {
			err = fmt.Errorf("something similar is already in your list")
		}
		result, status, mutation = m, 201, true
	case len(parts) == 2 && parts[0] == "you" && parts[1] == "setup" && method == "POST":
		var body struct {
			ReplyStyle string `json:"reply_style"`
			Work       string `json:"work"`
			Tools      string `json:"tools"`
		}
		if err = decode(w, r, &body); err != nil {
			break
		}
		result, err = h.youSetup(body.ReplyStyle, body.Work, body.Tools)
		status, mutation = 201, true
	case len(parts) == 3 && parts[0] == "you" && parts[1] == "suggestions" && method == "POST" &&
		(parts[2] == "accept" || parts[2] == "dismiss"):
		var body struct {
			Key string `json:"key"`
			ID  string `json:"id"`
		}
		if err = decode(w, r, &body); err != nil {
			break
		}
		if body.Key == "" {
			body.Key = body.ID
		}
		if parts[2] == "accept" {
			result, err = h.youAccept(body.Key)
		} else {
			err = h.youDismiss(body.Key)
			result = map[string]bool{"ok": err == nil}
		}
		mutation = true
	case len(parts) == 2 && parts[0] == "you" && (method == "PATCH" || method == "DELETE"):
		if method == "DELETE" {
			h.knowledgeJobs.memoryMu.Lock()
			var res sql.Result
			res, err = h.db.Exec("DELETE FROM you_memories WHERE id=?", parts[1])
			h.knowledgeJobs.memoryMu.Unlock()
			if err == nil {
				if n, _ := res.RowsAffected(); n == 0 {
					err = sql.ErrNoRows
				}
			}
			result = map[string]bool{"ok": err == nil}
			mutation = true
			break
		}
		var body struct {
			Title   *string `json:"title"`
			BodyMD  *string `json:"body_md"`
			Enabled *bool   `json:"enabled"`
		}
		if err = decode(w, r, &body); err != nil {
			break
		}
		result, err = h.youUpdate(parts[1], body.Title, body.BodyMD, body.Enabled)
		mutation = true
	case len(parts) == 3 && parts[0] == "projects" && parts[2] == "role-proposals" &&
		method == "GET":
		if _, err = h.project(parts[1]); err == nil {
			result, err = h.roleProposals("project_id=?", parts[1])
		}
	case len(parts) == 3 && parts[0] == "role-proposals" && parts[2] == "accept" &&
		method == "POST":
		var p RoleProposal
		if p, err = h.roleProposal(parts[1]); err == nil {
			if err = h.acceptProposal(parts[1]); err == nil {
				h.memoryPush(p.ProjectID, true)
				h.writeKnowledge(p.ProjectID)
			}
		}
		result = map[string]bool{"ok": err == nil}
	case len(parts) == 2 && parts[0] == "role-proposals" && method == "DELETE":
		var p RoleProposal
		if p, err = h.roleProposal(parts[1]); err == nil {
			_, err = h.db.Exec("DELETE FROM role_proposals WHERE id=?", parts[1])
			h.memoryPush(p.ProjectID, true)
		}
		result = map[string]bool{"ok": err == nil}
	default:
		return false
	}
	if err != nil {
		status = 400
		if err == sql.ErrNoRows {
			status = 404
		}
		fail(w, status, err)
		return true
	}
	if mutation {
		h.youPush()
	}
	respond(w, status, result)
	return true
}
