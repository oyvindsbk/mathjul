# Implementation Plan: Handleliste i stedet for beholdning

## Approach
Add the new piece first, then remove the old ones front to back.

1. The backend gets a suggestions endpoint built on the existing week aggregation, without the stock matching.
2. The frontend replaces the Beholdning view with a Handleliste view that shows the list plus suggestions.
3. The frontend drops every stock UI and its calls.
4. Only then does the backend delete the stock code and drop the table, so no deployed frontend ever calls a removed endpoint.

## Stacks Affected
- [x] Frontend
- [x] Backend
- [ ] Infrastructure

## Key Decisions
- **Suggestions instead of "what's missing".** Without stock, "missing" cannot be known. Offering the week's ingredients and letting the user add them is honest and needs no upkeep.
- **Suggestions are computed, not stored.** They follow the meal plan and the list, so there is nothing to keep in sync. Hiding is per visit (R6). Stored dismissals can come later if needed.
- **"Already on the list" means any row with the same normalized name, open or bought.** Something bought for this week should not be suggested again. Clearing bought items brings the suggestion back, which is right for a new week.
- **Drop the table.** Agreed with the user. A dead table invites someone to build on it again.
- **Rename `Features/Stock` to `Features/ShoppingList`** in the backend removal task. The folder name should say what is there.
- **Remove the frontend before the backend.** The tasks are ordered so that every commit is deployable: the backend endpoints disappear only after nothing calls them.

## Risks
- **The migration deletes all stock data in production.** That is intended, and the user chose it. It is mentioned in the PR description so nobody is surprised.
- **Suggestions can be noisy** (salt, pepper, oil every week). Mitigation: "Skjul" and the already-on-the-list rule. A basics list is noted as a follow-up in Out of Scope.
- **Old links and bookmarks** (`?view=beholdning`, `/beholdning`) are covered by R2.
- **E2E specs for stock and scanning** (`beholdning`, `skann`, `ukeplan-beholdning`) are deleted, and `handleliste` is rewritten.
