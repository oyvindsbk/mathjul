using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Features.ShoppingList;
using RecipeApi.Infrastructure;

namespace RecipeApi.Features.Oda;

/// <summary>
/// Shared checks for the Oda endpoints under <c>api/groups/{groupId}/oda</c>: members may
/// look, only the group creator may act (spec 076 R2, Oda terms s.7).
/// </summary>
public abstract class OdaGroupController(RecipeDbContext db) : GroupScopedController(db)
{
    protected sealed record Creator(int Id, string Email);

    protected Task<Creator?> LoadCreatorAsync(int groupId) =>
        Db.Groups
            .Where(g => g.Id == groupId)
            .Select(g => new Creator(g.OwnerId, g.Owner.Email))
            .FirstOrDefaultAsync();

    /// <summary>Null when <paramref name="email"/> is the group's creator; otherwise the 403 to return.</summary>
    protected async Task<ObjectResult?> RequireCreatorAsync(int groupId, string email)
    {
        if (!await IsGroupMemberAsync(groupId, email)) return NotMember();
        var creator = await LoadCreatorAsync(groupId);
        return creator != null && creator.Email == email
            ? null
            : StatusCode(403, new { error = "Bare den som opprettet gruppen kan styre Oda-koblingen" });
    }

    /// <summary>Oda's failures as responses the UI can act on (spec R11, R12).</summary>
    protected ObjectResult OdaFailure(Exception ex) => ex switch
    {
        OdaReconnectRequiredException => StatusCode(409, new { error = "Oda-koblingen må kobles til på nytt.", needsReconnect = true }),
        OdaRateLimitedException => StatusCode(429, new { error = "Oda ber oss vente litt. Prøv igjen om et øyeblikk." }),
        OdaToolException tool => StatusCode(422, new { error = $"Oda sa nei: {tool.Message}" }),
        _ => StatusCode(502, new { error = "Fikk ikke kontakt med Oda. Prøv igjen senere." }),
    };

    protected static bool IsOdaFailure(Exception ex) =>
        ex is OdaReconnectRequiredException or OdaRateLimitedException or OdaToolException or OdaUnavailableException;
}
