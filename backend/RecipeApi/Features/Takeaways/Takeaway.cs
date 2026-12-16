using RecipeApi.Features.Groups;

namespace RecipeApi.Features.Takeaways;

/// <summary>A dinner you order rather than cook (spec 080). Owned by one group.</summary>
public class Takeaway
{
    public const int MaxNameLength = 100;
    public const int MaxPlaceLength = 100;
    public const int MaxOrderUrlLength = 500;
    public const int MaxNoteLength = 500;

    public int Id { get; set; }
    public int GroupId { get; set; }
    public Group Group { get; set; } = null!;
    public string Name { get; set; } = string.Empty;
    public string Place { get; set; } = string.Empty;
    public string? OrderUrl { get; set; }
    public string? Note { get; set; }
    public string CreatedByEmail { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}
