import { Suspense } from "react";
import OfflineClient from "./OfflineClient";

/**
 * Offline recipes (spec R8). Static and data-free so the service worker can
 * precache it: everything shown comes from IndexedDB on the device.
 */
export default function OfflinePage() {
  return (
    <Suspense fallback={null}>
      <OfflineClient />
    </Suspense>
  );
}
