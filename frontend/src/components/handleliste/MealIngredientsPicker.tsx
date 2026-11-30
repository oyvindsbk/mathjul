"use client";

import { useEffect, useMemo, useState } from "react";
import {
  shoppingListService,
  suggestionToItems,
  type ShoppingSuggestion,
  type UpcomingMeal,
} from "@/lib/services/shopping-list.service";
import { formatAmount } from "./format";

interface Props {
  groupId: number;
  token: string;
  /** Bumped by the panel when the list changed, since ingredients on it are left out. */
  reloadKey: number;
  /** Called after ingredients were added to the list. */
  onAdded: () => void;
  onError: (message: string) => void;
}

/** Meals shown before "Vis alle": about two weeks of dinners. */
const INITIAL_MEALS = 14;

/** yyyy-MM-dd in local time: "today" is the user's, not the server's. */
function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function dayLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("nb-NO", { weekday: "short", day: "numeric", month: "short" });
}

function amounts(suggestion: ShoppingSuggestion): string {
  return suggestion.quantities
    .map((q) => formatAmount(q.quantity, q.unit))
    .filter(Boolean)
    .join(" + ");
}

/**
 * "Fra ukeplanen" (075 R4–R6): the list is one ongoing list, not a week's. The user
 * ticks the planned meals they are shopping for, and sees those meals' ingredients that
 * are not on the list yet, to add one by one or all at once.
 */
export function MealIngredientsPicker({ groupId, token, reloadKey, onAdded, onError }: Props) {
  const [meals, setMeals] = useState<UpcomingMeal[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [ingredients, setIngredients] = useState<ShoppingSuggestion[]>([]);
  const [loadingIngredients, setLoadingIngredients] = useState(false);
  const [busy, setBusy] = useState(false);
  // Hidden for this visit only (R6), keyed by normalised name.
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    shoppingListService
      .getUpcomingMeals(groupId, todayKey(), token)
      .then((result) => {
        if (!cancelled) setMeals(result);
      })
      .catch((e: unknown) => {
        if (!cancelled) onError(e instanceof Error ? e.message : "Kunne ikke hente planlagte måltider");
      });
    return () => {
      cancelled = true;
    };
  }, [groupId, token, onError]);

  const pickedIds = useMemo(() => [...picked].sort((a, b) => a - b), [picked]);
  const pickedKey = pickedIds.join(",");

  useEffect(() => {
    if (pickedIds.length === 0) {
      setIngredients([]);
      return;
    }
    let cancelled = false;
    setLoadingIngredients(true);
    shoppingListService
      .getMealIngredients(groupId, pickedIds, token)
      .then((result) => {
        if (!cancelled) setIngredients(result);
      })
      .catch((e: unknown) => {
        if (!cancelled) onError(e instanceof Error ? e.message : "Kunne ikke hente ingrediensene");
      })
      .finally(() => {
        if (!cancelled) setLoadingIngredients(false);
      });
    return () => {
      cancelled = true;
    };
    // pickedKey stands for pickedIds, so a new array with the same ids does not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, token, pickedKey, reloadKey, onError]);

  const visible = useMemo(
    () => ingredients.filter((s) => !hidden.has(s.normalizedName)).sort((a, b) => a.name.localeCompare(b.name, "nb")),
    [ingredients, hidden]
  );

  function toggle(meal: UpcomingMeal) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(meal.mealPlanId)) next.delete(meal.mealPlanId);
      else next.add(meal.mealPlanId);
      return next;
    });
  }

  async function add(suggestions: ShoppingSuggestion[]) {
    if (suggestions.length === 0) return;
    setBusy(true);
    try {
      await shoppingListService.addItems(groupId, suggestions.flatMap(suggestionToItems), token);
      // What was added is on the list now, so the server leaves it out of the next answer.
      const added = new Set(suggestions.map((s) => s.normalizedName));
      setIngredients((prev) => prev.filter((s) => !added.has(s.normalizedName)));
      onAdded();
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : "Kunne ikke legge til på handlelisten");
    } finally {
      setBusy(false);
    }
  }

  const shownMeals = meals && (showAll ? meals : meals.slice(0, INITIAL_MEALS));

  return (
    <section data-testid="meal-picker" aria-labelledby="meal-picker-heading">
      <h2 id="meal-picker-heading" className="text-sm font-semibold uppercase tracking-wide text-gray-500 mb-1">
        Fra ukeplanen
      </h2>
      <p className="text-sm text-gray-500 mb-2">Kryss av måltidene du handler til, så ser du hva som trengs.</p>

      {!meals ? (
        <p className="text-gray-500 text-sm">Laster …</p>
      ) : meals.length === 0 ? (
        <p className="text-gray-500 text-sm" data-testid="meal-picker-empty">
          Ingen planlagte måltider fra i dag. Planlegg middager i ukeplanen, så kan du velge dem her.
        </p>
      ) : (
        <>
          <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100 mb-2">
            {shownMeals!.map((meal) => (
              <li key={meal.mealPlanId} data-testid="planned-meal">
                <label className={`flex items-center gap-3 px-4 py-2 min-h-[44px] ${meal.hasIngredients ? "cursor-pointer" : "opacity-60"}`}>
                  <input
                    type="checkbox"
                    checked={picked.has(meal.mealPlanId)}
                    disabled={!meal.hasIngredients}
                    onChange={() => toggle(meal)}
                    className="h-5 w-5"
                  />
                  <span className="text-sm text-gray-500 w-24 shrink-0 capitalize">{dayLabel(meal.date)}</span>
                  <span className="text-sm text-gray-900 flex-1 min-w-0 truncate">{meal.title}</span>
                  {!meal.hasIngredients && <span className="text-xs text-gray-500">uten ingrediensliste</span>}
                </label>
              </li>
            ))}
          </ul>
          {meals.length > INITIAL_MEALS && (
            <button
              onClick={() => setShowAll((v) => !v)}
              className="text-sm text-blue-600 hover:underline mb-4"
            >
              {showAll ? "Vis færre" : `Vis alle (${meals.length})`}
            </button>
          )}
        </>
      )}

      {picked.size > 0 && (
        <div className="mt-2" data-testid="meal-ingredients">
          {loadingIngredients && ingredients.length === 0 ? (
            <p className="text-gray-500 text-sm">Laster …</p>
          ) : visible.length === 0 ? (
            <p className="text-gray-500 text-sm" data-testid="meal-ingredients-empty">
              Alt fra de valgte måltidene er på listen.
            </p>
          ) : (
            <>
              <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100 mb-3">
                {visible.map((s) => {
                  const amount = amounts(s);
                  return (
                    <li key={s.normalizedName} data-testid="suggestion" className="flex items-center gap-2 px-4 py-2">
                      <div className="flex-1 min-w-0">
                        <span className="font-medium text-gray-900">{s.name}</span>
                        {amount && <span className="text-sm text-gray-500"> · {amount}</span>}
                        <p className="text-xs text-gray-500 truncate">{s.recipes.join(", ")}</p>
                      </div>
                      <button
                        onClick={() => setHidden((prev) => new Set(prev).add(s.normalizedName))}
                        disabled={busy}
                        aria-label={`Skjul ${s.name}`}
                        className="min-h-[44px] px-2 text-sm text-gray-500 hover:text-gray-700 disabled:opacity-50"
                      >
                        Skjul
                      </button>
                      <button
                        onClick={() => void add([s])}
                        disabled={busy}
                        aria-label={`Legg til ${s.name}`}
                        className="min-h-[44px] px-3 text-sm rounded-lg border border-blue-600 text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                      >
                        Legg til
                      </button>
                    </li>
                  );
                })}
              </ul>
              <button
                onClick={() => void add(visible)}
                disabled={busy}
                data-testid="suggestions-add-all"
                className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                Legg til alle ({visible.length})
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
