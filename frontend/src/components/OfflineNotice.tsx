"use client";

import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { OFFLINE_PATH } from "@/lib/offline/constants";

/**
 * Points to the recipes stored on the device (spec R12). Shown when the browser
 * reports offline, or when `networkError` says a fetch could not reach the
 * server even though the browser believes it is online.
 *
 * A plain `<a>`, not `<Link>`: a client navigation would request an RSC payload
 * that cannot load offline, while a document navigation is served by the
 * service worker from its precache.
 */
export function OfflineNotice({ networkError = false }: { networkError?: boolean }) {
  const online = useOnlineStatus();
  if (online && !networkError) return null;

  return (
    <div
      className="mb-4 p-3 rounded-md bg-amber-50 border border-amber-200 text-amber-900 text-sm"
      data-testid="offline-notice"
    >
      Du er offline.{" "}
      <a href={OFFLINE_PATH} className="font-medium underline" data-testid="offline-notice-link">
        Se lagrede oppskrifter
      </a>
    </div>
  );
}
