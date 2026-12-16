# Tasks: Takeaway

## Tasks

- [ ] Task 1: Backend. Seed the Takeaway category with a migration, keep it out of AI
      extraction/classification, and exclude it from `GET /api/recipes` (unless requested),
      `newest` and meal plan generation. xUnit tests.
- [ ] Task 2: Frontend data. `TAKEAWAY_CATEGORY_ID`, `includeTakeaway` in `recipe.service.ts`,
      the same rule in offline queries and mock data.
- [ ] Task 3: Wheel. Opt in, keep takeaway under the "Middag" filter and within the 20-segment cap.
      Verify a title-only takeaway entry can be saved. Playwright test.
