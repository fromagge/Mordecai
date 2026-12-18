package hub

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
)

func patchFields(dst any, fields map[string]json.RawMessage, allowed string) error {
	var current map[string]json.RawMessage
	b, _ := json.Marshal(dst)
	json.Unmarshal(b, &current)
	for key, value := range fields {
		if !strings.Contains("|"+allowed+"|", "|"+key+"|") {
			return fmt.Errorf("field %s is not editable", key)
		}
		if string(value) == "null" {
			return fmt.Errorf("field %s cannot be null", key)
		}
		current[key] = value
	}
	b, _ = json.Marshal(current)
	return json.Unmarshal(b, dst)
}
func (h *Hub) memoryAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	method := r.Method
	var result any
	var err error
	status := 200
	project := ""
	mutation := false
	switch {
	case len(parts) == 3 && parts[0] == "sessions" && parts[2] == "injected" && method == "GET":
		var s Session
		s, err = h.session(parts[1])
		if err == nil {
			var preview Injection
			preview, err = h.memoryContext(s)
			if err == nil {
				var keys []string
				json.Unmarshal(s.TicketKeys, &keys)
				base := s.SystemAppend
				if s.Source == "imported" {
					var notes string
					h.db.QueryRow("SELECT notes_md FROM notes WHERE project_id=?", s.ProjectID).
						Scan(&notes)
					if notes != "" {
						base += "\n\n" + notes
					}
				}
				result = map[string]any{
					"scopes":     preview.Scopes,
					"role_id":    preview.RoleID,
					"memory_ids": preview.MemoryIDs,
					"bytes":      preview.Bytes,
					"text":       preview.Text,
					"system_append": h.composeContextWithMemory(
						s.ProjectID,
						s.WorkstreamID,
						keys,
						s.ID,
						base,
						preview,
					),
				}
			}
		}
	case len(parts) == 3 && parts[0] == "projects" && parts[2] == "agents" && method == "GET":
		days := 7
		switch r.URL.Query().Get("days") {
		case "", "7":
		case "14":
			days = 14
		case "30":
			days = 30
		default:
			err = fmt.Errorf("days must be 7, 14 or 30")
		}
		if err == nil {
			result, err = h.projectAgents(parts[1], days)
		}
	case len(parts) == 3 && parts[0] == "sessions" && parts[2] == "media" && method == "GET":
		if _, err = h.session(parts[1]); err == nil {
			result, err = h.sessionMedia(parts[1])
		}
	case len(parts) == 4 && parts[0] == "projects" && parts[2] == "memory" &&
		(parts[3] == "generate" || parts[3] == "import-cli") && method == "POST":
		project = parts[1]
		if _, err = h.project(project); err == nil {
			if parts[3] == "generate" {
				result, err = h.startMemory(project, true)
			} else {
				var body struct {
					Agent string `json:"agent"`
				}
				if r.ContentLength != 0 {
					err = decode(w, r, &body)
				}
				if err == nil {
					result, err = h.startMemoryImport(project, body.Agent)
				}
			}
		}
		status = 202
	case len(parts) == 3 && parts[0] == "projects" && (parts[2] == "memory" || parts[2] == "roles"):
		project = parts[1]
		if _, err = h.project(project); err != nil {
			break
		}
		switch method {
		case "GET":
			if parts[2] == "memory" {
				q := r.URL.Query()
				var list []Memory
				list, err = h.memories(
					project,
					q.Get("scope"),
					q.Get("workstream_id"),
					q.Get("session_id"),
					q.Get("q"),
				)
				if err == nil {
					flags := h.memoryFlags(project)
					for i := range list {
						list[i].SimilarIDs = append(list[i].SimilarIDs, flags[list[i].ID].Similar...)
						list[i].ConflictIDs = append(list[i].ConflictIDs, flags[list[i].ID].Conflicts...)
					}
					result = list
				}
			} else {
				result, err = h.roles(project)
			}
		case "POST":
			var body map[string]json.RawMessage
			err = decode(w, r, &body)
			if err != nil {
				break
			}
			if parts[2] == "memory" {
				m := Memory{
					ProjectID:  project,
					Scope:      "project",
					Kind:       "fact",
					Enabled:    true,
					Confidence: 1,
					Source:     "user",
				}
				err = patchFields(
					&m,
					body,
					"scope|workstream_id|session_id|kind|title|body_md|"+
						"source_session_ids|pinned|enabled|confidence",
				)
				if err == nil {
					result, err = h.saveMemory(m, true)
				}
			} else {
				role := Role{ProjectID: project, Enabled: true, Source: "user"}
				err = patchFields(
					&role,
					body,
					"name|description|instructions_md|workstream_ids|is_project_default|enabled",
				)
				if err == nil {
					result, err = h.saveRole(role, true)
				}
			}
			status = 201
			mutation = true
		default:
			err = fmt.Errorf("unsupported method")
		}
	case len(parts) == 2 && (parts[0] == "memory" || parts[0] == "roles") &&
		(method == "PATCH" || method == "DELETE"):
		if parts[0] == "memory" {
			var m Memory
			m, err = h.memory(parts[1])
			if err != nil {
				break
			}
			project = m.ProjectID
			if method == "DELETE" {
				err = h.deleteMemory(m)
				if err == nil {
					h.memoryPush(project, false)
				}
				result = map[string]bool{"ok": err == nil}
			} else {
				var body map[string]json.RawMessage
				err = decode(w, r, &body)
				if err == nil {
					err = patchFields(
						&m,
						body,
						"scope|workstream_id|session_id|kind|title|body_md|"+
							"source_session_ids|pinned|enabled|confidence",
					)
				}
				if err == nil {
					result, err = h.saveMemory(m, true)
				}
			}
		} else {
			var role Role
			role, err = h.role(parts[1])
			if err != nil {
				break
			}
			project = role.ProjectID
			if method == "DELETE" {
				tx, e := h.db.Begin()
				err = e
				if err == nil {
					_, err = tx.Exec(
						`INSERT INTO session_role_log(session_id,role_id,role_name,at,by)
						SELECT id,'','',?,'role deleted' FROM sessions WHERE role_id=?`,
						now(), role.ID,
					)
					if err == nil {
						_, err = tx.Exec("UPDATE sessions SET role_id='' WHERE role_id=?", role.ID)
					}
					if err == nil {
						_, err = tx.Exec("DELETE FROM roles WHERE id=?", role.ID)
					}
					if err == nil {
						err = tx.Commit()
					} else {
						tx.Rollback()
					}
				}
				if err == nil {
					h.memoryPush(project, true)
					h.mu.Lock()
					sessions, _ := h.sessionList(project, "")
					for _, s := range sessions {
						h.scheduleMetadata(metadataKey{id: s.ID})
					}
					h.mu.Unlock()
				}
				result = map[string]bool{"ok": err == nil}
			} else {
				var body map[string]json.RawMessage
				err = decode(w, r, &body)
				if err == nil {
					err = patchFields(
						&role,
						body,
						"name|description|instructions_md|workstream_ids|is_project_default|enabled",
					)
				}
				if err == nil {
					result, err = h.saveRole(role, true)
				}
			}
		}
		mutation = true
	default:
		return false
	}
	if err == nil && mutation {
		err = h.writeKnowledge(project)
	}
	if err != nil {
		status = 400
		if err == sql.ErrNoRows {
			status = 404
		}
		fail(w, status, err)
	} else {
		respond(w, status, result)
	}
	return true
}
