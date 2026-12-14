# Feature: AI-merking av ingredienser i instruksjonstrinn

## Summary

An AI pass that turns ingredient references in instruction steps into @-mentions (spec 046). It runs automatically when a recipe is uploaded, and on demand from a button in the recipe form, which fills the form without saving.

## Motivation

Spec 046 made mentions possible but left them entirely manual, and explicitly put "AI extraction emitting mentions" and "backfilling mentions into existing recipes" out of scope. In practice:

- Every uploaded recipe arrives with `mentions: []`, so a step reading "Fres 1 stk løk" still says "1 stk" when the reader doubles the portions — unless the author tags it by hand.
- The existing recipes have no mentions at all, and tagging them one `@` at a time is tedious enough that it won't happen.

## Requirements

### Tagging rules (shared by both entry points)
- The tagger looks at every instruction step (flat and sectioned) and every ingredient (flat and sectioned), and proposes mentions for phrases in the step text that refer to one of the recipe's ingredients.
- **The AI never rewrites step text.** It only names phrases that already occur verbatim in a step; the server replaces those phrases with tokens. A proposed phrase that does not occur in the step, overlaps an existing token, or points at an unknown ingredient is dropped.
- **A tagged ingredient shows its whole amount** (`full`); only an ingredient without a quantity is shown by name. So only places that use the whole amount are tagged. A place is left alone when a different amount stands before the word ("1 dl mel", "50 g sukker") or the wording says part of it ("litt mel", "resten av melet", "halve løken").
- **Wording:** the words as the step wrote them are stored as the mention's `label` and shown after the amount ("15 dl mel" for "hvetemel"). An inflected form of the name is replaced by the name itself ("50 g gjær", not "50 g gjæren"), and a sentence's capital is lowered.
- A phrase is accepted only if it is the name, the whole amount + unit + name, or plausibly names the ingredient: no digits, at most four words, and some word contains or is contained in a word of the name. Mixtures ("melkeblandingen") are excluded.
- **Existing mentions are kept untouched.** Running the tagger on a step that already has mentions only adds new ones.
- At most one mention per ingredient per recipe, where it is first used in full, so a later step does not read as if more should be added.
- Running the tagger twice gives no new mentions the second time.
- Tagging is best-effort: if the AI is unavailable, times out or returns garbage, the steps come back unchanged and the caller is told nothing was added. It never fails an upload.

### Upload
- After extraction (image, multi-image and URL, including URL imports answered from JSON-LD without the text model), the extraction response carries ingredient ids and tagged steps.
- The streaming endpoints report a stage (`tagging_ingredients`), so the progress UI can say "Merker ingredienser i stegene…".
- The recipe still lands in the review form unsaved, exactly as today. The author can remove any mention before saving.

### Recipe form button
- The instructions section of `RecipeForm` gets a button **"Merk ingredienser"**. It appears both on the edit page and in the upload review form (same component).
- Pressing it sends the form's **current, unsaved** ingredients and steps to the tagger and writes the result into form state. **Nothing is saved.** The author saves with the normal save button, or leaves with Avbryt.
- While running, the button shows a busy state and the steps are not editable (so a reply cannot overwrite in-flight typing).
- Afterwards a status line says what happened: "La til 7 ingredienser i 5 steg" / "Fant ingen nye ingredienser å merke" / "Kunne ikke merke ingredienser akkurat nå".
- An **Angre** action next to the status line restores the steps exactly as they were before the press. It stays available until the author changes any step, and is dismissed on the next edit.
- The button is disabled when the recipe has no ingredients or no steps.
- Ingredients without an id (just typed in) are mentionable, because the form already mints ids (`withIngredientIds`).

## Design

### Data Model

Mentions use the 046 shapes (`InstructionStep.Text` with `@[n]` tokens + `Mentions`), plus an optional `IngredientMention.Label`. No migration.

### Backend

**New `Features/Recipes/MentionTagging/`:**

- `IIngredientMentionTagger.TagAsync(ingredients, steps, ct) → MentionTaggingResult` — `ingredients` carry ids; `steps` are `InstructionStep`s (text + existing mentions); the result holds the new steps and an `AddedCount`.
- `IngredientMentionTagger` — calls the text model (`AiFoundry:TextModelName`, same client setup as `RecipeUrlProcessor`, JSON response format). The prompt sends ingredients and steps with **short integer indexes**, not GUIDs, and asks for `{"tags":[{"step":0,"phrase":"1 stk løk","ingredient":2}]}`. Existing tokens are shown to the model as `@[n]` with an instruction to skip them.
- `MentionTagApplier` — pure and deterministic, the only code that edits step text: maps indexes to ids, finds the phrase, rejects overlaps, applies the display-mode rules above, enforces one-per-ingredient-per-step, inserts the token, renumbers tokens densely in text order (the same invariant `useMentions.normalize` holds on the client), and sets `FallbackName` to the ingredient's name.
- `DisabledIngredientMentionTagger` — registered when `AiFoundry` is not configured, like `DisabledRecipeUrlProcessor`. Returns steps unchanged.

**Extraction pipeline:** the extraction endpoints in `RecipesController` (`from-image`, `from-images`, `from-images/stream`, `from-url`, `from-url/stream`) mint ingredient ids in `MapToExtractedResponse` (via `RecipeIngredientIds`) and then call the tagger once on the mapped response. `save-extracted` already preserves client-sent ids, so the minted ids survive the save.

### API Changes

- **New:** `POST /api/recipes/tag-ingredients` (authenticated, whitelisted like the rest of `RecipesController`; no recipe id, no ownership check needed because it touches no stored data).
  - Request: `{ ingredients: StructuredIngredientDto[], ingredientSections: IngredientSectionDto[], instructionSteps: InstructionStepDto[], instructionSections: InstructionSectionDto[] }`
  - Response: the same instruction shapes, plus `addedCount: number` and `available: boolean` (false when the tagger is disabled or the AI call failed).
  - Bounds: rejects with 400 above a sane size (for example 100 ingredients / 100 steps / 2000 chars per step) to cap AI cost.
- **Changed:** extraction responses now carry ingredient `id`s and step `mentions`. The frontend types already allow both.

### UI Changes

- `RecipeForm.tsx`: the "Merk ingredienser" button in the instructions header, the status line + Angre, and a pre-press snapshot of `instructionSteps` / `instructionSections`. Step DnD ids are kept, since the number of steps does not change.
- `recipe.service.ts`: `tagIngredients(formData) → { instructionSteps, instructionSections, addedCount, available }`.
- Upload progress (`last-opp-oppskrift/page.tsx`): label for the `tagging_ingredients` stage.
- `useMentions` is stateless (derives from the `step` prop), so steps replaced from outside render correctly without changes.

## Out of Scope

- A batch job that tags every existing recipe in the database. The button covers existing recipes one at a time, with a human reviewing.
- Tagging in tips, descriptions or section headings.
- Per-mention accept/reject UI. The existing chips already let the author remove individual mentions.
- Changing the extraction prompt's four JSON exemplars. Tagging is a separate pass, so the extraction prompt is untouched.

## Open Questions

None. Inflected and differently worded ingredients were first left untagged; on a real recipe that missed about half of them, so `IngredientMention` gained the optional `label` (no migration, since mentions are stored as JSON).
