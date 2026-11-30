import type { Page } from '@playwright/test';
import { API, GROUP_ID } from './api';
import type { ShoppingState } from './shopping-api';

export interface FakeOdaStatus {
  enabled: boolean;
  connected: boolean;
  connectedByName: string | null;
  connectedAt: string | null;
  needsReconnect: boolean;
  canManage: boolean;
}

export interface FakeOdaProduct {
  id: number;
  name: string;
  price: string | null;
  unitPrice?: string | null;
  unitName?: string | null;
  url?: string | null;
}

export interface FakePreviewLine {
  itemId: number;
  itemName: string;
  itemQuantity: number | null;
  itemUnit: string | null;
  kind: 'husket' | 'automatisk' | 'usikker' | 'ikke-funnet';
  product: FakeOdaProduct | null;
  quantity: number;
  alternatives: FakeOdaProduct[];
}

export interface OdaMockOptions {
  status?: Partial<FakeOdaStatus>;
  preview?: FakePreviewLine[];
  usual?: FakeOdaProduct[];
  /** Answer POST oda/cart with this status and body instead of success. */
  fillFailure?: { status: number; body: unknown };
  /** Where POST oda/connect sends the browser. */
  authorizeUrl?: string;
  /** The shopping-list mock's state, so a fill can move the sent items to i-kurv. */
  list?: ShoppingState;
}

export interface OdaState {
  status: FakeOdaStatus;
  connectCalls: number;
  disconnectCalls: number;
  fills: { itemId: number; productId: number; productName: string; quantity: number }[][];
}

export const DISCONNECTED: FakeOdaStatus = {
  enabled: true, connected: false, connectedByName: null, connectedAt: null, needsReconnect: false, canManage: true,
};

export const CONNECTED: FakeOdaStatus = {
  enabled: true, connected: true, connectedByName: 'E2E', connectedAt: '2026-11-30T10:00:00Z', needsReconnect: false, canManage: true,
};

/** In-memory stand-in for the Oda endpoints (spec 076). Never reaches Oda or the real API. */
export async function mockOda(page: Page, options: OdaMockOptions = {}): Promise<OdaState> {
  const state: OdaState = {
    status: { ...DISCONNECTED, ...options.status },
    connectCalls: 0,
    disconnectCalls: 0,
    fills: [],
  };
  const base = `${API}/api/groups/${GROUP_ID}/oda`;

  await page.route(base, async (route) => {
    if (route.request().method() === 'DELETE') {
      state.disconnectCalls++;
      state.status = { ...state.status, connected: false, connectedByName: null, connectedAt: null };
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({ json: state.status });
  });

  await page.route(`${base}/connect`, async (route) => {
    state.connectCalls++;
    // The real flow returns through Oda and the API callback; here we land on the result directly.
    state.status = { ...state.status, connected: true, connectedByName: 'E2E', connectedAt: new Date().toISOString() };
    return route.fulfill({ json: { authorizeUrl: options.authorizeUrl ?? 'about:blank' } });
  });

  await page.route(`${base}/cart/preview`, (route) => route.fulfill({ json: options.preview ?? [] }));

  await page.route(`${base}/cart`, async (route) => {
    if (options.fillFailure) return route.fulfill({ status: options.fillFailure.status, json: options.fillFailure.body });
    const { lines } = route.request().postDataJSON() as { lines: OdaState['fills'][number] };
    state.fills.push(lines);
    if (options.list) {
      for (const line of lines) {
        const item = options.list.items.find((i) => i.id === line.itemId);
        if (item) item.status = 'i-kurv';
      }
    }
    return route.fulfill({
      json: {
        productsAdded: lines.length,
        itemsSent: lines.length,
        cartQuantity: lines.reduce((sum, l) => sum + l.quantity, 0),
        cartTotal: 'kr 123,40',
        validationMessages: ['Minstebeløpet er ikke nådd'],
        cartUrl: 'https://oda.example/no/cart/',
      },
    });
  });

  // Like the server, leave out what the list already names.
  await page.route(`${base}/usual`, (route) => {
    const onList = new Set((options.list?.items ?? []).map((i) => i.name.toLowerCase()));
    return route.fulfill({ json: (options.usual ?? []).filter((p) => !onList.has(p.name.toLowerCase())) });
  });

  return state;
}
