import { apiFetch } from '../api-fetch';
import { appConfig } from '../config';

/** The group's Oda connection (spec 076). */
export interface OdaStatus {
  /** False when the server lacks the Oda setup (encryption key or callback URL). */
  enabled: boolean;
  connected: boolean;
  connectedByName: string | null;
  connectedAt: string | null;
  needsReconnect: boolean;
  /** True for the group creator: the only one who may connect, disconnect or use the cart. */
  canManage: boolean;
}

export interface OdaProduct {
  id: number;
  name: string;
  price: string | null;
  unitPrice: string | null;
  unitName: string | null;
  url: string | null;
}

export type OdaMatchKind = 'husket' | 'automatisk' | 'usikker' | 'ikke-funnet';

/** One open list item and the product chosen for it (R7–R9). */
export interface OdaPreviewLine {
  itemId: number;
  itemName: string;
  itemQuantity: number | null;
  itemUnit: string | null;
  kind: OdaMatchKind;
  product: OdaProduct | null;
  quantity: number;
  alternatives: OdaProduct[];
}

export interface OdaFillLine {
  itemId: number;
  productId: number;
  productName: string;
  quantity: number;
}

export interface OdaFillResult {
  productsAdded: number;
  itemsSent: number;
  cartQuantity: number;
  cartTotal: string | null;
  validationMessages: string[];
  /** Where the user reviews and pays; checkout is not available through MCP. */
  cartUrl: string | null;
}

/** An Oda failure. `needsReconnect` asks the creator to log in to Oda again. */
export class OdaError extends Error {
  constructor(message: string, readonly status: number, readonly needsReconnect = false) {
    super(message);
  }
}

class OdaService {
  private base(groupId: number): string {
    return `${appConfig.api.baseUrl}/api/groups/${groupId}/oda`;
  }

  private async request<T>(url: string, init: RequestInit, token: string, fallback: string): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${token}` };
    if (init.body) headers['Content-Type'] = 'application/json';
    const res = await apiFetch(url, { ...init, headers });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string; needsReconnect?: boolean };
      throw new OdaError(body.error ?? fallback, res.status, body.needsReconnect === true);
    }
    if (res.status === 204) return undefined as T;
    return res.json() as Promise<T>;
  }

  getStatus(groupId: number, token: string): Promise<OdaStatus> {
    return this.request(this.base(groupId), {}, token, 'Kunne ikke hente Oda-status');
  }

  /** Starts Oda's login; the caller sends the browser to the returned URL. */
  connect(groupId: number, token: string): Promise<{ authorizeUrl: string }> {
    return this.request(`${this.base(groupId)}/connect`, { method: 'POST' }, token, 'Kunne ikke starte Oda-innloggingen');
  }

  disconnect(groupId: number, token: string): Promise<void> {
    return this.request(this.base(groupId), { method: 'DELETE' }, token, 'Kunne ikke koble fra Oda');
  }

  preview(groupId: number, token: string): Promise<OdaPreviewLine[]> {
    return this.request(`${this.base(groupId)}/cart/preview`, { method: 'POST' }, token, 'Kunne ikke finne varene hos Oda');
  }

  fill(groupId: number, lines: OdaFillLine[], token: string): Promise<OdaFillResult> {
    return this.request(
      `${this.base(groupId)}/cart`,
      { method: 'POST', body: JSON.stringify({ lines }) },
      token,
      'Kunne ikke legge varene i handlekurven'
    );
  }

  usual(groupId: number, token: string): Promise<OdaProduct[]> {
    return this.request(`${this.base(groupId)}/usual`, {}, token, 'Kunne ikke hente det dere pleier å kjøpe');
  }
}

export const odaService = new OdaService();

/** What `?oda=` on the group page means after the login round trip. */
export const ODA_RESULT_MESSAGES: Record<string, { text: string; ok: boolean }> = {
  tilkoblet: { text: 'Oda er koblet til gruppen.', ok: true },
  avbrutt: { text: 'Tilkoblingen til Oda ble avbrutt.', ok: false },
  feil: { text: 'Tilkoblingen til Oda feilet. Prøv igjen.', ok: false },
  utlopt: { text: 'Innloggingen tok for lang tid. Prøv igjen fra gruppesiden.', ok: false },
};
