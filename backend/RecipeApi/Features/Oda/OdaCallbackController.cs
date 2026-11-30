using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Infrastructure;

namespace RecipeApi.Features.Oda;

/// <summary>
/// Where Oda sends the browser after login. Anonymous by necessity (it is a plain
/// redirect, without our bearer token), so it trusts nothing but the one-time
/// <c>state</c> it handed out in <see cref="OdaController.Connect"/>.
/// </summary>
[ApiController]
[Route("api/oda/callback")]
public class OdaCallbackController(
    RecipeDbContext db,
    OdaSettings settings,
    OdaTokenProtector protector,
    OdaClientStore clients,
    IOdaOAuthClient oauth,
    OdaPendingLogins pendingLogins,
    TimeProvider time,
    ILogger<OdaCallbackController> logger) : ControllerBase
{
    // GET /api/oda/callback?code=…&state=…  (or ?error=access_denied&state=…)
    [HttpGet]
    public async Task<IActionResult> Callback(
        [FromQuery] string? code, [FromQuery] string? state, [FromQuery] string? error, CancellationToken ct)
    {
        var frontend = settings.FrontendBaseUrl?.TrimEnd('/') ?? "";
        var login = pendingLogins.Take(state);
        if (login == null) return Redirect($"{frontend}/grupper?oda=utlopt");

        string GroupPage(string result) => $"{frontend}/grupper/{login.GroupId}?oda={result}";

        if (!string.IsNullOrEmpty(error) || string.IsNullOrEmpty(code)) return Redirect(GroupPage("avbrutt"));
        if (!settings.IsConfigured(protector)) return Redirect(GroupPage("feil"));

        // The creator may have changed, or left, while they were away at Oda.
        var stillCreator = await db.Groups.AnyAsync(g => g.Id == login.GroupId && g.OwnerId == login.UserId, ct);
        if (!stillCreator) return Redirect(GroupPage("feil"));

        try
        {
            var client = await clients.FindAsync(settings.CallbackUrl!, ct)
                ?? throw new OdaOAuthException("Ingen registrering for denne callback-adressen.");
            var tokens = await oauth.ExchangeCodeAsync(client, settings.CallbackUrl!, code, login.CodeVerifier, ct);

            var connection = await db.OdaConnections.FirstOrDefaultAsync(c => c.GroupId == login.GroupId, ct);
            if (connection == null)
            {
                connection = new OdaConnection { GroupId = login.GroupId };
                db.OdaConnections.Add(connection);
            }
            connection.ConnectedByUserId = login.UserId;
            connection.AccessTokenEncrypted = protector.Protect(tokens.AccessToken);
            connection.RefreshTokenEncrypted = protector.Protect(tokens.RefreshToken);
            connection.AccessTokenExpiresAt = tokens.ExpiresAt;
            connection.ConnectedAt = time.GetUtcNow().UtcDateTime;
            connection.NeedsReconnect = false;
            await db.SaveChangesAsync(ct);
        }
        catch (OdaOAuthException ex)
        {
            // Never log the code or tokens, only that it failed (terms s.5.1).
            logger.LogWarning("Oda login for group {GroupId} failed: {Message}", login.GroupId, ex.Message);
            return Redirect(GroupPage("feil"));
        }

        return Redirect(GroupPage("tilkoblet"));
    }
}
