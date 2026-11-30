/**
 * Offline answers for the recipe reads (074 R1). Each function applies the
 * rules of one API endpoint to the recipes stored on the device, and names the
 * controller method it mirrors: change both together.
 *
 * Pure: the callers pass in the stored recipes, which keeps these easy to read
 * and to check against the C#.
 */

import type { Category, Recipe } from '../mock-data';

/** A stored recipe is a `RecipeDetailDto`, which also carries its groups and visibility. */
export type StoredRecipe = Recipe & {
  groups?: { id: number; name: string }[];
  visibility?: string;
};

/** Mirrors the `OrderByDescending(CreatedAt).ThenByDescending(Id)` the list endpoints use. */
function newestFirst(a: Recipe, b: Recipe): number {
  const byCreated = (b.createdAt ?? '').localeCompare(a.createdAt ?? '');
  return byCreated !== 0 ? byCreated : b.id - a.id;
}

/** Every category found on the stored recipes, one copy per id. */
function categoriesOf(recipes: Recipe[]): Category[] {
  const byId = new Map<number, Category>();
  for (const recipe of recipes) {
    for (const category of recipe.categories ?? []) byId.set(category.id, category);
  }
  return [...byId.values()];
}

/**
 * `RecipesController.GetAllRecipes`: filtered to a group, then by category
 * (OR within a category group, AND across groups; only unknown ids matches
 * nothing), then by a case-insensitive title substring (max 100 characters).
 * Newest first.
 */
export function queryAllRecipes(
  recipes: StoredRecipe[],
  categoryIds?: number[],
  groupId?: number,
  search?: string,
): StoredRecipe[] {
  let result = recipes;

  if (groupId !== undefined) {
    result = result.filter((r) => r.groups?.some((g) => g.id === groupId));
  }

  if (categoryIds && categoryIds.length > 0) {
    const known = new Map(categoriesOf(recipes).map((c) => [c.id, c.group]));
    const idsByGroup = new Map<string, Set<number>>();
    for (const id of categoryIds) {
      const group = known.get(id);
      if (group === undefined) continue;
      if (!idsByGroup.has(group)) idsByGroup.set(group, new Set());
      idsByGroup.get(group)!.add(id);
    }
    if (idsByGroup.size === 0) return [];
    for (const ids of idsByGroup.values()) {
      result = result.filter((r) => r.categories?.some((c) => ids.has(c.id)));
    }
  }

  const term = search?.trim().slice(0, 100).toLocaleLowerCase('nb');
  if (term) {
    result = result.filter((r) => r.title.toLocaleLowerCase('nb').includes(term));
  }

  return [...result].sort(newestFirst);
}

/**
 * `RecipesController.GetAllCategories` returns every category. Offline, only
 * the ones on stored recipes are known, which are also the only ones a filter
 * can match. Same order: group, then id.
 */
export function queryCategories(recipes: Recipe[]): Category[] {
  return categoriesOf(recipes).sort((a, b) => a.group.localeCompare(b.group, 'nb') || a.id - b.id);
}

/** `RecipesController.GetNewestRecipes`. */
export function queryNewest(recipes: Recipe[], take: number): Recipe[] {
  return [...recipes].sort(newestFirst).slice(0, take);
}

/** `RecipesController.GetLikedRecipes` (no order on the server; title order here). */
export function queryLiked(recipes: Recipe[]): Recipe[] {
  return recipes.filter((r) => r.isLikedByMe === true);
}

/**
 * `RecipesController.GetMyRecipes` and `GetRecipesByUser`: the owner's
 * recipes, newest first. Visibility was already applied when they were stored.
 */
export function queryOwnedBy(recipes: Recipe[], userId: number | null): Recipe[] {
  if (userId === null) return [];
  return recipes.filter((r) => r.ownerUserId === userId).sort(newestFirst);
}

/**
 * `RecipesController.GetRecipeIngredientNames`: non-blank names per recipe,
 * distinct ignoring case (first spelling kept).
 */
export function queryIngredientNames(recipes: Recipe[]): Record<number, string[]> {
  const result: Record<number, string[]> = {};
  for (const recipe of recipes) {
    const names = new Map<string, string>();
    const all = [
      ...(recipe.ingredients ?? []),
      ...(recipe.ingredientSections ?? []).flatMap((s) => s.ingredients),
    ];
    for (const { name } of all) {
      if (!name || !name.trim()) continue;
      const key = name.toLowerCase();
      if (!names.has(key)) names.set(key, name);
    }
    result[recipe.id] = [...names.values()];
  }
  return result;
}
