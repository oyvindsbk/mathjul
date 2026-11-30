namespace RecipeApi.Features.Oda;

/// <summary>
/// A group's Oda connection (spec 076 R1–R5): one Oda account per group, used only by
/// the group creator. Tokens are encrypted with <see cref="OdaTokenProtector"/>.
/// </summary>
public class OdaConnection
{
    /// <summary>Primary key and foreign key: a group has at most one connection.</summary>
    public int GroupId { get; set; }

    /// <summary>
    /// Who logged in to Oda. Not a foreign key: deleting a user must not be blocked by,
    /// or cascade through, a second path to Groups.
    /// </summary>
    public int ConnectedByUserId { get; set; }

    public string AccessTokenEncrypted { get; set; } = string.Empty;
    public string RefreshTokenEncrypted { get; set; } = string.Empty;
    public DateTime AccessTokenExpiresAt { get; set; }
    public DateTime ConnectedAt { get; set; }

    /// <summary>Set when refreshing failed: the creator must log in to Oda again.</summary>
    public bool NeedsReconnect { get; set; }
}

/// <summary>
/// This deployment's dynamic client registration at Oda, one per callback URL, so local
/// and production each register themselves on first use.
/// </summary>
public class OdaClientRegistration
{
    public int Id { get; set; }
    public string RedirectUri { get; set; } = string.Empty;
    public string ClientId { get; set; } = string.Empty;

    /// <summary>Null for a public client; encrypted otherwise.</summary>
    public string? ClientSecretEncrypted { get; set; }

    public DateTime CreatedAt { get; set; }
}

/// <summary>
/// A product the group chose for an item name (076 R8), so the same item is filled
/// automatically next time. Deleted with the connection (R5).
/// </summary>
public class OdaProductChoice
{
    public int Id { get; set; }
    public int GroupId { get; set; }

    /// <summary><see cref="ShoppingList.IngredientNames.Normalize"/> of the list item's name.</summary>
    public string NormalizedName { get; set; } = string.Empty;

    public long ProductId { get; set; }

    /// <summary>Shown in the review, and read for the pack size (R9).</summary>
    public string ProductName { get; set; } = string.Empty;

    public DateTime UpdatedAt { get; set; }
}
