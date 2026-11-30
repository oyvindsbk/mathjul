import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { mockRecipes, type Recipe } from '../../src/lib/mock-data';
import { recipeHref } from '../../src/lib/recipe-url';
import { API } from './helpers/stock-api';

/**
 * Offline recipes (spec 072), and offline lists and planner (spec 074).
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
const MIDDAG = { id: 3, name: 'Middag', group: 'Måltidstype' };
const DESSERT = { id: 4, name: 'Dessert', group: 'Måltidstype' };
const JUL = { id: 18, name: 'Jul', group: 'Anledning' };

/**
 * Three stored recipes. Categories and dates are chosen so the offline filter
 * can be checked against the API's rules: Middag OR Dessert matches all three,
 * Middag AND Jul only the second. The second is the only favourite.
 */
const recipes: Recipe[] = mockRecipes.slice(0, 3).map((r, i) => ({
  ...r,
  imageUrl: i === 0 ? IMAGE_URL : null,
  updatedAt: UPDATED_AT,
  createdAt: `2026-11-0${3 - i}T12:00:00Z`,
  categories: [[MIDDAG], [MIDDAG, JUL], [DESSERT, JUL]][i],
  isLikedByMe: i === 1,
  ownerUserId: 1,
  sideDishes: [],
  usedAsSideDishIn: [],
}));
const [withImage, withoutImage, third] = recipes;

const GROUP = { id: 7, name: 'Familien', ownerEmail: EMAIL, memberCount: 1, createdAt: '2026-01-01T00:00:00Z' };

/** yyyy-MM-dd in local time, as the planner keys its days. */
function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Today's dinner in the group's meal plan. */
const plannedToday = () => ({
  id: 501,
  groupId: GROUP.id,
  date: todayKey(),
  recipeId: withoutImage.id,
  recipe: {
    id: withoutImage.id,
    title: withoutImage.title,
    imageUrl: null,
    mealTypeCategory: 'Middag',
    mealTypeCategories: ['Middag'],
    sideDishTitles: [],
  },
  matkasseRecipeId: null,
  matkasseRecipe: null,
  customTitle: null,
  customNote: null,
  isCustom: false,
  createdByEmail: EMAIL,
});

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
    (url) => url.href.startsWith(API) && url.pathname === '/api/recipes',
    whenOnline((route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: recipes }) : route.fulfill({ json: {} }),
    ),
  );
  await context.route(
    `${API}/api/recipes/liked`,
    whenOnline((route) => route.fulfill({ json: recipes.filter((r) => r.isLikedByMe) })),
  );
  await context.route(
    (url) => url.href.startsWith(API) && url.pathname === '/api/groups',
    whenOnline((route) => route.fulfill({ json: [GROUP] })),
  );
  await context.route(
    (url) => url.href.startsWith(API) && url.pathname === `/api/groups/${GROUP.id}`,
    whenOnline((route) =>
      route.fulfill({ json: { ...GROUP, mealPlanEnabled: true, members: [], recipes: [] } }),
    ),
  );
  await context.route(
    (url) => url.href.startsWith(API) && url.pathname === `/api/groups/${GROUP.id}/mealplans`,
    whenOnline((route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: [plannedToday()] }) : route.fulfill({ json: {} }),
    ),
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

/** Number of entries in one store of the offline IndexedDB database. */
function storedCount(page: Page, storeName = 'recipes'): Promise<number> {
  return page.evaluate(
    (name) =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open('mathjul-offline');
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains(name)) {
            db.close();
            return resolve(0);
          }
          const count = db.transaction(name).objectStore(name).count();
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
        };
        open.onerror = () => resolve(0);
      }),
    storeName,
  );
}

/** Snapshots one group yields: groups, the group, its meal plans and 4 matkasse weeks. */
const PLANNER_SNAPSHOTS = 7;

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
  await expect.poll(() => storedCount(page, 'snapshots')).toBe(PLANNER_SNAPSHOTS);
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

  test('the recipe list filters stored recipes offline', async ({ page, context }) => {
    await primeOnline(page);
    await page.goto('/alle-oppskrifter');
    await expect(page.getByTestId('recipe-grid')).toBeVisible();

    await goOffline(context);
    await page.reload();

    await expect(page.getByTestId('offline-notice')).toHaveAttribute('data-variant', 'showingStored');
    const cards = page.getByTestId('recipe-grid').locator('[data-testid^="recipe-card-"]');
    await expect(cards).toHaveCount(3);
    // Newest first, like the API.
    await expect(cards.first()).toContainText(withImage.title);
    // Likes need the API.
    await expect(page.getByRole('button', { name: /favoritter$/ })).toHaveCount(0);

    // A filter change stays on the page: no RSC request, no fall back to /offline.
    await page.getByTestId('filter-toggle').click();
    await page.getByRole('button', { name: 'Dessert', exact: true }).first().click();
    await expect(cards).toHaveCount(1);
    await expect(page).toHaveURL(/\/alle-oppskrifter\?cat=4$/);

    // Same category group: OR. Middag or Dessert is all three.
    await page.goto('/alle-oppskrifter?cat=3,4');
    await expect(cards).toHaveCount(3);

    // Different groups: AND. Middag and Jul is only the second recipe.
    await page.goto('/alle-oppskrifter?cat=3,18');
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText(withoutImage.title);

    const term = third.title.split(' ')[1].toLowerCase();
    await page.goto(`/alle-oppskrifter?q=${encodeURIComponent(term)}`);
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText(third.title);
  });

  test('the home page shows stored newest recipes and favourites offline', async ({ page, context }) => {
    await primeOnline(page);
    await goOffline(context);
    await page.reload();

    await expect(page.getByTestId('offline-notice')).toHaveAttribute('data-variant', 'showingStored');
    const favourites = page.locator('section', { has: page.getByRole('heading', { name: /Favoritter/ }) });
    await expect(favourites.getByRole('heading', { level: 3 })).toHaveText([withoutImage.title]);
    const newest = page.locator('section', { has: page.getByRole('heading', { name: 'Nyeste oppskrifter' }) });
    await expect(newest.getByRole('heading', { level: 3 })).toHaveText(recipes.map((r) => r.title));
  });

  test('the planner shows the stored meal plan read-only offline', async ({ page, context }) => {
    await primeOnline(page);
    await page.goto('/ukesplanlegger');
    await expect(page.getByTestId('day-cell').filter({ hasText: withoutImage.title })).toHaveCount(1);

    await goOffline(context);
    await page.reload();

    await expect(page.getByTestId('planner-offline-banner')).toContainText('viser lagret ukeplan for uke');
    const today = page.getByTestId('day-cell').filter({ hasText: withoutImage.title });
    await expect(today).toHaveCount(1);
    await expect(page.getByTestId('week-missing-button')).toHaveCount(0);

    await today.getByText(withoutImage.title).click();
    const modal = page.getByTestId('day-detail-modal');
    await expect(modal.getByTestId('planner-readonly-note')).toBeVisible();
    await expect(modal.getByRole('link', { name: 'Åpne' })).toBeVisible();
    await expect(modal.getByRole('button', { name: 'Fjern' })).toHaveCount(0);
    await expect(modal.getByRole('button', { name: '+ Legg til oppskrift' })).toHaveCount(0);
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

test.describe('Offline-synk uten service worker', () => {
  test.beforeEach(async ({ context, baseURL }) => {
    network.offline = false;
    await seedAuth(context);
    await mockBackend(context, baseURL!);
    // An outdated backend without the manifest endpoint (the bug behind 074 R9).
    await context.route(`${API}/api/recipes/offline-manifest`, (route) =>
      route.fulfill({ status: 404, json: {} }),
    );
  });

  test('a failed background sync is shown on the profile', async ({ page }) => {
    await page.goto('/profil');
    // The dev server runs on mock data, where the sync never runs.
    const mocking = await page.getByText('DEVELOPMENT MODE — USING MOCK DATA').count();
    const production =
      mocking === 0 &&
      (await page.evaluate(() =>
        Promise.race([
          navigator.serviceWorker.ready.then(() => true),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 10_000)),
        ]),
      ));
    test.skip(mocking > 0 || !production, 'Needs a production build (see file header).');
    await expect(page.getByTestId('offline-sync-error')).toContainText('offline manifest', { timeout: 20_000 });
  });

  test('a version 1 database upgrades to version 2 and keeps its recipes', async ({ page }) => {
    // A static page: no app code opens the database before the old one is in place.
    await page.goto('/offline.html');
    await page.evaluate(
      (recipe) =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('mathjul-offline', 1);
          open.onupgradeneeded = () => {
            open.result.createObjectStore('recipes', { keyPath: 'id' });
            open.result.createObjectStore('meta');
          };
          open.onsuccess = () => {
            const tx = open.result.transaction(['recipes', 'meta'], 'readwrite');
            tx.objectStore('recipes').put(recipe);
            tx.objectStore('meta').put({ userId: 1, lastSyncAt: null, schemaVersion: 1 }, 'state');
            tx.oncomplete = () => {
              open.result.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
          open.onerror = () => reject(open.error);
        }),
      withImage,
    );

    await page.goto('/offline');
    await expect(page.getByTestId('offline-list-item')).toHaveCount(1);
    await expect(page.getByTestId('offline-list-item')).toContainText(withImage.title);

    const db = await page.evaluate(
      () =>
        new Promise<{ version: number; stores: string[] }>((resolve) => {
          const open = indexedDB.open('mathjul-offline');
          open.onsuccess = () => {
            const result = { version: open.result.version, stores: [...open.result.objectStoreNames] };
            open.result.close();
            resolve(result);
          };
        }),
    );
    expect(db.version).toBe(2);
    expect(db.stores.sort()).toEqual(['meta', 'recipes', 'snapshots']);
  });
});
