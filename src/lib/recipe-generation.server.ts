import { z } from "zod";
import { streamResponseText, extractJson } from "./ai.server";
import { getVerifiedRecipePrefs } from "./plus.server";
import { consumeRecipeGeneration, prepareRecipeGeneration } from "./recipe-quota.server";

const recipeSchema = z.object({
  title: z.string().min(1).max(160), description: z.string().max(300),
  minutes: z.number().positive().max(300), difficulty: z.enum(["Easy", "Medium", "Hard"]),
  category: z.enum(["pasta", "bowl", "stirfry", "eggs"]),
  uses: z.array(z.string().max(100)).max(40), missing: z.array(z.string().max(100)).max(2),
  steps: z.array(z.string().max(700)).min(4).max(7), tags: z.array(z.string().max(80)).max(10),
});

export type SuggestRecipesInput = {
  ingredients: string[];
  filters: string[];
  bonus?: boolean;
  dietary?: string[];
  servings?: number;
};

export async function generateRecipeSuggestions(data: SuggestRecipesInput, authorization?: string) {
  const prepared = await prepareRecipeGeneration(authorization);
  const prefs = await getVerifiedRecipePrefs(authorization, {
    ...(data.dietary ? { dietary: data.dietary } : {}),
    ...(data.servings !== undefined ? { servings: data.servings } : {}),
  });
  const text = await streamResponseText([
    {
      type: "input_text",
      text: `You are a friendly home chef for busy young people. Available ingredients: ${data.ingredients.join(", ")}. Assume basic pantry staples exist (salt, pepper, oil, water).
Filters: ${data.filters.length ? data.filters.join(", ") : "none"} (Quick = under 15 min).
${data.bonus ? "Make the recipes a bit more creative/restaurant-style." : ""}
${prefs.dietary?.length ? `Dietary needs: ${prefs.dietary.join(", ")} — every recipe must respect these.` : ""}
${prefs.servings ? `Cook for ${prefs.servings} people; scale quantities and steps accordingly.` : ""}
Suggest exactly 3 recipes. Recipes 1-2 must use ONLY the available ingredients (missing = []). Recipe 3 may need 1-2 extra ingredients listed in "missing".
Reply ONLY with JSON: {"recipes":[{"title":string,"description":string (max 15 words),"minutes":number,"difficulty":"Easy"|"Medium"|"Hard","category":"pasta"|"bowl"|"stirfry"|"eggs","uses":string[],"missing":string[],"steps":string[] (4-7 short steps),"tags":string[]}]}`,
    },
  ]);
  const parsed = z.object({ recipes: z.array(recipeSchema).length(3) }).parse(extractJson<unknown>(text));
  if (parsed.recipes.slice(0, 2).some((recipe) => recipe.missing.length > 0)) {
    throw new Error("The AI suggested extra ingredients. Please try again.");
  }

  // Only complete and validated generations consume a free allowance.
  const quota = await consumeRecipeGeneration(prepared.identity);
  return { recipes: parsed.recipes.slice(0, 3), quota };
}
