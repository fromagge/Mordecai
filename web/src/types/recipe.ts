// Matches internal/hub/recipes.go.
export interface RecipeSummary {
  slug: string;
  title: string;
  subtitle: string;
  image: string;
  serves: string;
  prep: string;
  cook: string;
  created_at: string;
  updated_at: string;
}

export interface SavedRecipe extends RecipeSummary {
  /** The recipe JSON as the chat's ```recipe card renders it. */
  data: unknown;
}
