"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ODA_RESULT_MESSAGES, odaService, type OdaStatus } from "@/lib/services/oda.service";

interface Props {
  groupId: number;
  token: string;
  /** `?oda=` after Oda's login sent the browser back (tilkoblet | avbrutt | feil). */
  result: string | null;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("nb-NO", { day: "numeric", month: "long", year: "numeric" });
}

/**
 * The group's Oda connection (spec 076 R1–R3). Only the group creator connects and
 * disconnects; other members see who connected it. Oda's terms (s.7) do not allow one
 * login to be used by several people.
 */
export function OdaSection({ groupId, token, result }: Props) {
  const [status, setStatus] = useState<OdaStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await odaService.getStatus(groupId, token));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke hente Oda-status");
    }
  }, [groupId, token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const { authorizeUrl } = await odaService.connect(groupId, token);
      // A full navigation: Oda's login page, which sends the browser back to the API's callback.
      window.location.assign(authorizeUrl);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke starte Oda-innloggingen");
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Koble Oda fra gruppen? Valgte produkter for handlelisten glemmes.")) return;
    setBusy(true);
    setError(null);
    try {
      await odaService.disconnect(groupId, token);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke koble fra Oda");
    } finally {
      setBusy(false);
    }
  }

  const message = result ? ODA_RESULT_MESSAGES[result] : undefined;

  return (
    <section
      className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-lg p-6 mb-6"
      data-testid="oda-section"
    >
      <h2 className="text-lg font-semibold mb-1">Oda</h2>
      <p className="text-sm text-gray-500 mb-4">
        Legg handlelisten rett i handlekurven hos Oda. Du betaler og velger levering hos Oda.
      </p>

      {message && (
        <p
          role="status"
          data-testid="oda-result"
          className={`mb-4 p-3 rounded-lg text-sm ${message.ok ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-900"}`}
        >
          {message.text}
        </p>
      )}
      {error && <p role="alert" className="mb-4 text-sm text-red-600">{error}</p>}

      {!status ? (
        !error && <p className="text-sm text-gray-500">Laster …</p>
      ) : !status.enabled ? (
        <p className="text-sm text-gray-500" data-testid="oda-disabled">Oda-koblingen er ikke satt opp på denne serveren.</p>
      ) : status.connected ? (
        <div className="space-y-3">
          <p className="text-sm text-gray-800" data-testid="oda-connected">
            Koblet til Oda via <strong>{status.connectedByName ?? "ukjent"}</strong>
            {status.connectedAt && <> siden {formatDate(status.connectedAt)}</>}.
          </p>
          {status.needsReconnect && (
            <p className="text-sm text-amber-800" data-testid="oda-needs-reconnect">
              Oda har logget ut gruppen. {status.canManage ? "Koble til på nytt." : "Den som opprettet gruppen må koble til på nytt."}
            </p>
          )}
          {status.canManage && (
            <div className="flex flex-wrap gap-2">
              {status.needsReconnect && (
                <button
                  onClick={() => void connect()}
                  disabled={busy}
                  className="min-h-[44px] px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
                >
                  Koble til på nytt
                </button>
              )}
              <button
                onClick={() => void disconnect()}
                disabled={busy}
                data-testid="oda-disconnect"
                className="min-h-[44px] px-4 rounded-lg border border-gray-300 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                Koble fra
              </button>
            </div>
          )}
        </div>
      ) : status.canManage ? (
        <div className="space-y-3">
          <p className="text-sm text-gray-700">
            Du logger inn med Oda-kontoen gruppen handler med. Bare du, som opprettet gruppen, kan bruke koblingen.
          </p>
          <button
            onClick={() => void connect()}
            disabled={busy}
            data-testid="oda-connect"
            className="min-h-[44px] px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? "Åpner Oda …" : "Koble til Oda"}
          </button>
        </div>
      ) : (
        <p className="text-sm text-gray-500" data-testid="oda-not-connected">
          Ikke koblet til. Den som opprettet gruppen kan koble gruppen til Oda.
        </p>
      )}

      <p className="mt-4 text-xs text-gray-500">
        Se <Link href="/personvern" className="underline">personvern</Link> for hva vi lagrer.
      </p>
    </section>
  );
}
