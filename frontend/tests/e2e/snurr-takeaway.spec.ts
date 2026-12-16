import { test, expect, type Page } from '@playwright/test';
import { API, seedAuth } from './helpers/api';
import { mockTakeaways, takeaway } from './helpers/takeaway-api';

/** Takeaway on the dinner wheel (spec 080). The API is mocked, so no backend is needed. */

const categories = [
  { id: 3, name: 'Middag', group: 'Måltidstype' },
  { id: 4, name: 'Dessert', group: 'Måltidstype' },
];

/** More recipes than the wheel has segments, to check that takeaway is never cut off. */
const recipes = Array.from({ length: 25 }, (_, i) => ({
  id: i + 1, title: `Rett ${i + 1}`, description: '', categories: [categories[0]],
}));

async function mockRecipeApi(page: Page) {
  await page.route(`${API}/api/recipes`, (route) => route.fulfill({ json: recipes }));
  await page.route(`${API}/api/recipes/ingredient-names`, (route) => route.fulfill({ json: [{ recipeId: 1, ingredientNames: ['kylling'] }] }));
  await page.route(`${API}/api/categories`, (route) => route.fulfill({ json: categories }));
}

test.beforeEach(async ({ page }) => {
  await seedAuth(page);
  await mockRecipeApi(page);
});

test.describe('Takeaway på mathjulet', () => {
  test('is on the wheel, kept under Middag and removed under Dessert', async ({ page }) => {
    await mockTakeaways(page, [takeaway(1, 'Pepperoni')]);
    await page.goto('/snurr-mathjulet');

    await expect(page.getByText('Alternativer på hjulet (20 av 20)')).toBeVisible();
    await expect(page.getByLabel('Pepperoni – Peppes')).toBeChecked();

    await page.getByRole('button', { name: /Filtrer/ }).click();
    await page.getByRole('button', { name: 'Middag', exact: true }).click();
    await expect(page.getByLabel('Pepperoni – Peppes')).toBeVisible();

    await page.getByRole('button', { name: 'Middag', exact: true }).click();
    await page.getByRole('button', { name: 'Dessert', exact: true }).click();
    await expect(page.getByText('Ingen alternativer matcher filtrene dine')).toBeVisible();
  });

  test('can be unticked, and an ingredient filter removes it', async ({ page }) => {
    await mockTakeaways(page, [takeaway(1, 'Pepperoni')]);
    await page.goto('/snurr-mathjulet');

    await page.getByLabel('Pepperoni – Peppes').uncheck();
    await expect(page.getByText('Alternativer på hjulet (19 av 20)')).toBeVisible();

    await page.getByRole('button', { name: /Filtrer/ }).click();
    await page.getByPlaceholder(/Søk etter ingrediens/).fill('kylling');
    await page.getByPlaceholder(/Søk etter ingrediens/).press('Enter');
    await expect(page.getByLabel('Pepperoni – Peppes')).toHaveCount(0);
  });

  test('landing on takeaway shows the note and order link', async ({ page }) => {
    await mockTakeaways(page, [
      takeaway(1, 'Pepperoni', { note: 'Ekstra ost', orderUrl: 'https://peppes.no' }),
      takeaway(2, 'Margherita', { note: 'Ekstra ost', orderUrl: 'https://peppes.no' }),
    ]);
    await page.goto('/snurr-mathjulet');

    // Untick every recipe so the outcome is one of the takeaways.
    for (let i = 1; i <= 18; i++) await page.getByLabel(`Rett ${i}`, { exact: true }).uncheck();

    await page.getByRole('button', { name: 'Snurr! 🎲' }).click();
    await expect(page.getByText('Dagens takeaway')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Ekstra ost')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Bestill →' })).toHaveAttribute('href', 'https://peppes.no');
    await expect(page.getByRole('link', { name: 'Se oppskrift →' })).toHaveCount(0);
  });

  test('the wheel still works when takeaway cannot be loaded', async ({ page }) => {
    await page.route(`${API}/api/takeaways`, (route) => route.fulfill({ status: 500, json: {} }));
    await page.goto('/snurr-mathjulet');

    await expect(page.getByRole('button', { name: 'Snurr! 🎲' })).toBeVisible();
  });
});
