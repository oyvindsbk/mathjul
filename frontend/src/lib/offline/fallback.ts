/**
 * Service-level offline fallback (074 R1–R3, R10–R11). A read wrapped in
 * `withOfflineFallback` answers from the device when the API cannot be reached,
 * and records that the app is now showing stored data, so pages can show a
 * banner and hide actions that need the API without tracking it themselves.
 */

import { useSyncExternalStore } from 'react';
import { appConfig } from '../config';
import { isIndexedDbAvailable } from './db';
import { isNetworkError } from './network';

interface FallbackState {
  /** True since the last read that was answered from the device. */
  showingStored: boolean;
  /**
   * Bumped by each `online` event that arrives while stored data is shown.
   * Pages add it to their fetch effect's dependencies to return to live data (R11).
   */
  reconnects: number;
}

let state: FallbackState = { showingStored: false, reconnects: 0 };
const listeners = new Set<() => void>();
const SERVER_STATE: FallbackState = { showingStored: false, reconnects: 0 };

function setState(next: FallbackState): void {
  if (next.showingStored === state.showingStored && next.reconnects === state.reconnects) return;
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (state.showingStored) setState({ showingStored: false, reconnects: state.reconnects + 1 });
  });
}

/** Non-hook read, for code that runs outside render (e.g. inside a fetch effect). */
export function isShowingStored(): boolean {
  return state.showingStored;
}

/** True while the app shows data stored on the device instead of live API data. */
export function useShowingStored(): boolean {
  return useSyncExternalStore(subscribe, () => state.showingStored, () => SERVER_STATE.showingStored);
}

/** Changes each time the app comes back online after showing stored data (R11). */
export function useReconnectKey(): number {
  return useSyncExternalStore(subscribe, () => state.reconnects, () => SERVER_STATE.reconnects);
}

/**
 * Runs `online()`. If it fails with a network error (R2), answers with
 * `offline()` instead and marks the app as showing stored data (R3). When
 * `offline()` has no answer (`undefined`) or itself fails, the original error
 * is rethrown, so the caller handles it exactly as before.
 *
 * Server errors (4xx/5xx) and mock mode are never masked.
 */
export async function withOfflineFallback<T>(
  online: () => Promise<T>,
  offline: () => Promise<T | undefined>,
): Promise<T> {
  try {
    const result = await online();
    setState({ ...state, showingStored: false });
    return result;
  } catch (error) {
    if (appConfig.mocking.enabled || !isIndexedDbAvailable() || !isNetworkError(error)) throw error;

    let stored: T | undefined;
    try {
      stored = await offline();
    } catch {
      throw error;
    }
    if (stored === undefined) throw error;

    setState({ ...state, showingStored: true });
    return stored;
  }
}
