# Tasks: Offline i oppskriftslistene og ukesplanleggeren

## Tasks

- [x] Task 1: Sync error on the profile page (R9). Add `lastSyncError` to `OfflineMeta` and `OfflineStatus`. `sync.ts` sets it on a `failed` result and clears it on `synced`. `OfflineSection` renders it. Gate: lint, tsc, build.
- [x] Task 2: Fallback plumbing. `fallback.ts` (`withOfflineFallback` plus the "showing stored" state with its `useShowingStored()` hook, cleared on API success and on `online`), and the `"showingStored"` variant of `OfflineNotice`. No callers yet. Gate: lint, tsc, build.
- [x] Task 3: `queries.ts` and recipe-service fallbacks (R1–R3). Pure query functions for every row in R1, each citing its controller method. Wrap the recipe and likes read methods. Move `RecipeDetailClient` onto the service fallback (same UI). Gate: lint, tsc, build.
- [x] Task 4: Recipe pages use the shared state (R10–R12). Banner and hidden hearts on `/`, `/alle-oppskrifter`, `/profil` and the `/jul` lists. Refetch on `online` where a page shows stored data. Gate: lint, tsc, build.
- [x] Task 5: Planner storage (R4). IndexedDB v2 with the `snapshots` store (upgrade keeps `recipes`). `snapshots.ts` with `plannerWindow`. A sync step that stores groups, group details, meal plans and matkasse for the window, and caches matkasse images. A planner-step failure is recorded in `lastSyncError` without undoing the recipe sync. Gate: lint, tsc, build.
- [x] Task 6: Planner reads offline (R5–R6). Wrap `getMyGroups`, `getGroup`, `getMealPlans` and `getMatkasseRecipes` with the fallback (range-filtered for meal plans), and write through on online success inside the window. Gate: lint, tsc, build.
- [x] Task 7: Planner read-only UI (R7–R8). While showing stored data, disable every write action in `UkesplanleggerClient` and its panels with "Endringer krever nett", and show the banner with the stored weeks and update time. Gate: lint, tsc, build.
- [x] Task 8: E2E. Extend `frontend/tests/e2e/offline.spec.ts`:
  - offline `/alle-oppskrifter` lists stored recipes, and search and a category filter narrow them;
  - offline `/` shows Nyeste from the store;
  - offline `/ukesplanlegger` shows a stored meal plan with write actions disabled;
  - a 404 manifest shows the sync error on `/profil`;
  - an existing v1 database upgrades to v2 and keeps its recipes.

  Run against `next start` as described in the spec header. Gate: full frontend inner loop plus E2E.
