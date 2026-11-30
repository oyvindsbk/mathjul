# Implementation Plan: Offline-oppskrifter

## Approach
Recipe data is stored explicitly on the client instead of relying on HTTP caching. A small manifest endpoint enables delta sync into IndexedDB. Images go into a dedicated Cache Storage bucket, which the service worker serves CacheFirst. A precached, public `/offline` route renders the list and the detail view from IndexedDB, reusing `RecipeBody`. The service worker redirects failed recipe navigations to that route.

## Stacks Affected
- [x] Frontend
- [x] Backend (one read-only endpoint)
- [ ] Infrastructure (blob CORS already allows GET from the frontend origin. Verify per environment in Task 9.)

## Key Decisions
- **IndexedDB rather than SW HTTP caching of the API.** The API is cross-origin, requires a bearer token, and has per-user visibility. Caching it in the service worker would be fragile (regex/origin rules, `Authorization` varies) and impossible to enumerate for the offline list. IndexedDB gives the app full control and a queryable list.
- **Manifest plus per-recipe detail fetch, not a bulk endpoint.** After the first sync only changed recipes are fetched. The existing detail DTO is reused unchanged, so offline rendering matches online rendering exactly.
- **A dedicated `/offline` route instead of reusing `/recipes/[id]` offline.** Serving one recipe's cached HTML for another recipe's URL risks Next router and param mismatches during hydration. The `/offline` route is static and data-free, so it can be precached and made public.
- **No new dependencies.** IndexedDB wrapper written by hand. Serwist is already installed.
- **Privacy.** Data is cleared on logout and on a user change (R15, R16), because devices may be shared within a household.

## Risks
- **First sync on a large library** (N detail calls plus images). Mitigation: concurrency 4, sync runs after first paint (`requestIdleCallback` or `setTimeout`), and progress is persisted per recipe so an interrupted sync resumes.
- **Storage eviction on iOS Safari** (evicts after about 7 days without a visit unless the app is installed to the home screen). Mitigation: `storage.persist()`. Document in the profile section that installing to the home screen gives the most reliable offline use.
- **`GetRecipeById` writes to the database** (ingredient-id backfill) on first read. A full sync touches all old recipes once. This is acceptable and idempotent, but expect a one-time burst of writes.
- **Blob CORS not configured in an environment**, so image fetches fail. Mitigation: image caching is best-effort and never fails the recipe sync. Verify `corsAllowedOrigins` in Task 9.
- **`updatedAt` does not cover everything in the detail payload.** Likes, group names, owner display name, and side-dish titles can change without bumping the recipe's `updatedAt`, so offline copies of those fields can be stale until the recipe is opened online (write-through, R5). This is acceptable for reading a recipe.
- **Seeded and dev recipes have relative image URLs** (`/api/placeholder/300/200`). The image cache must only fetch absolute `https:` URLs and skip everything else (Task 3).
- **Stale service worker.** Users keep the old SW until `UpdatePrompt` reloads. That is acceptable, because the old SW keeps working as before.
