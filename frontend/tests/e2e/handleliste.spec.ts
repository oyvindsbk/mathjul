import { test, expect, type Page } from '@playwright/test';
import { API, GROUP_ID, dateFromToday, mockGroups, seedAuth } from './helpers/api';
import { mockShoppingList, type FakeMeal, type FakeShoppingItem, type FakeSuggestion } from './helpers/shopping-api';
import { mockOda } from './helpers/oda-api';

/** Handleliste in the planner, with ingredients from picked planned meals (spec 075). */

const LIST_URL = '/ukesplanlegger?view=handleliste';

const bread: FakeShoppingItem = {
  id: 1, name: 'Brød', quantity: 1, unit: 'stk', note: null, source: 'manuell', status: 'aapen',
};
const butter: FakeShoppingItem = {
  id: 2, name: 'Smør', quantity: 250, unit: 'g', note: null, source: 'ukeplan', status: 'aapen',
};

const onion: FakeSuggestion = {
  name: 'Løk', normalizedName: 'løk', quantities: [{ quantity: 3, unit: 'stk' }], recipes: ['Taco', 'Kyllinggryte'],
};
const tortilla: FakeSuggestion = {
  name: 'Tortilla', normalizedName: 'tortilla', quantities: [{ quantity: 8, unit: 'stk' }], recipes: ['Taco'],
};
const cream: FakeSuggestion = {
  name: 'Fløte', normalizedName: 'fløte', quantities: [{ quantity: 3, unit: 'dl' }, { quantity: 1, unit: 'pk' }],
  recipes: ['Kyllinggryte'],
};

/** Upcoming meals: Taco today, Kyllinggryte tomorrow, a matkasse dinner without ingredients. */
const MEALS: FakeMeal[] = [
  { mealPlanId: 11, date: dateFromToday(0), title: 'Taco',
    ingredients: [{ ...onion, recipes: ['Taco'] }, tortilla] },
  { mealPlanId: 12, date: dateFromToday(1), title: 'Kyllinggryte',
    ingredients: [{ ...onion, quantities: [{ quantity: 2, unit: 'stk' }], recipes: ['Kyllinggryte'] }, cream] },
  { mealPlanId: 13, date: dateFromToday(2), title: 'HelloFresh: Pasta', ingredients: [] },
];

/** The group detail and an empty meal plan, so the planner itself loads without a backend. */
async function mockPlanner(page: Page) {
  await page.route(`${API}/api/groups/${GROUP_ID}`, (route) =>
    route.fulfill({
      json: { id: GROUP_ID, name: 'Husholdning', ownerEmail: 'e2e@example.com', createdAt: '2026-01-01T00:00:00Z',
        mealPlanEnabled: true, members: [], recipes: [] },
    })
  );
  await page.route(new RegExp(`${API}/api/groups/${GROUP_ID}/mealplans\\?`), (route) => route.fulfill({ json: [] }));
}

test.beforeEach(async ({ page }) => {
  await seedAuth(page);
  await mockGroups(page);
  await mockPlanner(page);
  // The list asks for the Oda status; without Oda it must work exactly as before.
  await mockOda(page);
});

test.describe('Handleliste i ukesplanleggeren', () => {
  test('the switch opens the list and keeps it in the URL', async ({ page }) => {
    await mockShoppingList(page, [bread]);
    await page.goto('/ukesplanlegger');

    await page.getByTestId('view-handleliste').click();

    await expect(page).toHaveURL(/view=handleliste/);
    await expect(page.getByTestId('handleliste-panel')).toBeVisible();
    await expect(page.getByTestId('shopping-open')).toContainText('Brød');
    await expect(page.getByRole('tab')).toHaveCount(0);

    await page.getByTestId('view-plan').click();
    await expect(page).not.toHaveURL(/view=/);
  });

  test('old Beholdning addresses lead to the list', async ({ page }) => {
    await mockShoppingList(page, [bread]);

    await page.goto('/ukesplanlegger?view=beholdning&tab=forslag');
    await expect(page.getByTestId('handleliste-panel')).toBeVisible();

    await page.goto(`/beholdning?groupId=${GROUP_ID}&tab=beholdning`);
    await expect(page).toHaveURL(new RegExp(`/ukesplanlegger\\?groupId=${GROUP_ID}&view=handleliste$`));
    await expect(page.getByTestId('shopping-open')).toContainText('Brød');
  });

  test('adds an item and shows where it came from', async ({ page }) => {
    const state = await mockShoppingList(page, [butter]);
    await page.goto(LIST_URL);

    await expect(page.getByTestId('shopping-item').filter({ hasText: 'Smør' })).toContainText('Fra ukeplanen');

    await page.getByLabel('Vare').fill('Melk');
    await page.getByLabel('Antall').fill('2');
    await page.getByLabel('Enhet').fill('l');
    await page.getByTestId('shopping-form').getByRole('button', { name: 'Legg til' }).click();

    await expect(page.getByTestId('shopping-open')).toContainText('Melk');
    await expect(page.getByTestId('shopping-open')).toContainText('2 l');
    expect(state.items.find((i) => i.name === 'Melk')).toMatchObject({ quantity: 2, unit: 'l' });
  });

  test('ticking moves an item to bought and unticking brings it back', async ({ page }) => {
    await mockShoppingList(page, [bread]);
    await page.goto(LIST_URL);

    await page.getByLabel('Kjøpt: Brød').click();
    await expect(page.getByTestId('shopping-bought')).toContainText('Brød');
    await expect(page.getByTestId('shopping-open')).toHaveCount(0);

    await page.getByLabel('Angre kjøpt: Brød').click();
    await expect(page.getByTestId('shopping-open')).toContainText('Brød');
  });

  test('deletes an item', async ({ page }) => {
    const state = await mockShoppingList(page, [bread, butter]);
    await page.goto(LIST_URL);

    await page.getByRole('button', { name: 'Slett Brød' }).click();
    await expect(page.getByTestId('shopping-item')).toHaveCount(1);
    expect(state.items.map((i) => i.name)).toEqual(['Smør']);
  });

  test('clears bought items, with no way to move them to stock', async ({ page }) => {
    await mockShoppingList(page, [{ ...bread, status: 'kjopt' }, butter]);
    await page.goto(LIST_URL);

    await expect(page.getByRole('button', { name: 'Legg kjøpte i beholdningen' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Tøm kjøpte' }).click();
    await expect(page.getByTestId('shopping-bought')).toHaveCount(0);
    await expect(page.getByTestId('shopping-open')).toContainText('Smør');
  });

  test('shows an empty state', async ({ page }) => {
    await mockShoppingList(page);
    await page.goto(LIST_URL);
    await expect(page.getByText('Handlelisten er tom.')).toBeVisible();
  });

  test('the planner has no stock features left', async ({ page }) => {
    await mockShoppingList(page);
    await page.goto('/ukesplanlegger');

    await expect(page.getByTestId('view-handleliste')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hva mangler denne uka?' })).toHaveCount(0);
    await expect(page.getByTestId('view-beholdning')).toHaveCount(0);
  });
});

test.describe('Ingredienser fra planlagte måltider', () => {
  test('lists upcoming meals without a week, and nothing until a meal is picked', async ({ page }) => {
    const state = await mockShoppingList(page, [], MEALS);
    await page.goto(LIST_URL);

    const meals = page.getByTestId('planned-meal');
    await expect(meals).toHaveCount(3);
    await expect(meals.nth(0)).toContainText('Taco');
    await expect(meals.nth(2)).toContainText('uten ingrediensliste');
    await expect(meals.nth(2).getByRole('checkbox')).toBeDisabled();
    await expect(page.getByTestId('suggestion')).toHaveCount(0);
    await expect(page.getByTestId('suggestions-prev-week')).toHaveCount(0);
    // Asked from the user's own today (dev mode may run the effect twice).
    expect(new Set(state.mealsFrom)).toEqual(new Set([dateFromToday(0)]));
    expect(state.ingredientRequests).toEqual([]);
  });

  test('picking meals shows their merged ingredients, and adding one moves it to the list', async ({ page }) => {
    const state = await mockShoppingList(page, [], MEALS);
    await page.goto(LIST_URL);

    await page.getByTestId('planned-meal').filter({ hasText: 'Taco' }).getByRole('checkbox').check();
    const suggestions = page.getByTestId('suggestion');
    await expect(suggestions).toHaveCount(2);
    // Sorted by name.
    await expect(suggestions.first()).toContainText('Løk');

    await page.getByTestId('planned-meal').filter({ hasText: 'Kyllinggryte' }).getByRole('checkbox').check();
    await expect(suggestions).toHaveCount(3);
    await expect(suggestions.filter({ hasText: 'Løk' })).toContainText('Taco, Kyllinggryte');

    await page.getByRole('button', { name: 'Legg til Løk' }).click();

    const added = page.getByTestId('shopping-open').getByTestId('shopping-item').filter({ hasText: 'Løk' });
    await expect(added).toContainText('Fra ukeplanen');
    await expect(suggestions).toHaveCount(2);
    expect(state.items).toEqual([expect.objectContaining({ name: 'Løk', source: 'ukeplan' })]);
    expect(state.ingredientRequests).toContainEqual([11, 12]);
  });

  test('unpicking a meal removes its ingredients', async ({ page }) => {
    await mockShoppingList(page, [], MEALS);
    await page.goto(LIST_URL);

    const taco = page.getByTestId('planned-meal').filter({ hasText: 'Taco' }).getByRole('checkbox');
    await taco.check();
    await expect(page.getByTestId('suggestion')).toHaveCount(2);
    await taco.uncheck();
    await expect(page.getByTestId('suggestion')).toHaveCount(0);
  });

  test('"Legg til alle" adds every ingredient, one row per unit', async ({ page }) => {
    const state = await mockShoppingList(page, [], MEALS);
    await page.goto(LIST_URL);

    await page.getByTestId('planned-meal').filter({ hasText: 'Kyllinggryte' }).getByRole('checkbox').check();
    await expect(page.getByTestId('suggestion')).toHaveCount(2);
    await page.getByTestId('suggestions-add-all').click();

    await expect(page.getByTestId('meal-ingredients-empty')).toHaveText('Alt fra de valgte måltidene er på listen.');
    expect(state.items.map((i) => `${i.name} ${i.quantity} ${i.unit}`).sort()).toEqual([
      'Fløte 1 pk', 'Fløte 3 dl', 'Løk 2 stk',
    ]);
  });

  test('"Skjul" hides an ingredient without adding it', async ({ page }) => {
    const state = await mockShoppingList(page, [], MEALS);
    await page.goto(LIST_URL);

    await page.getByTestId('planned-meal').filter({ hasText: 'Taco' }).getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Skjul Tortilla' }).click();

    await expect(page.getByTestId('suggestion')).toHaveCount(1);
    await expect(page.getByTestId('suggestion')).toContainText('Løk');
    expect(state.items).toEqual([]);
  });

  test('what is already on the list is not offered', async ({ page }) => {
    await mockShoppingList(page, [{ ...bread, id: 9, name: 'Løk' }], MEALS);
    await page.goto(LIST_URL);

    await page.getByTestId('planned-meal').filter({ hasText: 'Taco' }).getByRole('checkbox').check();

    await expect(page.getByTestId('suggestion')).toHaveCount(1);
    await expect(page.getByTestId('suggestion')).toContainText('Tortilla');
  });

  test('no planned meals says so', async ({ page }) => {
    await mockShoppingList(page);
    await page.goto(LIST_URL);

    await expect(page.getByTestId('meal-picker-empty')).toContainText('Ingen planlagte måltider fra i dag');
  });
});
