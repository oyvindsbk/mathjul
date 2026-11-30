/**
 * Names shared by the offline store, the sync, and the service worker. Kept in a
 * module with no imports so `src/app/sw.ts` can pull it in without dragging app
 * code into the worker bundle.
 */

/** IndexedDB database holding the offline recipe copies. */
export const OFFLINE_DB_NAME = 'mathjul-offline';

/** Bump together with an upgrade step in `db.ts` when the stores change shape. */
export const OFFLINE_DB_VERSION = 1;

/** Cache Storage bucket for recipe images. Written by the sync, read by the service worker. */
export const OFFLINE_IMAGE_CACHE = 'recipe-images-offline';

/** The offline recipe page (spec R8). Public and precached; holds no data itself. */
export const OFFLINE_PATH = '/offline';

/** A stored recipe on the offline page. */
export const offlineRecipeHref = (id: number): string => `${OFFLINE_PATH}?id=${id}`;
