namespace RecipeApi.Features.Oda;

/// <summary>
/// Oda MCP and OAuth endpoints (verified against Oda's discovery documents
/// 2026-11-30) plus this deployment's settings. See specs/076-oda-handlekurv.
/// </summary>
public sealed class OdaSettings
{
    /// <summary>The MCP server, also the OAuth resource (RFC 8707) tokens are issued for.</summary>
    public const string McpResource = "https://oda.com/mcp";
    public const string AuthorizeEndpoint = "https://oda.com/o/authorize/";
    public const string TokenEndpoint = "https://oda.com/o/token/";
    public const string RevokeEndpoint = "https://oda.com/o/revoke_token/";
    public const string RegistrationEndpoint = "https://oda.com/o/register/";
    public const string Scope = "mcp";

    /// <summary>This API's public callback, e.g. https://api.example/api/oda/callback. Registered with Oda.</summary>
    public string? CallbackUrl { get; init; }

    /// <summary>Where the browser lands after the callback: the frontend's public base URL.</summary>
    public string? FrontendBaseUrl { get; init; }

    /// <summary>True when everything the connection flow needs is configured (spec R4: never without encryption).</summary>
    public bool IsConfigured(OdaTokenProtector protector) =>
        protector.IsEnabled && !string.IsNullOrWhiteSpace(CallbackUrl) && !string.IsNullOrWhiteSpace(FrontendBaseUrl);

    public static OdaSettings FromConfiguration(IConfiguration configuration) => new()
    {
        CallbackUrl = configuration["Oda:CallbackUrl"],
        // The share links already point at the frontend in every environment.
        FrontendBaseUrl = configuration["Oda:FrontendBaseUrl"] ?? configuration["Sharing:PublicBaseUrl"],
    };
}
