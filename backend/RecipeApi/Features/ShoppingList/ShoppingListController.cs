using System.ComponentModel.DataAnnotations;
using System.Globalization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Infrastructure;

namespace RecipeApi.Features.ShoppingList;

[ApiController]
[Route("api/groups/{groupId:int}/shopping-list")]
public class ShoppingListController : GroupScopedController
{
    private const int MaxItemsPerRequest = 100;

    public ShoppingListController(RecipeDbContext db) : base(db)
    {
    }

    // GET /api/groups/{groupId}/shopping-list?status=aapen
    [HttpGet]
    public async Task<ActionResult<List<ShoppingListItemDto>>> GetShoppingList(int groupId, [FromQuery] string? status = null)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (!await IsGroupMemberAsync(groupId, email)) return NotMember();

        if (status != null && !ShoppingListStatuses.IsValid(status))
            return BadRequest(new { error = $"Ugyldig status. Velg en av: {string.Join(", ", ShoppingListStatuses.All)}" });

        var query = Db.ShoppingListItems.AsNoTracking().Where(i => i.GroupId == groupId);
        if (status != null) query = query.Where(i => i.Status == status);

        var items = await query.OrderBy(i => i.Name).ToListAsync();

        // Open items before bought ones.
        return Ok(items
            .OrderBy(i => i.Status == ShoppingListStatuses.Open ? 0 : 1)
            .Select(ShoppingListItemDto.From)
            .ToList());
    }

    private const int MaxUpcomingMeals = 100;
    private const int MaxPickedMeals = 50;

    // GET /api/groups/{groupId}/shopping-list/meals?from=2026-11-30
    /// <summary>
    /// Planned meals from <paramref name="from"/> (the client's today) onward, which the
    /// user can pick to shop for (075 R4). Not tied to a week: the list is one ongoing list.
    /// </summary>
    [HttpGet("meals")]
    public async Task<ActionResult<List<UpcomingMealDto>>> GetUpcomingMeals(int groupId, [FromQuery] string? from)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (!await IsGroupMemberAsync(groupId, email)) return NotMember();

        // The client sends its own date, so "today" follows the user's time zone, not the server's.
        if (!DateOnly.TryParseExact(from, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var start))
            return BadRequest(new { error = "Ugyldig from. Bruk yyyy-MM-dd." });

        var meals = await Db.MealPlans
            .AsNoTracking()
            .Where(p => p.GroupId == groupId && p.Date >= start)
            .OrderBy(p => p.Date).ThenBy(p => p.Id)
            .Take(MaxUpcomingMeals)
            .Select(p => new UpcomingMealDto
            {
                MealPlanId = p.Id,
                Date = p.Date.ToString("yyyy-MM-dd"),
                Title = p.Recipe != null ? p.Recipe.Title
                    : p.MatkasseRecipe != null ? p.MatkasseRecipe.Tittel
                    : p.CustomTitle ?? "Uten navn",
                HasIngredients = p.RecipeId != null,
            })
            .ToListAsync();

        return Ok(meals);
    }

    // GET /api/groups/{groupId}/shopping-list/ingredients?mealPlanIds=12,15
    /// <summary>
    /// The ingredients of the picked meals (and their side dishes), merged, minus whatever
    /// is already on the list (075 R4). Meals of other groups are ignored.
    /// </summary>
    [HttpGet("ingredients")]
    public async Task<ActionResult<List<ShoppingSuggestionDto>>> GetMealIngredients(int groupId, [FromQuery] string? mealPlanIds)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (!await IsGroupMemberAsync(groupId, email)) return NotMember();

        var ids = (mealPlanIds ?? "")
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(s => int.TryParse(s, out var id) ? id : (int?)null)
            .ToList();
        if (ids.Any(id => id == null)) return BadRequest(new { error = "Ugyldig mealPlanIds" });
        var distinct = ids.Select(id => id!.Value).Distinct().ToList();
        if (distinct.Count == 0) return Ok(new List<ShoppingSuggestionDto>());
        if (distinct.Count > MaxPickedMeals) return BadRequest(new { error = $"Maks {MaxPickedMeals} måltider om gangen" });

        var plans = await Db.MealPlans
            .AsNoTracking()
            .Where(p => p.GroupId == groupId && distinct.Contains(p.Id) && p.Recipe != null)
            .Include(p => p.Recipe).ThenInclude(r => r!.SideDishes).ThenInclude(sd => sd.SideDishRecipe)
            .AsSplitQuery()
            .OrderBy(p => p.Date).ThenBy(p => p.Id)
            .ToListAsync();

        var meals = plans.Select(p => new PickedMeal(p.Recipe!.Title, MealIngredients.ForMeal(p.Recipe))).ToList();

        var namesOnList = (await Db.ShoppingListItems
                .AsNoTracking()
                .Where(i => i.GroupId == groupId)
                .Select(i => i.NormalizedName)
                .ToListAsync())
            .ToHashSet();

        return Ok(MealIngredients.Build(meals, namesOnList));
    }

    // POST /api/groups/{groupId}/shopping-list
    [HttpPost]
    public async Task<ActionResult<List<ShoppingListItemDto>>> AddItems(int groupId, [FromBody] AddShoppingListItemsRequest request)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (!await IsGroupMemberAsync(groupId, email)) return NotMember();

        if (request.Items == null || request.Items.Count == 0)
            return BadRequest(new { error = "Ingen varer å legge til" });
        if (request.Items.Count > MaxItemsPerRequest)
            return BadRequest(new { error = $"Maks {MaxItemsPerRequest} varer om gangen" });

        // Validate everything first so a bad row never leaves the list half-updated.
        foreach (var item in request.Items)
        {
            var error = ShoppingListFields.Validate(item.Name, item.Quantity, item.Unit);
            if (error != null) return BadRequest(new { error });
            if (item.Note?.Length > ShoppingListFields.MaxNoteLength)
                return BadRequest(new { error = $"Notat kan ha maks {ShoppingListFields.MaxNoteLength} tegn" });
            if (item.Source != null && !ShoppingListSources.IsValid(item.Source))
                return BadRequest(new { error = $"Ugyldig kilde. Velg en av: {string.Join(", ", ShoppingListSources.All)}" });
        }

        var open = await Db.ShoppingListItems
            .Where(i => i.GroupId == groupId && i.Status == ShoppingListStatuses.Open)
            .ToListAsync();

        var now = DateTime.UtcNow;
        var touched = new List<ShoppingListItem>();
        foreach (var requested in request.Items)
        {
            var name = requested.Name.Trim();
            var incoming = new ShoppingListItem
            {
                GroupId = groupId,
                Name = name,
                NormalizedName = IngredientNames.Normalize(name),
                Quantity = requested.Quantity,
                Unit = ShoppingListFields.CleanUnit(requested.Unit),
                Note = string.IsNullOrWhiteSpace(requested.Note) ? null : requested.Note.Trim(),
                Source = requested.Source ?? ShoppingListSources.Manual,
                Status = ShoppingListStatuses.Open,
                CreatedByEmail = email,
                CreatedAt = now,
            };

            var target = ItemMerger.MergeIntoShoppingList(open, incoming);
            if (ReferenceEquals(target, incoming)) Db.ShoppingListItems.Add(incoming);
            if (!touched.Contains(target)) touched.Add(target);
        }

        await Db.SaveChangesAsync();

        return Ok(touched.Select(ShoppingListItemDto.From).ToList());
    }

    // PATCH /api/groups/{groupId}/shopping-list/{id}
    [HttpPatch("{id:int}")]
    public async Task<ActionResult<ShoppingListItemDto>> UpdateItem(int groupId, int id, [FromBody] UpdateShoppingListItemRequest request)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (!await IsGroupMemberAsync(groupId, email)) return NotMember();

        var item = await Db.ShoppingListItems.FirstOrDefaultAsync(i => i.Id == id && i.GroupId == groupId);
        if (item == null) return NotFound(new { error = "Varen finnes ikke" });

        if (request.Name != null || request.Quantity != null || request.Unit != null)
        {
            var error = ShoppingListFields.Validate(request.Name ?? item.Name, request.Quantity ?? item.Quantity, request.Unit ?? item.Unit);
            if (error != null) return BadRequest(new { error });
        }
        if (request.Note?.Length > ShoppingListFields.MaxNoteLength)
            return BadRequest(new { error = $"Notat kan ha maks {ShoppingListFields.MaxNoteLength} tegn" });
        if (request.Status != null && !ShoppingListStatuses.IsValid(request.Status))
            return BadRequest(new { error = $"Ugyldig status. Velg en av: {string.Join(", ", ShoppingListStatuses.All)}" });

        if (request.Name != null)
        {
            item.Name = request.Name.Trim();
            item.NormalizedName = IngredientNames.Normalize(item.Name);
        }
        if (request.Quantity != null) item.Quantity = request.Quantity;
        if (request.Unit != null) item.Unit = ShoppingListFields.CleanUnit(request.Unit);
        if (request.Note != null) item.Note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();

        if (request.Status != null && request.Status != item.Status)
        {
            item.Status = request.Status;
            item.BoughtAt = request.Status == ShoppingListStatuses.Bought ? DateTime.UtcNow : null;
        }

        await Db.SaveChangesAsync();

        return Ok(ShoppingListItemDto.From(item));
    }

    // DELETE /api/groups/{groupId}/shopping-list/{id}
    [HttpDelete("{id:int}")]
    public async Task<IActionResult> DeleteItem(int groupId, int id)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (!await IsGroupMemberAsync(groupId, email)) return NotMember();

        var item = await Db.ShoppingListItems.FirstOrDefaultAsync(i => i.Id == id && i.GroupId == groupId);
        if (item == null) return NotFound(new { error = "Varen finnes ikke" });

        Db.ShoppingListItems.Remove(item);
        await Db.SaveChangesAsync();

        return NoContent();
    }

    // DELETE /api/groups/{groupId}/shopping-list?status=kjopt  -- clears the bought items
    [HttpDelete]
    public async Task<IActionResult> ClearBought(int groupId, [FromQuery] string? status = null)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (!await IsGroupMemberAsync(groupId, email)) return NotMember();

        // Only bought (or sent-to-cart) items may be cleared in bulk; wiping the open list in one call is too easy to do by mistake.
        if (status == null || !ShoppingListStatuses.Clearable.Contains(status))
            return BadRequest(new { error = $"Kun status {string.Join(" eller ", ShoppingListStatuses.Clearable.Select(s => $"'{s}'"))} kan tømmes" });

        var bought = await Db.ShoppingListItems
            .Where(i => i.GroupId == groupId && i.Status == status)
            .ToListAsync();
        Db.ShoppingListItems.RemoveRange(bought);
        await Db.SaveChangesAsync();

        return Ok(new { removed = bought.Count });
    }
}

public class ShoppingListItemDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public decimal? Quantity { get; set; }
    public string? Unit { get; set; }
    public string? Note { get; set; }
    public string Source { get; set; } = string.Empty;
    public string Status { get; set; } = string.Empty;

    public static ShoppingListItemDto From(ShoppingListItem item) => new()
    {
        Id = item.Id,
        Name = item.Name,
        Quantity = item.Quantity,
        Unit = item.Unit,
        Note = item.Note,
        Source = item.Source,
        Status = item.Status,
    };
}

public class ShoppingListItemRequest
{
    [Required]
    [StringLength(ShoppingListFields.MaxNameLength)]
    public string Name { get; set; } = string.Empty;

    [Range(0, (double)ShoppingListFields.MaxQuantity)]
    public decimal? Quantity { get; set; }

    [StringLength(ShoppingListFields.MaxUnitLength)]
    public string? Unit { get; set; }

    [StringLength(ShoppingListFields.MaxNoteLength)]
    public string? Note { get; set; }

    /// <summary>"manuell" (default) or "ukeplan".</summary>
    public string? Source { get; set; }
}

public class AddShoppingListItemsRequest
{
    [Required]
    public List<ShoppingListItemRequest> Items { get; set; } = new();
}

/// <summary>
/// Partial update: a null field is left untouched, so a quantity or unit cannot be cleared
/// through this endpoint (delete and re-add the row instead). A blank note does clear it.
/// </summary>
public class UpdateShoppingListItemRequest
{
    [StringLength(ShoppingListFields.MaxNameLength)]
    public string? Name { get; set; }

    [Range(0, (double)ShoppingListFields.MaxQuantity)]
    public decimal? Quantity { get; set; }

    [StringLength(ShoppingListFields.MaxUnitLength)]
    public string? Unit { get; set; }

    [StringLength(ShoppingListFields.MaxNoteLength)]
    public string? Note { get; set; }

    public string? Status { get; set; }
}
