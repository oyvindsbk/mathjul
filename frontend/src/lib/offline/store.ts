/**
 * Offline recipe store: the read/write API the UI and the sync use. Every
 * function is a no-op (or empty result) where IndexedDB is unavailable, so
 * callers never need to guard for SSR or private browsing themselves.
 */

import type { Recipe } from '../mock-data';
import { OFFLINE_IMAGE_CACHE } from './constants';
import {
  deleteOfflineDb,
  idbClear,
  idbCount,
  idbDeleteMany,
  idbGet,
  idbGetAll,
  idbPut,
  isIndexedDbAvailable,
  META_STORE,
  RECIPES_STORE,
  SNAPSHOTS_STORE,
} from './db';

const META_KEY = 'state';

/** Bumped if the stored recipe shape changes in a way old copies cannot be read as. */
const SCHEMA_VERSION = 1;

export interface OfflineMeta {
  /** User the store was synced for. A different user clears it (spec R16). */
  userId: number | null;
  /** ISO time of the last sync that completed without a manifest error. */
  lastSyncAt: string | null;
  schemaVersion: number;
  /** True when the last sync stopped caching images because the device quota ran out. */
  imageQuotaExceeded: boolean;
  /** `navigator.storage.persist()` is asked once per store, after the first sync. */
  persistRequested: boolean;
  /** Why the last sync failed, whatever started it (074 R9). Cleared by a successful sync. */
  lastSyncError: OfflineSyncError | null;
}

export interface OfflineSyncError {
  message: string;
  /** ISO time of the failed sync. */
  at: string;
}

export interface OfflineStatus {
  count: number;
  lastSyncAt: string | null;
  imageQuotaExceeded: boolean;
  lastSyncError: OfflineSyncError | null;
}

const emptyMeta = (): OfflineMeta => ({
  userId: null,
  lastSyncAt: null,
  schemaVersion: SCHEMA_VERSION,
  imageQuotaExceeded: false,
  persistRequested: false,
  lastSyncError: null,
});

/**
 * Incremented by `clearAll()`. A sync captures it at start and stops writing once
 * it changes, so a logout during a sync cannot leave the previous user's recipes
 * behind in a freshly recreated database.
 */
let generation = 0;

export function currentGeneration(): number {
  return generation;
}

export async function getMeta(): Promise<OfflineMeta> {
  if (!isIndexedDbAvailable()) return emptyMeta();
  const meta = await idbGet<Partial<OfflineMeta>>(META_STORE, META_KEY);
  return { ...emptyMeta(), ...meta };
}

export async function setMeta(patch: Partial<OfflineMeta>): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const current = await getMeta();
  await idbPut(META_STORE, { ...current, ...patch }, META_KEY);
}

/**
 * Binds the store to `userId` before a sync. If it holds another user's copy, or
 * copies in an older schema, those are dropped first. Returns true when it cleared.
 */
export async function claimForUser(userId: number): Promise<boolean> {
  if (!isIndexedDbAvailable()) return false;
  const meta = await getMeta();
  const foreign = meta.userId !== null && meta.userId !== userId;
  const outdated = meta.schemaVersion !== SCHEMA_VERSION;

  if (foreign || outdated) {
    await idbClear(RECIPES_STORE);
    await idbClear(SNAPSHOTS_STORE);
    await deleteImageCache();
    await idbPut(META_STORE, { ...emptyMeta(), userId }, META_KEY);
    return true;
  }

  if (meta.userId === null) {
    await setMeta({ userId });
  }
  return false;
}

/** All stored recipes, sorted by title the way a Norwegian reader expects (æ, ø, å last). */
export async function listRecipes(): Promise<Recipe[]> {
  if (!isIndexedDbAvailable()) return [];
  const recipes = await idbGetAll<Recipe>(RECIPES_STORE);
  return recipes.sort((a, b) => a.title.localeCompare(b.title, 'nb'));
}

export async function getRecipe(id: number): Promise<Recipe | undefined> {
  if (!isIndexedDbAvailable() || !Number.isFinite(id)) return undefined;
  return idbGet<Recipe>(RECIPES_STORE, id);
}

export async function putRecipe(recipe: Recipe): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  await idbPut(RECIPES_STORE, recipe);
}

/** Updates the stored copy of recipe `id`, if there is one. */
export async function patchRecipe(id: number, patch: Partial<Recipe>): Promise<void> {
  const recipe = await getRecipe(id);
  if (recipe) await putRecipe({ ...recipe, ...patch });
}

export async function deleteRecipes(ids: number[]): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  await idbDeleteMany(RECIPES_STORE, ids);
}

export async function getStatus(): Promise<OfflineStatus> {
  if (!isIndexedDbAvailable()) {
    return { count: 0, lastSyncAt: null, imageQuotaExceeded: false, lastSyncError: null };
  }
  const [count, meta] = await Promise.all([idbCount(RECIPES_STORE), getMeta()]);
  return {
    count,
    lastSyncAt: meta.lastSyncAt,
    imageQuotaExceeded: meta.imageQuotaExceeded,
    lastSyncError: meta.lastSyncError,
  };
}

async function deleteImageCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  await caches.delete(OFFLINE_IMAGE_CACHE);
}

/** Removes every trace of offline data: the database and the image cache (spec R15). */
export async function clearAll(): Promise<void> {
  generation += 1;
  const tasks: Promise<void>[] = [deleteImageCache()];
  if (isIndexedDbAvailable()) tasks.push(deleteOfflineDb());
  await Promise.all(tasks);
}
