# Implementation Plan: Takeaway

## Approach
A new vertical slice, `Features/Takeaways/`, plus a management view in the weekly planner and a second source of
wheel segments.

## Stacks Affected
- [x] Frontend
- [x] Backend
- [ ] Infrastructure

## Key Decisions
- Own entity, not a recipe category: nothing to hide from recipe queries.
- One group per entry: matches how the meal planner is owned.

## Risks
- Access by guessed id: check membership of the entry's group on every write.
- A failing takeaway request must not break the wheel: fall back to recipes only.
- Stored XSS through the order link: allow http(s) only.
