import type { Page } from '@playwright/test';
import { API, GROUP_ID } from './api';

export interface FakeShoppingItem {
  id: number;
  name: string;
  quantity: number | null;
  unit: string | null;
  note: string | null;
  source: string;
  status: string;
}

export interface FakeSuggestion {
  name: string;
  normalizedName: string;
  quantities: { quantity: number | null; unit: string | null }[];
  recipes: string[];
}

/** A planned meal and its ingredients (none for matkasse and custom entries). */
export interface FakeMeal {
  mealPlanId: number;
  date: string;
  title: string;
  ingredients: FakeSuggestion[];
}

export interface ShoppingState {
  items: FakeShoppingItem[];
  /** `from` of every upcoming-meals request, in call order. */
  mealsFrom: string[];
  /** The meal ids of every ingredients request, in call order. */
  ingredientRequests: number[][];
}

/**
 * In-memory stand-in for the shopping-list endpoints. The picked meals' ingredients
 * are merged and, like the server, leave out names already on the list.
 */
export async function mockShoppingList(
  page: Page,
  seeds: FakeShoppingItem[] = [],
  meals: FakeMeal[] = [],
): Promise<ShoppingState> {
  const state: ShoppingState = { items: [...seeds], mealsFrom: [], ingredientRequests: [] };
  let nextId = Math.max(0, ...seeds.map((i) => i.id)) + 1;
  const list = `${API}/api/groups/${GROUP_ID}/shopping-list`;

  await page.route(new RegExp(`${list}(\\?.*)?$`), async (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: state.items });
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as { items: Partial<FakeShoppingItem>[] };
      const created = body.items.map((i) => ({
        id: nextId++,
        name: i.name ?? '',
        quantity: i.quantity ?? null,
        unit: i.unit ?? null,
        note: i.note ?? null,
        source: i.source ?? 'manuell',
        status: 'aapen',
      }));
      state.items.push(...created);
      return route.fulfill({ json: created });
    }
    if (request.method() === 'DELETE') {
      const status = new URL(request.url()).searchParams.get('status') ?? 'kjopt';
      const removed = state.items.filter((i) => i.status === status).length;
      state.items = state.items.filter((i) => i.status !== status);
      return route.fulfill({ json: { removed } });
    }
    return route.fulfill({ status: 405, body: '' });
  });

  await page.route((url) => url.href.startsWith(`${list}/meals?`), async (route) => {
    state.mealsFrom.push(new URL(route.request().url()).searchParams.get('from') ?? '');
    return route.fulfill({
      json: meals.map((m) => ({
        mealPlanId: m.mealPlanId, date: m.date, title: m.title, hasIngredients: m.ingredients.length > 0,
      })),
    });
  });

  await page.route((url) => url.href.startsWith(`${list}/ingredients?`), async (route) => {
    const ids = (new URL(route.request().url()).searchParams.get('mealPlanIds') ?? '')
      .split(',')
      .filter(Boolean)
      .map(Number);
    state.ingredientRequests.push(ids);
    const onList = new Set(state.items.map((i) => i.name.toLowerCase()));
    const merged = new Map<string, FakeSuggestion>();
    for (const meal of meals.filter((m) => ids.includes(m.mealPlanId))) {
      for (const s of meal.ingredients) {
        if (onList.has(s.normalizedName)) continue;
        const existing = merged.get(s.normalizedName);
        if (existing) existing.recipes = [...new Set([...existing.recipes, ...s.recipes])];
        else merged.set(s.normalizedName, { ...s, recipes: [...s.recipes] });
      }
    }
    return route.fulfill({ json: [...merged.values()] });
  });

  await page.route(new RegExp(`${list}/(\\d+)$`), async (route) => {
    const request = route.request();
    const id = Number(/\/shopping-list\/(\d+)$/.exec(request.url())![1]);
    const item = state.items.find((i) => i.id === id);
    if (!item) return route.fulfill({ status: 404, json: { error: 'Varen finnes ikke' } });

    if (request.method() === 'PATCH') {
      Object.assign(item, request.postDataJSON());
      return route.fulfill({ json: item });
    }
    if (request.method() === 'DELETE') {
      state.items = state.items.filter((i) => i.id !== id);
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({ status: 405, body: '' });
  });

  return state;
}
