# Feature: Offline i oppskriftslistene og ukesplanleggeren

## Summary
When the API cannot be reached, every recipe read in the app answers from the recipes stored on the device by the 072 offline sync, so the regular pages (`/`, `/alle-oppskrifter`, `/profil`, `/jul`, Snurr mathjulet, recipe pickers) keep working offline. The meal planner (`/ukesplanlegger`) becomes readable offline: the sync also stores the user's groups, plus meal plans and matkasse recipes from last week through two weeks ahead. The profile page shows when the background sync has failed.

## Motivation
Since 072, every recipe the user can see is stored on the device. Offline, though, the stored recipes appear only on the separate `/offline` page:

- `/alle-oppskrifter` shows "Du er offline" above an empty list.
- `/`: "Favoritter" and "Nyeste" silently fall back to empty arrays.
- The meal planner, the page used most while shopping and cooking, fails entirely.

In manual testing after 072, a user went offline, opened "Alle oppskrifter", and saw no recipes even though they were stored.

A failed background sync is also invisible. The profile shows only errors from its own "Synk nå" button, so a sync that fails (for example a 404 from an outdated backend) looks like "0 oppskrifter lagret" with no reason.

## Requirements

### Recipe reads (service level)
- **R1** Each recipe read in `recipeService` answers from the store when the API call fails with a network error (`isNetworkError`), applying the same rules as the endpoint:

  | Method | Offline answer from stored recipes |
  |---|---|
  | `getAllRecipes(categoryIds, groupId, search)` | Title substring search (case-insensitive). Category OR within a group and AND across groups. Filtered to `groupId` when given. Newest first. |
  | `getAllCategories` | Unique categories on stored recipes |
  | `getNewestRecipes(take)` | `createdAt` desc, then id desc, first `take` |
  | `getFavoriteRecipes` and `likesService.getLikedRecipes` | `isLikedByMe` |
  | `getMyRecipes` | `ownerUserId` equals the current user id from the offline meta |
  | `getRecipesByUser(userId)` | `ownerUserId === userId` |
  | `getTilbehorRecipes` and `getJulRecipes` | Recipes in the Tilbehør or Jul category |
  | `getIngredientNamesByRecipe` | Ingredient names from the stored ingredients and sections |
  | `getRecipeIds` | Stored ids |
  | `getRecipeById` | Stored copy (moved here from `RecipeDetailClient`, same behaviour) |

- **R1a** Liking a recipe does not change its `updatedAt`, so the incremental sync would leave `isLikedByMe` stale on stored copies. Each sync therefore also fetches the liked list and updates `isLikedByMe` on the stored recipes (best effort), and the heart button updates the stored copy after a successful like or unlike.
- **R2** Server errors (4xx/5xx) are not network errors. They keep today's behaviour, so a stored copy never hides a real problem such as an expired login.
- **R3** Every fallback answer marks the app as showing stored data (see R10).

### Meal planner (read-only)
- **R4** Each sync also stores:
  - the user's groups (`getMyGroups`);
  - for each group, meal plans from Monday of last week through Sunday two weeks ahead (4 weeks, `getMealPlans`);
  - for each group and each of those 4 weeks, matkasse recipes (`getMatkasseRecipes`).

  These are refetched in full on every sync, which is small data, and the stored snapshot is replaced. Matkasse images go into the 072 image cache. Recipe images in meal plans are already cached as recipe images.
- **R5** `groupsService.getMyGroups`, `groupsService.getGroup`, `mealPlanService.getMealPlans` and `matkasseService.getMatkasseRecipes` answer from the store on a network error. `getMealPlans` returns the stored entries inside the requested range. Requested days outside the stored window come back empty.
- **R6** A successful online `getMealPlans` or `getMatkasseRecipes` call writes through to the store for the part of the range inside the window, so opening the planner online refreshes it.
- **R7** While the planner shows stored data, every change is disabled: add, move, delete, AI plan, add matkasse, custom card, and the matkasse upload. A short "Endringer krever nett" message is shown instead. Opening a recipe from the plan works, because 072 stores recipe details. The matkasse tab stays readable (the week's stored matkasse recipes, without upload, delete or drag), the recipe picker is replaced by the message, and "Hva mangler denne uka?" is hidden because stock is not stored.
- **R8** The planner's offline banner names the stored window, for example "Offline – viser lagret ukeplan for uke 47–50, oppdatert 30. nov. 14:02". Stock coverage (`stockService`) is not stored, and its panel fails quietly as today.

### Sync status
- **R9** A failed sync stores `{ message, at }` as `lastSyncError` in the offline meta, and a successful sync clears it. The profile's Offline section shows it whatever started the sync.

### Showing stored data
- **R10** A shared "showing stored data" state (`useShowingStored()`) is set by any fallback answer (R3, R5) and cleared by the next successful API answer or by the `online` event. When it is set:
  - list pages show "Du er offline – viser oppskrifter lagret på enheten";
  - heart (like) buttons are hidden, because likes need the API.
- **R11** On the `online` event, pages that are showing stored data refetch, so the user returns to live data without reloading.
- **R12** With nothing stored, offline pages show the banner plus their normal empty state.
- **R13** Changing filters or search offline stays on the page. `/alle-oppskrifter` mirrors its filters to the URL with `history.replaceState` (which Next 15 syncs with `useSearchParams`) instead of `router.replace`, so no RSC request is made. When a navigation does reach the service worker offline (the header search, the planner's `?groupId=`), a URL that differs from a cached page only in its query gets that cached page, because these pages read the query on the client.

## Design

### Data Model
No backend changes. IndexedDB `mathjul-offline` goes to **version 2**:
- `recipes`: unchanged.
- `meta`: adds `lastSyncError: { message, at } | null`. Older rows read the new field as `null` through the existing defaults merge.
- **New `snapshots` store** (out-of-line string keys). Each value is `{ savedAt, data }`:
  - `groups` → `GroupOption[]`
  - `group:{id}` → `GroupDetail`
  - `mealplans:{groupId}` → `{ from, to, plans: MealPlan[] }`
  - `matkasse:{groupId}:{weekStart}` → `MatkasseRecipe[]`

The upgrade from v1 only adds the store, so stored recipes survive it.

### API Changes
None. The existing endpoints are used for the extra sync data.

### Frontend structure
- `src/lib/offline/queries.ts` (new): pure functions mirroring the endpoint rules in R1. Each cites the controller method it mirrors.
- `src/lib/offline/fallback.ts` (new): `withOfflineFallback(online, offline)`. It runs `online()`, and on a network error (mocking off) returns `offline()` and marks "showing stored". On success it clears the mark.
- `src/lib/offline/snapshots.ts` (new): get and put helpers for the `snapshots` store, plus `plannerWindow(today)` (Monday of last week to Sunday of week +2).
- `sync.ts`: after recipes and images, a planner step (groups, meal plans, matkasse, matkasse images) and the `lastSyncError` bookkeeping. A failure in the planner step is recorded but does not undo the recipe sync.
- Services (`recipe`, `likes`, `groups`, `mealplan`, `matkasse`): read methods wrapped with `withOfflineFallback`.
- `useShowingStored()` hook and `OfflineNotice` variant `"showingStored"`. Pages read the hook instead of tracking offline state themselves.
- `RecipeDetailClient`: its own fallback code is replaced by the service fallback, with the same UI.

## Out of Scope
- Changing meal plans, likes, recipes or anything else while offline (no write queue).
- Meal plans outside the 4-week window, and stock and the shopping list (`/beholdning`).
- Feature planner, other users' profile headers (`getUserProfile`), share status, source images.
- Offline login.

## Open Questions
- None. Decided with the user: the planner is read-only offline, and the window is last week through week +2.
