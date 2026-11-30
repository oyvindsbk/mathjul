using System.Collections.Concurrent;
using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Features.ShoppingList;
using RecipeApi.Infrastructure;

namespace RecipeApi.Features.Oda;

/// <summary>
/// Fills the group's Oda cart from its shopping list (spec 076 R6–R12): preview matches
/// every open item, send adds the confirmed lines, remembers the choices and marks the
/// items <c>i-kurv</c>.
/// </summary>
[ApiController]
[Route("api/groups/{groupId:int}/oda")]
public class OdaCartController(RecipeDbContext db, IOdaMcpClient oda, TimeProvider time) : OdaGroupController(db)
{
    private const int MaxLines = 100;

    /// <summary>One fill per group at a time (R12): a double tap must not add everything twice.</summary>
    private static readonly ConcurrentDictionary<int, SemaphoreSlim> FillLocks = new();

    // POST /api/groups/{groupId}/oda/cart/preview
    [HttpPost("cart/preview")]
    public async Task<ActionResult<List<OdaPreviewLineDto>>> Preview(int groupId, CancellationToken ct)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (await RequireCreatorAsync(groupId, email) is { } denied) return denied;

        var items = await Db.ShoppingListItems
            .AsNoTracking()
            .Where(i => i.GroupId == groupId && i.Status == ShoppingListStatuses.Open)
            .OrderBy(i => i.Name)
            .Select(i => new OdaMatchItem(i.Id, i.Name, i.NormalizedName, i.Quantity, i.Unit))
            .ToListAsync(ct);
        if (items.Count == 0) return Ok(new List<OdaPreviewLineDto>());

        var choices = await Db.OdaProductChoices
            .AsNoTracking()
            .Where(c => c.GroupId == groupId)
            .ToDictionaryAsync(c => c.NormalizedName, c => new OdaRememberedChoice(c.ProductId, c.ProductName), ct);

        try
        {
            var matches = await MatchAsync(groupId, items, choices, ct);
            return Ok(matches.Select(OdaPreviewLineDto.From).ToList());
        }
        catch (Exception ex) when (IsOdaFailure(ex))
        {
            return OdaFailure(ex);
        }
    }

    /// <summary>Remembered first, then usual items, then one batched search for the rest (R7).</summary>
    private async Task<List<OdaMatch>> MatchAsync(
        int groupId, List<OdaMatchItem> items, Dictionary<string, OdaRememberedChoice> choices, CancellationToken ct)
    {
        var matches = new Dictionary<int, OdaMatch>();
        var pending = new List<OdaMatchItem>();
        foreach (var item in items)
        {
            if (OdaMatcher.FromChoice(item, choices.GetValueOrDefault(item.NormalizedName)) is { } remembered)
                matches[item.Id] = remembered;
            else
                pending.Add(item);
        }

        if (pending.Count > 0)
        {
            var usual = await oda.LikelyToBuyAsync(groupId, ct);
            var toSearch = new List<OdaMatchItem>();
            foreach (var item in pending)
            {
                if (OdaMatcher.FromUsual(item, usual) is { } fromUsual) matches[item.Id] = fromUsual;
                else toSearch.Add(item);
            }

            // One query per distinct name, ten per call (Oda's limit).
            var queries = toSearch
                .Select(i => i.NormalizedName.Length > 0 ? i.NormalizedName : i.Name.Trim())
                .Distinct()
                .ToList();
            var hits = new Dictionary<string, IReadOnlyList<OdaProduct>>();
            foreach (var batch in queries.Chunk(OdaMcpClient.MaxQueriesPerSearch))
            {
                var results = await oda.SearchProductsAsync(groupId, batch, size: 10, ct);
                for (var i = 0; i < batch.Length; i++) hits[batch[i]] = i < results.Count ? results[i] : [];
            }

            foreach (var item in toSearch)
            {
                var query = item.NormalizedName.Length > 0 ? item.NormalizedName : item.Name.Trim();
                matches[item.Id] = OdaMatcher.FromSearch(item, hits.GetValueOrDefault(query) ?? []);
            }
        }

        return items.Select(i => matches[i.Id]).ToList();
    }

    // GET /api/groups/{groupId}/oda/usual
    /// <summary>
    /// "Pleier å kjøpe" (R13): the group's usual Oda items that nothing on the list already
    /// names, whatever its status. Fetched live; nothing from Oda is stored.
    /// </summary>
    [HttpGet("usual")]
    public async Task<ActionResult<List<OdaProductDto>>> Usual(int groupId, CancellationToken ct)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (await RequireCreatorAsync(groupId, email) is { } denied) return denied;

        var onList = await Db.ShoppingListItems
            .AsNoTracking()
            .Where(i => i.GroupId == groupId)
            .Select(i => new OdaMatchItem(i.Id, i.Name, i.NormalizedName, i.Quantity, i.Unit))
            .ToListAsync(ct);

        try
        {
            var usual = await oda.LikelyToBuyAsync(groupId, ct);
            return Ok(usual
                .Where(p => p.IsAvailable && !onList.Any(item => OdaMatcher.NamesItem(p, item)))
                .Select(OdaProductDto.From)
                .ToList());
        }
        catch (Exception ex) when (IsOdaFailure(ex))
        {
            return OdaFailure(ex);
        }
    }

    // POST /api/groups/{groupId}/oda/cart
    [HttpPost("cart")]
    public async Task<ActionResult<OdaFillResultDto>> Fill(int groupId, [FromBody] OdaFillRequest request, CancellationToken ct)
    {
        var email = GetCallerEmail();
        if (email == null) return Unauthorized();
        if (await RequireCreatorAsync(groupId, email) is { } denied) return denied;

        var lines = request.Lines ?? [];
        if (lines.Count == 0) return BadRequest(new { error = "Ingen varer å legge i handlekurven" });
        if (lines.Count > MaxLines) return BadRequest(new { error = $"Maks {MaxLines} varer om gangen" });
        if (lines.Any(l => l.Quantity is < 1 or > OdaMatcher.MaxPacks || l.ProductId <= 0 || string.IsNullOrWhiteSpace(l.ProductName)))
            return BadRequest(new { error = $"Hver vare trenger et produkt og et antall mellom 1 og {OdaMatcher.MaxPacks}" });
        if (lines.Select(l => l.ItemId).Distinct().Count() != lines.Count)
            return BadRequest(new { error = "En vare kan bare sendes én gang" });

        var gate = FillLocks.GetOrAdd(groupId, _ => new SemaphoreSlim(1, 1));
        if (!await gate.WaitAsync(0, ct))
            return Conflict(new { error = "Handlekurven fylles allerede. Vent litt." });

        try
        {
            var itemIds = lines.Select(l => l.ItemId).ToList();
            var items = await Db.ShoppingListItems
                .Where(i => i.GroupId == groupId && itemIds.Contains(i.Id) && i.Status == ShoppingListStatuses.Open)
                .ToListAsync(ct);
            if (items.Count != lines.Count)
                return BadRequest(new { error = "Noen av varene finnes ikke lenger på handlelisten. Last inn på nytt." });

            // Two items can map to one product ("løk" and "rødløk" → the same net): one line each in the cart.
            var cartLines = lines
                .GroupBy(l => l.ProductId)
                .Select(g => (g.Key, Math.Min(g.Sum(l => l.Quantity), OdaMatcher.MaxPacks)))
                .ToList();

            OdaCart cart;
            try
            {
                cart = await oda.AddToCartAsync(groupId, cartLines, ct);
            }
            catch (Exception ex) when (IsOdaFailure(ex))
            {
                // Nothing is marked i-kurv unless Oda accepted it (R11).
                return OdaFailure(ex);
            }

            await RememberAndMarkAsync(groupId, lines, items, ct);

            return Ok(new OdaFillResultDto
            {
                ProductsAdded = cartLines.Count,
                ItemsSent = items.Count,
                CartQuantity = cart.ProductQuantityCount,
                CartTotal = cart.TotalGrossAmount,
                ValidationMessages = cart.ValidationMessages.ToList(),
                CartUrl = cart.Url,
            });
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>Remembers each item's product for next time (R8) and moves the items to "I Oda-handlekurven" (R10).</summary>
    private async Task RememberAndMarkAsync(
        int groupId, List<OdaFillLine> lines, List<ShoppingListItem> items, CancellationToken ct)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var byId = items.ToDictionary(i => i.Id);
        var names = items.Select(i => i.NormalizedName).Where(n => n.Length > 0).Distinct().ToList();
        var existing = await Db.OdaProductChoices
            .Where(c => c.GroupId == groupId && names.Contains(c.NormalizedName))
            .ToDictionaryAsync(c => c.NormalizedName, ct);

        foreach (var line in lines)
        {
            var item = byId[line.ItemId];
            item.Status = ShoppingListStatuses.InCart;
            if (item.NormalizedName.Length == 0) continue;

            if (!existing.TryGetValue(item.NormalizedName, out var choice))
            {
                choice = new OdaProductChoice { GroupId = groupId, NormalizedName = item.NormalizedName };
                Db.OdaProductChoices.Add(choice);
                existing[item.NormalizedName] = choice;
            }
            choice.ProductId = line.ProductId;
            choice.ProductName = line.ProductName.Trim()[..Math.Min(line.ProductName.Trim().Length, 300)];
            choice.UpdatedAt = now;
        }

        await Db.SaveChangesAsync(ct);
    }
}

public class OdaProductDto
{
    public long Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Price { get; set; }
    public string? UnitPrice { get; set; }
    public string? UnitName { get; set; }
    public string? Url { get; set; }

    public static OdaProductDto From(OdaProduct p) => new()
    {
        Id = p.Id, Name = p.Name, Price = p.Price, UnitPrice = p.UnitPrice, UnitName = p.UnitName, Url = p.Url,
    };
}

public class OdaPreviewLineDto
{
    public int ItemId { get; set; }
    public string ItemName { get; set; } = string.Empty;
    public decimal? ItemQuantity { get; set; }
    public string? ItemUnit { get; set; }

    /// <summary>"husket" | "automatisk" | "usikker" | "ikke-funnet"</summary>
    public string Kind { get; set; } = string.Empty;

    public OdaProductDto? Product { get; set; }

    /// <summary>Packs to add (R9); 0 when nothing was found.</summary>
    public int Quantity { get; set; }

    public List<OdaProductDto> Alternatives { get; set; } = new();

    public static OdaPreviewLineDto From(OdaMatch m) => new()
    {
        ItemId = m.Item.Id,
        ItemName = m.Item.Name,
        ItemQuantity = m.Item.Quantity,
        ItemUnit = m.Item.Unit,
        Kind = m.Kind switch
        {
            OdaMatchKind.Remembered => "husket",
            OdaMatchKind.Automatic => "automatisk",
            OdaMatchKind.Uncertain => "usikker",
            _ => "ikke-funnet",
        },
        Product = m.Product == null ? null : OdaProductDto.From(m.Product),
        Quantity = m.Quantity,
        Alternatives = m.Alternatives.Select(OdaProductDto.From).ToList(),
    };
}

public class OdaFillLine
{
    public int ItemId { get; set; }
    public long ProductId { get; set; }

    /// <summary>Remembered with the choice (R8), so the review can show it without a search.</summary>
    [StringLength(300)]
    public string ProductName { get; set; } = string.Empty;

    public int Quantity { get; set; }
}

public class OdaFillRequest
{
    public List<OdaFillLine>? Lines { get; set; }
}

public class OdaFillResultDto
{
    /// <summary>Distinct products added (lines in the cart call).</summary>
    public int ProductsAdded { get; set; }
    public int ItemsSent { get; set; }

    /// <summary>Product units in the whole cart afterwards.</summary>
    public int CartQuantity { get; set; }
    public string? CartTotal { get; set; }
    public List<string> ValidationMessages { get; set; } = new();

    /// <summary>Where the user reviews and pays (checkout is not available through MCP).</summary>
    public string? CartUrl { get; set; }
}
