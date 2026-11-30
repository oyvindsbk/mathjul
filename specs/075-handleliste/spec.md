# Feature: Handleliste i stedet for beholdning

## Summary
The planner's "Beholdning" view becomes "Handleliste": a shared, ongoing shopping list per group, where you pick planned meals to add their ingredients. Everything that tracked what the household has in stock (the stock list, fridge photo scanning, AI correction, "Forslag" and the har/kanskje/mangler status) is removed, front to back.

## Motivation
Features 061 and 062 built stock tracking: what is in the fridge, matched against the week plan to work out what is missing. Keeping the stock current takes more effort than it saves, so in practice it isn't kept current. Without accurate stock, "Hva mangler denne uka?" and the ingredient status in the day view give wrong answers.

The part people use is the shopping list. What it lacks is an easy way to get the week's ingredients onto it.

## Requirements

### Handleliste in the planner
- **R1** The planner's switch reads "Ukeplan | Handleliste". The choice is in the URL (`?view=handleliste`), so links and the back button work. The view uses the planner's group picker and is available when the meal planner is disabled for the group, as today.
- **R2** Old addresses keep working:
  - `/ukesplanlegger?view=beholdning` (with or without `tab=`) shows the Handleliste view;
  - `/beholdning?groupId=…` redirects to `/ukesplanlegger?view=handleliste&groupId=…`.
- **R3** The list itself works as today's Handleliste tab: add items manually, tick as bought, delete, and clear bought items. Adding an item with the same normalized name and unit as an open item adds to its quantity.

### Ingredients from picked meals
The list is one ongoing list, not a week's (changed after the first version, which had a week picker).

- **R4** Below the list, "Fra ukeplanen" lists the planned meals from today onward, with no week limit (the first 14, then "Vis alle"). Nothing is suggested on its own: the user ticks the meals they are shopping for, and the ingredients of those meals appear below:
  - ingredients come from each planned recipe's `Ingredients` and all `IngredientSections`, and from its side dishes, as in 061;
  - they are merged on normalized name, with quantities summed per unit (different units are listed separately), and each shows the recipes that use it;
  - an ingredient whose normalized name is already on the list (open or bought) is not offered;
  - matkasse and custom entries are listed but cannot be ticked ("uten ingrediensliste");
  - which meals were ticked is not remembered, and nothing records what was already shopped for: after "Tøm kjøpte", a ticked meal offers its ingredients again.
- **R5** Each suggestion has "Legg til", and the section has "Legg til alle". Added items get source `ukeplan` and a note naming the recipes, and then disappear from the suggestions (R4).
- **R6** "Skjul" removes a suggestion for the rest of the visit. It is not stored.

### Removed
- **R7** Removed from the UI:
  - the Beholdning and Forslag tabs and the tab bar;
  - fridge photo scanning and AI correction;
  - "Legg kjøpte i beholdningen";
  - "Hva mangler denne uka?" (button and panel);
  - the ingredient status (har/kanskje/mangler) in the day view.
- **R8** Removed from the backend:
  - the stock, scan, correction, week-coverage and suggestions endpoints, and `shopping-list/move-to-stock`;
  - the AI scan and correction services and their registration;
  - the `StockItem` entity, with a migration that drops the `StockItems` table.

  The `ShoppingListItems` table and its data are kept.

## Design

### Data Model
- `StockItem` and the `StockItems` table are removed. Migration `RemoveStock` drops the table. Its `Down` recreates it empty, as in `AddStockAndShoppingList`.
- `ShoppingListItem` is unchanged.

### API Changes
New:

| Method | Route | Description |
|---|---|---|
| GET | `/api/groups/{groupId}/shopping-list/meals?from=yyyy-MM-dd` | Planned meals from `from` onward, at most 100: `[{ mealPlanId, date, title, hasIngredients }]` |
| GET | `/api/groups/{groupId}/shopping-list/ingredients?mealPlanIds=12,15` | The picked meals' ingredients not already on the list (R4) |

Ingredients response:
```json
[
  { "name": "Løk", "normalizedName": "løk",
    "quantities": [{ "quantity": 3, "unit": "stk" }],
    "recipes": ["Kyllinggryte", "Taco"] }
]
```
- `from` is the client's today (so it follows the user's time zone) and must be `yyyy-MM-dd`, otherwise 400.
- `mealPlanIds` takes up to 50 ids; other groups' meals are ignored, and no ids gives an empty list.
- Group membership is required, as for the other shopping-list routes (403 otherwise).
- Suggestions come in a stable order (by normalized name). The client sorts them for display with Norwegian collation, so æ, ø and å sort last whatever the server's culture.

Removed: `/api/groups/{groupId}/stock` (all methods), `/stock/scan`, `/stock/scan/apply`, `/stock/correction`, `/stock/week-coverage`, `/stock/suggestions`, `/shopping-list/move-to-stock`.

### Backend structure
- `Features/Stock` is renamed to `Features/ShoppingList` (namespace `RecipeApi.Features.ShoppingList`), since only the shopping list remains.
- `IngredientMatcher` keeps `Normalize` (used for merging duplicates on the list and for R4). The har/kanskje/mangler matching is removed.
- `MealIngredients` (pure static class, replacing `StockCoverage`) builds the ingredients of the picked meals minus the names already on the list. It is unit-tested.

### UI Changes
- `components/beholdning/` becomes `components/handleliste/`: `HandlelistePanel` (list plus meals) and `MealIngredientsPicker`.
- `stock.service.ts` becomes `shopping-list.service.ts`, with only the shopping-list calls and `getSuggestions`.
- Removed from the planner: `WeekMissingPanel`, `IngredientCoverageList`, the day modal's `coverage` prop and its fetch in `UkesplanleggerClient`.

## Out of Scope
- Remembering hidden suggestions across visits.
- Matching suggestions to bought items in an earlier week, or to anything at home.
- A list of basics that are never suggested (salt, pepper, oil). That can be added later if suggestions turn out noisy.
- Oda integration (061 "Videre arbeid").
- Offline use of the shopping list.

## Open Questions
- None. Decided with the user:
  - stock-only features are removed completely, including the table;
  - Handleliste stays inside the planner;
  - instead of "Hva mangler denne uka?", the list offers the ingredients of meals you pick;
  - the list is not tied to a week, nothing is suggested on its own, and picked meals are not remembered.
