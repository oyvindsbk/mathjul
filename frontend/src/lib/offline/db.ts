/**
 * Minimal promise wrapper around the IndexedDB database behind offline recipes.
 * Hand-written rather than pulling in `idb`: the app needs three stores and a
 * handful of operations, which is less code than the dependency's surface.
 *
 * Versions: 1 (072) had `recipes` and `meta`. 2 (074) adds `snapshots` for the
 * planner. Each upgrade only creates what is missing, so stored data survives.
 */

import { OFFLINE_DB_NAME, OFFLINE_DB_VERSION } from './constants';

export const RECIPES_STORE = 'recipes';
export const META_STORE = 'meta';
/** Planner snapshots (074), out-of-line string keys. See snapshots.ts. */
export const SNAPSHOTS_STORE = 'snapshots';

type StoreName = typeof RECIPES_STORE | typeof META_STORE | typeof SNAPSHOTS_STORE;

let dbPromise: Promise<IDBDatabase> | null = null;

/** True where IndexedDB exists: false during SSR and in some private-browsing modes. */
export function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RECIPES_STORE)) {
        db.createObjectStore(RECIPES_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
      if (!db.objectStoreNames.contains(SNAPSHOTS_STORE)) {
        db.createObjectStore(SNAPSHOTS_STORE);
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      // Another tab deleting or upgrading the database must not be blocked by us.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });

  return dbPromise;
}

/**
 * Runs `work` inside one transaction and resolves once it has committed, so a
 * caller never sees a write as done before it is durable.
 */
async function withStore<T>(
  storeName: StoreName,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const db = await openDb();
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const request = work(tx.objectStore(storeName));
    let result: T | undefined;
    if (request) {
      request.onsuccess = () => {
        result = request.result;
      };
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function idbGet<T>(storeName: StoreName, key: IDBValidKey): Promise<T | undefined> {
  return (await withStore<T>(storeName, 'readonly', (s) => s.get(key))) ?? undefined;
}

export async function idbGetAll<T>(storeName: StoreName): Promise<T[]> {
  return (await withStore<T[]>(storeName, 'readonly', (s) => s.getAll())) ?? [];
}

export async function idbKeys(storeName: StoreName): Promise<IDBValidKey[]> {
  return (await withStore<IDBValidKey[]>(storeName, 'readonly', (s) => s.getAllKeys())) ?? [];
}

export async function idbCount(storeName: StoreName): Promise<number> {
  return (await withStore<number>(storeName, 'readonly', (s) => s.count())) ?? 0;
}

/** Puts `value`. Pass `key` only for stores without a key path (meta, snapshots). */
export async function idbPut<T>(storeName: StoreName, value: T, key?: IDBValidKey): Promise<void> {
  await withStore(storeName, 'readwrite', (s) => {
    s.put(value, key);
  });
}

export async function idbDeleteMany(storeName: StoreName, keys: IDBValidKey[]): Promise<void> {
  if (keys.length === 0) return;
  await withStore(storeName, 'readwrite', (s) => {
    for (const key of keys) s.delete(key);
  });
}

export async function idbClear(storeName: StoreName): Promise<void> {
  await withStore(storeName, 'readwrite', (s) => {
    s.clear();
  });
}

/** Deletes the whole database. Open connections are closed first so the delete is not blocked. */
export async function deleteOfflineDb(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise.catch(() => null);
    db?.close();
    dbPromise = null;
  }
  await promisify(indexedDB.deleteDatabase(OFFLINE_DB_NAME));
}
