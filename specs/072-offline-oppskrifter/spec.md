# Feature: Offline-oppskrifter

## Summary
Every recipe the user can see is downloaded to the device in the background, with its main image and step images. When the device is offline, mathjul shows a browsable list of saved recipes and renders any one of them in full, including cooking mode and portion scaling.

## Motivation
Recipes are used in the kitchen, at the store, and at the cabin. In all three places the network is often bad. Spec 029 (PWA) promised offline reading of visited recipes, but it doesn't work today:

- `/recipes/[id]` is a client component. Its data comes from `GET {NEXT_PUBLIC_API_BASE_URL}/api/recipes/{id}`, which is a **different origin** from the frontend.
- The rules in `src/app/sw.ts` are regexes such as `/^\/api\/.*/` and `/\/recipes\/.*/`. Serwist/Workbox applies a regex to a cross-origin URL only when it matches from index 0, so these rules never match API calls or blob images. Neither is cached.
- So offline, the page shell can load from the `pages` cache, but the data fetch fails and the user sees "Kunne ikke hente oppskriften".

This feature fixes the gap with an explicit offline data store instead of relying on HTTP caching.

## Requirements

### Sync
- **R1** While online and logged in, the frontend keeps a local copy of **every recipe visible to the user** (same visibility rules as `GET /api/recipes`).
- **R2** Sync is incremental. A manifest of `{id, updatedAt}` is compared with the local store. Only new or changed recipes are fetched. Recipes missing from the manifest (deleted or no longer visible) are removed locally.
- **R3** Sync runs on app start (once auth has loaded), on the browser `online` event, and from a manual "Synk nå" button. Automatic runs are throttled to at most one per 15 minutes. Only one sync runs at a time.
- **R4** Detail fetches run with limited concurrency (4). A failure on a single recipe does not stop the sync. That recipe is retried on the next run.
- **R5** Opening a recipe while online also writes the fetched detail to the store (write-through), so the store is fresh even between syncs.
- **R6** The main image and step images of each recipe are cached in a dedicated Cache Storage bucket. Images no longer referenced by any stored recipe are removed. Source images (`/source-images/`) are **not** cached.
- **R7** `navigator.storage.persist()` is requested once after the first successful sync, so the browser is less likely to evict the data.

### Offline viewing
- **R8** New route `/offline`. Without a query string it shows the list of saved recipes: image thumbnail and title, sorted alphabetically. With `?id=<id>` it renders that recipe with `RecipeBody`, the portion stepper, and cooking mode. Data comes only from the local store.
- **R9** `/offline` is pre-cached by the service worker so it works without ever being visited. It contains no user data (the data lives in IndexedDB), so it is added to the public routes in `middleware.ts`.
- **R10** The service worker's offline handling for document navigations:
  - `/recipes/<slug>`: when the network fails and the page is not cached, redirect to `/offline?id=<id>`. The id is taken from the leading digits of the slug, as `parseRecipeId` does.
  - `/` and other app pages: when the network fails, fall back to the cached page or, if there is none, to `/offline`.
  - `offline.html` remains the last-resort fallback.
- **R11** When the recipe detail page is already loaded (cached shell) and the API fetch fails because of a network error, `RecipeDetailClient` falls back to the stored copy. It shows a small "Offline – viser lagret versjon" banner and hides the actions that need the network: edit, delete, share, like.
- **R12** When `HomeClient` fails to fetch recipes because of a network error (`navigator.onLine === false` or a fetch `TypeError`), it shows a link "Du er offline – se lagrede oppskrifter" to `/offline`.
- **R13** Side-dish links in an offline recipe point to `/offline?id=<sideDishId>` when that recipe is stored. Otherwise they are plain text.

### Status and privacy
- **R14** The profile page (`/profil`) has an "Offline" section. It shows the number of stored recipes, the time of the last successful sync, approximate storage use from `navigator.storage.estimate()`, a "Synk nå" button, and a "Slett offline-data" button.
- **R15** On `logout()`, all offline data is deleted: the IndexedDB database and the image cache.
- **R16** The store records the `userId` it was synced for. If a different user logs in on the same device, the store is cleared before the sync.
- **R17** Offline data is never used when `appConfig.mocking.enabled` is set, and sync is disabled in that mode.

## Design

### Data Model
No database changes.

Client-side IndexedDB database `mathjul-offline`, version 1:

| Store | Key | Value |
|---|---|---|
| `recipes` | `id` (number) | Full `Recipe` exactly as returned by `GET /api/recipes/{id}` |
| `meta` | string | `{ userId, lastSyncAt, schemaVersion }` |

The wrapper is written by hand (about 80 lines, `src/lib/offline/db.ts`) with promise-based `get/put/delete/getAll/clear`. No `idb` dependency.

Cache Storage bucket: `recipe-images-offline`.

### API Changes
- **New:** `GET /api/recipes/offline-manifest` returns `[{ id: number, updatedAt: string, imageUrl: string | null }]`, ordered by id, for every recipe visible to the caller. It uses `ApplyVisibilityFilter` and returns 401 without a caller email. *Decided in Task 1:* step image URLs live in the `InstructionSteps` / `InstructionSections` JSON columns, and projecting them would materialise the whole blob for every recipe. So the manifest carries only the main image, and the client reads step images from the detail payload of each new or changed recipe.
- Detail content comes from the existing `GET /api/recipes/{id}`. No bulk endpoint, because incremental sync keeps request counts low after the first run.

### UI Changes
- New page `src/app/(app)/offline/page.tsx` (client) with the list view and the detail view.
- `RecipeDetailClient`: offline fallback, banner, and hidden network actions.
- `HomeClient`: offline link.
- Profile page: "Offline" section.
- `offline.html`: text updated to point users to `/offline`.

### Service worker (`src/app/sw.ts`)
- Add `/offline` to the precache entries (`additionalPrecacheEntries` with a build revision).
- Replace the regex matchers that are meant to hit the API origin or blob origin with function matchers (`({ url }) => ...`), so their intent is explicit.
  - API requests match no route at all, so the service worker never handles them. *Changed in Task 9:* a `NetworkOnly` route sent every API call through the worker, which bypassed Playwright's request mocking and added a needless hop.
  - Blob origin images → `CacheFirst` against `recipe-images-offline`. The cache is written by the sync code, not by the service worker. Images are requested with `mode: "cors"`, which storage CORS already allows (`infrastructure/modules/storage.bicep`), so the responses are not opaque.
- Navigation handler for `/recipes/:slug` → redirect to `/offline?id=` on network failure (R10).

### Modules
```
src/lib/offline/
  db.ts            # IndexedDB wrapper
  sync.ts          # manifest diff, detail fetch with concurrency limit, image cache, throttle, lock
  store.ts         # read API for UI: listRecipes(), getRecipe(id), getStatus(), clearAll()
src/hooks/useOfflineSync.ts   # triggers sync from AuthProvider-level component
src/components/OfflineSync.tsx # mounted in (app)/layout.tsx; no UI
```

## Out of Scope
- Editing, creating, liking, or sharing recipes offline (no write queue or background sync).
- Search, category filters, and groups in the offline list.
- Meal plan (ukesplanlegger), shopping list, stock (beholdning), Jul pages, and Notater offline.
- Source images (`/source-images/`) and images inside rich text other than steps.
- Offline login: the user must have logged in on the device while online, and the JWT in localStorage is used as-is. An expired JWT does not block offline reading, because no API calls are made.
- Selective "only these recipes" downloads. All visible recipes are synced.

## Open Questions
- None. *Resolved in Task 3:* a `QuotaExceededError` while caching images stops image caching for that run, keeps the recipes, and sets `imageQuotaExceeded` in the store meta for the profile section to show. A quota error while saving recipe JSON fails the sync, which is reported in the sync result. A logout during a sync is detected through a generation counter that `clearAll()` increments, and the sync stops writing.
