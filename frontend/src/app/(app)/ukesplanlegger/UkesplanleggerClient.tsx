"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/lib/context/AuthContext";
import { groupsService, type GroupOption } from "@/lib/services/groups.service";
import { mealPlanService, type MealPlan } from "@/lib/services/mealplan.service";
import { CustomCardModal } from "@/components/ukesplanlegger/CustomCardModal";
import { DayDetailModal, plansForDate } from "@/components/ukesplanlegger/DayDetailModal";
import { WeekCalendar } from "@/components/ukesplanlegger/WeekCalendar";
import { MealTypeFilter, type MealType } from "@/components/ukesplanlegger/MealTypeFilter";
import { RecipePickerPanel, RecipePickerSidebar } from "@/components/ukesplanlegger/RecipePickerPanel";
import { MatkassePanelSidebar } from "@/components/matkasse/MatkassePanelSidebar";
import type { MatkasseRecipe } from "@/lib/services/matkasse.service";
import type { Recipe } from "@/lib/mock-data";
import { formatDate, mondayOf, parseDateKey } from "@/components/ukesplanlegger/entryDisplay";
import { WeekMissingPanel } from "@/components/ukesplanlegger/WeekMissingPanel";
import { stockService, type EntryCoverage } from "@/lib/services/stock.service";
import { HandlelistePanel } from "@/components/handleliste/HandlelistePanel";
import { useReconnectKey, useShowingStored } from "@/lib/offline/fallback";
import { storedMealPlanInfo } from "@/lib/offline/planner";
import { isoWeek } from "@/lib/offline/snapshots";

/** "uke 47–50, oppdatert 30. nov. 14:02" for the offline banner (074 R8). */
function describeStoredWeeks(info: { from: string; to: string; savedAt: string }): string {
  const updated = new Date(info.savedAt).toLocaleString("nb-NO", { dateStyle: "medium", timeStyle: "short" });
  return `uke ${isoWeek(info.from)}–${isoWeek(info.to)}, oppdatert ${updated}`;
}

/** Shown instead of the recipe and matkasse pickers while offline (074 R7). */
function ReadOnlyNote() {
  return (
    <p className="text-sm text-gray-500" data-testid="planner-readonly-note">
      Endringer krever nett.
    </p>
  );
}

function computeHighlightedDays(monday: Date | null): Set<string> {
  if (!monday) return new Set();
  const result = new Set<string>();
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    result.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  }
  return result;
}

export function UkesplanleggerClient() {
  const { token, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [groups, setGroups] = useState<GroupOption[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(null);
  // "beholdning" is the view's name before 075; old links and bookmarks still open the list.
  const viewParam = searchParams.get("view");
  const view: "plan" | "handleliste" = viewParam === "handleliste" || viewParam === "beholdning" ? "handleliste" : "plan";
  const [mealPlanEnabled, setMealPlanEnabled] = useState(true);
  const [plans, setPlans] = useState<MealPlan[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const today = new Date();
  // Owned here rather than in WeekCalendar so navigating months re-runs fetchPlans.
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  const handleMonthChange = useCallback((year: number, month: number) => {
    setViewYear(year);
    setViewMonth(month);
  }, []);

  const [activeDayDate, setActiveDayDate] = useState<Date | null>(today);
  // Desktop sidebar starts open; the mobile modal must not appear until a day is tapped.
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobilePickerOpen, setMobilePickerOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<"oppskrifter" | "matkasse">("oppskrifter");
  const [aiLoading, setAiLoading] = useState(false);
  const [matkasseWeekMonday, setMatkasseWeekMonday] = useState<Date | null>(null);
  const [customCardDate, setCustomCardDate] = useState<Date | null>(null);
  // The day a tap opened. Distinct from activeDayDate, which is the target the
  // picker and sidebar write to and outlives the modal.
  const [dayModalDate, setDayModalDate] = useState<Date | null>(null);
  const [missingPanelOpen, setMissingPanelOpen] = useState(false);
  const [dayCoverage, setDayCoverage] = useState<EntryCoverage[] | undefined>(undefined);

  // Offline the planner shows stored data and is read-only (074 R7–R8).
  const readOnly = useShowingStored();
  const reconnectKey = useReconnectKey();
  const [storedWeeks, setStoredWeeks] = useState<string | null>(null);

  // URL param: mealType
  const mealTypeParam = (searchParams.get("mealType") as MealType) ?? "Middag";
  const [activeMealType, setActiveMealType] = useState<MealType>(mealTypeParam);

  // Sync groupId URL param → state on mount
  useEffect(() => {
    const groupIdParam = searchParams.get("groupId");
    if (groupIdParam) {
      setSelectedGroupId(Number(groupIdParam));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load groups
  useEffect(() => {
    if (authLoading || !token) return;
    groupsService
      .getMyGroups(token)
      .then((gs) => {
        setGroups(gs);
        // Only auto-select if no groupId in URL
        const groupIdParam = searchParams.get("groupId");
        if (!groupIdParam && gs.length > 0) {
          setSelectedGroupId(gs[0].id);
        }
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Kunne ikke laste grupper"))
      .finally(() => setLoadingGroups(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, token, reconnectKey]);

  // Fetch mealPlanEnabled when group changes
  useEffect(() => {
    if (!token || !selectedGroupId) return;
    groupsService.getGroup(selectedGroupId, token)
      .then((g) => setMealPlanEnabled(g.mealPlanEnabled))
      .catch(() => setMealPlanEnabled(true));
  }, [token, selectedGroupId, reconnectKey]);

  useEffect(() => {
    if (!readOnly || !selectedGroupId) {
      setStoredWeeks(null);
      return;
    }
    let cancelled = false;
    storedMealPlanInfo(selectedGroupId)
      .then((info) => {
        if (!cancelled) setStoredWeeks(info ? describeStoredWeeks(info) : null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [readOnly, selectedGroupId]);

  // Sync selectedGroupId to URL
  const handleGroupChange = useCallback((id: number) => {
    setSelectedGroupId(id);
    const params = new URLSearchParams(searchParams.toString());
    params.set("groupId", String(id));
    router.replace(`?${params.toString()}`, { scroll: false });
  }, [router, searchParams]);

  const handleViewChange = useCallback((next: "plan" | "handleliste") => {
    const params = new URLSearchParams(searchParams.toString());
    // `tab` belonged to the Beholdning view's tabs, which are gone.
    params.delete("tab");
    if (next === "plan") {
      params.delete("view");
    } else {
      params.set("view", next);
    }
    router.replace(`?${params.toString()}`, { scroll: false });
  }, [router, searchParams]);

  // Sync mealType to URL
  const handleMealTypeChange = useCallback((type: MealType) => {
    setActiveMealType(type);
    const params = new URLSearchParams(searchParams.toString());
    params.set("mealType", type);
    router.replace(`?${params.toString()}`, { scroll: false });
  }, [router, searchParams]);

  const fetchPlans = useCallback(async () => {
    if (!token || !selectedGroupId) return;
    setLoadingPlans(true);
    try {
      const from = formatDate(new Date(viewYear, viewMonth - 1, 1));
      const to = formatDate(new Date(viewYear, viewMonth + 2, 0));
      const data = await mealPlanService.getMealPlans(selectedGroupId, from, to, token);
      setPlans(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke laste ukesplan");
    } finally {
      setLoadingPlans(false);
    }
  }, [token, selectedGroupId, viewYear, viewMonth]);

  useEffect(() => {
    // The stock view does not show the calendar, so there is nothing to load for it.
    if (view === "plan") fetchPlans();
    // reconnectKey: back online after showing stored plans, load live ones (074 R11).
  }, [fetchPlans, view, reconnectKey]);

  // Ingredient status for the open day. Best effort: the modal works without it.
  const dayModalWeekKey = dayModalDate ? formatDate(mondayOf(dayModalDate)) : null;
  // Only entries in the modal's week affect coverage, so unrelated plan reloads must not refetch it.
  const dayModalWeekSignature = dayModalDate
    ? plans
        .filter((p) => {
          const monday = mondayOf(dayModalDate);
          const sunday = new Date(monday);
          sunday.setDate(monday.getDate() + 6);
          return p.date >= formatDate(monday) && p.date <= formatDate(sunday);
        })
        .map((p) => `${p.id}:${p.date}:${p.recipeId ?? ""}`)
        .join("|")
    : "";
  useEffect(() => {
    if (!token || !selectedGroupId || !dayModalWeekKey) {
      setDayCoverage(undefined);
      return;
    }
    let cancelled = false;
    stockService
      .getWeekCoverage(selectedGroupId, dayModalWeekKey, token)
      .then((data) => {
        if (!cancelled) setDayCoverage(data.entries);
      })
      .catch(() => {
        if (!cancelled) setDayCoverage(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [token, selectedGroupId, dayModalWeekKey, dayModalWeekSignature]);

  async function handleRecipePicked(recipe: Recipe) {
    if (!activeDayDate || !token || !selectedGroupId || readOnly) return;
    const dateStr = formatDate(activeDayDate);

    try {
      const created = await mealPlanService.createMealPlan(selectedGroupId, dateStr, recipe.id, token);
      const hasCat = (created.recipe?.mealTypeCategories?.length ?? 0) > 0;
      const fallbackType = !hasCat && activeMealType !== "Alle" ? activeMealType : null;
      const withCategory: typeof created = hasCat || !fallbackType || !created.recipe
        ? created
        : {
            ...created,
            recipe: {
              ...created.recipe,
              mealTypeCategory: fallbackType,
              mealTypeCategories: [fallbackType],
            },
          };
      setPlans((prev) => [...prev, withCategory]);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke lagre middag");
    }
  }

  async function handleDeleteEntry(entryId: number) {
    if (!token || !selectedGroupId || readOnly) return;
    try {
      await mealPlanService.deleteMealPlan(selectedGroupId, entryId, token);
      setPlans((prev) => prev.filter((p) => p.id !== entryId));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke fjerne middag");
    }
  }

  async function handleDrop(date: Date, recipeId: number) {
    if (!token || !selectedGroupId || readOnly) return;
    const dateStr = formatDate(date);
    try {
      const created = await mealPlanService.createMealPlan(selectedGroupId, dateStr, recipeId, token);
      const hasCat = (created.recipe?.mealTypeCategories?.length ?? 0) > 0;
      const fallbackType = !hasCat && activeMealType !== "Alle" ? activeMealType : null;
      const withCategory: typeof created = hasCat || !fallbackType || !created.recipe
        ? created
        : {
            ...created,
            recipe: {
              ...created.recipe,
              mealTypeCategory: fallbackType,
              mealTypeCategories: [fallbackType],
            },
          };
      setPlans((prev) => [...prev, withCategory]);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke legge til middag");
    }
  }

  async function handleAiPlan(weekStart: Date) {
    if (!token || !selectedGroupId || readOnly) return;
    setAiLoading(true);
    setError(null);
    try {
      const newPlans = await mealPlanService.generateAiPlan(selectedGroupId, formatDate(weekStart), token);
      setPlans((prev) => {
        const generatedDates = new Set(newPlans.map((p) => p.date));
        const filtered = prev.filter((p) => !generatedDates.has(p.date));
        return [...filtered, ...newPlans];
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke generere ukesplan");
    } finally {
      setAiLoading(false);
    }
  }

  async function handleMatkasseAdd(matkasseRecipe: MatkasseRecipe, date: Date) {
    if (!token || !selectedGroupId || readOnly) return;
    const dateStr = formatDate(date);
    try {
      const created = await mealPlanService.createMealPlanMatkasse(selectedGroupId, dateStr, matkasseRecipe.id, token);
      setPlans((prev) => [...prev, created]);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke legge til matkasseoppskrift");
    }
  }

  async function handleDropMatkasse(date: Date, matkasseRecipeId: number) {
    if (!token || !selectedGroupId || readOnly) return;
    const dateStr = formatDate(date);
    try {
      const created = await mealPlanService.createMealPlanMatkasse(selectedGroupId, dateStr, matkasseRecipeId, token);
      setPlans((prev) => [...prev, created]);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke legge til matkasseoppskrift");
    }
  }

  async function handleMoveEntry(planId: number, date: Date) {
    if (!token || !selectedGroupId || readOnly) return;
    const existing = plans.find((p) => p.id === planId);
    if (!existing || formatDate(date) === existing.date) return;
    const dateStr = formatDate(date);
    try {
      const moved = await mealPlanService.updateMealPlan(selectedGroupId, planId, { date: dateStr }, token);
      setPlans((prev) => [...prev.filter((p) => p.id !== planId), moved]);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke flytte middag");
    }
  }

  async function handleMatkasseAddToWeek(matkasseRecipes: MatkasseRecipe[], weekMonday: Date) {
    if (!token || !selectedGroupId || readOnly) return;
    const count = matkasseRecipes.length;
    const days = count <= 3 ? 3 : 5;
    for (let i = 0; i < Math.min(count, days); i++) {
      const date = new Date(weekMonday);
      date.setDate(weekMonday.getDate() + i);
      await handleMatkasseAdd(matkasseRecipes[i], date);
    }
  }

  async function handleCustomCardConfirm(title: string, note: string | null) {
    if (!customCardDate || !token || !selectedGroupId || readOnly) return;
    const dateStr = formatDate(customCardDate);
    setCustomCardDate(null);
    try {
      const created = await mealPlanService.createCustomMealPlan(selectedGroupId, dateStr, title, note, token);
      setPlans((prev) => [...prev, created]);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke lagre kort");
    }
  }

  async function handleUpdateNote(entryId: number, title: string, note: string | null) {
    if (!token || !selectedGroupId || readOnly) return;
    try {
      const updated = await mealPlanService.updateMealPlan(
        selectedGroupId,
        entryId,
        { customTitle: title, customNote: note },
        token,
      );
      setPlans((prev) => prev.map((p) => (p.id === entryId ? updated : p)));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Kunne ikke lagre notat");
    }
  }

  // A tap on a day now opens the day modal rather than the picker directly, so
  // what is already planned is visible before anything is added to it.
  function handleDayClick(date: Date) {
    setActiveDayDate(date);
    setSidebarOpen(true);
    setDayModalDate(date);
  }

  function handleAddRecipeFromDayModal() {
    setDayModalDate(null);
    // Desktop already has the sidebar picker open; this is the mobile overlay.
    setMobilePickerOpen(true);
  }

  function handleAddCustomCardFromDayModal(date: Date) {
    setDayModalDate(null);
    setCustomCardDate(date);
  }

  if (authLoading || loadingGroups) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-gray-500">Laster...</div>
      </div>
    );
  }

  if (groups.length === 0) {
    return (
      <div className="text-center py-16">
        <p className="text-gray-600 mb-4">Du er ikke med i noen grupper.</p>
        <p className="text-gray-500 text-sm">Opprett eller bli med i en gruppe for å bruke ukesplanleggeren.</p>
        <Link
          href="/grupper"
          className="inline-block mt-4 px-5 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors text-sm"
        >
          Gå til grupper
        </Link>
      </div>
    );
  }

  const selectedGroup = groups.find((g) => g.id === selectedGroupId);

  return (
    <div className="min-h-screen bg-gray-50 py-4 md:py-8 px-2 sm:px-4 md:px-6 lg:px-8 xl:px-12 2xl:px-16">
      <div className="w-full max-w-[1600px] mx-auto">
        {/* Header */}
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Ukesplanlegger</h1>
            {selectedGroup && (
              <p className="text-gray-500 text-sm mt-1">
                Gruppe:{" "}
                <Link
                  href={`/grupper/${selectedGroup.id}`}
                  className="font-medium text-blue-600 hover:underline"
                >
                  {selectedGroup.name}
                </Link>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="Visning"
            className="inline-flex rounded-lg border border-gray-300 bg-white p-0.5 self-start"
          >
            {([
              { id: "plan", label: "Ukeplan" },
              { id: "handleliste", label: "Handleliste" },
            ] as const).map((option) => (
              <button
                key={option.id}
                data-testid={`view-${option.id}`}
                aria-pressed={view === option.id}
                onClick={() => handleViewChange(option.id)}
                className={`min-h-[40px] px-4 rounded-md text-sm font-medium ${
                  view === option.id ? "bg-blue-600 text-white" : "text-gray-700 hover:bg-gray-100"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          {view === "plan" && !readOnly && (
            <button
              onClick={() => setMissingPanelOpen(true)}
              data-testid="week-missing-button"
              className="min-h-[44px] px-4 rounded-lg border border-blue-600 text-sm font-medium text-blue-700 hover:bg-blue-50"
            >
              Hva mangler denne uka?
            </button>
          )}
          {groups.length > 1 && (
            <div className="flex items-center gap-2">
              <label className="text-sm text-gray-600 font-medium">Gruppe:</label>
              <select
                value={selectedGroupId ?? ""}
                onChange={(e) => handleGroupChange(Number(e.target.value))}
                className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
            </div>
          )}
          </div>
        </div>

        {readOnly && (
          <div
            className="mb-4 p-3 rounded-md bg-amber-50 border border-amber-200 text-amber-900 text-sm"
            data-testid="planner-offline-banner"
          >
            {storedWeeks
              ? `Offline – viser lagret ukeplan for ${storedWeeks}.`
              : "Offline – viser lagret ukeplan."}{" "}
            Endringer krever nett.
          </div>
        )}

        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm flex items-center justify-between">
            <span>{error}</span>
            <button onClick={() => setError(null)} className="ml-2 text-red-500 hover:text-red-700">×</button>
          </div>
        )}

        {aiLoading && (
          <div className="mb-4 p-3 bg-blue-50 border border-blue-200 text-blue-700 rounded-lg text-sm flex items-center gap-2">
            <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            Genererer ukesplan...
          </div>
        )}

        {view === "handleliste" ? (
          token && selectedGroupId ? <HandlelistePanel groupId={selectedGroupId} token={token} /> : null
        ) : !mealPlanEnabled ? (
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-12 text-center">
            <p className="text-gray-500 text-lg mb-2">Ukesplanleggeren er deaktivert for denne gruppen.</p>
            <p className="text-gray-400 text-sm">Gå til gruppeinnstillingene for å aktivere den.</p>
            {selectedGroup && (
              <Link
                href={`/grupper/${selectedGroup.id}`}
                className="inline-block mt-4 px-5 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors text-sm"
              >
                Åpne gruppeinnstillinger
              </Link>
            )}
          </div>
        ) : (
          <div className="flex lg:gap-6 items-start">
            {/* Calendar */}
            <div className="flex-1 min-w-0 bg-white rounded-xl shadow-sm border border-gray-200 p-4 lg:p-6 xl:p-8">
              <MealTypeFilter value={activeMealType} onChange={handleMealTypeChange} />

              {loadingPlans ? (
                <div className="flex items-center justify-center py-16 text-gray-400">Laster plan...</div>
              ) : (
                <div className="overflow-x-auto -mx-4 lg:-mx-6 xl:-mx-8 px-4 lg:px-6 xl:px-8">
                  <div className="lg:min-w-[700px]">
                    <WeekCalendar
                      plans={plans}
                      selectedDate={activeDayDate}
                      viewYear={viewYear}
                      viewMonth={viewMonth}
                      onMonthChange={handleMonthChange}
                      onDayClick={handleDayClick}
                      onEntryClick={(plan) => handleDayClick(parseDateKey(plan.date))}
                      onAiPlan={handleAiPlan}
                      onDrop={handleDrop}
                      onDropMatkasse={handleDropMatkasse}
                      onMoveEntry={handleMoveEntry}
                      highlightedDays={computeHighlightedDays(sidebarTab === "matkasse" ? matkasseWeekMonday : null)}
                      readOnly={readOnly}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Desktop sidebar */}
            {sidebarOpen && token && selectedGroupId && (
              <div className="hidden lg:flex w-72 xl:w-80 shrink-0 bg-white rounded-xl shadow-sm border border-gray-200 flex-col overflow-hidden">
                {/* Sidebar tab bar */}
                <div className="flex border-b border-gray-200">
                  <button
                    onClick={() => setSidebarTab("oppskrifter")}
                    className={`flex-1 py-2.5 text-sm font-medium transition-colors ${sidebarTab === "oppskrifter" ? "text-blue-600 border-b-2 border-blue-600" : "text-gray-500 hover:text-gray-700"}`}
                  >
                    Oppskrifter
                  </button>
                  <button
                    onClick={() => setSidebarTab("matkasse")}
                    className={`flex-1 py-2.5 text-sm font-medium transition-colors ${sidebarTab === "matkasse" ? "text-blue-600 border-b-2 border-blue-600" : "text-gray-500 hover:text-gray-700"}`}
                  >
                    Matkasse
                  </button>
                  <button
                    onClick={() => { setSidebarOpen(false); setActiveDayDate(null); }}
                    className="px-3 text-gray-400 hover:text-gray-600 transition-colors"
                    aria-label="Lukk"
                  >
                    ×
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4">
                  {sidebarTab === "oppskrifter" && readOnly ? (
                    <ReadOnlyNote />
                  ) : sidebarTab === "oppskrifter" ? (
                    <RecipePickerSidebar
                      token={token}
                      activeMealType={activeMealType}
                      onSelect={async (recipe) => { await handleRecipePicked(recipe); }}
                      onClose={() => { setSidebarOpen(false); setActiveDayDate(null); }}
                      embedded
                    />
                  ) : (
                    <MatkassePanelSidebar
                      token={token}
                      groupId={selectedGroupId}
                      activeDayDate={activeDayDate}
                      onAddToWeek={handleMatkasseAddToWeek}
                      onWeekChange={setMatkasseWeekMonday}
                      usedRecipeIds={new Set(plans.flatMap((p) => p.matkasseRecipe != null ? [p.matkasseRecipe.id] : []))}
                      readOnly={readOnly}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {dayModalDate && (
        <DayDetailModal
          date={dayModalDate}
          plans={plansForDate(plans, dayModalDate)}
          coverage={dayCoverage}
          onClose={() => setDayModalDate(null)}
          onAddRecipe={handleAddRecipeFromDayModal}
          onAddCustomCard={() => handleAddCustomCardFromDayModal(dayModalDate)}
          onDeleteEntry={handleDeleteEntry}
          onMoveEntry={handleMoveEntry}
          onUpdateNote={handleUpdateNote}
          readOnly={readOnly}
        />
      )}

      {missingPanelOpen && token && selectedGroupId && (
        <WeekMissingPanel
          groupId={selectedGroupId}
          token={token}
          weekStart={mondayOf(activeDayDate ?? today)}
          onClose={() => setMissingPanelOpen(false)}
        />
      )}

      {customCardDate && !readOnly && (
        <CustomCardModal
          date={customCardDate}
          onConfirm={handleCustomCardConfirm}
          onClose={() => setCustomCardDate(null)}
        />
      )}

      {/* Mobile modal */}
      {mobilePickerOpen && token && !readOnly && (
        <RecipePickerPanel
          token={token}
          activeMealType={activeMealType}
          onSelect={async (recipe) => {
            await handleRecipePicked(recipe);
            setMobilePickerOpen(false);
          }}
          onClose={() => setMobilePickerOpen(false)}
        />
      )}
    </div>
  );
}
