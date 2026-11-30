/**
 * Offline sync: keeps the local store equal to the set of recipes the user can
 * see (spec R1–R7). Incremental: the manifest says what exists and when it last
 * changed, and only new or changed recipes are fetched in full.
 */

import { appConfig } from '../config';
import type { Recipe } from '../mock-data';
import { recipeService, type OfflineManifestEntry } from '../services/recipe.service';
import { groupsService } from '../services/groups.service';
import { mealPlanService } from '../services/mealplan.service';
import { matkasseService, type MatkasseRecipe } from '../services/matkasse.service';
import { OFFLINE_IMAGE_CACHE } from './constants';
import { isIndexedDbAvailable } from './db';
import {
  claimForUser,
  currentGeneration,
  deleteRecipes,
  getMeta,
  listRecipes,
  putRecipe,
  setMeta,
} from './store';
import {
  deleteSnapshotsExcept,
  listSnapshots,
  plannerWindow,
  putSnapshot,
  snapshotKeys,
  type MealPlanSnapshot,
} from './snapshots';

/** Automatic syncs run at most this often; a manual "Synk nå" ignores it. */
export const SYNC_THROTTLE_MS = 15 * 60 * 1000;

/** Parallel detail and image fetches. Keeps the first sync quick without flooding the API. */
const CONCURRENCY = 4;

export interface SyncOptions {
  token: string;
  userId: number;
  /** Skip the throttle (manual sync). */
  force?: boolean;
}

export type SyncResult =
  | { status: 'skipped'; reason: 'unavailable' | 'mocking' | 'throttled' | 'cleared' }
  | { status: 'failed'; error: string }
  | {
      status: 'synced';
      fetched: number;
      removed: number;
      /** Recipes whose detail fetch failed; retried on the next sync (R4). */
      failed: number;
      imagesCached: number;
      imageQuotaExceeded: boolean;
    };

/** Thrown internally when `clearAll()` ran mid-sync; the sync stops writing at once. */
class SyncCancelled extends Error {}

let inFlight: Promise<SyncResult> | null = null;

/**
 * Dispatched on `window` when a sync starts and when it ends, so every view of
 * the offline status (background sync, profile section) stays current.
 */
export const OFFLINE_SYNC_EVENT = 'mathjul:offline-sync';

function announce(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OFFLINE_SYNC_EVENT));
}

/**
 * Runs a sync, or joins the one already running (single-flight, R3). Never
 * throws: every outcome is reported through the result.
 */
export function syncOfflineRecipes(options: SyncOptions): Promise<SyncResult> {
  if (!inFlight) {
    inFlight = runSync(options).finally(() => {
      inFlight = null;
      announce();
    });
    announce();
  }
  return inFlight;
}

export function isSyncRunning(): boolean {
  return inFlight !== null;
}

async function runSync({ token, userId, force = false }: SyncOptions): Promise<SyncResult> {
  if (appConfig.mocking.enabled) return { status: 'skipped', reason: 'mocking' };
  if (!isIndexedDbAvailable()) return { status: 'skipped', reason: 'unavailable' };

  const generation = currentGeneration();
  const ensureCurrent = () => {
    if (currentGeneration() !== generation) throw new SyncCancelled();
  };

  try {
    // Claim first: a user switch wipes the store, and with it the throttle timestamp.
    await claimForUser(userId);
    ensureCurrent();

    if (!force && isWithinThrottle((await getMeta()).lastSyncAt)) {
      return { status: 'skipped', reason: 'throttled' };
    }

    const manifest = await recipeService.getOfflineManifest(token);
    ensureCurrent();

    const { fetched, removed, failed } = await syncRecipes(manifest, token, ensureCurrent);
    await syncLikes(token, ensureCurrent);

    // The planner step can fail on its own (074 R4): the recipes above are kept,
    // and the failure is shown on the profile like any other sync error.
    let plannerError: string | null = null;
    try {
      await syncPlanner(token, ensureCurrent);
    } catch (error) {
      if (error instanceof SyncCancelled) throw error;
      plannerError = error instanceof Error ? error.message : String(error);
    }

    const images = await syncImages(await listRecipes(), await plannerImageUrls(), ensureCurrent);

    ensureCurrent();
    const now = new Date().toISOString();
    await setMeta({
      lastSyncAt: now,
      imageQuotaExceeded: images.quotaExceeded,
      lastSyncError: plannerError ? { message: `Ukeplanen ble ikke lagret: ${plannerError}`, at: now } : null,
    });
    await requestPersistenceOnce();

    return {
      status: 'synced',
      fetched,
      removed,
      failed,
      imagesCached: images.cached,
      imageQuotaExceeded: images.quotaExceeded,
    };
  } catch (error) {
    if (error instanceof SyncCancelled) return { status: 'skipped', reason: 'cleared' };
    const message = error instanceof Error ? error.message : String(error);
    await recordSyncError(message, generation);
    return { status: 'failed', error: message };
  }
}

/**
 * Stores why the sync failed, so the profile can show it whatever started the
 * sync (074 R9). Skipped after a logout, which must not recreate the database.
 */
async function recordSyncError(message: string, generation: number): Promise<void> {
  if (currentGeneration() !== generation) return;
  try {
    await setMeta({ lastSyncError: { message, at: new Date().toISOString() } });
  } catch {
    // The store itself is failing (e.g. quota); the result still carries the error.
  }
}

function isWithinThrottle(lastSyncAt: string | null): boolean {
  if (!lastSyncAt) return false;
  const last = Date.parse(lastSyncAt);
  return Number.isFinite(last) && Date.now() - last < SYNC_THROTTLE_MS;
}

// ── Recipes ────────────────────────────────────────────────────────────────

async function syncRecipes(
  manifest: OfflineManifestEntry[],
  token: string,
  ensureCurrent: () => void,
): Promise<{ fetched: number; removed: number; failed: number }> {
  const stored = new Map((await listRecipes()).map((r) => [r.id, r.updatedAt]));
  const visible = new Set(manifest.map((e) => e.id));

  // Gone from the manifest means deleted or no longer visible: it must not stay on disk.
  const toRemove = [...stored.keys()].filter((id) => !visible.has(id));
  ensureCurrent();
  await deleteRecipes(toRemove);

  const toFetch = manifest.filter((e) => !stored.has(e.id) || stored.get(e.id) !== e.updatedAt);

  let fetched = 0;
  let failed = 0;
  await runPool(toFetch, CONCURRENCY, async (entry) => {
    let recipe: Recipe | null;
    try {
      recipe = await recipeService.fetchRecipeById(entry.id, token);
    } catch {
      failed += 1;
      return;
    }
    ensureCurrent();
    if (recipe) {
      // A quota error here propagates: without room for recipe JSON there is nothing to sync.
      await putRecipe(recipe);
      fetched += 1;
    } else {
      // Deleted between the manifest and the detail fetch.
      await deleteRecipes([entry.id]);
    }
  });

  return { fetched, removed: toRemove.length, failed };
}

/**
 * Liking a recipe does not change its `updatedAt`, so the incremental sync
 * would never refetch it. One call to the liked list keeps `isLikedByMe`
 * current on the stored copies, which the offline favourites read (074 R1).
 * Best effort: stale hearts are not worth failing the sync for.
 */
async function syncLikes(token: string, ensureCurrent: () => void): Promise<void> {
  let liked: Set<number>;
  try {
    liked = new Set((await recipeService.fetchLikedRecipes(token)).map((r) => r.id));
  } catch {
    return;
  }
  ensureCurrent();
  for (const recipe of await listRecipes()) {
    const isLiked = liked.has(recipe.id);
    if ((recipe.isLikedByMe === true) !== isLiked) {
      await putRecipe({ ...recipe, isLikedByMe: isLiked });
    }
  }
}

// ── Planner ────────────────────────────────────────────────────────────────

/**
 * Stores the user's groups, and for each group the meal plans and matkasse
 * recipes of the 4-week window (074 R4). Every snapshot is replaced; those of
 * groups the user has left are deleted. Snapshots written before a failure
 * are kept, so one failing group does not hide the others.
 */
async function syncPlanner(token: string, ensureCurrent: () => void): Promise<void> {
  const range = plannerWindow();
  const groups = await groupsService.fetchMyGroups(token);
  ensureCurrent();
  await putSnapshot(snapshotKeys.groups, groups);

  const keep = new Set<string>([snapshotKeys.groups]);
  const jobs: (() => Promise<void>)[] = [];
  for (const group of groups) {
    const groupKey = snapshotKeys.group(group.id);
    const plansKey = snapshotKeys.mealPlans(group.id);
    keep.add(groupKey).add(plansKey);
    jobs.push(async () => {
      const detail = await groupsService.fetchGroup(group.id, token);
      ensureCurrent();
      await putSnapshot(groupKey, detail);
    });
    jobs.push(async () => {
      const plans = await mealPlanService.fetchMealPlans(group.id, range.from, range.to, token);
      ensureCurrent();
      await putSnapshot<MealPlanSnapshot>(plansKey, { from: range.from, to: range.to, plans });
    });
    for (const weekStart of range.weekStarts) {
      const matkasseKey = snapshotKeys.matkasse(group.id, weekStart);
      keep.add(matkasseKey);
      jobs.push(async () => {
        const recipes = await matkasseService.fetchMatkasseRecipes(group.id, weekStart, token);
        ensureCurrent();
        await putSnapshot(matkasseKey, recipes);
      });
    }
  }

  let firstError: unknown = null;
  await runPool(jobs, CONCURRENCY, async (job) => {
    try {
      await job();
    } catch (error) {
      if (error instanceof SyncCancelled) throw error;
      firstError ??= error;
    }
  });

  ensureCurrent();
  await deleteSnapshotsExcept(keep);
  if (firstError) throw firstError;
}

/** Matkasse images in the stored snapshots. Meal-plan recipe images are already recipe images. */
async function plannerImageUrls(): Promise<string[]> {
  const urls: (string | null | undefined)[] = [];
  for (const { data } of await listSnapshots()) {
    if (Array.isArray(data)) {
      // Matkasse snapshots are arrays of MatkasseRecipe; the groups snapshot has no images.
      for (const item of data as Partial<MatkasseRecipe>[]) urls.push(item.imageUrl);
    } else if (data && typeof data === 'object' && 'plans' in data) {
      for (const plan of (data as MealPlanSnapshot).plans) urls.push(plan.matkasseRecipe?.imageUrl);
    }
  }
  return urls.filter((u): u is string => typeof u === 'string' && isCacheableImageUrl(u));
}

// ── Images ─────────────────────────────────────────────────────────────────

/**
 * Main and step images of `recipe` that can be cached. Only absolute http(s)
 * URLs qualify: the seeded `/api/placeholder/...` paths are same-origin
 * placeholders, not stored images.
 */
export function recipeImageUrls(recipe: Recipe): string[] {
  const candidates = [
    recipe.imageUrl,
    ...(recipe.instructionSteps ?? []).map((s) => s.imageUrl),
    ...(recipe.instructionSections ?? []).flatMap((section) => section.steps.map((s) => s.imageUrl)),
  ];
  return [...new Set(candidates.filter((u): u is string => typeof u === 'string' && isCacheableImageUrl(u)))];
}

function isCacheableImageUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

function isQuotaError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'QuotaExceededError';
}

/**
 * Makes the image cache hold exactly the images of the stored recipes and
 * planner snapshots. Best effort (R6): a failed image never fails the sync,
 * and running out of quota stops image caching but keeps the recipes.
 */
async function syncImages(
  recipes: Recipe[],
  extraUrls: string[],
  ensureCurrent: () => void,
): Promise<{ cached: number; quotaExceeded: boolean }> {
  if (typeof caches === 'undefined') return { cached: 0, quotaExceeded: false };

  const wanted = new Set([...recipes.flatMap(recipeImageUrls), ...extraUrls]);
  const cache = await caches.open(OFFLINE_IMAGE_CACHE);
  const existing = new Set((await cache.keys()).map((request) => request.url));

  ensureCurrent();
  await Promise.all([...existing].filter((url) => !wanted.has(url)).map((url) => cache.delete(url)));

  const missing = [...wanted].filter((url) => !existing.has(url));
  let cached = 0;
  let quotaExceeded = false;

  await runPool(missing, CONCURRENCY, async (url) => {
    if (quotaExceeded) return;
    try {
      // CORS, not no-cors: an opaque response is padded to megabytes of quota each.
      const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!response.ok) return;
      ensureCurrent();
      await cache.put(url, response);
      cached += 1;
    } catch (error) {
      if (error instanceof SyncCancelled) throw error;
      if (isQuotaError(error)) quotaExceeded = true;
      // Any other failure (CORS, network, 404): skip the image, retry next sync.
    }
  });

  return { cached, quotaExceeded };
}

// ── Helpers ────────────────────────────────────────────────────────────────

/** Runs `worker` over `items` with at most `limit` in flight. Rejects on the first rejection. */
async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await worker(item);
    }
  });
  await Promise.all(lanes);
}

/** Asks the browser not to evict offline data (R7). Once per store; the answer is not retried. */
async function requestPersistenceOnce(): Promise<void> {
  const meta = await getMeta();
  if (meta.persistRequested) return;
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    try {
      await navigator.storage.persist();
    } catch {
      // Not supported or denied; the data still works, it is just evictable.
    }
  }
  await setMeta({ persistRequested: true });
}
