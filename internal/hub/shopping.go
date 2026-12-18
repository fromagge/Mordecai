package hub

import (
	"database/sql"
	"fmt"
	"net/http"
	"strconv"
	"strings"
)

const (
	maxShoppingText  = 300
	maxShoppingNote  = 2000
	maxShoppingItems = 1000
)

// ShoppingItem is one row of the Personal Shopping list.
type ShoppingItem struct {
	ID        int64  `json:"id"`
	Text      string `json:"text"`
	Note      string `json:"note"`
	Done      bool   `json:"done"`
	CreatedAt string `json:"created_at"`
}

func (h *Hub) shoppingList(project string) ([]ShoppingItem, error) {
	rows, err := h.db.Query(
		"SELECT id,text,note,done,created_at FROM shopping_items WHERE project_id=? ORDER BY done, id DESC",
		project,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ShoppingItem{}
	for rows.Next() {
		var it ShoppingItem
		if err := rows.Scan(&it.ID, &it.Text, &it.Note, &it.Done, &it.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

func (h *Hub) shoppingGet(project string, id int64) (ShoppingItem, error) {
	var it ShoppingItem
	err := h.db.QueryRow(
		"SELECT id,text,note,done,created_at FROM shopping_items WHERE project_id=? AND id=?",
		project, id,
	).Scan(&it.ID, &it.Text, &it.Note, &it.Done, &it.CreatedAt)
	return it, err
}

func (h *Hub) shoppingAdd(project, text, note string) (ShoppingItem, error) {
	text, note = strings.TrimSpace(text), strings.TrimSpace(note)
	if text == "" || len(text) > maxShoppingText || len(note) > maxShoppingNote {
		return ShoppingItem{}, fmt.Errorf("item needs text (up to %d characters)", maxShoppingText)
	}
	var n int
	h.db.QueryRow("SELECT COUNT(*) FROM shopping_items WHERE project_id=?", project).Scan(&n)
	if n >= maxShoppingItems {
		return ShoppingItem{}, fmt.Errorf("shopping list is full")
	}
	res, err := h.db.Exec(
		"INSERT INTO shopping_items(project_id,text,note) VALUES(?,?,?)", project, text, note,
	)
	if err != nil {
		return ShoppingItem{}, err
	}
	id, _ := res.LastInsertId()
	return h.shoppingGet(project, id)
}

// shoppingUpdate changes only the fields that are present.
func (h *Hub) shoppingUpdate(project string, id int64, text, note *string, done *bool) (ShoppingItem, error) {
	it, err := h.shoppingGet(project, id)
	if err != nil {
		return it, err
	}
	if text != nil {
		if t := strings.TrimSpace(*text); t != "" && len(t) <= maxShoppingText {
			it.Text = t
		} else {
			return it, fmt.Errorf("item needs text (up to %d characters)", maxShoppingText)
		}
	}
	if note != nil {
		if len(*note) > maxShoppingNote {
			return it, fmt.Errorf("note too long")
		}
		it.Note = strings.TrimSpace(*note)
	}
	if done != nil {
		it.Done = *done
	}
	_, err = h.db.Exec(
		"UPDATE shopping_items SET text=?,note=?,done=? WHERE project_id=? AND id=?",
		it.Text, it.Note, it.Done, project, id,
	)
	return it, err
}

// shoppingAPI serves /api/shopping for the Personal project:
// GET list, POST {text,note}, PATCH /{id} {text,note,done}, DELETE /{id}, DELETE ?done=1 (clear ticked).
func (h *Hub) shoppingAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	if parts[0] != "shopping" || len(parts) > 2 {
		return false
	}
	project := h.researchProject()
	var id int64
	one := len(parts) == 2 && parts[1] != ""
	if one {
		var perr error
		if id, perr = strconv.ParseInt(parts[1], 10, 64); perr != nil {
			fail(w, 404, fmt.Errorf("not found"))
			return true
		}
	}
	var result any
	var err error
	switch {
	case !one && r.Method == "GET":
		if project == "" {
			result = []ShoppingItem{}
			break
		}
		result, err = h.shoppingList(project)
	case project == "":
		fail(w, 400, fmt.Errorf("no Personal project"))
		return true
	case !one && r.Method == "POST":
		var body struct{ Text, Note string }
		if err = decode(w, r, &body); err == nil {
			if result, err = h.shoppingAdd(project, body.Text, body.Note); err != nil {
				fail(w, 400, err)
				return true
			}
		}
	case !one && r.Method == "DELETE" && r.URL.Query().Get("done") == "1":
		_, err = h.db.Exec("DELETE FROM shopping_items WHERE project_id=? AND done=1", project)
		result = map[string]bool{"ok": err == nil}
	case one && r.Method == "PATCH":
		var body struct {
			Text *string `json:"text"`
			Note *string `json:"note"`
			Done *bool   `json:"done"`
		}
		if err = decode(w, r, &body); err == nil {
			var it ShoppingItem
			if it, err = h.shoppingUpdate(project, id, body.Text, body.Note, body.Done); err != nil && err != sql.ErrNoRows {
				fail(w, 400, err)
				return true
			}
			result = it
		}
	case one && r.Method == "DELETE":
		var res sql.Result
		if res, err = h.db.Exec("DELETE FROM shopping_items WHERE project_id=? AND id=?", project, id); err == nil {
			if n, _ := res.RowsAffected(); n == 0 {
				err = sql.ErrNoRows
			}
		}
		result = map[string]bool{"ok": err == nil}
	default:
		return false
	}
	switch {
	case err == sql.ErrNoRows:
		fail(w, 404, fmt.Errorf("not found"))
	case err != nil:
		fail(w, 500, err)
	default:
		respond(w, 200, result)
	}
	return true
}
