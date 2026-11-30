using Microsoft.EntityFrameworkCore;
using RecipeApi.Infrastructure;

namespace RecipeApi.Features.Oda;

/// <summary>
/// This deployment's OAuth client at Oda. Registered dynamically on first use and kept
/// in the database, so no manual setup at Oda is needed (plan: Key Decisions).
/// </summary>
public sealed class OdaClientStore(RecipeDbContext db, IOdaOAuthClient oauth, OdaTokenProtector protector, TimeProvider time)
{
    public async Task<OdaClientCredentials?> FindAsync(string redirectUri, CancellationToken ct = default)
    {
        var row = await db.OdaClientRegistrations.AsNoTracking().FirstOrDefaultAsync(r => r.RedirectUri == redirectUri, ct);
        return row == null ? null : ToCredentials(row);
    }

    public async Task<OdaClientCredentials> GetOrRegisterAsync(string redirectUri, CancellationToken ct = default)
    {
        var existing = await FindAsync(redirectUri, ct);
        if (existing != null) return existing;

        var registered = await oauth.RegisterAsync(redirectUri, ct);
        db.OdaClientRegistrations.Add(new OdaClientRegistration
        {
            RedirectUri = redirectUri,
            ClientId = registered.ClientId,
            ClientSecretEncrypted = registered.ClientSecret == null ? null : protector.Protect(registered.ClientSecret),
            CreatedAt = time.GetUtcNow().UtcDateTime,
        });
        await db.SaveChangesAsync(ct);
        return registered;
    }

    private OdaClientCredentials ToCredentials(OdaClientRegistration row) =>
        new(row.ClientId, row.ClientSecretEncrypted == null ? null : protector.Unprotect(row.ClientSecretEncrypted));
}
