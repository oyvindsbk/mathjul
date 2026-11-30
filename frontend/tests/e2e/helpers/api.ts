import type { Page } from '@playwright/test';

export const API = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:5238';
export const GROUP_ID = 1;

/** Seed a structurally valid dev token before any page script runs. */
export async function seedAuth(page: Page) {
  await page.addInitScript(() => {
    const b64 = (o: unknown) =>
      btoa(JSON.stringify(o)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ email: 'e2e@example.com', exp })}.e2e`;
    localStorage.setItem('jwt_token', token);
    document.cookie = `auth_token=${token}; path=/; SameSite=Lax`;
  });
}

/** One group the caller belongs to, so pages get past the "no groups" branch. */
export async function mockGroups(page: Page) {
  await page.route(`${API}/api/groups`, (route) =>
    route.fulfill({
      json: [
        {
          id: GROUP_ID,
          name: 'Husholdning',
          ownerEmail: 'e2e@example.com',
          memberCount: 1,
          createdAt: new Date().toISOString(),
        },
      ],
    })
  );
}

/** yyyy-MM-dd in local time, `offsetDays` from today. */
export function dateFromToday(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return dateKey(d);
}

/** yyyy-MM-dd in local time. */
export function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Monday of the week `weekOffset` weeks from now, as yyyy-MM-dd (the planner's week key). */
export function mondayKey(weekOffset = 0): string {
  const d = new Date();
  const day = d.getDay();
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day) + weekOffset * 7);
  return dateKey(d);
}
