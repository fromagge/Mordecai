package hub

import (
	"encoding/json"
	"testing"
)

func TestRecipeSaveListGetDelete(t *testing.T) {
	h, call := researchSetup(t)
	project := h.researchProject()
	raw := json.RawMessage(`{"title":"Carne salteada con brócoli","serves":4,"prep":"25 min",` +
		`"ingredients":[{"group":"La carne","items":[{"qty":"500 g","item":"punta de anca"}]}],` +
		`"steps":[{"title":"Corta","text":"finito"}]}`)
	r, err := h.recipeSave(project, "s1", raw)
	if err != nil {
		t.Fatal(err)
	}
	if r.Slug != "carne-salteada-con-brócoli" || r.Serves != "4" || r.Prep != "25 min" {
		t.Fatalf("saved %+v", r.RecipeSummary)
	}
	// Same title replaces instead of duplicating.
	if _, err := h.recipeSave(project, "s1", raw); err != nil {
		t.Fatal(err)
	}
	list, err := h.recipeList(project, "punta")
	if err != nil || len(list) != 1 {
		t.Fatalf("list %v %v", list, err)
	}
	if list, _ := h.recipeList(project, "pollo"); len(list) != 0 {
		t.Fatalf("search matched %v", list)
	}
	if got, err := h.recipeGet(project, "Carne salteada con brócoli"); err != nil || got.Slug != r.Slug {
		t.Fatalf("get by title %v %v", got.Slug, err)
	}
	if err := h.recipeDelete(project, r.Slug); err != nil {
		t.Fatal(err)
	}
	if list, _ := h.recipeList(project, ""); len(list) != 0 {
		t.Fatalf("after delete %v", list)
	}
	// REST: save, list, get, delete.
	var saved Recipe
	call("POST", "/api/recipes", raw, 200, &saved)
	var rows []RecipeSummary
	call("GET", "/api/recipes?q=carne", nil, 200, &rows)
	if len(rows) != 1 || rows[0].Title != "Carne salteada con brócoli" {
		t.Fatalf("api list %v", rows)
	}
	call("GET", "/api/recipes/"+saved.Slug, nil, 200, &saved)
	call("POST", "/api/recipes", json.RawMessage(`{"title":"x"}`), 400, nil)
	call("DELETE", "/api/recipes/"+saved.Slug, nil, 200, nil)
	call("GET", "/api/recipes/"+saved.Slug, nil, 404, nil)
	// Tools: Personal only.
	if _, err := h.recipeCall(Session{ID: "sw", ProjectID: "w"}, "recipe_add",
		json.RawMessage(`{"recipe":`+string(raw)+`}`)); err == nil {
		t.Fatal("recipe_add allowed outside Personal")
	}
	if _, err := h.recipeCall(Session{ID: "sp", ProjectID: "p"}, "recipe_add",
		json.RawMessage(`{"recipe":`+string(raw)+`}`)); err != nil {
		t.Fatal(err)
	}
}

func TestRecipeRejectsIncomplete(t *testing.T) {
	for _, raw := range []string{`{}`, `{"title":"x"}`, `{"title":"x","ingredients":["a"]}`, `[]`} {
		if _, err := parseRecipeData(json.RawMessage(raw)); err == nil {
			t.Errorf("%s accepted", raw)
		}
	}
}
