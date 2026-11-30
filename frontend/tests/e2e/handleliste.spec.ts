import { test, expect, type Page } from '@playwright/test';
import { API, GROUP_ID, mockGroups, mondayKey, seedAuth } from './helpers/api';
import { mockShoppingList, type FakeShoppingItem, type FakeSuggestion } from './helpers/shopping-api';
import { mockOda } from './helpers/oda-api';

/** Handleliste in the planner, with suggestions from the week plan (spec 075). */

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

test.describe('Forslag fra ukeplanen', () => {
  test('adds one suggestion, which then leaves the suggestions', async ({ page }) => {
    const state = await mockShoppingList(page, [], { [mondayKey()]: { suggestions: [onion, tortilla] } });
    await page.goto(LIST_URL);

    const suggestions = page.getByTestId('suggestion');
    await expect(suggestions).toHaveCount(2);
    // Sorted by name.
    await expect(suggestions.first()).toContainText('Løk');
    await expect(suggestions.first()).toContainText('3 stk');
    await expect(suggestions.first()).toContainText('Taco, Kyllinggryte');

    await page.getByRole('button', { name: 'Legg til Løk' }).click();

    const added = page.getByTestId('shopping-open').getByTestId('shopping-item').filter({ hasText: 'Løk' });
    await expect(added).toContainText('Fra ukeplanen');
    await expect(added).toContainText('Taco, Kyllinggryte');
    await expect(suggestions).toHaveCount(1);
    await expect(suggestions).toContainText('Tortilla');
    expect(state.items).toEqual([
      expect.objectContaining({ name: 'Løk', quantity: 3, unit: 'stk', source: 'ukeplan', note: 'Taco, Kyllinggryte' }),
    ]);
  });

  test('"Legg til alle" adds every suggestion, one row per unit', async ({ page }) => {
    const state = await mockShoppingList(page, [], { [mondayKey()]: { suggestions: [onion, cream] } });
    await page.goto(LIST_URL);

    await page.getByTestId('suggestions-add-all').click();

    await expect(page.getByTestId('suggestion')).toHaveCount(0);
    await expect(page.getByTestId('suggestions-empty')).toHaveText('Ingen flere forslag denne uka.');
    expect(state.items.map((i) => `${i.name} ${i.quantity} ${i.unit}`).sort()).toEqual([
      'Fløte 1 pk', 'Fløte 3 dl', 'Løk 3 stk',
    ]);
  });

  test('"Skjul" hides a suggestion without adding it', async ({ page }) => {
    const state = await mockShoppingList(page, [], { [mondayKey()]: { suggestions: [onion, tortilla] } });
    await page.goto(LIST_URL);

    await page.getByRole('button', { name: 'Skjul Tortilla' }).click();

    await expect(page.getByTestId('suggestion')).toHaveCount(1);
    await expect(page.getByTestId('suggestion')).toContainText('Løk');
    expect(state.items).toEqual([]);
  });

  test('what is already on the list is not suggested', async ({ page }) => {
    await mockShoppingList(page, [{ ...bread, id: 9, name: 'Løk' }], { [mondayKey()]: { suggestions: [onion, tortilla] } });
    await page.goto(LIST_URL);

    await expect(page.getByTestId('suggestion')).toHaveCount(1);
    await expect(page.getByTestId('suggestion')).toContainText('Tortilla');
  });

  test('the arrows switch week', async ({ page }) => {
    const state = await mockShoppingList(page, [], {
      [mondayKey()]: { suggestions: [onion] },
      [mondayKey(1)]: {
        suggestions: [tortilla],
        withoutIngredients: [{ date: mondayKey(1), title: 'HelloFresh: Pasta' }],
      },
    });
    await page.goto(LIST_URL);
    await expect(page.getByTestId('suggestion')).toContainText('Løk');
    const thisWeek = await page.getByTestId('suggestions-week').textContent();

    await page.getByTestId('suggestions-next-week').click();

    await expect(page.getByTestId('suggestion')).toContainText('Tortilla');
    await expect(page.getByTestId('suggestions-without-ingredients')).toContainText('HelloFresh: Pasta');
    await expect(page.getByTestId('suggestions-week')).not.toHaveText(thisWeek ?? '');

    await page.getByTestId('suggestions-prev-week').click();
    await expect(page.getByTestId('suggestion')).toContainText('Løk');
    expect(state.suggestionWeeks).toEqual(expect.arrayContaining([mondayKey(), mondayKey(1)]));
  });

  test('a week with nothing planned says so', async ({ page }) => {
    await mockShoppingList(page);
    await page.goto(LIST_URL);

    await expect(page.getByTestId('suggestions-empty')).toContainText('Planlegg middager');
  });
});
