'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { recipeService } from '@/lib/services/recipe.service';
import { useAuth } from '@/lib/context/AuthContext';
import { MIDDAG_CATEGORY_ID, type Recipe, type Category } from '@/lib/mock-data';
import { takeawayService, type Takeaway } from '@/lib/services/takeaway.service';
import { recipeHref } from '@/lib/recipe-url';
import { OfflineNotice } from '@/components/OfflineNotice';
import SnurrLoading from './loading';
import FilterPanel from './FilterPanel';
import OptionList, { type OptionCandidate, type WheelOption } from './OptionList';

const MAX_SEGMENTS = 20;

const SEGMENT_COLORS = [
  '#FF6B6B', '#FF9F43', '#FFEAA7', '#A8E063', '#4ECDC4',
  '#45B7D1', '#96C93D', '#F7971E', '#FDA7DF', '#D980FA',
  '#9980FA', '#00B5FF', '#00FFCC', '#FFB8B8', '#B8FFD9',
  '#FFD6B8', '#B8D9FF', '#FFB8FF', '#D9FFB8', '#FFFBB8',
];

const SPIN_DURATION = 3500; // ms

function recipeHasIngredient(ingredientNames: string[] | undefined, name: string): boolean {
  const term = name.toLowerCase();
  return !!ingredientNames?.some(n => n.toLowerCase().includes(term));
}

export default function SnurrClient() {
  const [allRecipes, setAllRecipes] = useState<Recipe[]>([]);
  const [takeaways, setTakeaways] = useState<Takeaway[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [ingredientNamesByRecipe, setIngredientNamesByRecipe] = useState<Record<number, string[]>>({});
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<number[]>([]);
  const [selectedIngredients, setSelectedIngredients] = useState<string[]>([]);
  const [excludedKeys, setExcludedKeys] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [spinning, setSpinning] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [selected, setSelected] = useState<WheelOption | null>(null);
  const { token, isLoading: authLoading } = useAuth();

  // Track cumulative rotation so each spin builds on the last, preventing rollback
  const cumulativeRotation = useRef(0);

  useEffect(() => {
    if (authLoading) return;
    const fetchData = async () => {
      try {
        const [recipesData, categoriesData, ingredientNamesData, takeawayData] = await Promise.all([
          recipeService.getAllRecipes(token || undefined),
          recipeService.getAllCategories(token || undefined),
          recipeService.getIngredientNamesByRecipe(token || undefined),
          // Recipes alone still make a wheel, e.g. offline (spec 080).
          takeawayService.getAll(token || undefined).catch(() => []),
        ]);
        setAllRecipes(recipesData);
        setTakeaways(takeawayData);
        setCategories(categoriesData);
        setIngredientNamesByRecipe(ingredientNamesData);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Kunne ikke laste oppskrifter');
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [authLoading, token]);

  function toggleCategory(id: number) {
    setSelectedCategoryIds(prev =>
      prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]
    );
    setSelected(null);
  }

  function toggleIngredient(name: string) {
    setSelectedIngredients(prev =>
      prev.includes(name) ? prev.filter(i => i !== name) : [...prev, name]
    );
    setSelected(null);
  }

  function clearAllFilters() {
    setSelectedCategoryIds([]);
    setSelectedIngredients([]);
    setSelected(null);
  }

  function toggleExclusion(key: string) {
    setExcludedKeys(prev =>
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    );
    setSelected(null);
  }

  function includeAll() {
    setExcludedKeys([]);
    setSelected(null);
  }

  const allIngredientNames = useMemo(() => {
    const names = new Set<string>();
    for (const recipeNames of Object.values(ingredientNamesByRecipe)) {
      for (const name of recipeNames) {
        const trimmed = name.trim();
        if (trimmed) names.add(trimmed);
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'nb'));
  }, [ingredientNamesByRecipe]);

  const filteredRecipes = allRecipes.filter(r => {
    const categoryOk =
      selectedCategoryIds.length === 0 ||
      r.categories?.some(c => selectedCategoryIds.includes(c.id));
    const ingredientsOk =
      selectedIngredients.length === 0 ||
      selectedIngredients.every(name => recipeHasIngredient(ingredientNamesByRecipe[r.id], name));
    return categoryOk && ingredientsOk;
  });

  // Takeaway is dinner: it survives the Middag filter, but has no ingredients or other categories.
  const takeawayMatches =
    selectedIngredients.length === 0 &&
    (selectedCategoryIds.length === 0 || selectedCategoryIds.includes(MIDDAG_CATEGORY_ID));

  // Takeaway takes its segments first so the cap never drops it; recipes fill the rest.
  const takeawayOptions: WheelOption[] = (takeawayMatches ? takeaways : []).map(t => ({
    kind: 'takeaway',
    key: `takeaway-${t.id}`,
    label: `${t.name} – ${t.place}`,
    takeaway: t,
  }));
  const recipeOptions: WheelOption[] = filteredRecipes.map(recipe => ({
    kind: 'recipe',
    key: `recipe-${recipe.id}`,
    label: recipe.title,
    recipe,
  }));
  const wheelCandidates = [...takeawayOptions, ...recipeOptions].slice(0, MAX_SEGMENTS);

  const candidatesWithColor: OptionCandidate[] = wheelCandidates.map((option, i) => ({
    option,
    color: SEGMENT_COLORS[i % SEGMENT_COLORS.length],
  }));

  const segments = candidatesWithColor.filter(c => !excludedKeys.includes(c.option.key));
  const segmentAngle = segments.length > 0 ? 360 / segments.length : 0;

  const hasActiveFilters = selectedCategoryIds.length > 0 || selectedIngredients.length > 0;

  function spin() {
    if (spinning || segments.length < 2) return;

    // Pick a random winner
    const winnerIndex = Math.floor(Math.random() * segments.length);

    // Angle to bring winner segment to the top (pointer at 0°/top)
    // Segment i occupies [i*segmentAngle, (i+1)*segmentAngle]
    // We want the center of segment i to land at 0° (top)
    // The wheel rotates clockwise; top corresponds to 0°.
    // Center of segment i (in wheel coords) = i * segmentAngle + segmentAngle / 2
    // We need: cumulativeRotation + extraSpin ≡ 360 - centerAngle (mod 360)
    const centerAngle = winnerIndex * segmentAngle + segmentAngle / 2;
    const targetAngle = 360 - centerAngle;

    // Add 5 full rotations for drama, then land on target
    const fullRotations = 5 * 360;
    const currentMod = cumulativeRotation.current % 360;
    let delta = (targetAngle - currentMod + 360) % 360;
    if (delta === 0) delta = 360; // ensure at least one full segment move even if already aligned
    const totalDelta = fullRotations + delta;

    cumulativeRotation.current += totalDelta;
    setSpinning(true);
    setSelected(null);
    setRotation(cumulativeRotation.current);

    setTimeout(() => {
      setSpinning(false);
      setSelected(segments[winnerIndex].option);
    }, SPIN_DURATION + 50);
  }

  if (loading) {
    return <SnurrLoading />;
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center max-w-md">
          <p className="text-red-600 mb-4">{error}</p>
          <Link href="/" className="text-blue-600 hover:underline">← Tilbake til oppskrifter</Link>
        </div>
      </div>
    );
  }

  const header = (
    <>
      <div className="mb-6">
        <Link href="/" className="text-blue-600 hover:underline text-sm">
          ← Tilbake til oppskrifter
        </Link>
      </div>
      <h1 className="text-3xl font-bold text-gray-900 text-center mb-2">
        Snurr mathjulet 🎡
      </h1>
      <p className="text-gray-600 text-center mb-2">
        Usikker på hva det skal bli i kveld? Snurr mathjulet og la tilfeldighetene bestemme middagen — eller bruk filtrene for å styre litt selv.
      </p>
      <p className="text-center mb-6">
        <Link href="/ukesplanlegger?view=takeaway" className="text-blue-600 hover:underline text-sm">
          Legg til takeaway 🥡
        </Link>
      </p>
    </>
  );

  if (wheelCandidates.length < 2) {
    const reason = hasActiveFilters
      ? 'Ingen alternativer matcher filtrene dine. Prøv å fjerne noen filtre.'
      : 'Du trenger minst 2 alternativer som matcher filtrene dine for å snurre mathjulet.';
    return (
      <div className="min-h-screen bg-gray-50 py-12 px-4">
        <div className="max-w-2xl mx-auto">
          {header}
          <FilterPanel
            categories={categories}
            selectedCategoryIds={selectedCategoryIds}
            onToggleCategory={toggleCategory}
            allIngredientNames={allIngredientNames}
            selectedIngredients={selectedIngredients}
            onToggleIngredient={toggleIngredient}
            onClearAll={clearAllFilters}
          />
          <div className="text-center">
            <p className="text-2xl mb-2">🍽️</p>
            <p className="text-gray-700 mb-4">{reason}</p>
          </div>
        </div>
      </div>
    );
  }

  if (segments.length < 2) {
    return (
      <div className="min-h-screen bg-gray-50 py-12 px-4">
        <div className="max-w-2xl mx-auto">
          {header}
          <FilterPanel
            categories={categories}
            selectedCategoryIds={selectedCategoryIds}
            onToggleCategory={toggleCategory}
            allIngredientNames={allIngredientNames}
            selectedIngredients={selectedIngredients}
            onToggleIngredient={toggleIngredient}
            onClearAll={clearAllFilters}
          />
          <div className="text-center mb-6">
            <p className="text-2xl mb-2">🍽️</p>
            <p className="text-gray-700 mb-4">
              Du har valgt bort for mange alternativer. Du trenger minst 2 inkluderte alternativer for å snurre mathjulet.
            </p>
          </div>
          <OptionList
            candidates={candidatesWithColor}
            excludedKeys={excludedKeys}
            onToggleOption={toggleExclusion}
            onIncludeAll={includeAll}
          />
        </div>
      </div>
    );
  }

  // Build conic-gradient stops
  const gradientStops = segments
    .map(({ color }, i) => {
      const start = i * segmentAngle;
      const end = (i + 1) * segmentAngle;
      return `${color} ${start}deg ${end}deg`;
    })
    .join(', ');

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4">
      <div className="max-w-2xl mx-auto">
        <OfflineNotice />
        {header}

        <FilterPanel
          categories={categories}
          selectedCategoryIds={selectedCategoryIds}
          onToggleCategory={toggleCategory}
          allIngredientNames={allIngredientNames}
          selectedIngredients={selectedIngredients}
          onToggleIngredient={toggleIngredient}
          onClearAll={clearAllFilters}
        />

        {/* Wheel container */}
        <div className="flex flex-col items-center gap-8">
          <div className="relative" style={{ width: 320, height: 320 }}>
            {/* Pointer */}
            <div
              className="absolute left-1/2 -translate-x-1/2 z-10"
              style={{ top: -16 }}
            >
              <div
                style={{
                  width: 0,
                  height: 0,
                  borderLeft: '12px solid transparent',
                  borderRight: '12px solid transparent',
                  borderTop: '24px solid #1f2937',
                }}
              />
            </div>

            {/* The wheel */}
            <div
              style={{
                width: 320,
                height: 320,
                borderRadius: '50%',
                background: `conic-gradient(${gradientStops})`,
                transform: `rotate(${rotation}deg)`,
                transition: spinning
                  ? `transform ${SPIN_DURATION}ms cubic-bezier(0.17, 0.67, 0.12, 1.0)`
                  : 'none',
                boxShadow: '0 4px 24px rgba(0,0,0,0.15)',
                position: 'relative',
              }}
            >
              {/* Center circle */}
              <div
                style={{
                  position: 'absolute',
                  top: '50%',
                  left: '50%',
                  transform: 'translate(-50%, -50%)',
                  width: 48,
                  height: 48,
                  borderRadius: '50%',
                  background: 'white',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
                }}
              />
            </div>
          </div>

          {/* Options */}
          <OptionList
            candidates={candidatesWithColor}
            excludedKeys={excludedKeys}
            onToggleOption={toggleExclusion}
            onIncludeAll={includeAll}
          />

          {/* Spin button */}
          {!selected && (
            <button
              onClick={spin}
              disabled={spinning}
              className="px-10 py-4 bg-blue-600 text-white font-bold text-xl rounded-full shadow-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {spinning ? 'Snurrer...' : 'Snurr! 🎲'}
            </button>
          )}

          {/* Result card */}
          {selected && (
            <div className="w-full bg-white rounded-2xl shadow-lg p-8 text-center border-2 border-blue-200">
              <p className="text-gray-500 text-sm mb-2 uppercase tracking-wide">
                {selected.kind === 'recipe' ? 'Dagens oppskrift' : 'Dagens takeaway'}
              </p>
              <h2 className="text-2xl font-bold text-gray-900 mb-3">{selected.label}</h2>
              {selected.kind === 'recipe' && selected.recipe.description && (
                <p className="text-gray-600 mb-6">{selected.recipe.description}</p>
              )}
              {selected.kind === 'takeaway' && selected.takeaway.note && (
                <p className="text-gray-600 mb-6">{selected.takeaway.note}</p>
              )}
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                {selected.kind === 'recipe' && (
                  <Link
                    href={recipeHref(selected.recipe.id, selected.recipe.title)}
                    className="inline-flex items-center justify-center px-6 py-3 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 transition-colors"
                  >
                    Se oppskrift →
                  </Link>
                )}
                {selected.kind === 'takeaway' && selected.takeaway.orderUrl && (
                  <a
                    href={selected.takeaway.orderUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center px-6 py-3 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 transition-colors"
                  >
                    Bestill →
                  </a>
                )}
                <button
                  onClick={spin}
                  className="inline-flex items-center justify-center px-6 py-3 bg-gray-100 text-gray-700 font-medium rounded-lg hover:bg-gray-200 transition-colors"
                >
                  Snurr igjen 🎡
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
