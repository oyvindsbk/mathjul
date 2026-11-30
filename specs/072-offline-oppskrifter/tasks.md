# Tasks: Offline-oppskrifter

## Tasks

- [x] Task 1: Backend: add `GET /api/recipes/offline-manifest` (id, updatedAt, imageUrl) with the visibility filter and a cheap projection. Resolve the step-image open question. Add xUnit tests in `backend/RecipeApi.Tests/` for visibility (own, group, public, other user's private excluded) and the response shape. Gate: `dotnet build` plus `dotnet test`.
- [x] Task 2: Frontend: `src/lib/offline/db.ts` (IndexedDB wrapper) and `store.ts` (listRecipes, getRecipe, getStatus, clearAll, user-scoping meta). Add `getOfflineManifest()` to `recipe.service.ts`. Gate: lint, tsc, build.
- [x] Task 3: Frontend: `src/lib/offline/sync.ts`. Covers the manifest diff, detail fetch with concurrency 4, removal of stale recipes, image cache add/prune (`recipe-images-offline`, `mode: "cors"`, best-effort), the 15-minute throttle, the single-flight lock, the user change → clear rule, `storage.persist()`, and `QuotaExceededError` handling. Gate: lint, tsc, build.
- [x] Task 4: Frontend: `OfflineSync` component and `useOfflineSync` hook mounted in `(app)/layout.tsx`. Triggers on auth ready, the `online` event, and manual calls. Disabled when mocking. `logout()` in AuthContext calls `clearAll()`. Gate: lint, tsc, build.
- [x] Task 5: Frontend: `/offline` page (list view and `?id=` detail view with RecipeBody, portion stepper, and cooking mode; side-dish links per R13). Add `/offline` to the public routes in `middleware.ts`. Gate: lint, tsc, build.
- [x] Task 6: Frontend: service worker changes in `src/app/sw.ts`. Precache `/offline`, function matchers for the API origin and blob origin, blob images CacheFirst from `recipe-images-offline`, `/recipes/:slug` navigation failure → redirect `/offline?id=`, other navigations → cached page, then `/offline`, then `offline.html`. Look up images in `recipe-images-offline` with `ignoreVary: true`: the sync stored CORS responses, Azure Blob sends `Vary: Origin`, and `<img>` requests are no-cors. Update the `offline.html` copy. Gate: lint, tsc, build (the SW is only built in production).
- [x] Task 7: Frontend: write-through in `RecipeDetailClient` on successful fetch, plus the offline fallback with the banner and hidden network actions (R11). Add the offline link to `HomeClient` (R12). *Done as a shared `OfflineNotice` on both `/` (HomeDashboard) and `/alle-oppskrifter` (HomeClient).* Gate: lint, tsc, build.
- [x] Task 8: Frontend: "Offline" section on `/profil` (count, last sync, storage estimate, "Synk nå", "Slett offline-data", iOS install hint). Gate: lint, tsc, build.
- [x] Task 9: Playwright E2E in `frontend/tests/e2e/offline.spec.ts` against a production build (SW active). Log in, wait for the sync, `context.setOffline(true)`, open `/` → link to `/offline` → list → recipe renders with its image. Navigating directly to an unvisited `/recipes/<id>-slug` redirects to `/offline?id=`. Logout clears the store. Verify blob `corsAllowedOrigins` covers the frontend origin in every Bicep parameter file. Gate: full frontend inner loop plus E2E.

## Notes from implementation

- Task 9: blob CORS needs no change. `frontendOrigins` in `main.bicep` always contains the frontend Container App URL, plus the custom domain when one is set.
- Task 9: the E2E test needs `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1` (set at the top of the spec) so that `context.route` and the offline flag also cover the service worker's own fetches. Run it against `next start`, as described in the spec's header.
