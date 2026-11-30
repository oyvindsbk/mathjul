"use client";

import { useCallback, useState } from "react";
import { ShoppingList } from "./ShoppingList";
import { WeekSuggestions } from "./WeekSuggestions";

interface Props {
  groupId: number;
  token: string;
}

/**
 * The planner's Handleliste view (075 R1): the group's shopping list, with the
 * week's ingredients suggested below it. Each side tells the other when it changed,
 * so an added suggestion shows up on the list and leaves the suggestions.
 */
export function HandlelistePanel({ groupId, token }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [listKey, setListKey] = useState(0);
  const [suggestionsKey, setSuggestionsKey] = useState(0);

  const handleError = useCallback((message: string) => setError(message), []);
  const listChanged = useCallback(() => setSuggestionsKey((k) => k + 1), []);
  const suggestionsAdded = useCallback(() => setListKey((k) => k + 1), []);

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

      <ShoppingList
        key={`list-${groupId}`}
        groupId={groupId}
        token={token}
        reloadKey={listKey}
        onChanged={listChanged}
        onError={handleError}
      />
      <WeekSuggestions
        key={`suggestions-${groupId}`}
        groupId={groupId}
        token={token}
        reloadKey={suggestionsKey}
        onAdded={suggestionsAdded}
        onError={handleError}
      />
    </div>
  );
}
