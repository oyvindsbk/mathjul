import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { mockRecipes, type Recipe } from '../../src/lib/mock-data';
import { recipeHref } from '../../src/lib/recipe-url';
import { API } from './helpers/stock-api';

/**
 * Offline recipes (spec 072).
 *
 * Needs the service worker, which is only built in production:
 *
 *   npm run build && npx next start -p 3200
 *   PW_BASE_URL=http://localhost:3200 npx playwright test offline --config=playwright.local.config.ts
 *
 * Against the dev server it skips itself. Chromium only: there `context.route`
 * also intercepts the requests the service worker makes on the page's behalf.
 */

// Lets `context.route` (and so `goOffline`) see the service worker's own fetches.
// Without it the worker's navigation requests reach the server even "offline".
// Read when the worker launches the browser, which happens after this file loads.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

const EMAIL = 'e2e@example.com';
const IMAGE_URL = 'https://images.e2e.test/fiskesuppe.png';
// 1×1 transparent PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const UPDATED_AT = '2026-11-01T12:00:00Z';
const recipes: Recipe[] = mockRecipes.slice(0, 2).map((r, i) => ({
  ...r,
  imageUrl: i === 0 ? IMAGE_URL : null,
  updatedAt: UPDATED_AT,
  sideDishes: [],
  usedAsSideDishIn: [],
}));
const [withImage, withoutImage] = recipes;

async function seedAuth(context: BrowserContext) {
  await context.addInitScript((email: string) => {
    const b64 = (o: unknown) =>
      btoa(JSON.stringify(o)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ email, exp })}.e2e`;
    localStorage.setItem('jwt_token', token);
    document.cookie = `auth_token=${token}; path=/; SameSite=Lax`;
  }, EMAIL);
}

/**
 * `context.setOffline` alone does not cut off requests that a route fulfils, nor
 * reliably the service worker's own fetches. Every route below therefore checks
 * this flag and fails the request like a dropped connection.
 */
const network = { offline: false };

type Handler = Parameters<BrowserContext['route']>[1];
const whenOnline =
  (handler: Handler): Handler =>
  (route, request) =>
    network.offline ? route.abort('internetdisconnected') : handler(route, request);

async function goOffline(context: BrowserContext) {
  network.offline = true;
  await context.setOffline(true);
}

/** Fakes the API and the image host. Later routes take precedence over the catch-all. */
async function mockBackend(context: BrowserContext, baseURL: string) {
  // The app server itself: untouched online, unreachable offline.
  await context.route(`${baseURL}/**`, whenOnline((route) => route.fallback()));

  await context.route(
    `${API}/**`,
    whenOnline((route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.fulfill({ json: {} }),
    ),
  );
  await context.route(
    `${API}/api/auth/ensure-user`,
    whenOnline((route) => route.fulfill({ json: { id: 1, name: 'E2E', nickname: null } })),
  );
  await context.route(
    `${API}/api/recipes/offline-manifest`,
    whenOnline((route) =>
      route.fulfill({
        json: recipes.map((r) => ({ id: r.id, updatedAt: r.updatedAt, imageUrl: r.imageUrl ?? null })),
      }),
    ),
  );
  await context.route(
    new RegExp(`${API}/api/recipes/(\\d+)$`),
    whenOnline((route) => {
      const id = Number(/\/(\d+)$/.exec(route.request().url())![1]);
      const recipe = recipes.find((r) => r.id === id);
      return recipe ? route.fulfill({ json: recipe }) : route.fulfill({ status: 404, json: {} });
    }),
  );
  await context.route(
    IMAGE_URL,
    whenOnline((route) =>
      route.fulfill({
        body: PNG,
        contentType: 'image/png',
        headers: { 'access-control-allow-origin': '*' },
      }),
    ),
  );
}

/** Number of recipes in the offline IndexedDB store. */
function storedCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open('mathjul-offline');
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('recipes')) {
            db.close();
            return resolve(0);
          }
          const count = db.transaction('recipes').objectStore('recipes').count();
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
        };
        open.onerror = () => resolve(0);
      }),
  );
}

/** Loads the app online, waits for the service worker to control it and the sync to finish. */
async function primeOnline(page: Page) {
  await page.goto('/');
  const hasWorker = await page.evaluate(() =>
    Promise.race([
      navigator.serviceWorker.ready.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 10_000)),
    ]),
  );
  test.skip(!hasWorker, 'Needs a production build with the service worker (see file header).');

  // Reload so this document is controlled and lands in the pages cache.
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect.poll(() => storedCount(page), { timeout: 20_000 }).toBe(recipes.length);
  await expect
    .poll(() => page.evaluate(async (url) => !!(await (await caches.open('recipe-images-offline')).match(url)), IMAGE_URL))
    .toBe(true);
}

test.describe('Offline-oppskrifter', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Service-worker routing is Chromium-only');

  test.beforeEach(async ({ context, baseURL }) => {
    network.offline = false;
    await seedAuth(context);
    await mockBackend(context, baseURL!);
  });

  test('stored recipes are browsable offline, with images', async ({ page, context }) => {
    await primeOnline(page);
    await goOffline(context);

    await page.goto('/');
    await page.getByTestId('offline-notice-link').click();

    await expect(page).toHaveURL(/\/offline$/);
    const items = page.getByTestId('offline-list-item');
    await expect(items).toHaveCount(recipes.length);

    await items.filter({ hasText: withImage.title }).click();
    await expect(page).toHaveURL(new RegExp(`/offline\\?id=${withImage.id}$`));
    const recipe = page.getByTestId('offline-recipe');
    await expect(recipe.getByRole('heading', { name: withImage.title })).toBeVisible();

    const image = recipe.getByRole('img', { name: withImage.title });
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(1);

    await page.getByTestId('offline-back-link').click();
    await expect(page.getByTestId('offline-list')).toBeVisible();
  });

  test('an unvisited recipe URL redirects to its offline copy', async ({ page, context }) => {
    await primeOnline(page);
    await goOffline(context);

    await page.goto(`/recipes/${withoutImage.id}-uten-bilde`);

    await expect(page).toHaveURL(new RegExp(`/offline\\?id=${withoutImage.id}$`));
    await expect(page.getByTestId('offline-recipe').getByRole('heading', { name: withoutImage.title })).toBeVisible();
  });

  test('a cached recipe page falls back to the stored copy', async ({ page, context }) => {
    await primeOnline(page);
    // Visit online, at the canonical slug URL (the bare id is rewritten client-side
    // and never lands in the pages cache), so the page shell is cached.
    await page.goto(recipeHref(withImage.id, withImage.title));
    await expect(page.getByRole('heading', { name: withImage.title })).toBeVisible();

    await goOffline(context);
    await page.reload();

    await expect(page.getByTestId('offline-recipe-banner')).toBeVisible();
    await expect(page.getByRole('heading', { name: withImage.title })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Slett oppskrift' })).toHaveCount(0);
  });

  test('logout deletes the offline data', async ({ page }) => {
    await primeOnline(page);

    await page.getByTitle(EMAIL).click();
    await page.getByRole('button', { name: 'Logg ut' }).click();

    await expect
      .poll(() =>
        page.evaluate(async () => ({
          dbs: (await indexedDB.databases()).filter((d) => d.name === 'mathjul-offline').length,
          images: await caches.has('recipe-images-offline'),
        })),
      )
      .toEqual({ dbs: 0, images: false });
  });
});
