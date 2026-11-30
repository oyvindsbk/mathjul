# Implementation Plan: Oda-handlekurv fra handlelisten

## Approach
The backend is the MCP client: it holds the group's Oda tokens and calls Oda's tools. The browser never sees a token. The work is built in layers:
1. connect and disconnect (OAuth and encrypted tokens);
2. a thin MCP client;
3. matching and filling the cart;
4. "Pleier å kjøpe";
5. the UI for each, then infrastructure, the privacy page and E2E.

Matching is a pure function, so its rules can be tested without Oda.

## Stacks Affected
- [x] Frontend
- [x] Backend
- [x] Infrastructure

## Key Decisions
- **Backend as MCP client, not the browser.** The terms require tokens on the server, and only the backend can keep them encrypted and refresh them.
- **One connection per group, used only by its creator.** This matches the user's wish for one Oda account per group while staying within s.7 (no shared tokens). Moving to "every member may use it" later would be a permission change only, if Oda allows it.
- **Dynamic client registration, stored in the database** per redirect URI. Each environment (local, prod) registers itself on first use, with no manual setup at Oda.
- **AES-GCM with a Key Vault key**, not ASP.NET Data Protection: no key ring to persist across container restarts, and one secret to rotate. Without a key the feature is off, never storing plain tokens.
- **Rules before AI for matching.** Remembered, then usual items, then whole-word search. It is predictable and free, and an uncertain item is simply asked about. An LLM fallback can be added if the rules miss too much.
- **Plain JSON-RPC instead of the C# MCP SDK** (decided in Task 2). The feature needs only `initialize` and `tools/call`; owning the HTTP calls keeps the bearer token, refresh and 401 handling in one place and adds no dependency. Each call opens a fresh session, which is fine at a few calls per user action.
- **Pending logins in memory.** They live ten minutes. A restart mid-login means trying again, which is cheaper than a table.
- **New list status `i-kurv`** instead of marking items bought: in the cart is not the same as bought. 061 made `Status` a string for exactly this.
- **Stacked on 075.** The Handleliste view, suggestions and namespace from 075 are needed, so this branch starts from `075-handleliste`. Merge 075 first.

## Risks
- **Oda can change the MCP or block the client without notice** (s.12.2). Mitigations: errors are shown, not swallowed; the tool calls sit behind `IOdaMcpClient`; the version is logged.
- **Unknown rate limits.** Mitigations: batch 10 names per search, one fill per group at a time, and handle 429 (R12).
- **Matching mistakes put the wrong product in the cart.** Mitigations: the review always shows what will be added, and the user pays in Oda after checking the cart. Uncertain items need an explicit choice.
- **The C# MCP SDK with an external bearer token.** If the SDK's OAuth handling gets in the way, plain JSON-RPC over `HttpClient` (`tools/call`) is a small fallback. Task 2 decides.
- **Testing against real Oda needs a real account.** Automated tests use fakes. A manual check with the creator's account is part of the last task.
