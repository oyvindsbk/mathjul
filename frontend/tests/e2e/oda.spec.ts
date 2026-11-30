import { test, expect, type Page } from '@playwright/test';
import { API, GROUP_ID, mockGroups, seedAuth } from './helpers/api';
import { mockShoppingList, type FakeShoppingItem } from './helpers/shopping-api';
import { CONNECTED, mockOda, type FakePreviewLine } from './helpers/oda-api';

/**
 * Oda cart from the shopping list (spec 076), against a mocked API. Nothing here
 * talks to Oda; the real login and cart are checked by hand (tasks.md, Task 8).
 */

const LIST_URL = '/ukesplanlegger?view=handleliste';
const GROUP_URL = `/grupper/${GROUP_ID}`;

async function mockGroupAndPlanner(page: Page) {
  await page.route(`${API}/api/groups/${GROUP_ID}`, (route) =>
    route.fulfill({
      json: {
        id: GROUP_ID, name: 'Husholdning', ownerEmail: 'e2e@example.com', createdAt: '2026-01-01T00:00:00Z',
        mealPlanEnabled: true,
        members: [{ userId: 1, email: 'e2e@example.com', displayName: 'E2E', joinedAt: '2026-01-01T00:00:00Z' }],
        recipes: [],
      },
    })
  );
  await page.route(new RegExp(`${API}/api/groups/${GROUP_ID}/mealplans\\?`), (route) => route.fulfill({ json: [] }));
  await page.route(new RegExp(`${API}/api/groups/${GROUP_ID}/shopping-list/suggestions\\?`), (route) =>
    route.fulfill({ json: { weekStart: '2026-11-30', suggestions: [], withoutIngredients: [] } })
  );
}

const item = (id: number, name: string, quantity: number | null = null, unit: string | null = null): FakeShoppingItem => ({
  id, name, quantity, unit, note: null, source: 'manuell', status: 'aapen',
});

const product = (id: number, name: string, price = 'kr 10,00') => ({ id, name, price, unitPrice: null, unitName: null, url: null });

/** One line of each kind, for items 1–4. */
const PREVIEW: FakePreviewLine[] = [
  { itemId: 1, itemName: 'Melk', itemQuantity: 2, itemUnit: 'l', kind: 'husket',
    product: product(101, 'Tine Lettmelk 1 l'), quantity: 2, alternatives: [] },
  { itemId: 2, itemName: 'Tortilla', itemQuantity: null, itemUnit: null, kind: 'automatisk',
    product: product(102, 'Tortilla Original 8 stk'), quantity: 1,
    alternatives: [product(102, 'Tortilla Original 8 stk'), product(103, 'Tortilla Fullkorn 8 stk')] },
  { itemId: 3, itemName: 'Bearnaise', itemQuantity: null, itemUnit: null, kind: 'usikker',
    product: null, quantity: 1, alternatives: [product(104, 'Toro Sausmiks'), product(105, 'Hollandaise på flaske')] },
  { itemId: 4, itemName: 'Safran', itemQuantity: null, itemUnit: null, kind: 'ikke-funnet',
    product: null, quantity: 0, alternatives: [] },
];

test.beforeEach(async ({ page }) => {
  await seedAuth(page);
  await mockGroups(page);
  await mockGroupAndPlanner(page);
});

test.describe('Oda på gruppesiden', () => {
  test('the creator connects the group, and the result is shown on return', async ({ page, baseURL }) => {
    const oda = await mockOda(page, { authorizeUrl: `${baseURL}${GROUP_URL}?oda=tilkoblet` });
    await page.goto(GROUP_URL);

    await page.getByTestId('oda-connect').click();

    await expect(page).toHaveURL(new RegExp(`${GROUP_URL}\\?oda=tilkoblet$`));
    await expect(page.getByTestId('oda-result')).toHaveText('Oda er koblet til gruppen.');
    await expect(page.getByTestId('oda-connected')).toContainText('Koblet til Oda via E2E');
    expect(oda.connectCalls).toBe(1);
  });

  test('a member who did not create the group cannot connect', async ({ page }) => {
    await mockOda(page, { status: { canManage: false } });
    await page.goto(GROUP_URL);

    await expect(page.getByTestId('oda-not-connected')).toBeVisible();
    await expect(page.getByTestId('oda-connect')).toHaveCount(0);
  });

  test('a member sees who connected it, without controls', async ({ page }) => {
    await mockOda(page, { status: { ...CONNECTED, canManage: false, connectedByName: 'Kari' } });
    await page.goto(GROUP_URL);

    await expect(page.getByTestId('oda-connected')).toContainText('Koblet til Oda via Kari');
    await expect(page.getByTestId('oda-disconnect')).toHaveCount(0);
  });

  test('the creator disconnects after confirming', async ({ page }) => {
    const oda = await mockOda(page, { status: CONNECTED });
    await page.goto(GROUP_URL);

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByTestId('oda-disconnect').click();

    await expect(page.getByTestId('oda-connect')).toBeVisible();
    expect(oda.disconnectCalls).toBe(1);
  });

  test('a cancelled login says so, and an unconfigured server says so', async ({ page }) => {
    await mockOda(page, { status: { enabled: false } });
    await page.goto(`${GROUP_URL}?oda=avbrutt`);

    await expect(page.getByTestId('oda-result')).toHaveText('Tilkoblingen til Oda ble avbrutt.');
    await expect(page.getByTestId('oda-disabled')).toBeVisible();
  });

  test('the privacy page is linked and public', async ({ page, browser }) => {
    await mockOda(page);
    await page.goto(GROUP_URL);
    await expect(page.getByTestId('oda-section').getByRole('link', { name: 'personvern' })).toHaveAttribute('href', '/personvern');

    // A fresh context without the login token still gets the page.
    const anonymous = await browser.newPage();
    await anonymous.goto('/personvern');
    await expect(anonymous.getByRole('heading', { name: 'Personvern', level: 1 })).toBeVisible();
    await expect(anonymous.getByRole('heading', { name: 'Oda' })).toBeVisible();
    await anonymous.close();
  });
});

test.describe('Oda-handlekurv fra handlelisten', () => {
  test('without Oda, the list has no cart button or usual items', async ({ page }) => {
    await mockShoppingList(page, [item(1, 'Melk')]);
    await mockOda(page);
    await page.goto(LIST_URL);

    await expect(page.getByTestId('shopping-open')).toContainText('Melk');
    await expect(page.getByTestId('oda-open-review')).toHaveCount(0);
    await expect(page.getByTestId('usual-items')).toHaveCount(0);
  });

  test('only the creator gets the cart button', async ({ page }) => {
    await mockShoppingList(page, [item(1, 'Melk')]);
    await mockOda(page, { status: { ...CONNECTED, canManage: false } });
    await page.goto(LIST_URL);

    await expect(page.getByTestId('shopping-open')).toContainText('Melk');
    await expect(page.getByTestId('oda-open-review')).toHaveCount(0);
  });

  test('reviews, asks only about the uncertain item, and fills the cart', async ({ page }) => {
    const list = await mockShoppingList(page, [item(1, 'Melk', 2, 'l'), item(2, 'Tortilla'), item(3, 'Bearnaise'), item(4, 'Safran')]);
    const oda = await mockOda(page, { status: CONNECTED, preview: PREVIEW, list });
    await page.goto(LIST_URL);

    await page.getByTestId('oda-open-review').click();
    const review = page.getByTestId('oda-review');

    // Uncertain first; remembered folded away; not found listed and left out.
    await expect(review.getByTestId('oda-uncertain')).toContainText('Bearnaise');
    await expect(review.getByTestId('oda-automatic')).toContainText('Tortilla');
    await expect(review.getByTestId('oda-remembered')).toContainText('Som sist (1)');
    await expect(review.getByTestId('oda-remembered').getByTestId('oda-line')).toHaveCount(0);
    await expect(review.getByTestId('oda-not-found')).toContainText('Safran');

    const send = review.getByTestId('oda-send');
    await expect(send).toBeDisabled();

    await review.getByLabel('Produkt for Bearnaise').selectOption('104');
    await review.getByLabel('Produkt for Tortilla').selectOption('103');
    await review.getByLabel('Antall Tortilla').fill('2');
    await expect(send).toHaveText('Legg 3 varer i handlekurven');
    await send.click();

    await expect(review.getByTestId('oda-result-summary')).toContainText('3 varer lagt i handlekurven');
    await expect(review.getByTestId('oda-result-summary')).toContainText('kr 123,40');
    await expect(review.getByTestId('oda-validation')).toContainText('Minstebeløpet er ikke nådd');
    await expect(review.getByTestId('oda-cart-link')).toHaveAttribute('href', 'https://oda.example/no/cart/');

    expect(oda.fills).toEqual([[
      { itemId: 1, productId: 101, productName: 'Tine Lettmelk 1 l', quantity: 2 },
      { itemId: 2, productId: 103, productName: 'Tortilla Fullkorn 8 stk', quantity: 2 },
      { itemId: 3, productId: 104, productName: 'Toro Sausmiks', quantity: 1 },
    ]]);

    await review.getByRole('button', { name: 'Lukk' }).click();
    await expect(page.getByTestId('shopping-in-cart')).toContainText('Melk');
    await expect(page.getByTestId('shopping-in-cart')).toContainText('Bearnaise');
    await expect(page.getByTestId('shopping-open')).toContainText('Safran');
  });

  test('an uncertain item can be left out instead of chosen', async ({ page }) => {
    await mockShoppingList(page, [item(3, 'Bearnaise'), item(2, 'Tortilla')]);
    const oda = await mockOda(page, { status: CONNECTED, preview: [PREVIEW[1], PREVIEW[2]] });
    await page.goto(LIST_URL);

    await page.getByTestId('oda-open-review').click();
    await page.getByLabel('Ta med Bearnaise').uncheck();
    await page.getByTestId('oda-send').click();

    await expect(page.getByTestId('oda-result-summary')).toBeVisible();
    expect(oda.fills[0].map((l) => l.itemId)).toEqual([2]);
  });

  test('a logged-out Oda connection points to reconnecting', async ({ page }) => {
    await mockShoppingList(page, [item(2, 'Tortilla')]);
    await mockOda(page, {
      status: CONNECTED,
      preview: [PREVIEW[1]],
      fillFailure: { status: 409, body: { error: 'Oda-koblingen må kobles til på nytt.', needsReconnect: true } },
    });
    await page.goto(LIST_URL);

    await page.getByTestId('oda-open-review').click();
    await page.getByTestId('oda-send').click();

    const error = page.getByTestId('oda-review-error');
    await expect(error).toContainText('må kobles til på nytt');
    await expect(error.getByRole('link', { name: 'Koble til Oda på nytt' })).toHaveAttribute('href', GROUP_URL);
  });

  test('a connection that needs a new login shows a hint instead of the button', async ({ page }) => {
    await mockShoppingList(page, [item(1, 'Melk')]);
    await mockOda(page, { status: { ...CONNECTED, needsReconnect: true } });
    await page.goto(LIST_URL);

    await expect(page.getByTestId('oda-reconnect-hint')).toBeVisible();
    await expect(page.getByTestId('oda-open-review')).toHaveCount(0);
  });

  test('"Pleier å kjøpe" adds a usual item to the list', async ({ page }) => {
    const list = await mockShoppingList(page, []);
    await mockOda(page, { status: CONNECTED, list, usual: [product(201, 'Bananer 5 stk', 'kr 19,90'), product(202, 'Kaffe 250 g')] });
    await page.goto(LIST_URL);

    const usual = page.getByTestId('usual-items');
    await expect(usual.getByTestId('usual-item')).toHaveCount(2);
    await expect(usual).toContainText('kr 19,90');

    await page.getByRole('button', { name: 'Legg Bananer 5 stk på listen' }).click();

    await expect(page.getByTestId('shopping-open')).toContainText('Bananer 5 stk');
    await expect(usual.getByTestId('usual-item')).toHaveCount(1);
    expect(list.items.map((i) => i.name)).toEqual(['Bananer 5 stk']);
  });
});
