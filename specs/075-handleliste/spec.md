# Feature: Handleliste i stedet for beholdning

## Summary
The planner's "Beholdning" view becomes "Handleliste": a shared shopping list per group that suggests the ingredients of the week's planned meals. Everything that tracked what the household has in stock (the stock list, fridge photo scanning, AI correction, "Forslag" and the har/kanskje/mangler status) is removed, front to back.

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

### Suggestions from the week plan
- **R4** Below the list, "Forslag fra ukeplanen" shows the ingredients of the meals planned in one week:
  - the week defaults to the current week, with arrows for the previous and next week;
  - ingredients come from each planned recipe's `Ingredients` and all `IngredientSections`, and from its side dishes, as in 061;
  - they are merged on normalized name, with quantities summed per unit (different units are listed separately), and each shows the recipes that use it;
  - an ingredient whose normalized name is already on the list (open or bought) is not suggested;
  - matkasse and custom entries have no ingredient list and are named in a short note.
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
| GET | `/api/groups/{groupId}/shopping-list/suggestions?weekStart=yyyy-MM-dd` | The week's ingredients not already on the list (R4) |

Response:
```json
{
  "weekStart": "2026-11-30",
  "suggestions": [
    { "name": "Løk", "normalizedName": "løk",
      "quantities": [{ "quantity": 3, "unit": "stk" }],
      "recipes": ["Kyllinggryte", "Taco"] }
  ],
  "withoutIngredients": [{ "date": "2026-12-02", "title": "HelloFresh: Pasta" }]
}
```
- `weekStart` must be a date (`yyyy-MM-dd`), otherwise 400. Any day is accepted; the week is that day plus six.
- Group membership is required, as for the other shopping-list routes (403 otherwise).
- Suggestions come in a stable order (by normalized name). The client sorts them for display with Norwegian collation, so æ, ø and å sort last whatever the server's culture.

Removed: `/api/groups/{groupId}/stock` (all methods), `/stock/scan`, `/stock/scan/apply`, `/stock/correction`, `/stock/week-coverage`, `/stock/suggestions`, `/shopping-list/move-to-stock`.

### Backend structure
- `Features/Stock` is renamed to `Features/ShoppingList` (namespace `RecipeApi.Features.ShoppingList`), since only the shopping list remains.
- `IngredientMatcher` keeps `Normalize` (used for merging duplicates on the list and for R4). The har/kanskje/mangler matching is removed.
- `WeekIngredients` (pure static class, replacing `StockCoverage`) builds the suggestions from the week's meal plans and the names already on the list. It is unit-tested.

### UI Changes
- `components/beholdning/` becomes `components/handleliste/`: `HandlelistePanel` (list plus suggestions) and `WeekSuggestions`.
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
  - instead of "Hva mangler denne uka?", the week's ingredients are suggested on the list.
