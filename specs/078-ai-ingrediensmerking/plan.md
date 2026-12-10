# Implementation Plan: AI-merking av ingredienser i instruksjonstrinn

## Approach

A **separate tagging pass**, not a change to the extraction prompt. One backend service, `IIngredientMentionTagger`, takes ingredients (with ids) and steps and returns steps with mentions added. Two callers:

1. The extraction endpoints, after extraction, so uploads arrive tagged in the review form.
2. A new stateless endpoint, `POST /api/recipes/tag-ingredients`, called by a "Merk ingredienser" button in `RecipeForm` with the form's unsaved state. The result goes into form state only.

The AI proposes `(step, phrase, ingredient, display)` tuples; a pure `MentionTagApplier` does all text editing and validation. The model can therefore never alter wording, and the risky logic is unit-testable without an AI.

## Stacks Affected
- [x] Frontend
- [x] Backend
- [ ] Infrastructure (reuses the existing `AiFoundry` text model; no new resources or secrets)

## Key Decisions
- **Separate pass instead of rewriting the extraction prompt:** URL imports answered from JSON-LD never reach the text model, so prompt-level tagging would miss them. One pass also serves the edit button, and the extraction prompt plus its four exemplars stay untouched.
- **AI names phrases, the server inserts tokens:** the model can't paraphrase step text, and hallucinated phrases fall out naturally because they aren't found.
- **Stateless endpoint taking form state, not a recipe id:** the button must work on unsaved edits and newly typed ingredients, and must not persist anything. Taking a payload instead of a recipe id makes "doesn't save" structural.
- **Integer indexes in the prompt, not GUIDs:** this means fewer tokens and no risk of the model mangling an id.
- **Conservative display rules (full only for the whole amount; name only for an exact name):** a wrong mention is worse than a missing one, because it shows a wrong number while the cook is cooking.
- **Best-effort, like Jev classification:** failures return steps unchanged, and an upload never fails because of tagging.
- **Undo via a snapshot in the form:** the press is one atomic replacement, so restoring the snapshot is exact.

## Risks
- **Extra latency on upload (one more model call):** run it as a reported stream stage so the wait is visible, keep the prompt small (ingredient names + steps only), and use a timeout (~20 s) that falls back to untagged.
- **Model proposes wrong ingredient (e.g. "sukker" vs "melis"):** the author reviews everything before saving, chips allow removal, and Angre reverts all of it.
- **Partial amounts tagged as full:** the server-side quantity check downgrades or drops these. Covered by applier unit tests.
- **Token renumbering bugs corrupting step text:** the applier mirrors `useMentions.normalize`'s invariant, and unit tests cover steps with pre-existing mentions.
- **Cost abuse via the new endpoint:** the endpoint is authenticated and whitelisted, with request size bounds.
