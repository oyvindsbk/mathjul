import { test, expect, type Page, type Request } from '@playwright/test';
import { API, seedAuth } from './helpers/api';

/**
 * AI ingredient tagging (feature 078). The tagger is stubbed: these tests cover
 * what the form does with its answer, and that pressing the button saves nothing.
 *
 * The edit tests build the stub's reply from what the form sends, so they work
 * whether the dev server runs on mock data or against the API (recipe 1 either way).
 */

interface Step {
  text: string;
  mentions?: { ingredientId: string; fallbackName: string; display: string; label?: string }[];
}

interface TagRequest {
  ingredients: { id: string; name: string }[];
  instructionSteps: Step[];
  instructionSections: unknown[];
}

const TAGGED_TEXT = 'Ha i @[0].';
/** The step's own wording, which a mention shows after the amount instead of the ingredient's name. */
const LABEL = 'ordlyden i steget';

/** Opens the edit form with a stubbed tagger, recording every attempt to save. */
async function openEditForm(page: Page, available = true) {
  const saves: Request[] = [];
  await seedAuth(page);
  await page.route(`${API}/api/recipes/1`, (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    saves.push(route.request());
    return route.fulfill({ json: { id: 1 } });
  });
  await page.route(`${API}/api/recipes/tag-ingredients`, (route) => {
    const { ingredients, instructionSteps, instructionSections } = route.request().postDataJSON() as TagRequest;
    const mention = { ingredientId: ingredients[0].id, fallbackName: ingredients[0].name, display: 'full', label: LABEL };
    return route.fulfill({
      json: {
        instructionSteps: available
          ? instructionSteps.map((s, i) => (i === 1 ? { ...s, text: TAGGED_TEXT, mentions: [mention] } : s))
          : instructionSteps,
        instructionSections,
        addedCount: available ? 1 : 0,
        available,
      },
    });
  });
  await page.goto('/recipes/1/edit');
  const step = page.getByTestId('instruction-text-1');
  // Generous: the first visit compiles the page on the dev server.
  await expect(step).toBeVisible({ timeout: 30_000 });
  return { saves, step, original: await step.inputValue() };
}

test.describe('Merk ingredienser', () => {
  test('fills the form without saving, and Angre restores the steps', async ({ page }) => {
    const { saves, step, original } = await openEditForm(page);

    await page.getByRole('button', { name: 'Merk ingredienser' }).click();

    await expect(page.getByText('La til 1 ingrediens i 1 steg')).toBeVisible();
    await expect(step).toHaveValue(TAGGED_TEXT);
    await expect(page.getByTestId('mention-chips-1')).toBeVisible();
    await expect(page.getByTestId('instruction-preview-1')).toContainText(new RegExp(`Ha i \\d.* ${LABEL}\\.`));
    expect(saves).toHaveLength(0);

    await page.getByRole('button', { name: 'Angre' }).click();

    await expect(step).toHaveValue(original);
    await expect(page.getByText('La til 1 ingrediens i 1 steg')).toHaveCount(0);
    expect(saves).toHaveLength(0);
  });

  test('saving afterwards sends the mentions', async ({ page }) => {
    const { saves } = await openEditForm(page);

    await page.getByRole('button', { name: 'Merk ingredienser' }).click();
    await expect(page.getByTestId('mention-chips-1')).toBeVisible();
    await page.getByRole('button', { name: 'Lagre endringer' }).click();

    await expect.poll(() => saves.length).toBe(1);
    const sent = saves[0].postDataJSON() as { instructionSteps: Step[] };
    expect(sent.instructionSteps[1].text).toBe(TAGGED_TEXT);
    expect(sent.instructionSteps[1].mentions).toHaveLength(1);
    expect(sent.instructionSteps[1].mentions?.[0].label).toBe(LABEL);
  });

  test('Angre goes away once a step is edited', async ({ page }) => {
    const { step } = await openEditForm(page);

    await page.getByRole('button', { name: 'Merk ingredienser' }).click();
    await expect(page.getByRole('button', { name: 'Angre' })).toBeVisible();
    await step.pressSequentially(' Rør.');

    await expect(page.getByRole('button', { name: 'Angre' })).toHaveCount(0);
  });

  test('says so when tagging is unavailable', async ({ page }) => {
    const { step, original } = await openEditForm(page, false);

    await page.getByRole('button', { name: 'Merk ingredienser' }).click();

    await expect(page.getByText('Kunne ikke merke ingredienser akkurat nå')).toBeVisible();
    await expect(step).toHaveValue(original);
  });
});

const INGREDIENT_ID = 'a'.repeat(32);
const extracted = {
  title: 'Løksuppe',
  ingredients: [{ id: INGREDIENT_ID, quantity: 1, unit: 'stk', name: 'løk' }],
  instructionSteps: [
    {
      text: 'Fres @[0] til den er blank.',
      mentions: [{ ingredientId: INGREDIENT_ID, fallbackName: 'løk', display: 'full' }],
    },
  ],
  ingredientSections: [],
  instructionSections: [],
  servings: 2,
  quantityType: 'porsjoner',
  tips: [],
  suggestedCategoryIds: [],
};

test('an uploaded recipe shows its mentions in the review form', async ({ page }) => {
  await seedAuth(page);
  const done = { stage: 'done', result: { success: true, extractedRecipe: extracted } };
  await page.route(`${API}/api/recipes/from-url/stream`, (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify(done)}\n\n` })
  );

  await page.goto('/last-opp-oppskrift');
  await page.getByRole('button', { name: 'Lim inn URL' }).click();
  await page.getByPlaceholder('https://www.example.com/recipe/chocolate-cake').fill('https://example.com/suppe');
  await page.getByRole('button', { name: 'Hent oppskrift' }).click();

  await expect(page.getByTestId('instruction-preview-0')).toContainText('1 stk løk');
  await expect(page.getByTestId('mention-chips-0')).toContainText('løk');
});
