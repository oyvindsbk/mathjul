# Tasks: Oda-handlekurv fra handlelisten

## Tasks

- [x] Task 1: Connection backend (R1–R5).
  - Add `OdaConnection` and `OdaClientRegistration` with a migration, and `OdaTokenProtector` (AES-GCM, `Oda:TokenEncryptionKey`).
  - `OdaOAuthClient`: dynamic registration, authorize URL with PKCE, token exchange, refresh, revoke.
  - Endpoints: `GET /oda`, `POST /oda/connect`, `DELETE /oda`, and `GET /api/oda/callback`, with the creator check.
  - xUnit with a fake HTTP handler: the creator-only rule, the state check and expiry, encrypted storage (no plain token in the database), disconnect deleting everything, feature off without a key.
  - Gate: build and test.
- [x] Task 2: MCP client.
  - `IOdaMcpClient` with `SearchProducts`, `LikelyToBuy`, `AddToCart` and `GetCart`, over the C# MCP SDK (or JSON-RPC if the SDK fights the bearer token).
  - Refresh on expiry or 401; set `NeedsReconnect` when refresh fails.
  - Typed DTOs for the tool results.
  - Tests with a fake MCP endpoint.
  - Gate: build and test.
- [x] Task 3: Matching and filling the cart (R7–R12).
  - `OdaMatcher` (pure): the rules, whole-word checks, size parsing and pack count.
  - `OdaProductChoice` with a migration, and the `i-kurv` status.
  - `POST /oda/cart/preview` and `POST /oda/cart` (one fill per group at a time, 429 handling).
  - Tests for every matching rule, the quantity math, and partial failure (nothing marked `i-kurv` that Oda rejected).
  - Gate: build and test.
- [x] Task 4: `GET /oda/usual` (R13) with tests. Gate: build and test.
- [ ] Task 5: Groups page Oda section (R1–R3). `oda.service.ts`, `OdaSection` (creator vs member states, the `?oda=` message, reconnect), and the `/personvern` page with its public route (R14). Gate: lint, tsc, build.
- [ ] Task 6: Handleliste with Oda (R6–R13).
  - The "Legg i Oda-handlekurven" button.
  - `OdaCartReview`: uncertain, automatic and remembered groups, pickers, quantities, the result with the cart link.
  - The "I Oda-handlekurven" list section, and `UsualItems` ("Pleier å kjøpe").
  - Gate: lint, tsc, build.
- [ ] Task 7: Infrastructure.
  - Key Vault secret `Oda--TokenEncryptionKey` and the `Oda:CallbackUrl` setting in Bicep for the API container.
  - Local setup notes: user-secrets key, callback on localhost.
  - Gate: `az bicep build`.
- [ ] Task 8: E2E with a mocked API.
  - The connect button only for the creator, and the member view.
  - A review with uncertain and automatic items, then sending, the cart link and the `i-kurv` section.
  - "Pleier å kjøpe" adding to the list.
  - Then a manual check against real Oda with the creator's account.
  - Gate: full inner loop.
