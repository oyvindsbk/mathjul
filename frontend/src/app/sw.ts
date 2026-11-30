import {
  CacheFirst,
  NetworkFirst,
  ExpirationPlugin,
  Serwist,
  type RouteHandlerCallbackOptions,
} from "serwist";
// Relative import: the worker is bundled separately and the "@/" alias is not guaranteed there.
import { OFFLINE_IMAGE_CACHE, OFFLINE_PATH, offlineRecipeHref } from "../lib/offline/constants";

declare const self: Window &
  typeof globalThis & {
    __SW_MANIFEST: (string | { url: string; revision: string | null })[];
  };

// Every matcher is a function, not a RegExp. Serwist applies a RegExp to a
// cross-origin URL only when it matches from index 0 of the full href, so the
// previous path-style patterns (starting with "^/api/") silently never matched
// the API or blob storage, and recipes were never actually available offline.
//
// API calls (same-origin /api/ and the backend) match no route on purpose: the
// worker then leaves them to the browser untouched. Recipe data for offline use
// lives in IndexedDB, written by the sync, never in an HTTP cache.

const isSameOrigin = (url: URL) => url.origin === self.location.origin;

const PAGES_CACHE = "pages";

const pages = new NetworkFirst({
  cacheName: PAGES_CACHE,
  plugins: [new ExpirationPlugin({ maxEntries: 50, maxAgeSeconds: 7 * 24 * 60 * 60 })],
  networkTimeoutSeconds: 10,
});

/** The precached offline page, or the static last-resort page. */
async function offlineFallback(): Promise<Response> {
  return (
    (await serwist.matchPrecache(OFFLINE_PATH)) ??
    (await serwist.matchPrecache("/offline.html")) ??
    Response.error()
  );
}

/**
 * Page navigations: network first, then the cached page. A URL that differs
 * from a cached one only in its query (`/alle-oppskrifter?cat=3`, the planner's
 * `?groupId=`) gets that page: these pages are client-rendered and read the
 * query themselves (074 R10). A recipe page that was never cached redirects to
 * the offline copy of that recipe (072 R10); anything else falls back to the
 * offline list.
 */
async function handleNavigation({ request, event, url }: RouteHandlerCallbackOptions): Promise<Response> {
  try {
    return await pages.handle({ request, event });
  } catch {
    const samePage = await (await caches.open(PAGES_CACHE)).match(request, { ignoreSearch: true, ignoreVary: true });
    if (samePage) return samePage;

    const recipe = url.pathname.match(/^\/recipes\/(\d+)/);
    if (recipe && !url.pathname.endsWith("/edit")) {
      return Response.redirect(new URL(offlineRecipeHref(Number(recipe[1])), url.origin).href, 302);
    }
    return offlineFallback();
  }
}

/**
 * The offline page is served from the precache whatever its query string
 * (`?id=`), so it opens instantly and without a network.
 */
async function handleOfflinePage({ request }: RouteHandlerCallbackOptions): Promise<Response> {
  const precached = await serwist.matchPrecache(OFFLINE_PATH);
  return precached ?? fetch(request);
}

/**
 * Recipe images stored by the offline sync. `ignoreVary`: the sync stored CORS
 * responses and Azure Blob sends `Vary: Origin`, while an `<img>` request is
 * no-cors, so a strict match would miss. Not cached here on a miss: the sync
 * alone decides what is in this cache.
 */
async function handleRemoteImage({ request }: RouteHandlerCallbackOptions): Promise<Response> {
  const cache = await caches.open(OFFLINE_IMAGE_CACHE);
  const cached = await cache.match(request.url, { ignoreVary: true });
  return cached ?? fetch(request);
}

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: false,
  runtimeCaching: [
    {
      matcher: ({ request, url }) =>
        request.mode === "navigate" && isSameOrigin(url) && url.pathname === OFFLINE_PATH,
      handler: handleOfflinePage,
    },
    {
      matcher: ({ request, url }) => request.mode === "navigate" && isSameOrigin(url),
      handler: handleNavigation,
    },
    {
      matcher: ({ request, url }) => request.destination === "image" && !isSameOrigin(url),
      handler: handleRemoteImage,
    },
    {
      matcher: ({ request, url }) => request.destination === "image" && isSameOrigin(url),
      handler: new CacheFirst({
        cacheName: "images",
        plugins: [new ExpirationPlugin({ maxEntries: 100, maxAgeSeconds: 30 * 24 * 60 * 60 })],
      }),
    },
  ],
});

serwist.addEventListeners();
