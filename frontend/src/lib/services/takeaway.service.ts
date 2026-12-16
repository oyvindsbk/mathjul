import { apiFetch } from '../api-fetch';
import { appConfig } from '../config';

export interface Takeaway {
  id: number;
  groupId: number;
  groupName: string;
  name: string;
  place: string;
  orderUrl: string | null;
  note: string | null;
}

export interface TakeawayInput {
  name: string;
  place: string;
  orderUrl: string;
  note: string;
}

class TakeawayService {
  private baseUrl = `${appConfig.api.baseUrl}/api/takeaways`;

  private async send(url: string, method: string, token?: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const response = await apiFetch(url, {
      method,
      headers,
      credentials: 'include',
      // The wheel waits for this list, so a stalled network must not hang it.
      signal: method === 'GET' ? AbortSignal.timeout(appConfig.mocking.fetchTimeout) : undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? 'Noe gikk galt med takeaway');
    }
    return response;
  }

  /** Entries from all the caller's groups. Not stored for offline use (spec 080). */
  async getAll(token?: string): Promise<Takeaway[]> {
    const response = await this.send(this.baseUrl, 'GET', token);
    return (await response.json()) as Takeaway[];
  }

  async create(groupId: number, input: TakeawayInput, token?: string): Promise<void> {
    await this.send(this.baseUrl, 'POST', token, { groupId, ...input });
  }

  async update(id: number, input: TakeawayInput, token?: string): Promise<void> {
    await this.send(`${this.baseUrl}/${id}`, 'PUT', token, input);
  }

  async remove(id: number, token?: string): Promise<void> {
    await this.send(`${this.baseUrl}/${id}`, 'DELETE', token);
  }
}

export const takeawayService = new TakeawayService();
