package hub

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
)

const (
	maxRecipeBytes    = 64 << 10
	maxProjectRecipes = 2000
)

// RecipeSummary is one row of GET /api/recipes.
type RecipeSummary struct {
	Slug      string `json:"slug"`
	Title     string `json:"title"`
	Subtitle  string `json:"subtitle"`
	Image     string `json:"image"`
	Serves    string `json:"serves"`
	Prep      string `json:"prep"`
	Cook      string `json:"cook"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

// Recipe is GET /api/recipes/{slug}: the summary plus the card JSON.
type Recipe struct {
	RecipeSummary
	Data json.RawMessage `json:"data"`
}

// recipeFields reads the card fields the list shows; the rest of the JSON is kept as is.
type recipeFields struct {
	Title       string          `json:"title"`
	Subtitle    string          `json:"subtitle"`
	Image       string          `json:"image"`
	Serves      json.RawMessage `json:"serves"`
	Prep        string          `json:"prep"`
	Cook        string          `json:"cook"`
	Ingredients json.RawMessage `json:"ingredients"`
	Steps       json.RawMessage `json:"steps"`
}

func rawText(raw json.RawMessage) string {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	return strings.Trim(strings.TrimSpace(string(raw)), `"`)
}

func parseRecipeData(raw json.RawMessage) (recipeFields, error) {
	var f recipeFields
	if len(raw) == 0 || len(raw) > maxRecipeBytes {
		return f, fmt.Errorf("recipe must be a JSON object up to 64 KB")
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return f, fmt.Errorf("recipe must be a JSON object: %v", err)
	}
	f.Title = strings.TrimSpace(f.Title)
	var list []json.RawMessage
	switch {
	case f.Title == "":
		return f, fmt.Errorf("recipe needs a title")
	case json.Unmarshal(f.Ingredients, &list) != nil || len(list) == 0:
		return f, fmt.Errorf("recipe needs ingredients (a list)")
	case json.Unmarshal(f.Steps, &list) != nil || len(list) == 0:
		return f, fmt.Errorf("recipe needs steps (a list)")
	}
	return f, nil
}

// recipeSave stores a recipe, replacing one with the same title (slug).
func (h *Hub) recipeSave(project, session string, raw json.RawMessage) (Recipe, error) {
	f, err := parseRecipeData(raw)
	if err != nil {
		return Recipe{}, err
	}
	var compact strings.Builder
	enc := json.NewEncoder(&compact)
	enc.SetEscapeHTML(false)
	var v any
	json.Unmarshal(raw, &v)
	enc.Encode(v)
	key := slug(f.Title)
	_, err = h.db.Exec(
		"INSERT INTO recipes(project_id,slug,title,data,session_id) VALUES(?,?,?,?,?) "+
			"ON CONFLICT(project_id,slug) DO UPDATE SET title=excluded.title,data=excluded.data,"+
			"session_id=excluded.session_id,updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')",
		project, key, f.Title, strings.TrimSpace(compact.String()), session,
	)
	if err != nil {
		return Recipe{}, err
	}
	return h.recipeGet(project, key)
}

func scanRecipe(row interface{ Scan(...any) error }) (Recipe, error) {
	var r Recipe
	var data string
	if err := row.Scan(&r.Slug, &r.Title, &data, &r.CreatedAt, &r.UpdatedAt); err != nil {
		return r, err
	}
	r.Data = json.RawMessage(data)
	var f recipeFields
	json.Unmarshal(r.Data, &f)
	r.Subtitle, r.Image, r.Prep, r.Cook = f.Subtitle, f.Image, f.Prep, f.Cook
	r.Serves = rawText(f.Serves)
	return r, nil
}

const recipeCols = "slug,title,data,created_at,updated_at"

func (h *Hub) recipeGet(project, ref string) (Recipe, error) {
	return scanRecipe(h.db.QueryRow(
		"SELECT "+recipeCols+" FROM recipes WHERE project_id=? AND (slug=? OR lower(title)=lower(?))",
		project, slug(ref), strings.TrimSpace(ref),
	))
}

// recipeList returns the newest first; q matches the title or anything in the recipe.
func (h *Hub) recipeList(project, q string) ([]RecipeSummary, error) {
	query := "SELECT " + recipeCols + " FROM recipes WHERE project_id=?"
	args := []any{project}
	if q = strings.TrimSpace(q); q != "" {
		query += " AND (title LIKE ? ESCAPE '\\' OR data LIKE ? ESCAPE '\\')"
		args = append(args, likePattern(q), likePattern(q))
	}
	rows, err := h.db.Query(query+" ORDER BY updated_at DESC, id DESC LIMIT 500", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RecipeSummary{}
	for rows.Next() {
		r, err := scanRecipe(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r.RecipeSummary)
	}
	return out, rows.Err()
}

func (h *Hub) recipeDelete(project, ref string) error {
	res, err := h.db.Exec("DELETE FROM recipes WHERE project_id=? AND slug=?", project, slug(ref))
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// recipeCall serves the recipe_add and recipe_search tools (Personal project only).
func (h *Hub) recipeCall(s Session, method string, raw json.RawMessage) (any, error) {
	if err := h.researchScope(s); err != nil {
		return nil, fmt.Errorf("recipe tools are only available in the Personal project")
	}
	switch method {
	case "recipe_add":
		var p struct {
			Recipe json.RawMessage `json:"recipe"`
		}
		if err := json.Unmarshal(raw, &p); err != nil {
			return nil, err
		}
		// A string holding the JSON works too (some clients send it that way).
		var text string
		if json.Unmarshal(p.Recipe, &text) == nil {
			p.Recipe = json.RawMessage(text)
		}
		r, err := h.recipeSave(s.ProjectID, s.ID, p.Recipe)
		if err != nil {
			return nil, err
		}
		return map[string]any{"saved": r.Title, "slug": r.Slug, "page": "/recipes/" + r.Slug}, nil
	case "recipe_search":
		var p struct {
			Q string `json:"q"`
		}
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &p); err != nil {
				return nil, err
			}
		}
		return h.recipeList(s.ProjectID, p.Q)
	}
	return nil, fmt.Errorf("unknown hub method")
}

// recipesAPI serves /api/recipes for the Personal project:
// GET list (?q=), GET one, POST (body: recipe JSON) to save, DELETE one.
func (h *Hub) recipesAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	if parts[0] != "recipes" || len(parts) > 2 {
		return false
	}
	one := len(parts) == 2 && parts[1] != ""
	project := h.researchProject()
	var result any
	var err error
	switch {
	case !one && r.Method == "GET":
		if project == "" {
			result = []RecipeSummary{}
			break
		}
		result, err = h.recipeList(project, r.URL.Query().Get("q"))
	case !one && r.Method == "POST":
		if project == "" {
			fail(w, 400, fmt.Errorf("no Personal project"))
			return true
		}
		var body json.RawMessage
		if err = decode(w, r, &body); err == nil {
			if result, err = h.recipeSave(project, "", body); err != nil {
				fail(w, 400, err)
				return true
			}
		}
	case one && r.Method == "GET":
		result, err = h.recipeGet(project, parts[1])
	case one && r.Method == "DELETE":
		err = h.recipeDelete(project, parts[1])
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
