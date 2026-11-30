using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Features.Oda;
using RecipeApi.Tests.ShoppingList;
using Xunit;

namespace RecipeApi.Tests.Oda;

/// <summary>A fake Oda MCP server: answers initialize and tools/call, as JSON or SSE.</summary>
internal sealed class FakeMcpServer : HttpMessageHandler
{
    public List<(string Method, string? Token, string? Session, JsonElement Body)> Calls { get; } = [];
    public Func<string, JsonElement, object> ToolResult { get; set; } = (_, _) => new { };
    public bool UseSse { get; set; }
    public HashSet<string> RejectedTokens { get; } = [];
    public HttpStatusCode? FailWith { get; set; }
    public bool ToolError { get; set; }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct)).RootElement.Clone();
        var method = body.GetProperty("method").GetString()!;
        var token = request.Headers.Authorization?.Parameter;
        var session = request.Headers.TryGetValues("Mcp-Session-Id", out var s) ? s.First() : null;
        Calls.Add((method, token, session, body));

        if (token != null && RejectedTokens.Contains(token)) return new HttpResponseMessage(HttpStatusCode.Unauthorized);
        if (FailWith is { } status) return new HttpResponseMessage(status);

        if (method == "notifications/initialized") return new HttpResponseMessage(HttpStatusCode.Accepted);

        object result = method == "initialize"
            ? new { protocolVersion = "2025-06-18", capabilities = new { }, serverInfo = new { name = "fake", version = "1" } }
            : ToolError
                ? new { content = new[] { new { type = "text", text = "Varen er utsolgt" } }, isError = true }
                : new
                {
                    content = new[] { new { type = "text", text = "ignored when structured" } },
                    structuredContent = ToolResult(
                        body.GetProperty("params").GetProperty("name").GetString()!,
                        body.GetProperty("params").GetProperty("arguments")),
                };

        var json = JsonSerializer.Serialize(new { jsonrpc = "2.0", id = body.GetProperty("id").GetInt32(), result });
        var response = UseSse
            ? new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent($"event: message\ndata: {json}\n\n", Encoding.UTF8, "text/event-stream"),
            }
            : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") };
        if (method == "initialize") response.Headers.Add("Mcp-Session-Id", "session-1");
        return response;
    }

    public IEnumerable<string> ToolNames() =>
        Calls.Where(c => c.Method == "tools/call").Select(c => c.Body.GetProperty("params").GetProperty("name").GetString()!);
}

public class OdaMcpTransportTests
{
    private static readonly object Products = new
    {
        result = new[]
        {
            new { query = "melk", hasMore = false, products = new[] { new { id = 11, name = "Lettmelk 1 l" } } },
        },
    };

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task CallsTheToolInAnInitializedSession_JsonOrSse(bool sse)
    {
        var server = new FakeMcpServer { UseSse = sse, ToolResult = (_, _) => Products };

        var result = await new OdaMcpTransport(new HttpClient(server))
            .CallToolAsync("tok", "product_search", new { queries = new[] { "melk" } });

        Assert.Equal("Lettmelk 1 l", result.GetProperty("result")[0].GetProperty("products")[0].GetProperty("name").GetString());
        Assert.Equal(["initialize", "notifications/initialized", "tools/call"], server.Calls.Select(c => c.Method));
        Assert.All(server.Calls, c => Assert.Equal("tok", c.Token));
        Assert.Null(server.Calls[0].Session);
        Assert.All(server.Calls.Skip(1), c => Assert.Equal("session-1", c.Session));
    }

    [Fact]
    public async Task Unauthorized_RateLimited_AndServerError_AreTyped()
    {
        await Assert.ThrowsAsync<OdaUnauthorizedException>(() =>
            new OdaMcpTransport(new HttpClient(new FakeMcpServer { FailWith = HttpStatusCode.Unauthorized }))
                .CallToolAsync("t", "get_cart", new { }));
        await Assert.ThrowsAsync<OdaRateLimitedException>(() =>
            new OdaMcpTransport(new HttpClient(new FakeMcpServer { FailWith = HttpStatusCode.TooManyRequests }))
                .CallToolAsync("t", "get_cart", new { }));
        await Assert.ThrowsAsync<OdaUnavailableException>(() =>
            new OdaMcpTransport(new HttpClient(new FakeMcpServer { FailWith = HttpStatusCode.BadGateway }))
                .CallToolAsync("t", "get_cart", new { }));
    }

    [Fact]
    public async Task ToolError_CarriesOdasMessage()
    {
        var ex = await Assert.ThrowsAsync<OdaToolException>(() =>
            new OdaMcpTransport(new HttpClient(new FakeMcpServer { ToolError = true }))
                .CallToolAsync("t", "manipulate_cart", new { }));

        Assert.Equal("Varen er utsolgt", ex.Message);
    }
}

public sealed class OdaMcpClientTests : IDisposable
{
    private const string Callback = "https://api.test/api/oda/callback";

    private sealed class FakeOAuth : IOdaOAuthClient
    {
        public int Refreshes { get; private set; }
        public OdaOAuthException? RefreshFailure { get; set; }

        public Task<OdaClientCredentials> RegisterAsync(string redirectUri, CancellationToken ct = default) =>
            throw new NotSupportedException();
        public string BuildAuthorizeUrl(OdaClientCredentials c, string r, string s, string ch) => throw new NotSupportedException();
        public Task<OdaTokens> ExchangeCodeAsync(OdaClientCredentials c, string r, string code, string v, CancellationToken ct = default) =>
            throw new NotSupportedException();
        public Task RevokeAsync(OdaClientCredentials c, string t, CancellationToken ct = default) => Task.CompletedTask;

        public Task<OdaTokens> RefreshAsync(OdaClientCredentials client, string refreshToken, CancellationToken ct = default)
        {
            Refreshes++;
            if (RefreshFailure != null) throw RefreshFailure;
            return Task.FromResult(new OdaTokens("fresh-token", "fresh-refresh", DateTime.UtcNow.AddHours(1)));
        }
    }

    private readonly GroupTestContext _ctx = new();
    private readonly FakeMcpServer _server = new();
    private readonly FakeOAuth _oauth = new();
    private readonly OdaTokenProtector _protector = new(Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));

    public OdaMcpClientTests()
    {
        _ctx.Db.OdaClientRegistrations.Add(new OdaClientRegistration { RedirectUri = Callback, ClientId = "c1" });
        _ctx.Db.SaveChanges();
    }

    public void Dispose() => _ctx.Dispose();

    private void Connect(string accessToken = "old-token", DateTime? expiresAt = null)
    {
        _ctx.Db.OdaConnections.Add(new OdaConnection
        {
            GroupId = _ctx.GroupId,
            AccessTokenEncrypted = _protector.Protect(accessToken),
            RefreshTokenEncrypted = _protector.Protect("refresh"),
            AccessTokenExpiresAt = expiresAt ?? DateTime.UtcNow.AddHours(1),
        });
        _ctx.Db.SaveChanges();
    }

    private OdaMcpClient Client() => new(
        _ctx.Db,
        new OdaMcpTransport(new HttpClient(_server)),
        _oauth,
        new OdaClientStore(_ctx.Db, _oauth, _protector, TimeProvider.System),
        new OdaSettings { CallbackUrl = Callback, FrontendBaseUrl = "https://app.test" },
        _protector,
        TimeProvider.System);

    private Task<OdaConnection> Stored() => _ctx.Db.OdaConnections.AsNoTracking().SingleAsync();

    [Fact]
    public async Task NotConnected_RequiresReconnect() =>
        await Assert.ThrowsAsync<OdaReconnectRequiredException>(() => Client().GetCartAsync(_ctx.GroupId));

    [Fact]
    public async Task Search_ReturnsOneListPerQuery_WithAvailability()
    {
        Connect();
        _server.ToolResult = (_, args) => new
        {
            result = new object[]
            {
                new { query = "melk", hasMore = false, products = new object[]
                {
                    new { id = 11, name = "Lettmelk 1 l", price = "kr 24,90", availability = new { isAvailable = true, code = "available" } },
                    new { id = 12, name = "Helmelk 1 l", availability = new { isAvailable = false, code = "sold_out" } },
                } },
                new { query = "løk", hasMore = false, products = System.Array.Empty<object>() },
            },
        };

        var result = await Client().SearchProductsAsync(_ctx.GroupId, ["melk", "løk"], 5);

        Assert.Equal(2, result.Count);
        Assert.Equal([11L, 12L], result[0].Select(p => p.Id));
        Assert.Equal("kr 24,90", result[0][0].Price);
        Assert.True(result[0][0].IsAvailable);
        Assert.False(result[0][1].IsAvailable);
        Assert.Empty(result[1]);
        var args = _server.Calls.Last().Body.GetProperty("params").GetProperty("arguments");
        Assert.Equal(["melk", "løk"], args.GetProperty("queries").EnumerateArray().Select(q => q.GetString()));
        Assert.Equal("old-token", _server.Calls.Last().Token);
    }

    [Fact]
    public async Task Search_RejectsMoreThanTenQueries()
    {
        Connect();
        await Assert.ThrowsAsync<ArgumentException>(() =>
            Client().SearchProductsAsync(_ctx.GroupId, Enumerable.Range(0, 11).Select(i => $"q{i}").ToList(), 5));
    }

    [Fact]
    public async Task AddToCart_SendsRelativeQuantities_AndReadsTheCart()
    {
        Connect();
        _server.ToolResult = (_, _) => new
        {
            productQuantityCount = 3, totalGrossAmount = "kr 74,70",
            validationMessages = new[] { "Minstebeløp ikke nådd" }, url = "https://oda.com/no/cart/",
        };

        var cart = await Client().AddToCartAsync(_ctx.GroupId, [(11L, 2), (20L, 1)]);

        Assert.Equal(3, cart.ProductQuantityCount);
        Assert.Equal("kr 74,70", cart.TotalGrossAmount);
        Assert.Equal("https://oda.com/no/cart/", cart.Url);
        Assert.Equal(["Minstebeløp ikke nådd"], cart.ValidationMessages);
        Assert.Equal(["manipulate_cart"], _server.ToolNames());
        var operations = _server.Calls.Last().Body.GetProperty("params").GetProperty("arguments").GetProperty("operations");
        Assert.Equal(11, operations[0].GetProperty("productId").GetInt64());
        Assert.Equal(2, operations[0].GetProperty("quantity").GetInt32());
    }

    [Fact]
    public async Task ExpiredToken_IsRefreshedFirst_AndStoredEncrypted()
    {
        Connect(expiresAt: DateTime.UtcNow.AddMinutes(-1));

        await Client().GetCartAsync(_ctx.GroupId);

        Assert.Equal(1, _oauth.Refreshes);
        Assert.Equal("fresh-token", _server.Calls.Last().Token);
        var stored = await Stored();
        Assert.Equal("fresh-token", _protector.Unprotect(stored.AccessTokenEncrypted));
        Assert.DoesNotContain("fresh", stored.AccessTokenEncrypted);
    }

    [Fact]
    public async Task Unauthorized_RefreshesOnceAndRetries()
    {
        Connect();
        _server.RejectedTokens.Add("old-token");

        await Client().GetCartAsync(_ctx.GroupId);

        Assert.Equal(1, _oauth.Refreshes);
        Assert.Equal("fresh-token", _server.Calls.Last().Token);
        Assert.False((await Stored()).NeedsReconnect);
    }

    [Fact]
    public async Task UnauthorizedAfterRefresh_MarksReconnect()
    {
        Connect();
        _server.RejectedTokens.Add("old-token");
        _server.RejectedTokens.Add("fresh-token");

        await Assert.ThrowsAsync<OdaReconnectRequiredException>(() => Client().GetCartAsync(_ctx.GroupId));

        Assert.True((await Stored()).NeedsReconnect);
    }

    [Fact]
    public async Task RejectedRefreshToken_MarksReconnect_AndLaterCallsDoNotTryAgain()
    {
        Connect(expiresAt: DateTime.UtcNow.AddMinutes(-1));
        _oauth.RefreshFailure = new OdaOAuthException("invalid_grant", 400);

        await Assert.ThrowsAsync<OdaReconnectRequiredException>(() => Client().GetCartAsync(_ctx.GroupId));
        await Assert.ThrowsAsync<OdaReconnectRequiredException>(() => Client().GetCartAsync(_ctx.GroupId));

        Assert.True((await Stored()).NeedsReconnect);
        Assert.Equal(1, _oauth.Refreshes);
        Assert.Empty(_server.Calls);
    }

    [Fact]
    public async Task OdaDownDuringRefresh_IsUnavailable_NotReconnect()
    {
        Connect(expiresAt: DateTime.UtcNow.AddMinutes(-1));
        _oauth.RefreshFailure = new OdaOAuthException("down", 503);

        await Assert.ThrowsAsync<OdaUnavailableException>(() => Client().GetCartAsync(_ctx.GroupId));

        Assert.False((await Stored()).NeedsReconnect);
    }
}
