import { apiFetch } from '../api-fetch';
import { appConfig } from '../config';
import { withOfflineFallback } from '../offline/fallback';
import { saveMealPlans, storedMealPlans } from '../offline/planner';

export interface MealPlanRecipe {
  id: number;
  title: string;
  imageUrl: string | null;
  mealTypeCategory: string | null;
  mealTypeCategories: string[];
  /** Titles of side dishes attached to this recipe, in order. */
  sideDishTitles: string[];
}

export interface MealPlanMatkasse {
  id: number;
  tittel: string;
  beskrivelse: string | null;
  leverandor: string;
  imageUrl: string | null;
}

export interface MealPlan {
  id: number;
  groupId: number;
  date: string; // yyyy-MM-dd
  recipeId: number | null;
  recipe: MealPlanRecipe | null;
  matkasseRecipeId: number | null;
  matkasseRecipe: MealPlanMatkasse | null;
  customTitle: string | null;
  customNote: string | null;
  isCustom: boolean;
  createdByEmail: string | null;
}

/** Fields updatable on an existing entry. Omit a field to leave it unchanged. */
export interface MealPlanChanges {
  date?: string; // yyyy-MM-dd
  customTitle?: string;
  customNote?: string | null;
}

class MealPlanService {
  /**
   * Offline, the stored plans inside `from`–`to` (074 R5). Online answers are
   * written through for the part inside the stored window (R6).
   */
  async getMealPlans(groupId: number, from: string, to: string, token: string): Promise<MealPlan[]> {
    return withOfflineFallback(
      async () => {
        const plans = await this.fetchMealPlans(groupId, from, to, token);
        saveMealPlans(groupId, from, to, plans).catch(() => {});
        return plans;
      },
      () => storedMealPlans(groupId, from, to),
    );
  }

  /** The API call alone, without the offline fallback. The offline sync uses this. */
  async fetchMealPlans(groupId: number, from: string, to: string, token: string): Promise<MealPlan[]> {
    const url = new URL(`${appConfig.api.baseUrl}/api/groups/${groupId}/mealplans`);
    url.searchParams.set('from', from);
    url.searchParams.set('to', to);

    const response = await apiFetch(url.toString(), {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) throw new Error(`Failed to fetch meal plans: ${response.statusText}`);
    return response.json();
  }

  async createMealPlan(groupId: number, date: string, recipeId: number, token: string): Promise<MealPlan> {
    const response = await apiFetch(`${appConfig.api.baseUrl}/api/groups/${groupId}/mealplans`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ date, recipeId }),
    });

    if (!response.ok) throw new Error(`Failed to create meal plan: ${response.statusText}`);
    return response.json();
  }

  async createMealPlanMatkasse(groupId: number, date: string, matkasseRecipeId: number, token: string): Promise<MealPlan> {
    const response = await apiFetch(`${appConfig.api.baseUrl}/api/groups/${groupId}/mealplans`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ date, matkasseRecipeId }),
    });

    if (!response.ok) throw new Error(`Failed to create meal plan: ${response.statusText}`);
    return response.json();
  }

  async createCustomMealPlan(groupId: number, date: string, customTitle: string, customNote: string | null, token: string): Promise<MealPlan> {
    const response = await apiFetch(`${appConfig.api.baseUrl}/api/groups/${groupId}/mealplans`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ date, customTitle, customNote }),
    });

    if (!response.ok) throw new Error(`Failed to create custom meal plan: ${response.statusText}`);
    return response.json();
  }

  /**
   * Partial update of an existing entry. Only the supplied fields change; omitted
   * fields are left untouched. customTitle/customNote apply to custom cards only —
   * the API rejects them on recipe and matkasse entries.
   */
  async updateMealPlan(
    groupId: number,
    entryId: number,
    changes: MealPlanChanges,
    token: string,
  ): Promise<MealPlan> {
    const response = await apiFetch(`${appConfig.api.baseUrl}/api/groups/${groupId}/mealplans/${entryId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(changes),
    });

    if (!response.ok) throw new Error(`Failed to update meal plan: ${response.statusText}`);
    return response.json();
  }

  async deleteMealPlan(groupId: number, entryId: number, token: string): Promise<void> {
    const response = await apiFetch(`${appConfig.api.baseUrl}/api/groups/${groupId}/mealplans/${entryId}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok && response.status !== 404) {
      throw new Error(`Failed to delete meal plan: ${response.statusText}`);
    }
  }

  async generateAiPlan(groupId: number, weekStart: string, token: string): Promise<MealPlan[]> {
    const response = await apiFetch(`${appConfig.api.baseUrl}/api/groups/${groupId}/mealplans/ai-plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ weekStart }),
    });

    if (!response.ok) throw new Error(`Failed to generate AI plan: ${response.statusText}`);
    return response.json();
  }
}

export const mealPlanService = new MealPlanService();
