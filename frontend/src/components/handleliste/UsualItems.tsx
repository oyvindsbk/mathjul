"use client";

import { useEffect, useState } from "react";
import { OdaError, odaService, type OdaProduct } from "@/lib/services/oda.service";
import { shoppingListService } from "@/lib/services/shopping-list.service";

interface Props {
  groupId: number;
  token: string;
  /** Bumped when the list changed, since items already on it are left out. */
  reloadKey: number;
  onAdded: () => void;
  onError: (message: string) => void;
}

/**
 * "Pleier å kjøpe" (spec 076 R13): the group's usual Oda items not on the list yet.
 * Fetched from Oda each time; nothing is stored. Adding one puts its product name on
 * the list, which the cart review then matches back to the same product.
 */
export function UsualItems({ groupId, token, reloadKey, onAdded, onError }: Props) {
  const [products, setProducts] = useState<OdaProduct[] | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    odaService
      .usual(groupId, token)
      .then((result) => {
        if (!cancelled) {
          setProducts(result);
          setUnavailable(null);
        }
      })
      .catch((e: unknown) => {
        // A quiet note, not an error banner: the list works without this section.
        if (!cancelled) setUnavailable(e instanceof OdaError ? e.message : "Kunne ikke hente fra Oda.");
      });
    return () => {
      cancelled = true;
    };
  }, [groupId, token, reloadKey]);

  async function add(product: OdaProduct) {
    setBusy(true);
    try {
      await shoppingListService.addItems(groupId, [{ name: product.name, quantity: 1, unit: null }], token);
      setProducts((prev) => prev && prev.filter((p) => p.id !== product.id));
      onAdded();
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : "Kunne ikke legge til varen");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-8" data-testid="usual-items" aria-labelledby="usual-items-heading">
      <h2 id="usual-items-heading" className="text-sm font-semibold uppercase tracking-wide text-gray-500 mb-2">
        Pleier å kjøpe
      </h2>
      {unavailable ? (
        <p className="text-sm text-gray-500">{unavailable}</p>
      ) : !products ? (
        <p className="text-sm text-gray-500">Henter fra Oda …</p>
      ) : products.length === 0 ? (
        <p className="text-sm text-gray-500" data-testid="usual-items-empty">Alt dere pleier å kjøpe er på listen.</p>
      ) : (
        <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
          {products.map((p) => (
            <li key={p.id} data-testid="usual-item" className="flex items-center gap-2 px-4 py-2">
              <div className="flex-1 min-w-0">
                <span className="font-medium text-gray-900">{p.name}</span>
                {p.price && <span className="text-sm text-gray-500"> · {p.price}</span>}
              </div>
              <button
                onClick={() => void add(p)}
                disabled={busy}
                aria-label={`Legg ${p.name} på listen`}
                className="min-h-[44px] px-3 text-sm rounded-lg border border-blue-600 text-blue-700 hover:bg-blue-50 disabled:opacity-50"
              >
                Legg på listen
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
