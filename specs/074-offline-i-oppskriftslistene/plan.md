# Implementation Plan: Offline i oppskriftslistene og ukesplanleggeren

## Approach
Move the offline fallback from individual pages into the service layer. One wrapper, `withOfflineFallback`, turns a network error into an answer from the device and records that the app is showing stored data. Recipe reads answer by applying the endpoint's own rules to the stored recipes. The planner's data (groups, meal plans, matkasse) is stored as whole snapshots for a fixed 4-week window, refreshed by the existing sync and by write-through. Pages need only two things: a banner and disabled write actions, both driven by one shared state.

## Stacks Affected
- [x] Frontend
- [ ] Backend
- [ ] Infrastructure

## Key Decisions
- **Fallback in services, not pages.** Every page that reads recipes works offline without its own code, including pages nobody thought to list. The 072 detail-page fallback moves there too, so there is one mechanism.
- **Network errors only** (R2). A 401, 403 or 500 must not be masked by stored data.
- **Endpoint rules mirrored in pure functions** (`queries.ts`), each naming the controller method it mirrors. One place to keep in step, and E2E checks the trickiest one (category OR/AND).
- **Planner data as snapshots, not entities.** Meal plans change often and are edited by other group members, and the window is small. Replacing whole snapshots each sync avoids per-entry diffing and deletion tracking.
- **Read-only planner offline.** A write queue needs conflict handling against other members' edits. Agreed with the user to leave it out.
- **DB version 2 adds a store without touching `recipes`**, so users keep their stored recipes through the upgrade.

## Risks
- **The offline and online rules could drift apart** if a controller's filter changes. Mitigation: each query function cites its controller method, and E2E covers category filtering offline.
- **"Mine" offline needs the current user id**, but `userId` is null offline because `ensure-user` fails. Mitigation: use the `userId` the store was claimed for (072 meta).
- **The planner's 3-month view versus the 4-week window.** Offline, days outside the window look empty. Mitigation: the banner names the stored weeks (R8).
- **The sync gets heavier:** per group, 1 meal-plan call and 4 matkasse calls. That is fine for a household app with a handful of groups. It runs with the same concurrency limit as recipes.
- **The 073 client timeout is 30 s,** so on lie-fi the fallback appears only after the timeout. This is consistent with the detail page.
