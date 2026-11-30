using System.Net;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using RecipeApi.Features.Auth;
using RecipeApi.Features.Groups;
using RecipeApi.Features.Oda;
using RecipeApi.Tests.ShoppingList;
using Xunit;

namespace RecipeApi.Tests.Oda;

public class OdaTokenProtectorTests
{
    private static readonly string Key = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));

    [Fact]
    public void RoundTrips_AndNeverStoresThePlaintext()
    {
        var protector = new OdaTokenProtector(Key);

        var stored = protector.Protect("secret-access-token");

        Assert.DoesNotContain("secret-access-token", stored);
        Assert.StartsWith("v1.", stored);
        Assert.Equal("secret-access-token", protector.Unprotect(stored));
    }

    [Fact]
    public void SameInput_GivesDifferentCiphertext() =>
        Assert.NotEqual(new OdaTokenProtector(Key).Protect("x"), new OdaTokenProtector(Key).Protect("x"));

    [Fact]
    public void TamperedCiphertext_IsRejected()
    {
        var protector = new OdaTokenProtector(Key);
        var stored = protector.Protect("token");
        var bytes = Convert.FromBase64String(stored[3..]);
        bytes[^1] ^= 1;

        Assert.ThrowsAny<CryptographicException>(() => protector.Unprotect("v1." + Convert.ToBase64String(bytes)));
    }

    [Fact]
    public void AnotherKey_CannotDecrypt() =>
        Assert.ThrowsAny<CryptographicException>(() =>
            new OdaTokenProtector(Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)))
                .Unprotect(new OdaTokenProtector(Key).Protect("token")));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not base64!")]
    [InlineData("c2hvcnQ=")] // valid base64, but not 32 bytes
    public void MissingOrInvalidKey_DisablesIt(string? key)
    {
        var protector = new OdaTokenProtector(key);

        Assert.False(protector.IsEnabled);
        Assert.Throws<InvalidOperationException>(() => protector.Protect("token"));
    }
}

public class OdaPendingLoginsTests
{
    private static OdaPendingLogins Logins() => new(new MemoryCache(new MemoryCacheOptions()));

    [Fact]
    public void Take_ReturnsTheLoginOnce()
    {
        var logins = Logins();
        var (state, _) = logins.Start(groupId: 4, userId: 9);

        var login = logins.Take(state);

        Assert.Equal(4, login!.GroupId);
        Assert.Equal(9, login.UserId);
        Assert.Null(logins.Take(state));
    }

    [Fact]
    public void UnknownOrMissingState_IsNull()
    {
        Assert.Null(Logins().Take("made-up"));
        Assert.Null(Logins().Take(null));
    }

    [Fact]
    public void Challenge_IsTheS256OfTheVerifier()
    {
        var logins = Logins();
        var (state, challenge) = logins.Start(1, 1);
        var verifier = logins.Take(state)!.CodeVerifier;

        var expected = Convert.ToBase64String(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');
        Assert.Equal(expected, challenge);
        Assert.InRange(verifier.Length, 43, 128); // RFC 7636
    }
}

/// <summary>The real OAuth client against a recording fake of Oda's endpoints.</summary>
public class OdaOAuthClientTests
{
    private sealed class FakeOda : HttpMessageHandler
    {
        public List<(HttpMethod Method, string Url, string Body)> Requests { get; } = [];
        public Func<HttpRequestMessage, HttpResponseMessage> Respond { get; set; } =
            _ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}") };

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var body = request.Content == null ? "" : await request.Content.ReadAsStringAsync(ct);
            Requests.Add((request.Method, request.RequestUri!.ToString(), body));
            return Respond(request);
        }
    }

    private static HttpResponseMessage Json(string json, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private static Dictionary<string, string> Form(string body) =>
        body.Split('&', StringSplitOptions.RemoveEmptyEntries)
            .Select(p => p.Split('=', 2))
            .ToDictionary(p => WebUtility.UrlDecode(p[0]), p => WebUtility.UrlDecode(p[1]));

    private static readonly OdaClientCredentials Client = new("client-1", "s3cret");

    [Fact]
    public async Task Register_PostsAConfidentialCodeClient()
    {
        var oda = new FakeOda { Respond = _ => Json("""{"client_id":"abc","client_secret":"def"}""") };
        var client = new OdaOAuthClient(new HttpClient(oda), TimeProvider.System);

        var result = await client.RegisterAsync("https://api.test/api/oda/callback");

        Assert.Equal(new OdaClientCredentials("abc", "def"), result);
        var (method, url, body) = Assert.Single(oda.Requests);
        Assert.Equal(HttpMethod.Post, method);
        Assert.Equal(OdaSettings.RegistrationEndpoint, url);
        Assert.Contains("\"redirect_uris\":[\"https://api.test/api/oda/callback\"]", body);
        Assert.Contains("\"token_endpoint_auth_method\":\"client_secret_post\"", body);
        Assert.Contains("\"refresh_token\"", body);
    }

    [Fact]
    public void AuthorizeUrl_HasPkceStateScopeAndResource()
    {
        var url = new OdaOAuthClient(new HttpClient(new FakeOda()), TimeProvider.System)
            .BuildAuthorizeUrl(Client, "https://api.test/cb", "st&ate", "chal");

        Assert.StartsWith(OdaSettings.AuthorizeEndpoint + "?", url);
        var query = Form(url[(url.IndexOf('?') + 1)..]);
        Assert.Equal("code", query["response_type"]);
        Assert.Equal("client-1", query["client_id"]);
        Assert.Equal("https://api.test/cb", query["redirect_uri"]);
        Assert.Equal("st&ate", query["state"]);
        Assert.Equal("chal", query["code_challenge"]);
        Assert.Equal("S256", query["code_challenge_method"]);
        Assert.Equal("mcp", query["scope"]);
        Assert.Equal(OdaSettings.McpResource, query["resource"]);
        Assert.DoesNotContain("s3cret", url);
    }

    [Fact]
    public async Task ExchangeCode_SendsVerifierAndResource_AndComputesExpiry()
    {
        var oda = new FakeOda { Respond = _ => Json("""{"access_token":"at","refresh_token":"rt","expires_in":3600}""") };
        var before = DateTime.UtcNow;

        var tokens = await new OdaOAuthClient(new HttpClient(oda), TimeProvider.System)
            .ExchangeCodeAsync(Client, "https://api.test/cb", "the-code", "the-verifier");

        Assert.Equal("at", tokens.AccessToken);
        Assert.Equal("rt", tokens.RefreshToken);
        Assert.InRange(tokens.ExpiresAt, before.AddMinutes(58), before.AddMinutes(60));
        var (_, url, body) = Assert.Single(oda.Requests);
        Assert.Equal(OdaSettings.TokenEndpoint, url);
        var form = Form(body);
        Assert.Equal("authorization_code", form["grant_type"]);
        Assert.Equal("the-code", form["code"]);
        Assert.Equal("the-verifier", form["code_verifier"]);
        Assert.Equal("https://api.test/cb", form["redirect_uri"]);
        Assert.Equal(OdaSettings.McpResource, form["resource"]);
        Assert.Equal("client-1", form["client_id"]);
        Assert.Equal("s3cret", form["client_secret"]);
    }

    [Fact]
    public async Task Refresh_KeepsTheOldRefreshTokenWhenOdaDoesNotRotateIt()
    {
        var oda = new FakeOda { Respond = _ => Json("""{"access_token":"new-at","expires_in":600}""") };

        var tokens = await new OdaOAuthClient(new HttpClient(oda), TimeProvider.System).RefreshAsync(Client, "old-rt");

        Assert.Equal("new-at", tokens.AccessToken);
        Assert.Equal("old-rt", tokens.RefreshToken);
        Assert.Equal("refresh_token", Form(oda.Requests.Single().Body)["grant_type"]);
    }

    [Fact]
    public async Task ErrorStatus_ThrowsWithTheStatusCode()
    {
        var oda = new FakeOda { Respond = _ => Json("""{"error":"invalid_grant"}""", HttpStatusCode.BadRequest) };

        var ex = await Assert.ThrowsAsync<OdaOAuthException>(() =>
            new OdaOAuthClient(new HttpClient(oda), TimeProvider.System).RefreshAsync(Client, "rt"));

        Assert.Equal(400, ex.StatusCode);
        Assert.DoesNotContain("rt", ex.Message);
    }

    [Fact]
    public async Task Revoke_PostsTheTokenWithClientCredentials()
    {
        var oda = new FakeOda();

        await new OdaOAuthClient(new HttpClient(oda), TimeProvider.System).RevokeAsync(Client, "rt");

        var (_, url, body) = Assert.Single(oda.Requests);
        Assert.Equal(OdaSettings.RevokeEndpoint, url);
        Assert.Equal("rt", Form(body)["token"]);
        Assert.Equal("client-1", Form(body)["client_id"]);
    }
}

/// <summary>Connect, callback, status and disconnect, with a fake Oda behind <see cref="IOdaOAuthClient"/>.</summary>
public sealed class OdaConnectionEndpointTests : IDisposable
{
    private const string Callback = "https://api.test/api/oda/callback";
    private const string Frontend = "https://app.test";
    private const string SecondMemberEmail = "second@example.com";

    private sealed class FakeOAuth : IOdaOAuthClient
    {
        public int Registrations { get; private set; }
        public List<string> Revoked { get; } = [];
        public List<(string Code, string Verifier)> Exchanges { get; } = [];
        public bool FailExchange { get; set; }

        public Task<OdaClientCredentials> RegisterAsync(string redirectUri, CancellationToken ct = default)
        {
            Registrations++;
            return Task.FromResult(new OdaClientCredentials("client-1", "client-secret"));
        }

        public string BuildAuthorizeUrl(OdaClientCredentials client, string redirectUri, string state, string codeChallenge) =>
            $"https://oda.test/authorize?state={state}&client_id={client.ClientId}";

        public Task<OdaTokens> ExchangeCodeAsync(OdaClientCredentials client, string redirectUri, string code, string codeVerifier, CancellationToken ct = default)
        {
            Exchanges.Add((code, codeVerifier));
            if (FailExchange) throw new OdaOAuthException("nei", 400);
            return Task.FromResult(new OdaTokens("plain-access", "plain-refresh", DateTime.UtcNow.AddHours(1)));
        }

        public Task<OdaTokens> RefreshAsync(OdaClientCredentials client, string refreshToken, CancellationToken ct = default) =>
            throw new NotSupportedException();

        public Task RevokeAsync(OdaClientCredentials client, string token, CancellationToken ct = default)
        {
            Revoked.Add(token);
            return Task.CompletedTask;
        }
    }

    private readonly GroupTestContext _ctx = new();
    private readonly FakeOAuth _oauth = new();
    private readonly OdaPendingLogins _logins = new(new MemoryCache(new MemoryCacheOptions()));
    private readonly OdaTokenProtector _protector = new(Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
    private readonly int _secondMemberId;

    public OdaConnectionEndpointTests()
    {
        // The context's member created the group; this one only belongs to it.
        var second = new User { Email = SecondMemberEmail, DisplayName = "Andre" };
        _ctx.Db.Users.Add(second);
        _ctx.Db.SaveChanges();
        _ctx.Db.GroupMembers.Add(new GroupMember { GroupId = _ctx.GroupId, UserId = second.Id });
        _ctx.Db.SaveChanges();
        _secondMemberId = second.Id;
    }

    public void Dispose() => _ctx.Dispose();

    private OdaSettings Settings(bool configured = true) =>
        configured ? new OdaSettings { CallbackUrl = Callback, FrontendBaseUrl = Frontend } : new OdaSettings();

    private OdaClientStore Store() => new(_ctx.Db, _oauth, _protector, TimeProvider.System);

    private OdaController Controller(string? email = GroupTestContext.MemberEmail, bool configured = true) =>
        GroupTestContext.WithCaller(
            new OdaController(_ctx.Db, Settings(configured), _protector, Store(), _oauth, _logins,
                NullLogger<OdaController>.Instance),
            email);

    private OdaCallbackController CallbackController() =>
        new(_ctx.Db, Settings(), _protector, Store(), _oauth, _logins, TimeProvider.System,
            NullLogger<OdaCallbackController>.Instance);

    private static T Value<T>(ActionResult<T> result) => (T)Assert.IsType<OkObjectResult>(result.Result).Value!;

    private static string StateFrom(string authorizeUrl) =>
        WebUtility.UrlDecode(authorizeUrl.Split("state=")[1].Split('&')[0]);

    /// <summary>Runs connect plus a successful callback, as the creator.</summary>
    private async Task ConnectAsync()
    {
        var url = Value(await Controller().Connect(_ctx.GroupId, default)).AuthorizeUrl;
        await CallbackController().Callback("code-1", StateFrom(url), null, default);
    }

    // ── Status ─────────────────────────────────────────────────────────────

    [Fact]
    public async Task Status_CreatorCanManage_MemberCannot_OutsiderIsForbidden()
    {
        Assert.True(Value(await Controller().GetStatus(_ctx.GroupId)).CanManage);
        Assert.False(Value(await Controller(SecondMemberEmail).GetStatus(_ctx.GroupId)).CanManage);
        var outsider = await Controller(GroupTestContext.OutsiderEmail).GetStatus(_ctx.GroupId);
        Assert.Equal(403, Assert.IsType<ObjectResult>(outsider.Result).StatusCode);
    }

    [Fact]
    public async Task Status_ReportsWhetherTheServerIsConfigured()
    {
        Assert.True(Value(await Controller().GetStatus(_ctx.GroupId)).Enabled);
        Assert.False(Value(await Controller(configured: false).GetStatus(_ctx.GroupId)).Enabled);
    }

    // ── Connect ────────────────────────────────────────────────────────────

    [Fact]
    public async Task Connect_OnlyTheCreator()
    {
        var member = await Controller(SecondMemberEmail).Connect(_ctx.GroupId, default);
        var outsider = await Controller(GroupTestContext.OutsiderEmail).Connect(_ctx.GroupId, default);

        Assert.Equal(403, Assert.IsType<ObjectResult>(member.Result).StatusCode);
        Assert.Equal(403, Assert.IsType<ObjectResult>(outsider.Result).StatusCode);
        Assert.Equal(0, _oauth.Registrations);
    }

    [Fact]
    public async Task Connect_WithoutConfiguration_Is503()
    {
        var result = await Controller(configured: false).Connect(_ctx.GroupId, default);

        Assert.Equal(503, Assert.IsType<ObjectResult>(result.Result).StatusCode);
    }

    [Fact]
    public async Task Connect_RegistersOnce_AndStoresTheSecretEncrypted()
    {
        await Controller().Connect(_ctx.GroupId, default);
        await Controller().Connect(_ctx.GroupId, default);

        Assert.Equal(1, _oauth.Registrations);
        var registration = await _ctx.Db.OdaClientRegistrations.SingleAsync();
        Assert.Equal(Callback, registration.RedirectUri);
        Assert.DoesNotContain("client-secret", registration.ClientSecretEncrypted);
        Assert.Equal("client-secret", _protector.Unprotect(registration.ClientSecretEncrypted!));
    }

    // ── Callback ───────────────────────────────────────────────────────────

    [Fact]
    public async Task Callback_StoresEncryptedTokens_AndRedirectsToTheGroup()
    {
        var url = Value(await Controller().Connect(_ctx.GroupId, default)).AuthorizeUrl;

        var result = await CallbackController().Callback("code-1", StateFrom(url), null, default);

        Assert.Equal($"{Frontend}/grupper/{_ctx.GroupId}?oda=tilkoblet", Assert.IsType<RedirectResult>(result).Url);
        var connection = await _ctx.Db.OdaConnections.SingleAsync();
        Assert.Equal(_ctx.GroupId, connection.GroupId);
        Assert.DoesNotContain("plain-access", connection.AccessTokenEncrypted);
        Assert.DoesNotContain("plain-refresh", connection.RefreshTokenEncrypted);
        Assert.Equal("plain-access", _protector.Unprotect(connection.AccessTokenEncrypted));
        Assert.Equal("code-1", Assert.Single(_oauth.Exchanges).Code);

        var status = Value(await Controller(SecondMemberEmail).GetStatus(_ctx.GroupId));
        Assert.True(status.Connected);
        Assert.Equal("Member", status.ConnectedByName);
    }

    [Fact]
    public async Task Callback_StateWorksOnlyOnce()
    {
        var state = StateFrom(Value(await Controller().Connect(_ctx.GroupId, default)).AuthorizeUrl);
        await CallbackController().Callback("code-1", state, null, default);

        var replay = await CallbackController().Callback("code-2", state, null, default);

        Assert.Equal($"{Frontend}/grupper?oda=utlopt", Assert.IsType<RedirectResult>(replay).Url);
        Assert.Single(_oauth.Exchanges);
    }

    [Fact]
    public async Task Callback_UnknownState_StoresNothing()
    {
        var result = await CallbackController().Callback("code-1", "forged", null, default);

        Assert.Equal($"{Frontend}/grupper?oda=utlopt", Assert.IsType<RedirectResult>(result).Url);
        Assert.Empty(_ctx.Db.OdaConnections);
        Assert.Empty(_oauth.Exchanges);
    }

    [Fact]
    public async Task Callback_UserDeclinedAtOda_IsAvbrutt()
    {
        var state = StateFrom(Value(await Controller().Connect(_ctx.GroupId, default)).AuthorizeUrl);

        var result = await CallbackController().Callback(null, state, "access_denied", default);

        Assert.EndsWith("?oda=avbrutt", Assert.IsType<RedirectResult>(result).Url);
        Assert.Empty(_ctx.Db.OdaConnections);
    }

    [Fact]
    public async Task Callback_FailedExchange_IsFeil()
    {
        _oauth.FailExchange = true;
        var state = StateFrom(Value(await Controller().Connect(_ctx.GroupId, default)).AuthorizeUrl);

        var result = await CallbackController().Callback("code-1", state, null, default);

        Assert.EndsWith("?oda=feil", Assert.IsType<RedirectResult>(result).Url);
        Assert.Empty(_ctx.Db.OdaConnections);
    }

    [Fact]
    public async Task Callback_CreatorChangedMeanwhile_StoresNothing()
    {
        var state = StateFrom(Value(await Controller().Connect(_ctx.GroupId, default)).AuthorizeUrl);
        var group = await _ctx.Db.Groups.SingleAsync(g => g.Id == _ctx.GroupId);
        group.OwnerId = _secondMemberId;
        await _ctx.Db.SaveChangesAsync();

        var result = await CallbackController().Callback("code-1", state, null, default);

        Assert.EndsWith("?oda=feil", Assert.IsType<RedirectResult>(result).Url);
        Assert.Empty(_ctx.Db.OdaConnections);
    }

    // ── Disconnect ─────────────────────────────────────────────────────────

    [Fact]
    public async Task Disconnect_RevokesAtOdaAndDeletesTheConnection()
    {
        await ConnectAsync();
        _ctx.Db.OdaProductChoices.AddRange(
            new OdaProductChoice { GroupId = _ctx.GroupId, NormalizedName = "melk", ProductId = 1, ProductName = "Melk" },
            new OdaProductChoice { GroupId = _ctx.OtherGroupId, NormalizedName = "melk", ProductId = 1, ProductName = "Melk" });
        await _ctx.Db.SaveChangesAsync();

        var result = await Controller().Disconnect(_ctx.GroupId, default);

        Assert.IsType<NoContentResult>(result);
        Assert.Equal(["plain-refresh"], _oauth.Revoked);
        Assert.Empty(_ctx.Db.OdaConnections);
        // The group's remembered products go too (R5); another group's stay.
        Assert.Equal([_ctx.OtherGroupId], _ctx.Db.OdaProductChoices.Select(c => c.GroupId));
    }

    [Fact]
    public async Task Disconnect_OnlyTheCreator()
    {
        await ConnectAsync();

        var result = await Controller(SecondMemberEmail).Disconnect(_ctx.GroupId, default);

        Assert.Equal(403, Assert.IsType<ObjectResult>(result).StatusCode);
        Assert.Single(_ctx.Db.OdaConnections);
    }

    [Fact]
    public async Task Disconnect_WhenNotConnected_IsNoContent() =>
        Assert.IsType<NoContentResult>(await Controller().Disconnect(_ctx.GroupId, default));
}
