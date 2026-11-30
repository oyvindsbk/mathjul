"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/context/AuthContext";
import { appConfig } from "@/lib/config";
import { getStatus, type OfflineStatus } from "@/lib/offline/store";
import {
  isSyncRunning,
  OFFLINE_SYNC_EVENT,
  syncOfflineRecipes,
  type SyncResult,
} from "@/lib/offline/sync";

/** Delay before the start-up sync, so it never competes with the first paint. */
const STARTUP_DELAY_MS = 3000;

export interface OfflineSyncState {
  status: OfflineStatus | null;
  syncing: boolean;
  lastResult: SyncResult | null;
  /** Manual sync ("Synk nå"): ignores the throttle. No-op when logged out or offline. */
  syncNow: () => Promise<void>;
  /** Re-reads the status from the store, e.g. after clearing it. */
  refresh: () => Promise<void>;
}

/**
 * Offline sync state for the current user. With `auto`, also runs the sync on
 * its own (spec R3): once after auth has loaded, and whenever the browser comes
 * back online. Only one component should pass `auto` (`OfflineSync`); others
 * read the same state through the sync's window event.
 */
export function useOfflineSync({ auto = false }: { auto?: boolean } = {}): OfflineSyncState {
  const { token, userId, isLoading } = useAuth();
  const [status, setStatus] = useState<OfflineStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastResult, setLastResult] = useState<SyncResult | null>(null);

  const refresh = useCallback(async () => {
    setSyncing(isSyncRunning());
    try {
      setStatus(await getStatus());
    } catch {
      setStatus(null);
    }
  }, []);

  const run = useCallback(
    async (force: boolean) => {
      if (!token || userId === null || appConfig.mocking.enabled) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const result = await syncOfflineRecipes({ token, userId, force });
      setLastResult(result);
    },
    [token, userId],
  );

  const syncNow = useCallback(() => run(true), [run]);

  useEffect(() => {
    void refresh();
    window.addEventListener(OFFLINE_SYNC_EVENT, refresh);
    return () => window.removeEventListener(OFFLINE_SYNC_EVENT, refresh);
  }, [refresh]);

  useEffect(() => {
    if (!auto || isLoading) return;

    const timer = window.setTimeout(() => void run(false), STARTUP_DELAY_MS);
    const onOnline = () => void run(false);
    window.addEventListener("online", onOnline);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [auto, isLoading, run]);

  return { status, syncing, lastResult, syncNow, refresh };
}
