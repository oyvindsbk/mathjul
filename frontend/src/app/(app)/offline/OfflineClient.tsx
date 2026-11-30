"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Recipe, RecipeRef } from "@/lib/mock-data";
import { getRecipe, getStatus, listRecipes, type OfflineStatus } from "@/lib/offline/store";
import { RecipeBody } from "@/components/RecipeBody";
import { MatlagingsmodusButton } from "@/components/MatlagingsmodusButton";
import { MatlagingsmodusOverlay } from "@/components/matlagingsmodus/MatlagingsmodusOverlay";
import { useCookingProgress } from "@/hooks/useCookingProgress";
import { offlineRecipeHref, OFFLINE_PATH } from "@/lib/offline/constants";

/**
 * Moves between the list and a recipe without a server round-trip. Next 15
 * syncs `useSearchParams` with native `history.pushState`, and a router
 * navigation would request an RSC payload that cannot load offline.
 */
function navigate(href: string) {
  window.history.pushState(null, "", href);
}

function formatSyncTime(iso: string | null): string {
  if (!iso) return "aldri";
  return new Date(iso).toLocaleString("nb-NO", { dateStyle: "medium", timeStyle: "short" });
}

export default function OfflineClient() {
  const searchParams = useSearchParams();
  const selectedId = Number(searchParams.get("id"));
  const hasSelection = Number.isInteger(selectedId) && selectedId > 0;

  return hasSelection ? <OfflineRecipe id={selectedId} /> : <OfflineList />;
}

function OfflineBanner({ status }: { status: OfflineStatus | null }) {
  return (
    <div
      className="mb-6 rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900"
      data-testid="offline-banner"
    >
      Oppskrifter lagret på denne enheten
      {status && <> · {status.count} stk · sist oppdatert {formatSyncTime(status.lastSyncAt)}</>}
    </div>
  );
}

function OfflineList() {
  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [status, setStatus] = useState<OfflineStatus | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    Promise.all([listRecipes(), getStatus()])
      .then(([list, s]) => {
        setRecipes(list);
        setStatus(s);
      })
      .catch(() => setError(true));
  }, []);

  return (
    <div className="min-h-screen bg-gray-50 py-4 md:py-12 px-3 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-2xl md:text-4xl font-bold text-gray-900 mb-4">Lagrede oppskrifter</h1>
        <OfflineBanner status={status} />

        {error && (
          <p className="text-red-700">Kunne ikke lese oppskriftene som er lagret på enheten.</p>
        )}

        {recipes && recipes.length === 0 && (
          <p className="text-gray-600" data-testid="offline-empty">
            Ingen oppskrifter er lagret ennå. Åpne appen mens du er på nett, så lastes de ned automatisk.
          </p>
        )}

        {recipes && recipes.length > 0 && (
          <ul className="bg-white rounded-lg shadow divide-y divide-gray-100" data-testid="offline-list">
            {recipes.map((recipe) => (
              <li key={recipe.id}>
                <a
                  href={offlineRecipeHref(recipe.id)}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(offlineRecipeHref(recipe.id));
                  }}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50"
                  data-testid="offline-list-item"
                >
                  {recipe.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={recipe.imageUrl}
                      alt=""
                      className="w-12 h-12 rounded object-cover bg-gray-100 flex-shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded bg-gray-100 flex-shrink-0" />
                  )}
                  <span className="text-gray-900 font-medium">{recipe.title}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function OfflineRecipe({ id }: { id: number }) {
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [storedIds, setStoredIds] = useState<Set<number>>(new Set());
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");
  const [desiredServings, setDesiredServings] = useState(0);
  const [cookingMode, setCookingMode] = useState(false);

  const {
    checkedIngredients,
    checkedSteps,
    toggleIngredient,
    toggleStep,
    reset: resetProgress,
    hasProgress,
  } = useCookingProgress(recipe?.id, recipe?.updatedAt);

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    Promise.all([getRecipe(id), listRecipes()])
      .then(([found, all]) => {
        if (cancelled) return;
        setStoredIds(new Set(all.map((r) => r.id)));
        if (found) {
          setRecipe(found);
          setDesiredServings(found.servings ?? 0);
          setState("ready");
        } else {
          setRecipe(null);
          setState("missing");
        }
      })
      .catch(() => {
        if (!cancelled) setState("missing");
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Side dishes link only to recipes that are on the device (spec R13).
  const sideDishHref = useCallback(
    (side: RecipeRef) => (storedIds.has(side.id) ? offlineRecipeHref(side.id) : null),
    [storedIds],
  );

  const backLink = (
    <a
      href={OFFLINE_PATH}
      onClick={(e) => {
        e.preventDefault();
        navigate(OFFLINE_PATH);
      }}
      className="inline-flex items-center text-blue-600 hover:text-blue-800 mb-4"
      data-testid="offline-back-link"
    >
      ← Alle lagrede oppskrifter
    </a>
  );

  if (state === "loading") return null;

  if (state === "missing" || !recipe) {
    return (
      <div className="min-h-screen bg-gray-50 py-12 px-4">
        <div className="max-w-4xl mx-auto">
          {backLink}
          <p className="text-gray-700" data-testid="offline-missing">
            Denne oppskriften er ikke lagret på enheten.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-4 md:py-12 px-3 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto">
        {backLink}
        <div className="bg-white rounded-lg shadow-lg overflow-hidden mb-6 md:mb-8" data-testid="offline-recipe">
          {recipe.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={recipe.imageUrl}
              alt={recipe.title}
              className="w-full max-h-56 md:max-h-96 object-contain bg-gray-100"
            />
          ) : null}

          <div className="p-4 md:p-8">
            <h1 className="text-2xl md:text-4xl font-bold text-gray-900 mb-4">{recipe.title}</h1>
            {recipe.description && (
              <p className="text-sm md:text-lg text-gray-600 mb-4">{recipe.description}</p>
            )}

            <RecipeBody
              recipe={recipe}
              desiredServings={desiredServings}
              onServingsChange={setDesiredServings}
              sideDishHref={sideDishHref}
              checkedSteps={checkedSteps}
              onToggleStep={toggleStep}
              instructionsAction={
                hasProgress ? (
                  <button onClick={resetProgress} className="text-sm text-blue-600 hover:text-blue-800 font-medium">
                    Begynn på nytt
                  </button>
                ) : null
              }
            />
          </div>
        </div>
      </div>

      <MatlagingsmodusButton onClick={() => setCookingMode(true)} />

      <MatlagingsmodusOverlay
        open={cookingMode}
        onClose={() => setCookingMode(false)}
        recipe={recipe}
        desiredServings={desiredServings}
        onServingsChange={setDesiredServings}
        checkedIngredients={checkedIngredients}
        checkedSteps={checkedSteps}
        onToggleIngredient={toggleIngredient}
        onToggleStep={toggleStep}
        onReset={resetProgress}
        hasProgress={hasProgress}
      />
    </div>
  );
}
