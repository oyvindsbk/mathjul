"use client";

import { useOfflineSync } from "@/hooks/useOfflineSync";

/**
 * Keeps the offline recipe copy in step with the server in the background.
 * Renders nothing; mounted once in the app layout.
 */
export function OfflineSync() {
  useOfflineSync({ auto: true });
  return null;
}
