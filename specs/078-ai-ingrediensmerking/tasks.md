# Tasks: AI-merking av ingredienser i instruksjonstrinn

## Tasks

- [ ] **Task 1: `MentionTagApplier` (pure, backend).** In `Features/Recipes/MentionTagging/`, add the proposal record `(StepIndex, Phrase, IngredientIndex, Display)` and the applier: it validates and inserts tokens into a list of `InstructionStep` against an ordered ingredient list. Rules from the spec: verbatim phrase match, no overlap with existing `@[n]` tokens, `full` only when the phrase contains the ingredient's quantity (else downgrade to `name` if the phrase equals the name, else drop), `name` only for an exact case-insensitive name match, one mention per ingredient per step, dense renumbering in text order, `FallbackName` = ingredient name, and an `AddedCount`. xUnit tests in `RecipeApi.Tests` cover each rule, including steps with pre-existing mentions and idempotency (applying the same proposals twice adds nothing). Verify: `dotnet build`, `dotnet test`.

- [ ] **Task 2: Tagger service + DI.** `IIngredientMentionTagger`, `IngredientMentionTagger` (text model via `AiFoundry`, JSON response, prompt with integer indexes, ~20 s timeout, all failures → unchanged steps + `Available=false`, logged), `DisabledIngredientMentionTagger`, registration in `Program.cs` next to the other AI processors. Unit-test the prompt-response parsing, including malformed JSON and unknown indexes, with the model call abstracted. Verify: `dotnet build`, `dotnet test`.

- [ ] **Task 3: `POST /api/recipes/tag-ingredients`.** Request/response DTOs, request size bounds (400 over limit), flattening of flat + sectioned ingredients/steps into the tagger and back into the same shapes. Nothing is persisted. Test: the endpoint round-trips sectioned recipes, rejects oversize payloads, and returns steps unchanged with the disabled tagger. Verify: `dotnet build`, `dotnet test`.

- [ ] **Task 4: Tag on upload.** Mint ingredient ids in the extraction response (via `RecipeIngredientIds`), run the tagger on all five extraction endpoints, and report the `tagging-ingredients` stage on the two streaming ones. Update the 046 "no ids and no mentions" comment in `MapToExtractedResponse`. Test that a mocked tagger's mentions appear in the extraction response and that the ids survive `save-extracted`. Verify: `dotnet build`, `dotnet test`.

- [ ] **Task 5: Frontend service + upload stage label.** `tagIngredients()` in `recipe.service.ts` (typed, no `any`), and the "Merker ingredienser i stegene…" label for the new stage in `last-opp-oppskrift/page.tsx`. Verify: lint, `tsc --noEmit`, build.

- [ ] **Task 6: "Merk ingredienser" button in `RecipeForm`.** Button in the instructions header (disabled without ingredients or steps), busy state that locks step editing, writing the result into `formData`, a status line for the three outcomes, and Angre restoring the pre-press snapshot, dismissed on the next step edit. No save call. Verify: lint, `tsc --noEmit`, build.

- [ ] **Task 7: E2E.** Playwright in `frontend/tests/e2e/`, with `/api/recipes/tag-ingredients` mocked via `page.route`. On the edit page, pressing the button shows mention chips and the status line, and no PUT is sent. Angre restores the original steps. Save then persists the mentions. On upload, an extraction response carrying mentions shows them in the review form. Verify: `npx playwright test` for the new spec.
