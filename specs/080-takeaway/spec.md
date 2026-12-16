# Feature: Takeaway

## Summary
A new category, "Takeaway", for dinner options you order rather than cook. Takeaway entries
are hidden from the regular recipe listings but appear as options on the dinner wheel.

## Motivation
"Should we just order pizza?" is a real dinner alternative, so the wheel should be able to
land on it. These entries are not recipes and should not clutter the recipe list.

## Requirements
- "Takeaway" is a seeded category (id 19, group "Måltidstype"), chosen by hand in the recipe form.
- A takeaway entry is an ordinary recipe tagged Takeaway. A title is enough.
- Takeaway entries are hidden from: the home list (all tabs), header search, "newest",
  the meal planner pickers and the meal planner's random week generation.
- They are shown when the Takeaway category is explicitly selected in the home filter.
  This is how you find and edit them.
- They are still shown in "Mine oppskrifter", a user's profile and favourites.
- The wheel includes them by default. They can be unchecked in the option list like any other.
- They count as dinner on the wheel: selecting the "Middag" filter keeps them.
- The 20-segment cap never pushes takeaway entries off the wheel.
- Normal visibility rules (Public / Group / Private) apply.
- AI extraction and classification never suggest Takeaway (same as "Jul").
- Offline behaves the same as online.

## Design

### Data Model
One seeded `Category` row, plus `RecipeCategories.TakeawayId` / `TakeawayName`.
An EF migration inserts the row. No schema change.

### API Changes
- `GET /api/recipes`: excludes Takeaway recipes unless `categories` contains 19 or the new
  `includeTakeaway=true` is passed.
- `GET /api/recipes/newest`: excludes them.
- Meal plan generation: excludes them.
- `mine`, `by-user`, `liked`, `{id}`, `ingredient-names`, `offline-manifest`: unchanged.

### UI Changes
- Wheel: requests `includeTakeaway=true`; takeaway entries take their segments first and
  other recipes fill the rest of the 20.
- Recipe form and home filter: the chip appears automatically from the category list.
- Offline queries (`lib/offline/queries.ts`) and mock data mirror the API rule.

## Out of Scope
- Restaurant fields (phone, order link, opening hours).
- Weighting how often the wheel lands on takeaway.
- A separate takeaway page.

## Open Questions
Proposed answers are already reflected above; change if wrong.
1. Meal planner: should you be able to plan "Takeaway Friday" by picking an entry manually?
   Proposed: no, hidden there too.
2. Wheel default: takeaway included (proposed), or behind a "Ta med takeaway" toggle?
