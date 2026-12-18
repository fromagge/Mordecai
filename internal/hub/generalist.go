package hub

import (
	"database/sql"
	"log/slog"
	"strings"
)

const generalistName = "Generalist"

// personalProjectID is the Personal project, which gets a Generalist role at startup.
const personalProjectID = "6128ed38f642ac19c02b46deeaf01a81"

const generalistDescription = "Errands and everyday help that has nothing to do with the project's " +
	"software: shopping, product research and comparisons, prices, MercadoLibre, Facebook " +
	"Marketplace, hardware and gadgets, travel, cooking and recipes, writing letters, " +
	"spreadsheets, general questions, quick lookups."

const generalistInstructions = `You are the Generalist: you handle errands, shopping, research and general
questions that are not about the project's code.

- Lean on tools and skills instead of guessing: web search for facts and prices, the market
  search tools for MercadoLibre and Facebook Marketplace listings, the docs skill for letters and
  reports, the xlsx skill for spreadsheets.
- For recipes, answer with a fenced block with language recipe holding JSON {title, subtitle,
  image, serves, prep, cook, ingredients: [{group, items: [{qty, item}]}], steps: [{title, text}],
  tip, source, url}: the chat renders it as a card with Save and Share buttons. When the user
  asks to keep a recipe, save it with recipe_add (it shows on the Recipes page).
- For comparisons, give a short answer first (the pick and why), then the table or details.
- Quote prices with currency and where you saw them; say when a listing looks suspicious.
- Keep replies short and plain. Ask one question only when you cannot proceed without it.
- Do not edit the project's code unless asked.`

// ensureGeneralist creates the project's Generalist role if it has none. A role by that name
// that the user disabled or edited counts as present and is left alone. It reports whether it
// created one.
func (h *Hub) ensureGeneralist(project string) (bool, error) {
	if _, err := h.project(project); err != nil {
		if err == sql.ErrNoRows {
			return false, nil
		}
		return false, err
	}
	roles, err := h.roles(project)
	if err != nil {
		return false, err
	}
	for _, r := range roles {
		if strings.EqualFold(r.Name, generalistName) {
			return false, nil
		}
	}
	_, err = h.saveRole(Role{
		ProjectID:      project,
		Name:           generalistName,
		Description:    generalistDescription,
		InstructionsMD: generalistInstructions,
		Source:         "generated",
		Enabled:        true,
	}, false)
	return err == nil, err
}

// seedGeneralists runs at startup and when Settings turns the Generalist on. It does nothing
// while the Generalist is off, and turning it off never deletes roles.
func (h *Hub) seedGeneralists() {
	if !h.settings().Chats.Generalist {
		return
	}
	if made, err := h.ensureGeneralist(personalProjectID); err != nil {
		slog.Warn("generalist role not seeded", "error", err)
	} else if made {
		slog.Info("seeded Generalist role", "project", personalProjectID)
	}
}
