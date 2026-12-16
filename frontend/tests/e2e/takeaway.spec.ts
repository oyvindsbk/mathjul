import { test, expect } from '@playwright/test';
import { API, mockGroups, seedAuth } from './helpers/api';
import { mockTakeaways, takeaway } from './helpers/takeaway-api';

/** The Takeaway page (spec 080). The API is mocked, so no backend is needed. */

test.beforeEach(async ({ page }) => {
  await seedAuth(page);
});

test.describe('Takeaway', () => {
  test('adds, edits and deletes an entry', async ({ page }) => {
    await mockGroups(page);
    const state = await mockTakeaways(page);
    await page.goto('/takeaway');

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
    await page.goto('/takeaway');

    await expect(page.getByRole('link', { name: 'Bestill →' })).toHaveAttribute('href', 'https://peppes.no');
  });

  test('without a group it points to the groups page', async ({ page }) => {
    await page.route(`${API}/api/groups`, (route) => route.fulfill({ json: [] }));
    await mockTakeaways(page);
    await page.goto('/takeaway');

    await expect(page.getByRole('link', { name: 'Lag en gruppe' })).toHaveAttribute('href', '/grupper');
  });

  test('a failed load does not claim there is no group', async ({ page }) => {
    await mockGroups(page);
    await page.route(`${API}/api/takeaways`, (route) => route.fulfill({ status: 500, json: {} }));
    await page.goto('/takeaway');

    await expect(page.getByRole('main').getByRole('alert')).toContainText('Kunne ikke laste takeaway');
    await expect(page.getByRole('link', { name: 'Lag en gruppe' })).toHaveCount(0);
  });
});
