# Implementation Plan: Takeaway

## Approach
Filter on the server in the list queries, so every consumer of `GET /api/recipes` hides
takeaway by default. The wheel is the only caller that opts in.

## Stacks Affected
- [x] Frontend
- [x] Backend
- [ ] Infrastructure

## Key Decisions
- A category rather than a new entity or flag: reuses the form, filters, visibility and images.
- Exclude by default, opt in with `includeTakeaway`: new list consumers cannot leak entries.
- Reference the category by id, as for Tilbehør, Kake and Jul.

## Risks
- Offline results drift from the API: same rule in `queries.ts`, with a test.
- The service worker or an old client caches the list: no change in response shape, so harmless.
- The recipe form may require ingredients or steps: verify, and relax only for takeaway if so.
