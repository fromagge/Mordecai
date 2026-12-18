import { useState } from "react";
import { Bookmark, BookmarkCheck, Check, ChefHat, Clock, Share2, Users } from "lucide-react";
import { toastError } from "./Dialogs";
import { cn } from "@/lib/util";
import { https } from "./ProductCards";

// A recipe from a fenced ```recipe block (JSON), shown as one card in the chat with a
// Share button that sends the recipe as plain text (WhatsApp-friendly). Anything that
// doesn't parse falls back to the plain code block.
//   {"title":"","subtitle":"","image":"https://…","serves":"4","prep":"25 min","cook":"10 min",
//    "ingredients":[{"group":"Beef","items":[{"qty":"500 g","item":"sirloin"},"salt"]}],
//    "steps":[{"title":"Slice thin","text":"…"},"…"],"tip":"","source":"","url":"https://…"}
export interface Ingredient {
  qty?: string;
  item: string;
}
export interface Recipe {
  title: string;
  subtitle?: string;
  image?: string;
  serves?: string;
  prep?: string;
  cook?: string;
  ingredients: { group?: string; items: Ingredient[] }[];
  steps: { title?: string; text: string }[];
  tip?: string;
  source?: string;
  url?: string;
}

const str = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value).trim() : "";

function toIngredient(raw: any): Ingredient | null {
  if (typeof raw === "string") return raw.trim() ? { item: raw.trim() } : null;
  const item = str(raw?.item ?? raw?.name);
  return item ? { qty: str(raw?.qty ?? raw?.amount) || undefined, item } : null;
}

export function parseRecipe(text: string): Recipe | null {
  try {
    const raw = JSON.parse(text);
    const title = str(raw?.title);
    if (!title || !Array.isArray(raw.ingredients) || !Array.isArray(raw.steps)) return null;
    // Ingredients may be grouped [{group, items}] or a flat list of strings/{qty,item}.
    const flat = raw.ingredients.every((g: any) => !Array.isArray(g?.items));
    const groups = (flat ? [{ items: raw.ingredients }] : raw.ingredients)
      .map((g: any) => ({
        group: str(g?.group) || undefined,
        items: (Array.isArray(g?.items) ? g.items : []).map(toIngredient).filter(Boolean),
      }))
      .filter((g: any) => g.items.length > 0);
    const steps = raw.steps
      .map((s: any) =>
        typeof s === "string"
          ? { text: s.trim() }
          : { title: str(s?.title) || undefined, text: str(s?.text) },
      )
      .filter((s: any) => s.text || s.title);
    if (groups.length === 0 || steps.length === 0) return null;
    return {
      title,
      subtitle: str(raw.subtitle) || undefined,
      image: https(raw.image),
      serves: str(raw.serves) || undefined,
      prep: str(raw.prep) || undefined,
      cook: str(raw.cook) || undefined,
      ingredients: groups,
      steps,
      tip: str(raw.tip) || undefined,
      source: str(raw.source) || undefined,
      url: https(raw.url),
    };
  } catch {
    return null;
  }
}

// Plain text for sharing: *bold* and _italic_ render in WhatsApp and Telegram.
export function recipeText(recipe: Recipe) {
  const lines = [`*${recipe.title}*`];
  if (recipe.subtitle) lines.push(`_${recipe.subtitle}_`);
  const meta = [
    recipe.serves && `Serves ${recipe.serves}`,
    recipe.prep && `Prep ${recipe.prep}`,
    recipe.cook && `Cook ${recipe.cook}`,
  ].filter(Boolean);
  if (meta.length) lines.push(meta.join(" · "));
  lines.push("", "*Ingredients*");
  for (const group of recipe.ingredients) {
    if (group.group) lines.push(`_${group.group}_`);
    for (const i of group.items) lines.push(`• ${i.qty ? `${i.qty} ` : ""}${i.item}`);
  }
  lines.push("", "*Method*");
  recipe.steps.forEach((s, n) =>
    lines.push(`${n + 1}. ${s.title ? `*${s.title}* ` : ""}${s.text}`.trim()),
  );
  if (recipe.tip) lines.push("", `💡 ${recipe.tip}`);
  if (recipe.url) lines.push("", recipe.url);
  return lines.join("\n");
}

function Meta({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <span className="flex items-center gap-1.5 rounded-full bg-white/[0.05] px-2.5 py-1 text-xs text-ink-2">
      {icon}
      {label}
    </span>
  );
}

const pill =
  "flex h-[30px] shrink-0 items-center gap-1.5 rounded-full border border-line px-3 " +
  "text-xs text-ink-2 hover:bg-white/[0.06] hover:text-ink disabled:opacity-60";

/** In chat the card has Save (to the Recipes page); on that page saveable is false. */
export default function RecipeCard({
  recipe,
  saveable = true,
}: {
  recipe: Recipe;
  saveable?: boolean;
}) {
  const [shared, setShared] = useState(false);
  const [saved, setSaved] = useState<"no" | "saving" | "yes">("no");
  const saveRecipe = () => {
    setSaved("saving");
    // Loaded on demand: markdown renders in places (tests, Jira) without the API client.
    import("@/api/client")
      .then(({ api }) => api.saveRecipe(recipe))
      .then(
        () => setSaved("yes"),
        (err) => {
          setSaved("no");
          toastError(err);
        },
      );
  };
  const share = async () => {
    const text = recipeText(recipe);
    try {
      if (navigator.share) {
        await navigator.share({ title: recipe.title, text });
        return;
      }
      await navigator.clipboard?.writeText(text);
      setShared(true);
      setTimeout(() => setShared(false), 1500);
    } catch {
      // Share sheet dismissed: nothing to do.
    }
  };
  return (
    <div
      className={
        "recipe-card not-prose my-2 overflow-hidden rounded-lg border border-line bg-white/[0.015] font-sans"
      }
    >
      {recipe.image && (
        <img
          src={recipe.image}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="aspect-[16/9] w-full object-cover"
        />
      )}
      <div className="p-3.5 sm:p-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-2xs font-medium uppercase tracking-wider text-accent-hover">
              <ChefHat size={12} />
              Recipe
            </div>
            <h3 className="mt-1 text-lg font-medium leading-snug text-ink">{recipe.title}</h3>
            {recipe.subtitle && (
              <p className="mt-0.5 text-sm leading-5 text-ink-3">{recipe.subtitle}</p>
            )}
          </div>
          <div className="flex shrink-0 gap-1.5">
            {saveable && (
              <button
                type="button"
                onClick={saveRecipe}
                disabled={saved !== "no"}
                aria-label="Save to Recipes"
                title={saved === "yes" ? "Saved to Recipes" : "Save to Recipes"}
                className={pill}
              >
                {saved === "yes" ? (
                  <BookmarkCheck size={13} className="text-ok" />
                ) : (
                  <Bookmark size={13} />
                )}
                <span className="max-[380px]:hidden">{saved === "yes" ? "Saved" : "Save"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={share}
              aria-label="Share recipe"
              title="Share recipe"
              className={pill}
            >
              {shared ? <Check size={13} className="text-ok" /> : <Share2 size={13} />}
              <span className="max-[380px]:hidden">{shared ? "Copied" : "Share"}</span>
            </button>
          </div>
        </div>
        {(recipe.serves || recipe.prep || recipe.cook) && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {recipe.serves && <Meta icon={<Users size={12} />} label={`Serves ${recipe.serves}`} />}
            {recipe.prep && <Meta icon={<Clock size={12} />} label={`Prep ${recipe.prep}`} />}
            {recipe.cook && <Meta icon={<Clock size={12} />} label={`Cook ${recipe.cook}`} />}
          </div>
        )}

        <div className="mt-4 grid gap-5">
          <section>
            <h4 className="border-b border-line pb-1.5 text-sm font-medium text-ink">
              Ingredients
            </h4>
            {recipe.ingredients.map((group, g) => (
              <div key={g}>
                {group.group && (
                  <div className="mt-2.5 text-2xs font-medium uppercase tracking-wider text-ink-3">
                    {group.group}
                  </div>
                )}
                <ul className="mt-1">
                  {group.items.map((i, n) => (
                    <li
                      key={n}
                      className="flex gap-2 border-b border-white/[0.04] py-1 text-sm leading-5 text-ink-2"
                    >
                      {i.qty && (
                        <span className="w-[4.5rem] shrink-0 font-medium tabular-nums text-ink">
                          {i.qty}
                        </span>
                      )}
                      <span className="min-w-0">{i.item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
          <section>
            <h4 className="border-b border-line pb-1.5 text-sm font-medium text-ink">Method</h4>
            <ol className="mt-2 space-y-2.5">
              {recipe.steps.map((s, n) => (
                <li key={n} className="flex gap-2.5 text-sm leading-5 text-ink-2">
                  <span
                    className={
                      "mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full " +
                      "bg-accent text-2xs font-medium text-white"
                    }
                  >
                    {n + 1}
                  </span>
                  <span className="min-w-0">
                    {s.title && <span className="font-medium text-ink">{s.title} </span>}
                    {s.text}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        {recipe.tip && (
          <p
            className={cn(
              "mt-4 rounded-md border-l-2 border-accent bg-white/[0.03] px-3 py-2",
              "text-xs leading-5 text-ink-2",
            )}
          >
            {recipe.tip}
          </p>
        )}
        {(recipe.source || recipe.url) && (
          <div className="mt-3 truncate text-2xs text-ink-4">
            {recipe.url ? (
              <a
                href={recipe.url}
                target="_blank"
                rel="noreferrer noopener"
                className="hover:text-ink-3"
              >
                {recipe.source || recipe.url}
              </a>
            ) : (
              recipe.source
            )}
          </div>
        )}
      </div>
    </div>
  );
}
