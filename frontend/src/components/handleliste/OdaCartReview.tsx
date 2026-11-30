"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  OdaError,
  odaService,
  type OdaFillResult,
  type OdaPreviewLine,
  type OdaProduct,
} from "@/lib/services/oda.service";
import { formatAmount } from "./format";

interface Props {
  groupId: number;
  token: string;
  onClose: () => void;
  /** Called after items were sent, so the list can move them to "I Oda-handlekurven". */
  onSent: () => void;
}

/** A preview line with the user's edits: which product, how many, and whether to send it. */
interface Draft {
  line: OdaPreviewLine;
  product: OdaProduct | null;
  quantity: number;
  include: boolean;
}

const MAX_PACKS = 99;

function productLabel(p: OdaProduct): string {
  return p.price ? `${p.name} · ${p.price}` : p.name;
}

/**
 * Review before filling the Oda cart (spec 076 R6–R11). Items the app is unsure about
 * come first and need a choice; automatic matches can be changed; remembered ones are
 * folded away. Nothing reaches Oda before "Legg i handlekurven".
 */
export function OdaCartReview({ groupId, token, onClose, onSent }: Props) {
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [error, setError] = useState<{ message: string; reconnect: boolean } | null>(null);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<OdaFillResult | null>(null);
  const [showRemembered, setShowRemembered] = useState(false);

  useEffect(() => {
    let cancelled = false;
    odaService
      .preview(groupId, token)
      .then((lines) => {
        if (cancelled) return;
        setDrafts(
          lines.map((line) => ({
            line,
            product: line.product,
            quantity: Math.max(1, line.quantity),
            include: line.kind !== "ikke-funnet",
          }))
        );
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(toError(e, "Kunne ikke finne varene hos Oda"));
      });
    return () => {
      cancelled = true;
    };
  }, [groupId, token]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !sending) onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, sending]);

  function update(itemId: number, change: Partial<Draft>) {
    setDrafts((prev) => prev && prev.map((d) => (d.line.itemId === itemId ? { ...d, ...change } : d)));
  }

  const toSend = useMemo(() => (drafts ?? []).filter((d) => d.include && d.product), [drafts]);
  const missingChoice = (drafts ?? []).filter((d) => d.include && !d.product).length;

  async function send() {
    if (toSend.length === 0 || missingChoice > 0) return;
    setSending(true);
    setError(null);
    try {
      const filled = await odaService.fill(
        groupId,
        toSend.map((d) => ({
          itemId: d.line.itemId,
          productId: d.product!.id,
          productName: d.product!.name,
          quantity: d.quantity,
        })),
        token
      );
      setResult(filled);
      onSent();
    } catch (e: unknown) {
      setError(toError(e, "Kunne ikke legge varene i handlekurven"));
    } finally {
      setSending(false);
    }
  }

  const uncertain = (drafts ?? []).filter((d) => d.line.kind === "usikker");
  const automatic = (drafts ?? []).filter((d) => d.line.kind === "automatisk");
  const remembered = (drafts ?? []).filter((d) => d.line.kind === "husket");
  const notFound = (drafts ?? []).filter((d) => d.line.kind === "ikke-funnet");

  function renderLine(d: Draft) {
    const options = uniqueProducts([d.line.product, ...d.line.alternatives]);
    const amount = formatAmount(d.line.itemQuantity, d.line.itemUnit);
    return (
      <li key={d.line.itemId} data-testid="oda-line" className="px-4 py-3 space-y-2">
        <div className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={d.include}
            onChange={(e) => update(d.line.itemId, { include: e.target.checked })}
            aria-label={`Ta med ${d.line.itemName}`}
            className="h-5 w-5 mt-0.5"
          />
          <div className="flex-1 min-w-0">
            <p className="font-medium text-gray-900">
              {d.line.itemName}
              {amount && <span className="text-sm font-normal text-gray-500"> · {amount}</span>}
            </p>
            {d.line.kind === "husket" && d.product && (
              <p className="text-sm text-gray-600">{d.product.name}</p>
            )}
          </div>
        </div>
        {d.include && d.line.kind !== "husket" && (
          <div className="flex flex-wrap items-center gap-2 pl-8">
            <select
              aria-label={`Produkt for ${d.line.itemName}`}
              value={d.product?.id ?? ""}
              onChange={(e) =>
                update(d.line.itemId, { product: options.find((p) => p.id === Number(e.target.value)) ?? null })
              }
              className="flex-1 min-w-[12rem] border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
            >
              {!d.product && <option value="">Velg produkt …</option>}
              {options.map((p) => (
                <option key={p.id} value={p.id}>{productLabel(p)}</option>
              ))}
            </select>
            <QuantityInput
              label={`Antall ${d.line.itemName}`}
              value={d.quantity}
              onChange={(quantity) => update(d.line.itemId, { quantity })}
            />
          </div>
        )}
        {d.include && d.line.kind === "husket" && (
          <div className="pl-8">
            <QuantityInput
              label={`Antall ${d.line.itemName}`}
              value={d.quantity}
              onChange={(quantity) => update(d.line.itemId, { quantity })}
            />
          </div>
        )}
      </li>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !sending && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="oda-review-heading"
        data-testid="oda-review"
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col"
      >
        <div className="flex items-start justify-between px-5 pt-5 pb-3">
          <h2 id="oda-review-heading" className="text-base font-semibold text-gray-900">
            {result ? "Lagt i handlekurven" : "Legg i Oda-handlekurven"}
          </h2>
          <button onClick={onClose} disabled={sending} aria-label="Lukk" className="p-1.5 rounded-md text-gray-400 hover:bg-gray-100">
            ×
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 pb-4 space-y-4">
          {error && (
            <p role="alert" className="text-sm text-red-600" data-testid="oda-review-error">
              {error.message}{" "}
              {error.reconnect && (
                <Link href={`/grupper/${groupId}`} className="underline">Koble til Oda på nytt</Link>
              )}
            </p>
          )}

          {result ? (
            <div className="space-y-3" data-testid="oda-result-summary">
              <p className="text-sm text-gray-800">
                {result.itemsSent} {result.itemsSent === 1 ? "vare" : "varer"} lagt i handlekurven.
                {result.cartTotal && <> Handlekurven er nå på {result.cartTotal}.</>}
              </p>
              {result.validationMessages.length > 0 && (
                <ul className="text-sm text-amber-800 list-disc pl-5" data-testid="oda-validation">
                  {result.validationMessages.map((m) => <li key={m}>{m}</li>)}
                </ul>
              )}
              {result.cartUrl && (
                <a
                  href={result.cartUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="oda-cart-link"
                  className="inline-flex items-center min-h-[44px] px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
                >
                  Åpne handlekurven hos Oda
                </a>
              )}
              <p className="text-xs text-gray-500">Du betaler og velger levering hos Oda.</p>
            </div>
          ) : !drafts ? (
            !error && <p className="text-sm text-gray-500">Finner varene hos Oda …</p>
          ) : drafts.length === 0 ? (
            <p className="text-sm text-gray-500">Ingen varer på listen å legge i handlekurven.</p>
          ) : (
            <>
              {uncertain.length > 0 && (
                <section data-testid="oda-uncertain">
                  <h3 className="text-sm font-semibold text-gray-900 mb-1">Velg produkt</h3>
                  <p className="text-xs text-gray-500 mb-2">Vi fant ikke et sikkert treff for disse.</p>
                  <ul className="border border-amber-200 rounded-xl divide-y divide-gray-100">{uncertain.map(renderLine)}</ul>
                </section>
              )}
              {automatic.length > 0 && (
                <section data-testid="oda-automatic">
                  <h3 className="text-sm font-semibold text-gray-900 mb-2">Valgt automatisk</h3>
                  <ul className="border border-gray-200 rounded-xl divide-y divide-gray-100">{automatic.map(renderLine)}</ul>
                </section>
              )}
              {remembered.length > 0 && (
                <section data-testid="oda-remembered">
                  <button
                    onClick={() => setShowRemembered((v) => !v)}
                    aria-expanded={showRemembered}
                    className="text-sm font-semibold text-gray-900 mb-2"
                  >
                    {showRemembered ? "▾" : "▸"} Som sist ({remembered.length})
                  </button>
                  {showRemembered && (
                    <ul className="border border-gray-200 rounded-xl divide-y divide-gray-100">{remembered.map(renderLine)}</ul>
                  )}
                </section>
              )}
              {notFound.length > 0 && (
                <p className="text-sm text-gray-500" data-testid="oda-not-found">
                  Ikke funnet hos Oda: {notFound.map((d) => d.line.itemName).join(", ")}
                </p>
              )}
            </>
          )}
        </div>

        {!result && drafts && drafts.length > 0 && (
          <div className="px-5 py-4 border-t border-gray-100 space-y-2">
            {missingChoice > 0 && (
              <p className="text-xs text-amber-800">
                Velg produkt for {missingChoice} {missingChoice === 1 ? "vare" : "varer"}, eller ta dem ut.
              </p>
            )}
            <button
              onClick={() => void send()}
              disabled={sending || toSend.length === 0 || missingChoice > 0}
              data-testid="oda-send"
              className="w-full min-h-[44px] rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
            >
              {sending ? "Legger i handlekurven …" : `Legg ${toSend.length} ${toSend.length === 1 ? "vare" : "varer"} i handlekurven`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function QuantityInput({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <input
      type="number"
      min={1}
      max={MAX_PACKS}
      aria-label={label}
      value={value}
      onChange={(e) => {
        const n = Math.round(Number(e.target.value));
        if (Number.isFinite(n)) onChange(Math.min(MAX_PACKS, Math.max(1, n)));
      }}
      className="w-20 border border-gray-300 rounded-lg px-3 py-2 text-sm"
    />
  );
}

function uniqueProducts(products: (OdaProduct | null)[]): OdaProduct[] {
  const seen = new Set<number>();
  return products.filter((p): p is OdaProduct => {
    if (!p || seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  });
}

function toError(e: unknown, fallback: string): { message: string; reconnect: boolean } {
  if (e instanceof OdaError) return { message: e.message, reconnect: e.needsReconnect };
  return { message: e instanceof Error ? e.message : fallback, reconnect: false };
}
