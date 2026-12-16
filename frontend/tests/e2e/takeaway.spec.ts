import { test, expect } from '@playwright/test';
import { API, GROUP_ID, mockGroups, seedAuth } from './helpers/api';
import { mockTakeaways, takeaway } from './helpers/takeaway-api';

/** The planner's Takeaway view (spec 080). The API is mocked, so no backend is needed. */

const TAKEAWAY_URL = '/ukesplanlegger?view=takeaway';

test.beforeEach(async ({ page }) => {
  await seedAuth(page);
  await page.route(`${API}/api/groups/${GROUP_ID}`, (route) =>
    route.fulfill({
      json: { id: GROUP_ID, name: 'Husholdning', ownerEmail: 'e2e@example.com', createdAt: '2026-01-01T00:00:00Z',
        mealPlanEnabled: true, members: [], recipes: [] },
    })
  );
});

test.describe('Takeaway', () => {
  test('adds, edits and deletes an entry', async ({ page }) => {
    await mockGroups(page);
    const state = await mockTakeaways(page);
    await page.goto(TAKEAWAY_URL);

    await page.getByLabel('Navn').fill('Pepperoni');
    await page.getByLabel('Sted').fill('Peppes');
    await page.getByRole('button', { name: 'Legg til' }).click();
    await expect(page.getByTestId('takeaway-item')).toContainText('Pepperoni – Peppes');

    await page.getByRole('button', { name: 'Endre Pepperoni' }).click();
    await page.getByLabel('Navn').fill('Margherita');
    await page.getByRole('button', { name: 'Lagre' }).click();
    await expect(page.getByTestId('takeaway-item')).toContainText('Margherita – Peppes');

    page.on('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Slett Margherita' }).click();
    await expect(page.getByTestId('takeaway-item')).toHaveCount(0);
    expect(state.items).toEqual([]);
  });

  test('shows the order link', async ({ page }) => {
    await mockGroups(page);
    await mockTakeaways(page, [takeaway(1, 'Pepperoni', { orderUrl: 'https://peppes.no' })]);
    await page.goto(TAKEAWAY_URL);

    await expect(page.getByRole('link', { name: 'Bestill →' })).toHaveAttribute('href', 'https://peppes.no');
  });

  test('is a view in the planner, scoped to the selected group', async ({ page }) => {
    await mockGroups(page);
    await mockTakeaways(page, [takeaway(1, 'Pepperoni'), takeaway(2, 'Sushi', { groupId: 99 })]);
    await page.route(new RegExp(`${API}/api/groups/${GROUP_ID}/mealplans\\?`), (route) => route.fulfill({ json: [] }));
    await page.goto('/ukesplanlegger');

    await page.getByTestId('view-takeaway').click();

    await expect(page).toHaveURL(/view=takeaway/);
    await expect(page.getByTestId('takeaway-item')).toHaveCount(1);
    await expect(page.getByTestId('takeaway-item')).toContainText('Pepperoni');
  });

  test('a failed load does not claim there is no group', async ({ page }) => {
    await mockGroups(page);
    await page.route(`${API}/api/takeaways`, (route) => route.fulfill({ status: 500, json: {} }));
    await page.goto(TAKEAWAY_URL);

    await expect(page.getByRole('main').getByRole('alert')).toContainText('Kunne ikke laste takeaway');
    await expect(page.getByRole('link', { name: 'Lag en gruppe' })).toHaveCount(0);
  });
});
