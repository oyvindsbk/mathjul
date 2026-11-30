/**
 * True when `error` means "could not reach the server", as opposed to the server
 * answering with an error. Only then is the offline copy the right fallback: a
 * 403 or 404 must not be papered over with a stale stored recipe.
 */
export function isNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  // fetch() rejects with a TypeError when the request never got a response.
  if (error instanceof TypeError) return true;
  // fetchWithTimeout aborts a request that hangs (lie-fi).
  return error instanceof DOMException && error.name === 'AbortError';
}
