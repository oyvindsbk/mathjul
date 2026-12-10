/**
 * Recipe Service
 * Handles all recipe-related API calls. Uses mock data only when explicitly enabled
 * via `appConfig.mocking.enabled`. There is no automatic fallback to mock data
 * on network or API errors.
 */

import { apiFetch } from '../api-fetch';
import { appConfig } from '../config';
import { withOfflineFallback } from '../offline/fallback';
import {
  queryAllRecipes,
  queryCategories,
  queryIngredientNames,
  queryLiked,
  queryNewest,
  queryOwnedBy,
  type StoredRecipe,
} from '../offline/queries';
import { getMeta, getRecipe as getStoredRecipe, listRecipes, putRecipe as putStoredRecipe } from '../offline/store';
import { JUL_CATEGORY_ID, mockCategories, mockRecipes, TILBEHOR_CATEGORY_ID, type Category, type IngredientSection, type InstructionSection, type InstructionStep, type Recipe, type StructuredIngredient } from '../mock-data';

export interface RecipeFormData {
  title: string;
  description?: string;
  ingredients: StructuredIngredient[];
  instructionSteps: InstructionStep[];
  ingredientSections: IngredientSection[];
  instructionSections: InstructionSection[];
  prepTime?: number | null;
  cookTime?: number | null;
  /**
   * Portion count, or — for `quantityType === "form"` — the baking tin's
   * volume in cm³, which is what the scaling pipeline divides.
   */
  servings?: number | null;
  quantityType?: string;
  customUnit?: string | null;
  /**
   * The baking tin — cake recipes only. Kept alongside the volume in `servings`
   * because volume alone is ambiguous: two different tins can measure the
   * same, and only the shape tells them apart.
   */
  panShape?: string | null;
  panDiameter?: number | null;
  panLength?: number | null;
  panWidth?: number | null;
  panHeight?: number | null;
  /** Author-curated subset of pan preset ids to offer. Empty/null means no restriction. */
  availablePanPresetIds?: string[] | null;
  /** True when this "form" recipe has no meaningful cooking time (e.g. an iskake). */
  noCookTime?: boolean;
  categoryIds?: number[];
  /** Ids of Tilbehør-marked recipes to attach. List order becomes the display order. */
  sideDishIds?: number[];
  tips?: string[];
  mainImageUrl?: string | null;
  sourceUrl?: string | null;
  /** Blob URLs of the photos an image-mode recipe was extracted from. Only sent on create. */
  sourceImageUrls?: string[];
}

export type TagIngredientsInput = Pick<
  RecipeFormData,
  'ingredients' | 'ingredientSections' | 'instructionSteps' | 'instructionSections'
>;

export interface TagIngredientsResult {
  instructionSteps: InstructionStep[];
  instructionSections: InstructionSection[];
  addedCount: number;
  /** False when tagging could not run; the steps are then as they were sent. */
  available: boolean;
}

/**
 * The public share payload, as the API sends it. Deliberately narrower than
 * `Recipe`: no email, likes, groups, or visibility.
 */
interface SharedRecipeDto {
  recipeId: number;
  title: string;
  description: string;
  cookTime: string;
  cookTimeMinutes?: number | null;
  prepTime?: number | null;
  imageUrl?: string | null;
  servings?: number | null;
  quantityType: string;
  customUnit?: string | null;
  /** Baking tin — cake recipes only. See lib/pan-size.ts. */
  panShape?: string | null;
  panDiameter?: number | null;
  panLength?: number | null;
  panWidth?: number | null;
  panHeight?: number | null;
  noCookTime?: boolean;
  ingredients: StructuredIngredient[];
  instructionSteps: InstructionStep[];
  ingredientSections: IngredientSection[];
  instructionSections: InstructionSection[];
  tips: string[];
  /** Titles only — never links, since a link would be access to a second recipe. */
  sideDishes: string[];
  ownerDisplayName: string;
  updatedAt: string;
}

/** A shared recipe mapped onto the shape `RecipeBody` renders. */
export interface SharedRecipe {
  recipe: Recipe;
  ownerDisplayName: string;
}

/** One row of `GET /api/recipes/offline-manifest`: what the offline sync diffs against. */
export interface OfflineManifestEntry {
  id: number;
  /** ISO timestamp; a stored copy with a different value is refetched. */
  updatedAt: string;
  imageUrl: string | null;
}

/** Active-share status for a recipe. `token`/`shareUrl` are null when nothing is shared. */
export interface ShareStatus {
  isShared: boolean;
  token?: string | null;
  shareUrl?: string | null;
  createdAt?: string | null;
}

class RecipeService {
  /**
   * Fetch all recipes, optionally filtered by category IDs and/or a title search
   * term. Ids in the same category group are OR-ed together; different groups
   * are AND-ed. `search` matches substrings of the title, case-insensitively.
   */
  async getAllRecipes(token?: string, categoryIds?: number[], groupId?: number, search?: string): Promise<Recipe[]> {
    if (appConfig.mocking.enabled) {
      const term = search?.trim().toLowerCase();
      if (term) {
        return mockRecipes.filter((r) => r.title.toLowerCase().includes(term));
      }
      return mockRecipes;
    }

    return withOfflineFallback(
      () => this.fetchAllRecipes(token, categoryIds, groupId, search),
      async () => queryAllRecipes(await storedRecipes(), categoryIds, groupId, search),
    );
  }

  private async fetchAllRecipes(token?: string, categoryIds?: number[], groupId?: number, search?: string): Promise<Recipe[]> {
    try {
      const url = new URL(`${appConfig.api.baseUrl}/api/recipes`);
      if (categoryIds && categoryIds.length > 0) {
        url.searchParams.set('categories', categoryIds.join(','));
      }
      if (groupId !== undefined) {
        url.searchParams.set('groupId', String(groupId));
      }
      if (search && search.trim()) {
        url.searchParams.set('search', search.trim());
      }

      const response = await this.fetchWithTimeout(
        url.toString(),
        appConfig.mocking.fetchTimeout,
        token
      );

      if (!response.ok) {
        throw new Error(`Failed to fetch recipes: ${response.statusText}`);
      }

      return await response.json();
    } catch (error) {
      // Propagate error to caller. Do not silently fallback to mock data.
      throw error;
    }
  }

  /**
   * Fetch all categories
   */
  async getAllCategories(token?: string): Promise<Category[]> {
    if (appConfig.mocking.enabled) {
      return mockCategories;
    }

    return withOfflineFallback(
      async () => {
        const response = await this.fetchWithTimeout(
          `${appConfig.api.baseUrl}/api/categories`,
          appConfig.mocking.fetchTimeout,
          token
        );

        if (!response.ok) {
          throw new Error(`Failed to fetch categories: ${response.statusText}`);
        }

        return (await response.json()) as Category[];
      },
      async () => queryCategories(await storedRecipes()),
    );
  }

  /**
   * Fetch ingredient names per recipe, for client-side ingredient filtering
   * (Snurr mathjulet). The regular list endpoint (getAllRecipes) omits
   * ingredients entirely to keep its payload small, so this dedicated
   * endpoint exists to fetch just the names.
   */
  async getIngredientNamesByRecipe(token?: string): Promise<Record<number, string[]>> {
    if (appConfig.mocking.enabled) {
      const result: Record<number, string[]> = {};
      for (const recipe of mockRecipes) {
        const names = new Set<string>();
        for (const ingredient of recipe.ingredients ?? []) {
          if (ingredient.name.trim()) names.add(ingredient.name.trim());
        }
        for (const section of recipe.ingredientSections ?? []) {
          for (const ingredient of section.ingredients) {
            if (ingredient.name.trim()) names.add(ingredient.name.trim());
          }
        }
        result[recipe.id] = Array.from(names);
      }
      return result;
    }

    return withOfflineFallback(
      async () => {
        const response = await this.fetchWithTimeout(
          `${appConfig.api.baseUrl}/api/recipes/ingredient-names`,
          appConfig.mocking.fetchTimeout,
          token
        );

        if (!response.ok) {
          throw new Error(`Failed to fetch recipe ingredient names: ${response.statusText}`);
        }

        const data: { recipeId: number; ingredientNames: string[] }[] = await response.json();
        const result: Record<number, string[]> = {};
        for (const entry of data) {
          result[entry.recipeId] = entry.ingredientNames;
        }
        return result;
      },
      async () => queryIngredientNames(await storedRecipes()),
    );
  }

  /**
   * Fetch recipes marked as Tilbehør, for the side-dish picker
   */
  async getTilbehorRecipes(token?: string): Promise<Recipe[]> {
    if (appConfig.mocking.enabled) {
      return mockRecipes.filter((r) =>
        r.categories?.some((c) => c.id === TILBEHOR_CATEGORY_ID)
      );
    }

    return this.getAllRecipes(token, [TILBEHOR_CATEGORY_ID]);
  }

  /**
   * Fetch every recipe tagged Jul, for the /jul page. Categories come back on
   * each recipe, so the page can group them into sections client-side.
   */
  async getJulRecipes(token?: string): Promise<Recipe[]> {
    if (appConfig.mocking.enabled) {
      return mockRecipes.filter((r) =>
        r.categories?.some((c) => c.id === JUL_CATEGORY_ID)
      );
    }

    return this.getAllRecipes(token, [JUL_CATEGORY_ID]);
  }

  /**
   * Fetch a single recipe by ID
   */
  /**
   * Every recipe visible to the caller, as id + last change + main image. Drives
   * the offline sync, which fetches full details only for new or changed rows.
   */
  async getOfflineManifest(token?: string): Promise<OfflineManifestEntry[]> {
    if (appConfig.mocking.enabled) {
      return mockRecipes.map((r) => ({
        id: r.id,
        updatedAt: r.updatedAt ?? '',
        imageUrl: r.imageUrl ?? null,
      }));
    }

    const response = await this.fetchWithTimeout(
      `${appConfig.api.baseUrl}/api/recipes/offline-manifest`,
      appConfig.mocking.fetchTimeout,
      token
    );

    if (!response.ok) {
      throw new Error(`Failed to fetch offline manifest: ${response.statusText}`);
    }

    return await response.json();
  }

  /**
   * One recipe in full, or null when it does not exist. Online answers are
   * written through to the offline store (072 R5); offline, the stored copy is
   * returned when there is one (072 R11, now via the shared fallback).
   */
  async getRecipeById(id: string | number, token?: string): Promise<Recipe | null> {
    if (appConfig.mocking.enabled) {
      const recipe = mockRecipes.find((r) => r.id === Number(id));
      return recipe || null;
    }

    return withOfflineFallback(
      async () => {
        const recipe = await this.fetchRecipeById(id, token);
        if (recipe) putStoredRecipe(recipe).catch(() => {});
        return recipe;
      },
      () => getStoredRecipe(Number(id)),
    );
  }

  /** The API call alone, without the offline fallback. The offline sync uses this. */
  async fetchRecipeById(id: string | number, token?: string): Promise<Recipe | null> {
    try {
      const response = await this.fetchWithTimeout(
        `${appConfig.api.baseUrl}/api/recipes/${id}`,
        appConfig.mocking.fetchTimeout,
        token
      );

      if (!response.ok) {
        if (response.status === 404) {
          return null;
        }
        throw new Error(`Failed to fetch recipe: ${response.statusText}`);
      }

      return await response.json();
    } catch (error) {
      // Propagate error to caller. Do not silently fallback to mock data.
      throw error;
    }
  }

  /**
   * Update an existing recipe
   */
  async updateRecipe(id: string | number, data: RecipeFormData, token?: string): Promise<Recipe> {
    const response = await this.fetchWithBody(
      `${appConfig.api.baseUrl}/api/recipes/${id}`,
      'PUT',
      data,
      token
    );

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error('Recipe not found');
      }
      if (response.status === 403) {
        throw new Error('Du har ikke tilgang til å redigere denne oppskriften');
      }
      // Surface the server's validation message (e.g. the tilbehør rules) when present.
      const message = await response
        .json()
        .then((body: { message?: string }) => body?.message)
        .catch(() => undefined);
      throw new Error(message ?? `Failed to update recipe: ${response.statusText}`);
    }

    return await response.json();
  }

  /**
   * Ask the AI to tag the ingredients named in the steps. Takes the form's content
   * rather than a recipe id and saves nothing.
   */
  async tagIngredients(input: TagIngredientsInput, token?: string): Promise<TagIngredientsResult> {
    const response = await this.fetchWithBody(
      `${appConfig.api.baseUrl}/api/recipes/tag-ingredients`,
      'POST',
      input,
      token
    );
    if (!response.ok) throw new Error(`Failed to tag ingredients: ${response.statusText}`);
    return await response.json();
  }

  /**
   * Delete a recipe
   */
  async deleteRecipe(id: string | number, token?: string): Promise<void> {
    const response = await this.fetchWithBody(
      `${appConfig.api.baseUrl}/api/recipes/${id}`,
      'DELETE',
      undefined,
      token
    );

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error('Recipe not found');
      }
      throw new Error(`Failed to delete recipe: ${response.statusText}`);
    }
  }

  /**
   * Fetch the N newest recipes (sorted by createdAt desc)
   */
  async getNewestRecipes(token?: string, take = 8): Promise<Recipe[]> {
    if (appConfig.mocking.enabled) {
      return mockRecipes.slice(0, take);
    }

    return withOfflineFallback(
      async () => {
        const url = new URL(`${appConfig.api.baseUrl}/api/recipes/newest`);
        url.searchParams.set('take', String(take));

        const response = await this.fetchWithTimeout(url.toString(), appConfig.mocking.fetchTimeout, token);
        if (!response.ok) throw new Error(`Failed to fetch newest recipes: ${response.statusText}`);
        return (await response.json()) as Recipe[];
      },
      async () => queryNewest(await storedRecipes(), take),
    );
  }

  /**
   * Fetch recipes the signed-in user added, newest first. Includes their private
   * recipes — they are the owner.
   */
  async getMyRecipes(token?: string): Promise<Recipe[]> {
    if (appConfig.mocking.enabled) {
      return mockRecipes.slice(0, 3);
    }

    return withOfflineFallback(
      async () => {
        const response = await this.fetchWithTimeout(
          `${appConfig.api.baseUrl}/api/recipes/mine`,
          appConfig.mocking.fetchTimeout,
          token
        );
        if (!response.ok) throw new Error(`Failed to fetch my recipes: ${response.statusText}`);
        return (await response.json()) as Recipe[];
      },
      // The signed-in user's id comes from ensure-user, which fails offline; the
      // store remembers which user it was synced for (074 plan, Risks).
      async () => queryOwnedBy(await storedRecipes(), (await getMeta()).userId),
    );
  }

  /**
   * Fetch recipes added by another user, limited to what the caller may see.
   */
  async getRecipesByUser(userId: number, token?: string): Promise<Recipe[]> {
    if (appConfig.mocking.enabled) {
      return mockRecipes.slice(0, 2);
    }

    return withOfflineFallback(
      async () => {
        const response = await this.fetchWithTimeout(
          `${appConfig.api.baseUrl}/api/recipes/by-user/${userId}`,
          appConfig.mocking.fetchTimeout,
          token
        );
        if (!response.ok) throw new Error(`Failed to fetch user recipes: ${response.statusText}`);
        return (await response.json()) as Recipe[];
      },
      async () => queryOwnedBy(await storedRecipes(), userId),
    );
  }

  /**
   * Fetch the current user's favourite recipes
   */
  async getFavoriteRecipes(token?: string): Promise<Recipe[]> {
    if (appConfig.mocking.enabled) {
      return mockRecipes.filter((r) => r.isLikedByMe);
    }

    return withOfflineFallback(
      () => this.fetchLikedRecipes(token),
      async () => queryLiked(await storedRecipes()),
    );
  }

  /** `GET /api/recipes/liked` alone, without the offline fallback. The offline sync uses this. */
  async fetchLikedRecipes(token?: string): Promise<Recipe[]> {
    const response = await this.fetchWithTimeout(
      `${appConfig.api.baseUrl}/api/recipes/liked`,
      appConfig.mocking.fetchTimeout,
      token
    );
    if (!response.ok) throw new Error(`Failed to fetch favorite recipes: ${response.statusText}`);
    return await response.json();
  }

  /**
   * Get recipe IDs for static generation
   */
  async getRecipeIds(token?: string): Promise<number[]> {
    const recipes = await this.getAllRecipes(token);
    return recipes.map((r: Recipe) => r.id);
  }

  /**
   * Upload or replace the main photo for a recipe
   */
  async uploadMainImage(id: string | number, file: File, token?: string): Promise<Recipe> {
    const formData = new FormData();
    formData.append('image', file);
    const response = await this.fetchMultipart(`${appConfig.api.baseUrl}/api/recipes/${id}/main-image`, 'PUT', formData, token);
    if (!response.ok) throw new Error(`Failed to upload main image: ${response.statusText}`);
    return await response.json();
  }

  /**
   * Remove the main photo from a recipe
   */
  async deleteMainImage(id: string | number, token?: string): Promise<void> {
    const response = await this.fetchWithBody(`${appConfig.api.baseUrl}/api/recipes/${id}/main-image`, 'DELETE', undefined, token);
    if (!response.ok) throw new Error(`Failed to delete main image: ${response.statusText}`);
  }

  /**
   * Upload or replace a step photo
   */
  async uploadStepImage(id: string | number, stepIndex: number, file: File, token?: string): Promise<InstructionStep> {
    const formData = new FormData();
    formData.append('image', file);
    const response = await this.fetchMultipart(`${appConfig.api.baseUrl}/api/recipes/${id}/steps/${stepIndex}/image`, 'PUT', formData, token);
    if (!response.ok) throw new Error(`Failed to upload step image: ${response.statusText}`);
    return await response.json();
  }

  /**
   * Remove a step photo
   */
  async deleteStepImage(id: string | number, stepIndex: number, token?: string): Promise<void> {
    const response = await this.fetchWithBody(`${appConfig.api.baseUrl}/api/recipes/${id}/steps/${stepIndex}/image`, 'DELETE', undefined, token);
    if (!response.ok) throw new Error(`Failed to delete step image: ${response.statusText}`);
  }

  /**
   * The shared recipe behind a token, from the unauthenticated public endpoint.
   * Returns null when the token is unknown or revoked, so the caller can show
   * the dead-link page instead of an error.
   */
  async getSharedRecipe(shareToken: string): Promise<SharedRecipe | null> {
    // Plain fetch, not apiFetch: apiFetch bounces a 401 to /login, and a
    // recipient holding a link must never be sent to a login page.
    const response = await fetch(
      `${appConfig.api.baseUrl}/api/public/recipes/shared/${encodeURIComponent(shareToken)}`,
      { headers: { Accept: 'application/json' } }
    );

    if (response.status === 404 || response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new Error(`Failed to fetch shared recipe: ${response.statusText}`);

    const dto: SharedRecipeDto = await response.json();

    // The public DTO carries side dishes as bare titles — there is no id to link
    // to on purpose. Synthetic indices satisfy the RecipeRef key; RecipeBody is
    // told not to render them as links.
    return {
      recipe: {
        id: dto.recipeId,
        title: dto.title,
        description: dto.description,
        ingredients: dto.ingredients,
        instructionSteps: dto.instructionSteps,
        ingredientSections: dto.ingredientSections,
        instructionSections: dto.instructionSections,
        prepTime: dto.prepTime,
        cookTime: dto.cookTime,
        cookTimeMinutes: dto.cookTimeMinutes,
        servings: dto.servings,
        quantityType: dto.quantityType,
        customUnit: dto.customUnit,
        // Carried through so a shared cake's pan picker can mark the original
        // tin and warn on conversion, exactly as the detail page does.
        panShape: dto.panShape,
        panDiameter: dto.panDiameter,
        panLength: dto.panLength,
        panWidth: dto.panWidth,
        panHeight: dto.panHeight,
        noCookTime: dto.noCookTime,
        imageUrl: dto.imageUrl,
        tips: dto.tips,
        sideDishes: dto.sideDishes.map((title, index) => ({ id: index, title })),
        updatedAt: dto.updatedAt,
      },
      ownerDisplayName: dto.ownerDisplayName,
    };
  }

  /**
   * The recipe's active share, if any. Owner/admin only — the API answers 403
   * for anyone else.
   */
  async getShare(id: string | number, token?: string): Promise<ShareStatus> {
    const response = await this.fetchWithTimeout(
      `${appConfig.api.baseUrl}/api/recipes/${id}/share`,
      appConfig.mocking.fetchTimeout,
      token
    );
    if (!response.ok) throw new Error(`Failed to fetch share: ${response.statusText}`);
    return await response.json();
  }

  /**
   * Creates a share link, or returns the existing active one. Idempotent, so a
   * double-click cannot mint a second token.
   */
  async createShare(id: string | number, token?: string): Promise<ShareStatus> {
    const response = await this.fetchWithBody(
      `${appConfig.api.baseUrl}/api/recipes/${id}/share`,
      'POST',
      undefined,
      token
    );
    if (!response.ok) throw new Error(`Failed to create share: ${response.statusText}`);
    return await response.json();
  }

  /** Revokes the active share. The link stops working immediately. */
  async revokeShare(id: string | number, token?: string): Promise<void> {
    const response = await this.fetchWithBody(
      `${appConfig.api.baseUrl}/api/recipes/${id}/share`,
      'DELETE',
      undefined,
      token
    );
    if (!response.ok) throw new Error(`Failed to revoke share: ${response.statusText}`);
  }

  /**
   * Download source photo `index` of a recipe as a file. Goes through the API
   * (Bearer auth, Content-Disposition: attachment) because the browser ignores
   * `download` on cross-origin blob-storage links.
   */
  async downloadSourceImage(recipeId: number, index: number, token?: string): Promise<void> {
    const fallbackName = `kilde-${index + 1}.jpg`;

    if (appConfig.mocking.enabled) {
      const url = mockRecipes.find((r) => r.id === recipeId)?.sourceImageUrls?.[index];
      if (!url) throw new Error('Kildebildet finnes ikke');
      saveBlob(await (await fetch(url)).blob(), fallbackName);
      return;
    }

    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const response = await apiFetch(
      `${appConfig.api.baseUrl}/api/recipes/${recipeId}/source-images/${index}`,
      { headers }
    );
    if (!response.ok) throw new Error(`Failed to download source image: ${response.statusText}`);

    const fileName = fileNameFromContentDisposition(response.headers.get('Content-Disposition')) ?? fallbackName;
    saveBlob(await response.blob(), fileName);
  }

  /**
   * Helper for mutation requests (POST/PUT/DELETE)
   */
  private fetchWithBody(url: string, method: string, body?: unknown, token?: string): Promise<Response> {
    const headers: Record<string, string> = {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
    };

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    return apiFetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  /**
   * Helper for multipart/form-data requests
   */
  private fetchMultipart(url: string, method: string, body: FormData, token?: string): Promise<Response> {
    const headers: Record<string, string> = { 'Accept': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return apiFetch(url, { method, headers, body });
  }

  /**
   * Helper method to fetch with timeout
   */
  private fetchWithTimeout(url: string, timeoutMs: number, token?: string): Promise<Response> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    const headers: Record<string, string> = {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
    };

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    return apiFetch(url, {
      signal: controller.signal,
      headers,
    })
      .finally(() => clearTimeout(timeoutId));
  }
}

// Export singleton instance
export const recipeService = new RecipeService();

/** The recipes stored on the device, for the offline answers (074 R1). */
function storedRecipes(): Promise<StoredRecipe[]> {
  return listRecipes();
}

/**
 * File name from a Content-Disposition header. Prefers the RFC 5987 `filename*`
 * form that ASP.NET also emits, then plain `filename`.
 */
export function fileNameFromContentDisposition(header: string | null): string | null {
  if (!header) return null;
  const extended = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (extended) {
    try {
      return decodeURIComponent(extended[1].trim());
    } catch {
      // Malformed encoding: fall through to the plain form.
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(header);
  return plain ? plain[1].trim() : null;
}

/** Saves a blob through a temporary object URL and `<a download>`. */
function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoke after the click has been handled; revoking synchronously can cancel it in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
