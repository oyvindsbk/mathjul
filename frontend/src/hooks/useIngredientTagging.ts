"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import { useApiToken } from "@/hooks/useApiToken";
import type { InstructionStep } from "@/lib/mock-data";
import { recipeService, type RecipeFormData } from "@/lib/services/recipe.service";

/** What the last run did, tied to the step arrays it was true of. */
interface Outcome {
  message: string;
  steps: RecipeFormData["instructionSteps"];
  sections: RecipeFormData["instructionSections"];
  /** The arrays as they were before the run. Absent when nothing changed. */
  before?: Pick<RecipeFormData, "instructionSteps" | "instructionSections">;
}

export interface IngredientTagging {
  run: () => Promise<void>;
  canRun: boolean;
  isRunning: boolean;
  message: string | null;
  /** Restores the steps from before the run; null when there is nothing to undo. */
  undo: (() => void) | null;
}

const UNAVAILABLE = "Kunne ikke merke ingredienser akkurat nå";

function summarize(addedCount: number, before: InstructionStep[], after: InstructionStep[]): string {
  const changed = after.filter((step, i) => step.text !== before[i]?.text).length;
  const ingredients = addedCount === 1 ? "ingrediens" : "ingredienser";
  return `La til ${addedCount} ${ingredients} i ${changed} steg`;
}

/**
 * The "Merk ingredienser" action. Writes the AI's mentions into form state only;
 * saving stays with the author.
 *
 * The status line and undo apply to one exact version of the steps. Every step edit
 * creates new arrays, so both lapse by themselves the moment the author changes one —
 * an undo can never throw away later work.
 */
export function useIngredientTagging(
  formData: RecipeFormData,
  setFormData: Dispatch<SetStateAction<RecipeFormData>>,
): IngredientTagging {
  const { token } = useApiToken();
  const [isRunning, setIsRunning] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const { ingredients, ingredientSections, instructionSteps, instructionSections } = formData;

  const hasIngredients = [...ingredients, ...ingredientSections.flatMap((s) => s.ingredients)].some(
    (i) => i.name.trim() !== "",
  );
  const hasSteps = [...instructionSteps, ...instructionSections.flatMap((s) => s.steps)].some(
    (s) => s.text.trim() !== "",
  );

  const run = async () => {
    setIsRunning(true);
    setOutcome(null);
    const unchanged = { steps: instructionSteps, sections: instructionSections };

    try {
      const result = await recipeService.tagIngredients(
        { ingredients, ingredientSections, instructionSteps, instructionSections },
        token ?? undefined,
      );

      if (!result.available) {
        setOutcome({ ...unchanged, message: UNAVAILABLE });
      } else if (result.addedCount === 0) {
        setOutcome({ ...unchanged, message: "Fant ingen nye ingredienser å merke" });
      } else {
        const steps = result.instructionSteps;
        const sections = result.instructionSections;
        setFormData((prev) => ({ ...prev, instructionSteps: steps, instructionSections: sections }));
        setOutcome({
          steps,
          sections,
          before: { instructionSteps, instructionSections },
          message: summarize(
            result.addedCount,
            [...instructionSteps, ...instructionSections.flatMap((s) => s.steps)],
            [...steps, ...sections.flatMap((s) => s.steps)],
          ),
        });
      }
    } catch {
      setOutcome({ ...unchanged, message: UNAVAILABLE });
    } finally {
      setIsRunning(false);
    }
  };

  const current =
    outcome && outcome.steps === instructionSteps && outcome.sections === instructionSections ? outcome : null;
  const before = current?.before;

  return {
    run,
    canRun: !isRunning && hasIngredients && hasSteps,
    isRunning,
    message: current?.message ?? null,
    undo: before
      ? () => {
          setFormData((prev) => ({ ...prev, ...before }));
          setOutcome(null);
        }
      : null,
  };
}
