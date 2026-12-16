# Feature: Takeaway

## Summary
Takeaway options ("Pepperoni pizza from Peppes"), owned by a group, that appear on the dinner
wheel next to recipes. A separate concept: they are not recipes.

## Motivation
"Should we just order something?" is a real dinner alternative. A takeaway has no ingredients,
steps, servings or cook time, but does need to say where it comes from.

## Requirements
- A takeaway has a name and a place (both required), and an optional order link and note.
- It belongs to exactly one group. All members of the group can see, add, edit and delete.
  Non-members cannot see or change it.
- A "Takeaway" view in the weekly planner, next to Ukeplan and Handleliste, lists and manages
  the entries of the selected group. It has no menu item of its own.
- Without any group, the planner says you need one and links to the groups page.
- The wheel shows the entries of all your groups, labelled "<name> – <place>".
  They are included by default and can be unchecked like recipes.
- Entries stay when the "Middag" filter is selected. Any other category filter, or an
  ingredient filter, removes them.
- The 20-segment cap never pushes takeaway entries off the wheel; recipes fill the rest.
- Landing on one shows the place, the note and the order link instead of "Se oppskrift".
- Recipe lists, search and the meal plan itself are untouched.

## Design

### Data Model
`Takeaway`: Id, GroupId (FK to Group, cascade delete), Name (100), Place (100),
OrderUrl (500, optional), Note (500, optional), CreatedByEmail, CreatedAt, UpdatedAt.

### API Changes
All require login and group membership.
- `GET /api/takeaways`: entries from all the caller's groups.
- `POST /api/takeaways`, `PUT /api/takeaways/{id}`, `DELETE /api/takeaways/{id}`.
- `OrderUrl` must be an absolute http(s) URL.

### UI Changes
- `/ukesplanlegger?view=takeaway` with list and add/edit form, linked from the wheel.
- Wheel: fetches takeaways alongside recipes. Segments are keyed by type and id, since recipe
  and takeaway ids can collide.

## Out of Scope
- Putting takeaway on a day in the meal plan.
- Images, menus, prices, opening hours.
- Sharing one entry between several groups.
- Offline access: offline, the wheel shows recipes only.

## Open Questions
- None.
