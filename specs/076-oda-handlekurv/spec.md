# Feature: Oda-handlekurv fra handlelisten

## Summary
A group can connect one Oda account. Its creator then fills the Oda cart from the Handleliste in a few taps: each item is matched to an Oda product (remembered choices first, automatic matches next), and only new, uncertain items need a decision. The list also suggests the household's usual Oda items ("Pleier å kjøpe").

## Motivation
The Handleliste (075) says what to buy, but ordering from Oda still means searching for every item by hand. Oda has an official MCP server that can search products, read the user's usual items and fill the cart, with the user's consent. Feature 061 named this as the long-term goal.

## Background: Oda MCP (verified 2026-11-30)
- Server `https://oda.com/mcp` (v2.4.0, streamable HTTP, 25 tools). Unauthenticated calls get `401` with `resource_metadata` pointing at the OAuth setup.
- OAuth 2.1 at `https://oda.com/o`:
  - authorization code with PKCE (S256), scope `mcp`, refresh tokens and a revocation endpoint;
  - dynamic client registration at `/o/register/`, with confidential clients allowed (`client_secret_post`).
- Tools this feature uses (schemas from `https://oda.com/mcp/manifest/`):
  - `product_search`: 1–10 `queries`, `size` ≤ 20. Each product has `id`, `name`, `description`, `price`, `unitPrice`, `unitName`, `brand`, `url` and `availability.code`.
  - `likely_to_buy`: the user's staples and regular items, as products.
  - `manipulate_cart`: `operations[]` of `{ productId, quantity }`. The quantity is relative (it adds to what is in the cart).
  - `get_cart`: lines, totals with `productDiscounts`, `validationMessages` and the cart `url`.
- Checkout and payment are not available through MCP. The user pays in Oda's shop through the cart `url`.
- **No offers ("tilbud") tool exists.** Products have only a current price and a unit price, with no "before" price.
- Developer terms (24 Nov 2026), and how this feature meets them:

  | Term | How this feature meets it |
  |---|---|
  | Building without approval is allowed (s.3.1); filling the cart is an allowed use (s.6) | Builds the cart only; no checkout |
  | Tokens on the server, encrypted, never in the browser or logs (s.5.1) | R4 |
  | "Store only what the feature needs", delete within 30 days of disconnect (s.4.4) | R5, R13 |
  | No sharing of one account's tokens between several people (s.7) | R2: only the group creator uses the connection |
  | Published privacy policy (s.4.1) | R14 |
  | "Works with Oda" only in plain text; Oda not in the app's name (s.9) | UI wording |
  | Rate limits are per client and per user, with no numbers (s.10) | R12 |

## Requirements

### Connection (groups page)
- **R1** The group page `/grupper/[id]` gets an "Oda" section. Only the group creator (`Group.OwnerId`) sees "Koble til Oda". It starts Oda's login, and after consent the browser returns to the group page with the section showing "Koblet til Oda".
- **R2** Only the group creator can connect, disconnect, fill the cart and see "Pleier å kjøpe". Other members see "Koblet til Oda via {creator}" and nothing to press. This keeps one Oda login used by one person (terms s.7).
- **R3** "Koble fra" revokes the token at Oda and deletes everything stored for the connection (R5).
- **R4** Tokens are stored only in the backend, encrypted at rest, and never sent to the browser or logged. The access token is refreshed with the refresh token when it expires. If refresh fails, the connection shows "Må kobles til på nytt".
- **R5** Stored per group: the encrypted tokens and their expiry, who connected and when, and the product choices (R8). Disconnecting deletes all of it.

### Fill the cart (Handleliste)
- **R6** For the group creator, with Oda connected, the Handleliste shows "Legg i Oda-handlekurven" when there are open items. It opens a review that matches every open item to an Oda product.
- **R7** Matching, per item, in this order:
  1. **Remembered:** the group chose a product for this normalized name before. Used as is, without a search; if it has become unavailable, Oda says so when it is added (R11).
  2. **Usual item:** one of `likely_to_buy` whose name contains the item's normalized name as a whole word. Used, and marked "automatisk".
  3. **Search:** `product_search` for the item name. The first available hit whose name contains the item name as a whole word is used and marked "automatisk". Otherwise the item is **uncertain**, with the top 5 available hits to pick from.
  4. Nothing found: **ikke funnet**, and the item is left out.

  Items are batched, 10 names per `product_search` call.
- **R8** The review shows uncertain items first, each needing a choice, then the automatic ones, then the remembered ones (collapsed). Any line can be changed to another hit or left out. When sent, the choice for every sent item is remembered for the group, keyed by normalized name.
- **R9** Quantity: when the list item and the product both state a size in a comparable unit (g/kg, ml/dl/l or stk), the quantity is the number of packs needed, rounded up (e.g. "2 l" with a 1 l product makes 2). Otherwise it is 1. It can be changed in the review.
- **R10** "Legg i handlekurven" adds the lines with one `manipulate_cart` call. It then shows:
  - how many products were added and the cart total;
  - Oda's `validationMessages`, if any;
  - a link "Åpne handlekurven hos Oda", which is where the user pays.

  Sent items move to a new list section, "I Oda-handlekurven" (status `i-kurv`). They are not sent again and are cleared like bought items.
- **R11** Errors are shown in Norwegian, and nothing is marked `i-kurv` unless Oda accepted it. A rejected login (401) asks for a reconnect; an unavailable product is reported per line.
- **R12** At most one fill per group at a time, and a 429 from Oda shows "Oda ber oss vente litt".

### Usual items
- **R13** For the group creator, the Handleliste shows "Pleier å kjøpe": `likely_to_buy` products that are not already on the list. Each has "Legg på listen", which adds the product name as a manual item. When it is later sent to the cart, its product is remembered. Nothing from `likely_to_buy` is stored; it is fetched when the list opens.

### Privacy
- **R14** A public page `/personvern` describes what mathjul stores, including the Oda data from R5. It describes how to disconnect and says that Oda access can also be revoked at Oda. Oda requires such a policy (terms s.4.1).

## Design

### Data Model
```csharp
public class OdaConnection            // one per group
{
    public int GroupId { get; set; }  // PK and FK, cascade
    public int ConnectedByUserId { get; set; }
    public string AccessTokenEncrypted { get; set; }
    public string RefreshTokenEncrypted { get; set; }
    public DateTime AccessTokenExpiresAt { get; set; }
    public DateTime ConnectedAt { get; set; }
    public bool NeedsReconnect { get; set; }
}

public class OdaProductChoice         // remembered matches (R8)
{
    public int Id { get; set; }
    public int GroupId { get; set; }  // FK, cascade; unique (GroupId, NormalizedName)
    public string NormalizedName { get; set; }
    public long ProductId { get; set; }
    public string ProductName { get; set; }
    public DateTime UpdatedAt { get; set; }
}

public class OdaClientRegistration    // our dynamic registration, one per redirect URI
{
    public int Id { get; set; }
    public string RedirectUri { get; set; }   // unique
    public string ClientId { get; set; }
    public string ClientSecretEncrypted { get; set; }
}
```
- Pending logins (state, PKCE verifier, group and user, ten-minute expiry) are kept in `IMemoryCache`. A login that started before a restart simply has to be done again.
- `ShoppingListStatuses` gains `i-kurv`.
- Token encryption uses AES-GCM with a 256-bit key from configuration `Oda:TokenEncryptionKey`: Key Vault in production, user-secrets locally. Without the key, the Oda feature is turned off (status says so) rather than storing tokens in plain text.

### API Changes
All under `/api/groups/{groupId}/oda`. Members only; actions marked creator are for the group creator only (403 otherwise).

| Method | Route | Who | Description |
|---|---|---|---|
| GET | `/oda` | member | `{ enabled, connected, connectedByName, connectedAt, needsReconnect, canManage }` |
| POST | `/oda/connect` | creator | Returns `{ authorizeUrl }`; the frontend sends the browser there |
| DELETE | `/oda` | creator | Revoke at Oda, delete the connection and choices |
| POST | `/oda/cart/preview` | creator | Matches the open list items (R7, R9) |
| POST | `/oda/cart` | creator | `{ lines: [{ itemId, productId, quantity }] }`: fill the cart, remember the choices, mark items `i-kurv` |
| GET | `/oda/usual` | creator | `likely_to_buy` minus what is on the list (R13) |

Plus `GET /api/oda/callback?code&state` (unauthenticated browser redirect). It matches `state` to a pending login, exchanges the code, stores the tokens, and redirects to `/grupper/{id}?oda=tilkoblet` (or `?oda=feil`).

### Backend structure
- `Features/Oda/`:
  - `OdaOAuthClient`: registration, authorize URL, token exchange, refresh and revoke, via `HttpClient`.
  - `OdaTokenProtector`: AES-GCM.
  - `OdaMcpClient`: calls the tools with the bearer token, refreshing on expiry or 401. It uses the official C# MCP SDK (`ModelContextProtocol`) over streamable HTTP.
  - `OdaMatcher` (pure): rules R7 and R9, unit-tested.
  - `OdaController` and `OdaCallbackController`.
- `IOdaMcpClient` and `IOdaOAuthClient` are interfaces, so tests use fakes and never call Oda.

### UI Changes
- `/grupper/[id]`: `OdaSection`, with the connect, disconnect and status states and the `?oda=` result message.
- Handleliste: the "Legg i Oda-handlekurven" button; `OdaCartReview` (a modal with the three groups from R8, product pickers and quantity steppers, then a result with the cart link); an "I Oda-handlekurven" section; and a `UsualItems` section ("Pleier å kjøpe").
- `/personvern` page, public in `middleware.ts`, linked from the Oda section.

### Infrastructure
- Key Vault secret `Oda--TokenEncryptionKey`, passed to the API container like the other secrets.
- `Oda:CallbackUrl` per environment: the API's public URL plus `/api/oda/callback`.

## Out of Scope
- Tilbud: Oda's MCP has no offers or "before" prices. To revisit if Oda adds them (we can ask tech@oda.com or use Oda's `feedback` tool).
- Storing order history (`get_orders`); `likely_to_buy` covers the usual items.
- Checkout, payment and delivery-slot booking.
- Syncing with Oda's own shopping or dinner lists.
- Several Oda accounts per group, and other members using the connection (terms s.7).
- AI-based matching. The rules in R7 come first; an LLM fallback can come later if they miss too much.

## Open Questions
- None blocking. Decided with the user: one Oda account per group, used only by the group creator; remembered choices go in automatically and only new, uncertain items are asked about; no stored order history; tilbud waits for Oda.
