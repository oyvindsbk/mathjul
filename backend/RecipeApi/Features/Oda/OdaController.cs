using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Features.ShoppingList;
using RecipeApi.Infrastructure;

namespace RecipeApi.Features.Oda;

/// <summary>
/// A group's Oda connection (spec 076 R1–R5). Members may see the status; only the
/// group creator may connect or disconnect, so one Oda login is used by one person
/// (Oda developer terms s.7).
/// </summary>
[ApiController]
[Route("api/groups/{groupId:int}/oda")]
public class OdaController(
    RecipeDbContext db,
    OdaSettings settings,
    OdaTokenProtector protector,
    OdaClientStore clients,
    IOdaOAuthClient oauth,
    OdaPendingLogins pendingLogins,
    ILogger<OdaController> logger) : GroupScopedController(db)
{
    // GET /api/groups/{groupId}/oda
    [HttpGet]
    public async Task<ActionResult<OdaStatusDto>> GetStatus(int groupId)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (!await IsGroupMemberAsync(groupId, email)) return NotMember();

        var owner = await LoadOwnerAsync(groupId);
        var connection = await Db.OdaConnections.AsNoTracking().FirstOrDefaultAsync(c => c.GroupId == groupId);
        string? connectedByName = null;
        if (connection != null)
        {
            connectedByName = await Db.Users
                .Where(u => u.Id == connection.ConnectedByUserId)
                .Select(u => u.DisplayName != "" ? u.DisplayName : u.Email)
                .FirstOrDefaultAsync();
        }

        return Ok(new OdaStatusDto
        {
            Enabled = settings.IsConfigured(protector),
            Connected = connection != null,
            ConnectedByName = connectedByName,
            ConnectedAt = connection?.ConnectedAt,
            NeedsReconnect = connection?.NeedsReconnect ?? false,
            CanManage = owner?.Email == email,
        });
    }

    // POST /api/groups/{groupId}/oda/connect
    [HttpPost("connect")]
    public async Task<ActionResult<OdaConnectDto>> Connect(int groupId, CancellationToken ct)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (!await IsGroupMemberAsync(groupId, email)) return NotMember();

        var owner = await LoadOwnerAsync(groupId);
        if (owner == null || owner.Email != email) return NotCreator();
        if (!settings.IsConfigured(protector))
            return StatusCode(503, new { error = "Oda-koblingen er ikke satt opp på denne serveren." });

        var redirectUri = settings.CallbackUrl!;
        OdaClientCredentials client;
        try
        {
            client = await clients.GetOrRegisterAsync(redirectUri, ct);
        }
        catch (OdaOAuthException ex)
        {
            logger.LogWarning(ex, "Oda client registration failed");
            return StatusCode(502, new { error = "Kunne ikke registrere mathjul hos Oda. Prøv igjen senere." });
        }

        var (state, challenge) = pendingLogins.Start(groupId, owner.Id);
        return Ok(new OdaConnectDto { AuthorizeUrl = oauth.BuildAuthorizeUrl(client, redirectUri, state, challenge) });
    }

    // DELETE /api/groups/{groupId}/oda
    [HttpDelete]
    public async Task<IActionResult> Disconnect(int groupId, CancellationToken ct)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (!await IsGroupMemberAsync(groupId, email)) return NotMember();

        var owner = await LoadOwnerAsync(groupId);
        if (owner == null || owner.Email != email) return NotCreator();

        var connection = await Db.OdaConnections.FirstOrDefaultAsync(c => c.GroupId == groupId, ct);
        if (connection == null) return NoContent();

        await TryRevokeAsync(connection, ct);

        // Everything stored for the connection goes (spec R3, R5; terms s.4.4).
        Db.OdaConnections.Remove(connection);
        await Db.SaveChangesAsync(ct);
        return NoContent();
    }

    /// <summary>Revoking at Oda is best effort: the local data is deleted either way.</summary>
    private async Task TryRevokeAsync(OdaConnection connection, CancellationToken ct)
    {
        try
        {
            var client = settings.CallbackUrl == null ? null : await clients.FindAsync(settings.CallbackUrl, ct);
            if (client == null || !protector.IsEnabled) return;
            await oauth.RevokeAsync(client, protector.Unprotect(connection.RefreshTokenEncrypted), ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Revoking the Oda token for group {GroupId} failed; deleting it locally anyway", connection.GroupId);
        }
    }

    private Task<OwnerInfo?> LoadOwnerAsync(int groupId) =>
        Db.Groups
            .Where(g => g.Id == groupId)
            .Select(g => new OwnerInfo(g.OwnerId, g.Owner.Email))
            .FirstOrDefaultAsync();

    private ObjectResult NotCreator() =>
        StatusCode(403, new { error = "Bare den som opprettet gruppen kan styre Oda-koblingen" });

    private sealed record OwnerInfo(int Id, string Email);
}

public class OdaStatusDto
{
    /// <summary>False when this server lacks the Oda configuration (callback URL or encryption key).</summary>
    public bool Enabled { get; set; }
    public bool Connected { get; set; }
    public string? ConnectedByName { get; set; }
    public DateTime? ConnectedAt { get; set; }
    public bool NeedsReconnect { get; set; }

    /// <summary>True for the group creator, the only one who may connect, disconnect or use the cart.</summary>
    public bool CanManage { get; set; }
}

public class OdaConnectDto
{
    public string AuthorizeUrl { get; set; } = string.Empty;
}
