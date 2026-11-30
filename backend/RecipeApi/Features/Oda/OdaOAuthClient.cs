using System.Net.Http.Json;
using System.Text.Json.Serialization;

namespace RecipeApi.Features.Oda;

public record OdaClientCredentials(string ClientId, string? ClientSecret);

public record OdaTokens(string AccessToken, string RefreshToken, DateTime ExpiresAt);

/// <summary>Oda answered an OAuth request with an error (or not at all).</summary>
public class OdaOAuthException(string message, int? statusCode = null) : Exception(message)
{
    public int? StatusCode { get; } = statusCode;
}

/// <summary>OAuth 2.1 with Oda's authorization server (<see cref="OdaSettings"/>).</summary>
public interface IOdaOAuthClient
{
    /// <summary>Dynamic client registration (RFC 7591) for <paramref name="redirectUri"/>.</summary>
    Task<OdaClientCredentials> RegisterAsync(string redirectUri, CancellationToken ct = default);

    /// <summary>The URL to send the browser to: authorization code flow with PKCE (S256).</summary>
    string BuildAuthorizeUrl(OdaClientCredentials client, string redirectUri, string state, string codeChallenge);

    Task<OdaTokens> ExchangeCodeAsync(OdaClientCredentials client, string redirectUri, string code, string codeVerifier, CancellationToken ct = default);

    Task<OdaTokens> RefreshAsync(OdaClientCredentials client, string refreshToken, CancellationToken ct = default);

    /// <summary>Best effort (RFC 7009): Oda answers 200 even for unknown tokens.</summary>
    Task RevokeAsync(OdaClientCredentials client, string token, CancellationToken ct = default);
}

public sealed class OdaOAuthClient(HttpClient http, TimeProvider time) : IOdaOAuthClient
{
    /// <summary>Tokens are treated as expired this long before Oda says, so a call never races the expiry.</summary>
    private static readonly TimeSpan ExpirySkew = TimeSpan.FromSeconds(60);

    public async Task<OdaClientCredentials> RegisterAsync(string redirectUri, CancellationToken ct = default)
    {
        var request = new RegistrationRequest
        {
            ClientName = "mathjul",
            RedirectUris = [redirectUri],
            GrantTypes = ["authorization_code", "refresh_token"],
            ResponseTypes = ["code"],
            TokenEndpointAuthMethod = "client_secret_post",
            Scope = OdaSettings.Scope,
        };

        using var response = await http.PostAsJsonAsync(OdaSettings.RegistrationEndpoint, request, ct);
        if (!response.IsSuccessStatusCode)
            throw new OdaOAuthException($"Oda avviste registreringen ({(int)response.StatusCode}).", (int)response.StatusCode);

        var body = await response.Content.ReadFromJsonAsync<RegistrationResponse>(ct)
            ?? throw new OdaOAuthException("Tomt svar fra Oda ved registrering.");
        if (string.IsNullOrEmpty(body.ClientId)) throw new OdaOAuthException("Oda returnerte ingen client_id.");

        return new OdaClientCredentials(body.ClientId, body.ClientSecret);
    }

    public string BuildAuthorizeUrl(OdaClientCredentials client, string redirectUri, string state, string codeChallenge)
    {
        var query = new Dictionary<string, string>
        {
            ["response_type"] = "code",
            ["client_id"] = client.ClientId,
            ["redirect_uri"] = redirectUri,
            ["scope"] = OdaSettings.Scope,
            ["state"] = state,
            ["code_challenge"] = codeChallenge,
            ["code_challenge_method"] = "S256",
            // MCP authorization requires the resource indicator (RFC 8707).
            ["resource"] = OdaSettings.McpResource,
        };
        return OdaSettings.AuthorizeEndpoint + "?" + string.Join("&",
            query.Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}"));
    }

    public Task<OdaTokens> ExchangeCodeAsync(
        OdaClientCredentials client, string redirectUri, string code, string codeVerifier, CancellationToken ct = default) =>
        RequestTokensAsync(client, new Dictionary<string, string>
        {
            ["grant_type"] = "authorization_code",
            ["code"] = code,
            ["redirect_uri"] = redirectUri,
            ["code_verifier"] = codeVerifier,
        }, previousRefreshToken: null, ct);

    public Task<OdaTokens> RefreshAsync(OdaClientCredentials client, string refreshToken, CancellationToken ct = default) =>
        RequestTokensAsync(client, new Dictionary<string, string>
        {
            ["grant_type"] = "refresh_token",
            ["refresh_token"] = refreshToken,
        }, refreshToken, ct);

    public async Task RevokeAsync(OdaClientCredentials client, string token, CancellationToken ct = default)
    {
        var form = WithClient(client, new Dictionary<string, string> { ["token"] = token });
        using var response = await http.PostAsync(OdaSettings.RevokeEndpoint, new FormUrlEncodedContent(form), ct);
        if (!response.IsSuccessStatusCode)
            throw new OdaOAuthException($"Oda avviste tilbakekallingen ({(int)response.StatusCode}).", (int)response.StatusCode);
    }

    private async Task<OdaTokens> RequestTokensAsync(
        OdaClientCredentials client, Dictionary<string, string> form, string? previousRefreshToken, CancellationToken ct)
    {
        form["resource"] = OdaSettings.McpResource;
        using var response = await http.PostAsync(
            OdaSettings.TokenEndpoint, new FormUrlEncodedContent(WithClient(client, form)), ct);
        if (!response.IsSuccessStatusCode)
            throw new OdaOAuthException($"Oda avviste innloggingen ({(int)response.StatusCode}).", (int)response.StatusCode);

        var body = await response.Content.ReadFromJsonAsync<TokenResponse>(ct)
            ?? throw new OdaOAuthException("Tomt svar fra Oda ved innlogging.");
        if (string.IsNullOrEmpty(body.AccessToken)) throw new OdaOAuthException("Oda returnerte ingen access_token.");

        // A refresh may keep the old refresh token instead of rotating it.
        var refreshToken = body.RefreshToken ?? previousRefreshToken
            ?? throw new OdaOAuthException("Oda returnerte ingen refresh_token.");
        var lifetime = TimeSpan.FromSeconds(Math.Max(0, body.ExpiresIn ?? 3600));
        return new OdaTokens(body.AccessToken, refreshToken, time.GetUtcNow().UtcDateTime + lifetime - ExpirySkew);
    }

    private static Dictionary<string, string> WithClient(OdaClientCredentials client, Dictionary<string, string> form)
    {
        form["client_id"] = client.ClientId;
        if (!string.IsNullOrEmpty(client.ClientSecret)) form["client_secret"] = client.ClientSecret;
        return form;
    }

    private sealed class RegistrationRequest
    {
        [JsonPropertyName("client_name")] public string ClientName { get; init; } = "";
        [JsonPropertyName("redirect_uris")] public string[] RedirectUris { get; init; } = [];
        [JsonPropertyName("grant_types")] public string[] GrantTypes { get; init; } = [];
        [JsonPropertyName("response_types")] public string[] ResponseTypes { get; init; } = [];
        [JsonPropertyName("token_endpoint_auth_method")] public string TokenEndpointAuthMethod { get; init; } = "";
        [JsonPropertyName("scope")] public string Scope { get; init; } = "";
    }

    private sealed class RegistrationResponse
    {
        [JsonPropertyName("client_id")] public string? ClientId { get; init; }
        [JsonPropertyName("client_secret")] public string? ClientSecret { get; init; }
    }

    private sealed class TokenResponse
    {
        [JsonPropertyName("access_token")] public string? AccessToken { get; init; }
        [JsonPropertyName("refresh_token")] public string? RefreshToken { get; init; }
        [JsonPropertyName("expires_in")] public int? ExpiresIn { get; init; }
    }
}
