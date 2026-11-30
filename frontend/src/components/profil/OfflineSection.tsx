"use client";

import { useEffect, useState } from "react";
import { useOfflineSync } from "@/hooks/useOfflineSync";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { clearAll } from "@/lib/offline/store";
import type { SyncResult } from "@/lib/offline/sync";

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

function formatSyncTime(iso: string | null): string {
  if (!iso) return "aldri";
  return new Date(iso).toLocaleString("nb-NO", { dateStyle: "medium", timeStyle: "short" });
}

/**
 * Note about the last manual sync. A failed sync is not reported here: it is
 * stored as `lastSyncError` and shown from the status, whatever started it.
 */
function resultMessage(result: SyncResult | null): string | null {
  if (!result || result.status !== "synced") return null;
  if (result.failed > 0) {
    return `${result.failed} oppskrifter kunne ikke hentes. De prøves igjen ved neste synkronisering.`;
  }
  return null;
}

/** Safari on iPhone/iPad evicts site data after a week unused unless the app is installed. */
function useShowInstallHint(): boolean {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
    const installed = window.matchMedia("(display-mode: standalone)").matches;
    setShow(isIos && !installed);
  }, []);
  return show;
}

/** Offline status and controls on the profile page (spec R14). */
export function OfflineSection() {
  const { status, syncing, lastResult, syncNow, refresh } = useOfflineSync();
  const online = useOnlineStatus();
  const showInstallHint = useShowInstallHint();
  const [usage, setUsage] = useState<number | null>(null);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    navigator.storage?.estimate?.()
      .then((estimate) => setUsage(estimate.usage ?? null))
      .catch(() => setUsage(null));
  }, [status]);

  const handleClear = async () => {
    if (!window.confirm("Slette alle oppskrifter som er lagret på denne enheten? De lastes ned på nytt neste gang du åpner appen på nett.")) {
      return;
    }
    setClearing(true);
    try {
      await clearAll();
    } finally {
      setClearing(false);
      await refresh();
    }
  };

  const message = resultMessage(lastResult);

  return (
    <section className="mb-10" data-testid="profil-offline">
      <h2 className="text-2xl font-bold text-gray-800 mb-4">Offline</h2>
      <div className="bg-white rounded-lg shadow-md p-4 md:p-6 space-y-3 text-sm text-gray-700">
        <p>
          Alle oppskrifter du har tilgang til lagres på enheten, så du kan lese dem uten nett.
        </p>

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-gray-500">Lagret</dt>
          <dd data-testid="offline-count">{status ? `${status.count} oppskrifter` : "–"}</dd>
          <dt className="text-gray-500">Sist oppdatert</dt>
          <dd data-testid="offline-last-sync">{syncing ? "Synkroniserer…" : formatSyncTime(status?.lastSyncAt ?? null)}</dd>
          {usage !== null && (
            <>
              <dt className="text-gray-500">Lagringsplass</dt>
              <dd>ca. {formatBytes(usage)}</dd>
            </>
          )}
        </dl>

        {status?.imageQuotaExceeded && (
          <p className="text-amber-800">
            Enheten har ikke plass til alle bildene. Oppskriftene er lagret, men noen bilder mangler offline.
          </p>
        )}
        {status?.lastSyncError && !syncing && (
          <p className="text-red-700" data-testid="offline-sync-error">
            Siste synkronisering feilet ({formatSyncTime(status.lastSyncError.at)}): {status.lastSyncError.message}
          </p>
        )}
        {message && <p className="text-red-700" data-testid="offline-sync-message">{message}</p>}
        {showInstallHint && (
          <p className="text-gray-500">
            Tips: Legg appen til på Hjem-skjermen (Del → Legg til på Hjem-skjerm). Ellers kan Safari slette
            de lagrede oppskriftene etter en uke uten bruk.
          </p>
        )}

        <div className="flex flex-wrap gap-2 pt-2">
          <button
            onClick={() => void syncNow()}
            disabled={syncing || !online}
            data-testid="offline-sync-now"
            className="inline-flex items-center px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed min-h-[44px]"
          >
            {syncing ? "Synkroniserer…" : "Synk nå"}
          </button>
          <button
            onClick={() => void handleClear()}
            disabled={clearing || syncing}
            data-testid="offline-clear"
            className="inline-flex items-center px-4 py-2 border border-gray-300 bg-white text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed min-h-[44px]"
          >
            Slett offline-data
          </button>
        </div>
      </div>
    </section>
  );
}
