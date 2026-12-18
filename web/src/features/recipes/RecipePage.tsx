import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ChefHat, Trash2 } from "lucide-react";
import { api } from "@/api/client";
import { confirmDialog, toastError } from "@/components/ui/Dialogs";
import { Empty } from "@/components/ui/layout";
import RecipeCard, { parseRecipe, type Recipe } from "@/components/ui/RecipeCard";
import { ToolPageFrame } from "@/features/toolbox/toolParts";
import { BackLink } from "@/features/research/researchParts";

/** One saved recipe, shown as the same card the chat renders, with Share and Delete. */
export default function RecipePage() {
  const { slug = "" } = useParams();
  const navigate = useNavigate();
  const [recipe, setRecipe] = useState<Recipe | null>();
  useEffect(() => {
    let current = true;
    api.recipe(slug).then(
      (row) => current && setRecipe(parseRecipe(JSON.stringify(row.data))),
      () => current && setRecipe(null),
    );
    return () => {
      current = false;
    };
  }, [slug]);
  const remove = async () => {
    if (!recipe) return;
    const ok = await confirmDialog({
      title: `Delete "${recipe.title}"?`,
      body: "It disappears from Recipes. Chats that showed it keep their card.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    api.deleteRecipe(slug).then(() => navigate("/recipes"), toastError);
  };
  return (
    <ToolPageFrame testId="recipe">
      <div className="flex items-center justify-between gap-2">
        <BackLink to="/recipes">Recipes</BackLink>
        {recipe && (
          <button
            type="button"
            onClick={remove}
            aria-label="Delete recipe"
            title="Delete recipe"
            className="icon-btn h-8 w-8 text-ink-3 hover:text-err"
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
      {recipe === null ? (
        <Empty icon={ChefHat} title="Recipe not found">
          It may have been deleted.
        </Empty>
      ) : (
        recipe && <RecipeCard recipe={recipe} saveable={false} />
      )}
    </ToolPageFrame>
  );
}
