using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Features.ShoppingList;
using RecipeApi.Infrastructure;

namespace RecipeApi.Features.Takeaways;

/// <summary>
/// Takeaway options of the caller's groups. Entries of other groups answer 404, so an id
/// cannot be used to find out what exists.
/// </summary>
[ApiController]
[Route("api/takeaways")]
public class TakeawaysController : GroupScopedController
{
    public TakeawaysController(RecipeDbContext db) : base(db)
    {
    }

    // GET /api/takeaways
    [HttpGet]
    public async Task<ActionResult<List<TakeawayDto>>> GetTakeaways()
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();

        var takeaways = await OfCaller(email)
            .AsNoTracking()
            .Include(t => t.Group)
            .OrderBy(t => t.Place).ThenBy(t => t.Name)
            .ToListAsync();

        return Ok(takeaways.Select(t => TakeawayDto.From(t, t.Group.Name)).ToList());
    }

    // POST /api/takeaways
    [HttpPost]
    public async Task<ActionResult<TakeawayDto>> CreateTakeaway([FromBody] CreateTakeawayRequest request)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (!await IsGroupMemberAsync(request.GroupId, email)) return NotMember();

        var now = DateTime.UtcNow;
        var takeaway = new Takeaway { GroupId = request.GroupId, CreatedByEmail = email, CreatedAt = now };
        var error = Apply(takeaway, request, now);
        if (error != null) return BadRequest(new { error });

        Db.Takeaways.Add(takeaway);
        await Db.SaveChangesAsync();

        return Ok(TakeawayDto.From(takeaway, await GroupNameAsync(takeaway.GroupId)));
    }

    // PUT /api/takeaways/{id}
    [HttpPut("{id:int}")]
    public async Task<ActionResult<TakeawayDto>> UpdateTakeaway(int id, [FromBody] TakeawayRequest request)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();

        var takeaway = await OfCaller(email).FirstOrDefaultAsync(t => t.Id == id);
        if (takeaway == null) return NotFound();

        var error = Apply(takeaway, request, DateTime.UtcNow);
        if (error != null) return BadRequest(new { error });

        await Db.SaveChangesAsync();

        return Ok(TakeawayDto.From(takeaway, await GroupNameAsync(takeaway.GroupId)));
    }

    // DELETE /api/takeaways/{id}
    [HttpDelete("{id:int}")]
    public async Task<IActionResult> DeleteTakeaway(int id)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();

        var takeaway = await OfCaller(email).FirstOrDefaultAsync(t => t.Id == id);
        if (takeaway == null) return NotFound();

        Db.Takeaways.Remove(takeaway);
        await Db.SaveChangesAsync();

        return NoContent();
    }

    private IQueryable<Takeaway> OfCaller(string email) =>
        Db.Takeaways.Where(t => Db.GroupMembers.Any(m => m.GroupId == t.GroupId && m.User.Email == email));

    private Task<string> GroupNameAsync(int groupId) =>
        Db.Groups.Where(g => g.Id == groupId).Select(g => g.Name).FirstAsync();

    /// <summary>Copies the trimmed fields onto the entity; returns a message if they are invalid.</summary>
    private static string? Apply(Takeaway takeaway, TakeawayRequest request, DateTime now)
    {
        var name = request.Name?.Trim() ?? string.Empty;
        var place = request.Place?.Trim() ?? string.Empty;
        var orderUrl = string.IsNullOrWhiteSpace(request.OrderUrl) ? null : request.OrderUrl.Trim();
        var note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();

        if (name.Length == 0) return "Navn må fylles ut";
        if (place.Length == 0) return "Sted må fylles ut";

        // The link is rendered as an href, so anything but http(s) (javascript:, data:) is refused.
        if (orderUrl != null &&
            !(Uri.TryCreate(orderUrl, UriKind.Absolute, out var uri) &&
              (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)))
            return "Lenken må starte med http:// eller https://";

        takeaway.Name = name;
        takeaway.Place = place;
        takeaway.OrderUrl = orderUrl;
        takeaway.Note = note;
        takeaway.UpdatedAt = now;
        return null;
    }
}

public class TakeawayRequest
{
    [StringLength(Takeaway.MaxNameLength)]
    public string? Name { get; set; }

    [StringLength(Takeaway.MaxPlaceLength)]
    public string? Place { get; set; }

    [StringLength(Takeaway.MaxOrderUrlLength)]
    public string? OrderUrl { get; set; }

    [StringLength(Takeaway.MaxNoteLength)]
    public string? Note { get; set; }
}

public class CreateTakeawayRequest : TakeawayRequest
{
    public int GroupId { get; set; }
}

public record TakeawayDto(
    int Id, int GroupId, string GroupName, string Name, string Place, string? OrderUrl, string? Note)
{
    public static TakeawayDto From(Takeaway t, string groupName) =>
        new(t.Id, t.GroupId, groupName, t.Name, t.Place, t.OrderUrl, t.Note);
}
