import type { Page } from '@playwright/test';
import { API, GROUP_ID } from './api';

export interface FakeTakeaway {
  id: number;
  groupId: number;
  groupName: string;
  name: string;
  place: string;
  orderUrl: string | null;
  note: string | null;
}

export const takeaway = (id: number, name: string, extra: Partial<FakeTakeaway> = {}): FakeTakeaway => ({
  id, groupId: GROUP_ID, groupName: 'Husholdning', name, place: 'Peppes', orderUrl: null, note: null, ...extra,
});

/** An in-memory `/api/takeaways`, so the pages can be tested without a backend. */
export async function mockTakeaways(page: Page, initial: FakeTakeaway[] = []) {
  const state = { items: [...initial] };

  await page.route(new RegExp(`${API}/api/takeaways(/\\d+)?$`), async (route) => {
    const request = route.request();
    const method = request.method();
    const id = Number(request.url().split('/').pop());

    if (method === 'GET') return route.fulfill({ json: state.items });
    if (method === 'DELETE') {
      state.items = state.items.filter((t) => t.id !== id);
      return route.fulfill({ status: 204 });
    }

    const body = request.postDataJSON() as Omit<FakeTakeaway, 'id' | 'groupName'>;
    if (method === 'POST') {
      const created = { ...takeaway(state.items.length + 1, body.name), ...body };
      state.items.push(created);
      return route.fulfill({ json: created });
    }
    state.items = state.items.map((t) => (t.id === id ? { ...t, ...body } : t));
    return route.fulfill({ json: state.items.find((t) => t.id === id) });
  });

  return state;
}
