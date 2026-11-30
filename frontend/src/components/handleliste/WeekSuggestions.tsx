"use client";

import { useEffect, useMemo, useState } from "react";
import {
  shoppingListService,
  suggestionToItems,
  type ShoppingSuggestion,
  type ShoppingSuggestions,
} from "@/lib/services/shopping-list.service";
import { formatDate, mondayOf } from "@/components/ukesplanlegger/entryDisplay";
import { formatAmount } from "./format";

interface Props {
  groupId: number;
  token: string;
  /** Bumped by the panel when the list changed, since suggestions leave out what is on it. */
  reloadKey: number;
  /** Called after suggestions were added to the list. */
  onAdded: () => void;
  onError: (message: string) => void;
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

/** ISO week number, as Norwegian calendars count it. */
function isoWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

function weekLabel(monday: Date): string {
  const sunday = addDays(monday, 6);
  const fmt = (d: Date) => d.toLocaleDateString("nb-NO", { day: "numeric", month: "short" });
  return `Uke ${isoWeek(monday)} · ${fmt(monday)} – ${fmt(sunday)}`;
}

function amounts(suggestion: ShoppingSuggestion): string {
  return suggestion.quantities
    .map((q) => formatAmount(q.quantity, q.unit))
    .filter(Boolean)
    .join(" + ");
}

/**
 * "Forslag fra ukeplanen" (075 R4–R6): the ingredients of one week's planned meals
 * that are not on the list yet, to add one by one or all at once.
 */
export function WeekSuggestions({ groupId, token, reloadKey, onAdded, onError }: Props) {
  const [monday, setMonday] = useState(() => mondayOf(new Date()));
  const [data, setData] = useState<ShoppingSuggestions | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  // Hidden for this visit only (R6); keyed by normalised name, so a hidden item stays hidden in every week.
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  // Weeks where something was added this visit: an empty list there means "all handled", not "nothing planned".
  const [handledWeeks, setHandledWeeks] = useState<Set<string>>(new Set());

  const weekStart = formatDate(monday);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    shoppingListService
      .getSuggestions(groupId, weekStart, token)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((e: unknown) => {
        if (!cancelled) onError(e instanceof Error ? e.message : "Kunne ikke hente forslag fra ukeplanen");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [groupId, token, weekStart, reloadKey, onError]);

  const visible = useMemo(
    () =>
      (data?.suggestions ?? [])
        .filter((s) => !hidden.has(s.normalizedName))
        .sort((a, b) => a.name.localeCompare(b.name, "nb")),
    [data, hidden]
  );

  async function add(suggestions: ShoppingSuggestion[]) {
    if (suggestions.length === 0) return;
    setBusy(true);
    try {
      await shoppingListService.addItems(groupId, suggestions.flatMap(suggestionToItems), token);
      // What was added is on the list now, so the server leaves it out of the next answer.
      const added = new Set(suggestions.map((s) => s.normalizedName));
      setData((prev) => prev && { ...prev, suggestions: prev.suggestions.filter((s) => !added.has(s.normalizedName)) });
      setHandledWeeks((prev) => new Set(prev).add(weekStart));
      onAdded();
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : "Kunne ikke legge til på handlelisten");
    } finally {
      setBusy(false);
    }
  }

  function hide(suggestion: ShoppingSuggestion) {
    setHidden((prev) => new Set(prev).add(suggestion.normalizedName));
  }

  const navButton =
    "min-h-[44px] min-w-[44px] rounded-lg text-gray-600 hover:bg-gray-100 disabled:opacity-40 flex items-center justify-center";

  return (
    <section data-testid="week-suggestions" aria-labelledby="week-suggestions-heading">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h2 id="week-suggestions-heading" className="text-sm font-semibold uppercase tracking-wide text-gray-500">
          Forslag fra ukeplanen
        </h2>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setMonday((m) => addDays(m, -7))}
            aria-label="Forrige uke"
            data-testid="suggestions-prev-week"
            className={navButton}
          >
            ‹
          </button>
          <span className="text-sm text-gray-700 min-w-[11rem] text-center" data-testid="suggestions-week">
            {weekLabel(monday)}
          </span>
          <button
            onClick={() => setMonday((m) => addDays(m, 7))}
            aria-label="Neste uke"
            data-testid="suggestions-next-week"
            className={navButton}
          >
            ›
          </button>
        </div>
      </div>

      {loading && !data ? (
        <p className="text-gray-500 text-sm">Laster …</p>
      ) : visible.length === 0 ? (
        <p className="text-gray-500 text-sm" data-testid="suggestions-empty">
          {(data && data.suggestions.length > 0) || handledWeeks.has(weekStart)
            ? "Ingen flere forslag denne uka."
            : "Ingen ingredienser å foreslå. Planlegg middager med oppskrifter, så dukker de opp her."}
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
                    onClick={() => hide(s)}
                    disabled={busy}
                    aria-label={`Skjul ${s.name}`}
                    className="min-h-[44px] px-2 text-sm text-gray-500 hover:text-gray-700 disabled:opacity-50"
                  >
                    Skjul
                  </button>
                  <button
                    onClick={() => add([s])}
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
            onClick={() => add(visible)}
            disabled={busy}
            data-testid="suggestions-add-all"
            className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
          >
            Legg til alle ({visible.length})
          </button>
        </>
      )}

      {data && data.withoutIngredients.length > 0 && (
        <p className="text-xs text-gray-500 mt-3" data-testid="suggestions-without-ingredients">
          Uten ingrediensliste: {data.withoutIngredients.map((m) => m.title).join(", ")}
        </p>
      )}
    </section>
  );
}
