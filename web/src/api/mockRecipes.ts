import type { RecipeSummary, SavedRecipe } from "@/types";

// ?mock=1 stand-in for /api/recipes (list, get, save, delete), kept in memory.
const now = () => new Date().toISOString();

const seed: Record<string, unknown>[] = [
  {
    title: "Carne salteada con brócoli",
    subtitle: "Para mi Amor ♥ Tiernita como la del restaurante chino.",
    image:
      "https://upload.wikimedia.org/wikipedia/commons/thumb/5/58/Beef_and_broccoli_stir_fry.jpg/960px-Beef_and_broccoli_stir_fry.jpg",
    serves: "4",
    prep: "25 min",
    cook: "10 min",
    ingredients: [
      {
        group: "La carne",
        items: [
          { qty: "500 g", item: "punta de anca o sobrebarriga" },
          { qty: "½ cdta", item: "bicarbonato + 2 cdas de agua" },
        ],
      },
      { group: "La salsa", items: [{ qty: "3 cdas", item: "salsa de soya" }] },
    ],
    steps: [
      { title: "Corta la carne finita", text: "y contra la fibra." },
      { title: "Sirve de una", text: "con arroz blanco." },
    ],
    tip: "El secretico: el bicarbonato deja la carne jugosa.",
  },
  {
    title: "Pollo con verduras al estilo chino",
    subtitle: "El de Beatriz en TikTok, con salsa de ostras.",
    image:
      "https://upload.wikimedia.org/wikipedia/commons/thumb/2/21/Szechwan_beef_broccoli_food_dinner.jpg/960px-Szechwan_beef_broccoli_food_dinner.jpg",
    serves: "4",
    prep: "20 min",
    cook: "15 min",
    ingredients: [{ items: [{ qty: "750 g", item: "pechuga de pollo" }] }],
    steps: ["Sofríe la cebolla con ajo y jengibre.", "Agrega el pollo y la salsa."],
  },
];

const slugOf = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");

const store = new Map<string, SavedRecipe>();
const put = (data: Record<string, unknown>, at = now()) => {
  const title = String(data.title ?? "").trim();
  if (!title) throw new Error("recipe needs a title");
  const slug = slugOf(title);
  const row: SavedRecipe = {
    slug,
    title,
    subtitle: String(data.subtitle ?? ""),
    image: String(data.image ?? ""),
    serves: String(data.serves ?? ""),
    prep: String(data.prep ?? ""),
    cook: String(data.cook ?? ""),
    created_at: store.get(slug)?.created_at ?? at,
    updated_at: at,
    data,
  };
  store.set(slug, row);
  return row;
};
seed.forEach((data, i) => put(data, new Date(Date.now() - i * 86_400_000).toISOString()));

export const mockRecipesApi = {
  recipes: async (q?: string): Promise<RecipeSummary[]> => {
    const needle = q?.trim().toLowerCase();
    return [...store.values()]
      .filter((r) => !needle || JSON.stringify(r.data).toLowerCase().includes(needle))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map(({ data: _data, ...summary }) => summary);
  },
  recipe: async (slug: string): Promise<SavedRecipe> => {
    const row = store.get(slug);
    if (!row) throw new Error("not found");
    return row;
  },
  saveRecipe: async (data: unknown): Promise<SavedRecipe> => put(data as Record<string, unknown>),
  deleteRecipe: async (slug: string) => ({ ok: store.delete(slug) }),
};
