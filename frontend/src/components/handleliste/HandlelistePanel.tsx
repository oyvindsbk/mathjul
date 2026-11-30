"use client";

import { useCallback, useEffect, useState } from "react";
import { odaService, type OdaStatus } from "@/lib/services/oda.service";
import { OdaCartReview } from "./OdaCartReview";
import { ShoppingList } from "./ShoppingList";
import { UsualItems } from "./UsualItems";
import { MealIngredientsPicker } from "./MealIngredientsPicker";

interface Props {
  groupId: number;
  token: string;
}

/**
 * The planner's Handleliste view (075 R1): the group's shopping list, with the planned
 * meals below it to pick and add ingredients from. With Oda connected, the group creator also gets the
 * cart button and "Pleier å kjøpe" (076). Each part tells the others when it changed,
 * so an added item shows up on the list and leaves the suggestions.
 */
export function HandlelistePanel({ groupId, token }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [listKey, setListKey] = useState(0);
  const [suggestionsKey, setSuggestionsKey] = useState(0);
  const [oda, setOda] = useState<OdaStatus | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);

  const handleError = useCallback((message: string) => setError(message), []);
  const listChanged = useCallback(() => setSuggestionsKey((k) => k + 1), []);
  const addedElsewhere = useCallback(() => {
    setListKey((k) => k + 1);
    setSuggestionsKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    // Best effort: without Oda the list works as before.
    odaService
      .getStatus(groupId, token)
      .then((status) => {
        if (!cancelled) setOda(status);
      })
      .catch(() => {
        if (!cancelled) setOda(null);
      });
    return () => {
      cancelled = true;
    };
  }, [groupId, token]);

  const odaReady = oda?.enabled === true && oda.connected && !oda.needsReconnect && oda.canManage;

  return (
    <div className="w-full max-w-3xl mx-auto" data-testid="handleliste-panel">
      {error && (
        <div
          role="alert"
          className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm flex items-center justify-between"
        >
          <span>{error}</span>
          <button onClick={() => setError(null)} aria-label="Lukk" className="ml-2 text-red-500 hover:text-red-700">×</button>
        </div>
      )}

      {oda?.connected && oda.needsReconnect && oda.canManage && (
        <p className="mb-4 p-3 rounded-lg text-sm bg-amber-50 text-amber-900" data-testid="oda-reconnect-hint">
          Oda har logget ut gruppen. Koble til på nytt fra gruppesiden for å bruke handlekurven.
        </p>
      )}

      <ShoppingList
        key={`list-${groupId}`}
        groupId={groupId}
        token={token}
        reloadKey={listKey}
        onChanged={listChanged}
        onError={handleError}
        openActions={
          odaReady && (
            <button
              onClick={() => setReviewOpen(true)}
              data-testid="oda-open-review"
              className="min-h-[40px] px-3 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700"
            >
              Legg i Oda-handlekurven
            </button>
          )
        }
      />
      <MealIngredientsPicker
        key={`suggestions-${groupId}`}
        groupId={groupId}
        token={token}
        reloadKey={suggestionsKey}
        onAdded={() => setListKey((k) => k + 1)}
        onError={handleError}
      />
      {odaReady && (
        <UsualItems
          key={`usual-${groupId}`}
          groupId={groupId}
          token={token}
          // Not on every tick of the list: each reload asks Oda, whose rate limits are unknown (R12).
          reloadKey={listKey}
          onAdded={addedElsewhere}
          onError={handleError}
        />
      )}

      {reviewOpen && (
        <OdaCartReview
          groupId={groupId}
          token={token}
          onClose={() => setReviewOpen(false)}
          onSent={() => setListKey((k) => k + 1)}
        />
      )}
    </div>
  );
}
