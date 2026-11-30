using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Infrastructure;

namespace RecipeApi.Features.Oda;

/// <summary>A product as Oda's tools describe it. Prices are display strings ("kr 24,90").</summary>
public record OdaProduct(
    long Id,
    string Name,
    string? Description,
    string? Price,
    string? UnitPrice,
    string? UnitName,
    string? Brand,
    string? Url,
    bool IsAvailable);

/// <summary>The cart after a change, as far as the UI needs it (spec R10).</summary>
public record OdaCart(int ProductQuantityCount, string? TotalGrossAmount, IReadOnlyList<string> ValidationMessages, string? Url);

/// <summary>The group has no usable Oda login: never connected, or refreshing failed.</summary>
public class OdaReconnectRequiredException() : Exception("Oda-koblingen må kobles til på nytt.");

/// <summary>The Oda tools this feature uses, on behalf of a group's connection (spec 076).</summary>
public interface IOdaMcpClient
{
    /// <summary>One result list per query, in query order. Oda takes 1–10 queries per call.</summary>
    Task<IReadOnlyList<IReadOnlyList<OdaProduct>>> SearchProductsAsync(int groupId, IReadOnlyList<string> queries, int size, CancellationToken ct = default);

    Task<IReadOnlyList<OdaProduct>> LikelyToBuyAsync(int groupId, CancellationToken ct = default);

    /// <summary>Adds each product with a relative quantity, in one <c>manipulate_cart</c> call.</summary>
    Task<OdaCart> AddToCartAsync(int groupId, IReadOnlyList<(long ProductId, int Quantity)> lines, CancellationToken ct = default);

    Task<OdaCart> GetCartAsync(int groupId, CancellationToken ct = default);
}

/// <summary>
/// Runs tools with the group's stored token: refreshes it when it is about to expire or
/// when Oda answers 401, and marks the connection <c>NeedsReconnect</c> when refreshing
/// fails (spec R4).
/// </summary>
public sealed class OdaMcpClient(
    RecipeDbContext db,
    OdaMcpTransport transport,
    IOdaOAuthClient oauth,
    OdaClientStore clients,
    OdaSettings settings,
    OdaTokenProtector protector,
    TimeProvider time) : IOdaMcpClient
{
    public const int MaxQueriesPerSearch = 10;

    public async Task<IReadOnlyList<IReadOnlyList<OdaProduct>>> SearchProductsAsync(
        int groupId, IReadOnlyList<string> queries, int size, CancellationToken ct = default)
    {
        if (queries.Count == 0) return [];
        if (queries.Count > MaxQueriesPerSearch)
            throw new ArgumentException($"Oda takes at most {MaxQueriesPerSearch} queries per search.", nameof(queries));

        var result = await CallAsync(groupId, "product_search",
            new { queries, size = Math.Clamp(size, 1, 20), intent = "The user is filling their cart from a shopping list." }, ct);

        // One group per query; matched by the echoed query, falling back to position.
        var groups = Array(result, "result").ToList();
        return queries.Select((query, i) =>
        {
            var group = groups.FirstOrDefault(g => Str(g, "query") == query);
            if (group.ValueKind != JsonValueKind.Object && i < groups.Count) group = groups[i];
            return (IReadOnlyList<OdaProduct>)(group.ValueKind == JsonValueKind.Object
                ? Array(group, "products").Select(ToProduct).ToList()
                : []);
        }).ToList();
    }

    public async Task<IReadOnlyList<OdaProduct>> LikelyToBuyAsync(int groupId, CancellationToken ct = default)
    {
        var result = await CallAsync(groupId, "likely_to_buy",
            new { intent = "The user wants to see the groceries they usually buy." }, ct);
        return Array(result, "result").Select(ToProduct).ToList();
    }

    public async Task<OdaCart> AddToCartAsync(int groupId, IReadOnlyList<(long ProductId, int Quantity)> lines, CancellationToken ct = default)
    {
        var operations = lines.Select(l => new { productId = l.ProductId, quantity = l.Quantity }).ToArray();
        var result = await CallAsync(groupId, "manipulate_cart",
            new { operations, intent = "The user is adding their shopping list to the cart." }, ct);
        return ToCart(result);
    }

    public async Task<OdaCart> GetCartAsync(int groupId, CancellationToken ct = default) =>
        ToCart(await CallAsync(groupId, "get_cart", new { intent = "The user wants to see their cart." }, ct));

    // ── Token handling ─────────────────────────────────────────────────────

    private async Task<JsonElement> CallAsync(int groupId, string tool, object arguments, CancellationToken ct)
    {
        var connection = await db.OdaConnections.FirstOrDefaultAsync(c => c.GroupId == groupId, ct);
        if (connection == null || connection.NeedsReconnect || !protector.IsEnabled)
            throw new OdaReconnectRequiredException();

        if (connection.AccessTokenExpiresAt <= time.GetUtcNow().UtcDateTime)
            await RefreshAsync(connection, ct);

        try
        {
            return await transport.CallToolAsync(protector.Unprotect(connection.AccessTokenEncrypted), tool, arguments, ct);
        }
        catch (OdaUnauthorizedException)
        {
            // The token may have been revoked or expired early: one refresh, one retry.
            await RefreshAsync(connection, ct);
            try
            {
                return await transport.CallToolAsync(protector.Unprotect(connection.AccessTokenEncrypted), tool, arguments, ct);
            }
            catch (OdaUnauthorizedException)
            {
                await MarkNeedsReconnectAsync(connection, ct);
                throw new OdaReconnectRequiredException();
            }
        }
    }

    private async Task RefreshAsync(OdaConnection connection, CancellationToken ct)
    {
        var client = settings.CallbackUrl == null ? null : await clients.FindAsync(settings.CallbackUrl, ct);
        if (client == null)
        {
            await MarkNeedsReconnectAsync(connection, ct);
            throw new OdaReconnectRequiredException();
        }

        OdaTokens tokens;
        try
        {
            tokens = await oauth.RefreshAsync(client, protector.Unprotect(connection.RefreshTokenEncrypted), ct);
        }
        catch (OdaOAuthException ex) when (ex.StatusCode is 400 or 401)
        {
            // invalid_grant: the refresh token is revoked or expired; only a new login helps.
            await MarkNeedsReconnectAsync(connection, ct);
            throw new OdaReconnectRequiredException();
        }
        catch (OdaOAuthException ex)
        {
            throw new OdaUnavailableException("Fikk ikke fornyet Oda-innloggingen.", ex);
        }

        connection.AccessTokenEncrypted = protector.Protect(tokens.AccessToken);
        connection.RefreshTokenEncrypted = protector.Protect(tokens.RefreshToken);
        connection.AccessTokenExpiresAt = tokens.ExpiresAt;
        await db.SaveChangesAsync(ct);
    }

    private async Task MarkNeedsReconnectAsync(OdaConnection connection, CancellationToken ct)
    {
        connection.NeedsReconnect = true;
        await db.SaveChangesAsync(ct);
    }

    // ── Reading results ────────────────────────────────────────────────────

    private static IEnumerable<JsonElement> Array(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object
        && element.TryGetProperty(name, out var value)
        && value.ValueKind == JsonValueKind.Array
            ? value.EnumerateArray()
            : [];

    private static string? Str(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object
        && element.TryGetProperty(name, out var value)
        && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static OdaProduct ToProduct(JsonElement p)
    {
        // Search results may omit availability; a product without it is treated as available.
        var available = !p.TryGetProperty("availability", out var availability)
            || availability.ValueKind != JsonValueKind.Object
            || !availability.TryGetProperty("isAvailable", out var flag)
            || flag.ValueKind != JsonValueKind.False;

        return new OdaProduct(
            p.TryGetProperty("id", out var id) && id.TryGetInt64(out var value) ? value : 0,
            Str(p, "name") ?? "",
            Str(p, "description"),
            Str(p, "price"),
            Str(p, "unitPrice"),
            Str(p, "unitName"),
            Str(p, "brand"),
            Str(p, "url"),
            available);
    }

    private static OdaCart ToCart(JsonElement cart) => new(
        cart.TryGetProperty("productQuantityCount", out var count) && count.TryGetInt32(out var n) ? n : 0,
        Str(cart, "totalGrossAmount"),
        Array(cart, "validationMessages").Where(v => v.ValueKind == JsonValueKind.String).Select(v => v.GetString()!).ToList(),
        Str(cart, "url"));
}
