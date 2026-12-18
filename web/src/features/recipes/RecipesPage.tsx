import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChefHat, Clock, Search, Users } from "lucide-react";
import { api } from "@/api/client";
import type { RecipeSummary } from "@/types";
import { toastError } from "@/components/ui/Dialogs";
import { Empty } from "@/components/ui/layout";
import { https } from "@/components/ui/ProductCards";
import { ToolPageFrame } from "@/features/toolbox/toolParts";

export const recipePath = (slug: string) => `/recipes/${encodeURIComponent(slug)}`;

function Tile({ recipe }: { recipe: RecipeSummary }) {
  const image = https(recipe.image);
  const time = [recipe.prep, recipe.cook].filter(Boolean).join(" + ");
  return (
    <li data-testid="recipe-tile">
      <Link
        to={recipePath(recipe.slug)}
        className="card group flex h-full flex-col overflow-hidden hover:border-white/[0.14]"
      >
        <span className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-white/[0.03]">
          {image ? (
            <img
              src={image}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          ) : (
            <ChefHat size={28} className="text-ink-4" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1 p-3 max-md:p-2.5">
          <span className="line-clamp-2 text-sm font-medium leading-5 text-ink">
            {recipe.title}
          </span>
          {recipe.subtitle && (
            <span className="line-clamp-2 text-xs leading-4 text-ink-3">{recipe.subtitle}</span>
          )}
          <span className="mt-auto flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pt-1 text-2xs text-ink-3">
            {recipe.serves && (
              <span className="flex items-center gap-1">
                <Users size={11} />
                {recipe.serves}
              </span>
            )}
            {time && (
              <span className="flex items-center gap-1">
                <Clock size={11} />
                {time}
              </span>
            )}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** Personal's Recipes: every recipe saved from a chat card or with recipe_add. */
export default function RecipesPage() {
  const [recipes, setRecipes] = useState<RecipeSummary[]>();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let current = true;
    api.recipes(query || undefined).then((rows) => current && setRecipes(rows), toastError);
    return () => {
      current = false;
    };
  }, [query]);
  return (
    <ToolPageFrame testId="recipes">
      <header className="min-w-0">
        <h1 className="page-title truncate text-2xl max-md:hidden">Recipes</h1>
        <p className="text-sm text-ink-3 md:mt-0.5">
          <span className="text-ink-2">
            {recipes
              ? recipes.length === 1
                ? "1 recipe"
                : `${recipes.length} recipes`
              : "Loading…"}
          </span>
          <span className="max-md:hidden"> · saved from chats.</span>
        </p>
      </header>
      <div className="relative">
        <Search size={14} className="absolute left-3 top-2.5 text-zinc-500" />
        <input
          className="input pl-9"
          type="search"
          aria-label="Search recipes"
          placeholder="Search recipes or ingredients…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {recipes && recipes.length === 0 ? (
        query ? (
          <Empty icon={Search} title={`No recipes match "${query}"`}>
            Try another word or ingredient.
          </Empty>
        ) : (
          <Empty icon={ChefHat} title="No recipes yet">
            Tap Save on a recipe card in any chat, or ask a chat to add one.
          </Empty>
        )
      ) : (
        <ul className="grid grid-cols-3 gap-3 max-md:grid-cols-2 max-md:gap-2">
          {(recipes ?? []).map((recipe) => (
            <Tile key={recipe.slug} recipe={recipe} />
          ))}
        </ul>
      )}
    </ToolPageFrame>
  );
}
