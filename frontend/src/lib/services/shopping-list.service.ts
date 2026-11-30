import { apiFetch } from '../api-fetch';
import { appConfig } from '../config';

/** `i-kurv`: sent to the group's Oda cart (076), not to be sent again. */
export type ShoppingStatus = 'aapen' | 'kjopt' | 'i-kurv';
export type ShoppingSource = 'manuell' | 'ukeplan';

export interface ShoppingListItem {
  id: number;
  name: string;
  quantity: number | null;
  unit: string | null;
  note: string | null;
  source: ShoppingSource;
  status: ShoppingStatus;
}

export interface ShoppingListItemInput {
  name: string;
  quantity?: number | null;
  unit?: string | null;
  note?: string | null;
  source?: ShoppingSource;
}

export interface ShoppingListChanges {
  name?: string;
  quantity?: number;
  unit?: string;
  note?: string;
  status?: ShoppingStatus;
}

/** One amount of a suggested ingredient. Amounts are only summed within one unit. */
export interface SuggestionQuantity {
  quantity: number | null;
  unit: string | null;
}

/** An ingredient of the picked meals that is not on the list yet (075 R4). */
export interface ShoppingSuggestion {
  name: string;
  normalizedName: string;
  quantities: SuggestionQuantity[];
  /** Titles of the picked meals that use it. */
  recipes: string[];
}

/** A planned meal from today onward, which the user can pick to shop for. */
export interface UpcomingMeal {
  mealPlanId: number;
  date: string; // yyyy-MM-dd
  title: string;
  /** False for matkasse and custom entries, which carry no ingredient list. */
  hasIngredients: boolean;
}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    // Body was not JSON; use the fallback.
  }
  return fallback;
}

/** A group's shared shopping list (061, 075). */
class ShoppingListService {
  private base(groupId: number): string {
    return `${appConfig.api.baseUrl}/api/groups/${groupId}/shopping-list`;
  }

  private headers(token: string, json = true): HeadersInit {
    const h: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${token}` };
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }

  private async request<T>(url: string, init: RequestInit, fallback: string): Promise<T> {
    const res = await apiFetch(url, init);
    if (!res.ok) throw new Error(await errorMessage(res, fallback));
    if (res.status === 204) return undefined as T;
    return res.json() as Promise<T>;
  }

  getItems(groupId: number, token: string): Promise<ShoppingListItem[]> {
    return this.request(this.base(groupId), { headers: this.headers(token) }, 'Kunne ikke hente handlelisten');
  }

  addItems(groupId: number, items: ShoppingListItemInput[], token: string): Promise<ShoppingListItem[]> {
    return this.request(
      this.base(groupId),
      { method: 'POST', headers: this.headers(token), body: JSON.stringify({ items }) },
      'Kunne ikke legge til på handlelisten'
    );
  }

  updateItem(groupId: number, id: number, changes: ShoppingListChanges, token: string): Promise<ShoppingListItem> {
    return this.request(
      `${this.base(groupId)}/${id}`,
      { method: 'PATCH', headers: this.headers(token), body: JSON.stringify(changes) },
      'Kunne ikke oppdatere varen'
    );
  }

  deleteItem(groupId: number, id: number, token: string): Promise<void> {
    return this.request(
      `${this.base(groupId)}/${id}`,
      { method: 'DELETE', headers: this.headers(token, false) },
      'Kunne ikke slette varen'
    );
  }

  /** Removes every item with `status`: bought ones, or those sent to the Oda cart. */
  clearStatus(groupId: number, status: 'kjopt' | 'i-kurv', token: string): Promise<{ removed: number }> {
    return this.request(
      `${this.base(groupId)}?status=${status}`,
      { method: 'DELETE', headers: this.headers(token, false) },
      'Kunne ikke tømme listen'
    );
  }

  /** Planned meals from `from` (the user's today, yyyy-MM-dd) onward. Not tied to a week. */
  getUpcomingMeals(groupId: number, from: string, token: string): Promise<UpcomingMeal[]> {
    const url = `${this.base(groupId)}/meals?from=${encodeURIComponent(from)}`;
    return this.request(url, { headers: this.headers(token) }, 'Kunne ikke hente planlagte måltider');
  }

  /** The picked meals' ingredients that are not on the list yet. */
  getMealIngredients(groupId: number, mealPlanIds: number[], token: string): Promise<ShoppingSuggestion[]> {
    const url = `${this.base(groupId)}/ingredients?mealPlanIds=${mealPlanIds.join(',')}`;
    return this.request(url, { headers: this.headers(token) }, 'Kunne ikke hente ingrediensene');
  }
}

export const shoppingListService = new ShoppingListService();

/** List rows for a suggestion: one per unit, since amounts in different units are not added. */
export function suggestionToItems(suggestion: ShoppingSuggestion): ShoppingListItemInput[] {
  const note = suggestion.recipes.join(', ').slice(0, 200) || null;
  const quantities = suggestion.quantities.length > 0 ? suggestion.quantities : [{ quantity: null, unit: null }];
  return quantities.map((q) => ({ name: suggestion.name, quantity: q.quantity, unit: q.unit, note, source: 'ukeplan' }));
}
