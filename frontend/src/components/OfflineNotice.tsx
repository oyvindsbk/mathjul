"use client";

import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { OFFLINE_PATH } from "@/lib/offline/constants";
import { useShowingStored } from "@/lib/offline/fallback";

/**
 * Offline banner for the recipe pages (072 R12, 074 R10). Shown when the page
 * is showing recipes stored on the device, when the browser reports offline,
 * or when `networkError` says a fetch could not reach the server even though
 * the browser believes it is online.
 *
 * A plain `<a>`, not `<Link>`: a client navigation would request an RSC payload
 * that cannot load offline, while a document navigation is served by the
 * service worker from its precache.
 */
export function OfflineNotice({ networkError = false }: { networkError?: boolean }) {
  const online = useOnlineStatus();
  const showingStored = useShowingStored();
  if (online && !networkError && !showingStored) return null;

  return (
    <div
      className="mb-4 p-3 rounded-md bg-amber-50 border border-amber-200 text-amber-900 text-sm"
      data-testid="offline-notice"
      data-variant={showingStored ? "showingStored" : "offline"}
    >
      {showingStored ? "Du er offline – viser oppskrifter lagret på enheten." : "Du er offline."}{" "}
      <a href={OFFLINE_PATH} className="font-medium underline" data-testid="offline-notice-link">
        {showingStored ? "Alle lagrede oppskrifter" : "Se lagrede oppskrifter"}
      </a>
    </div>
  );
}
