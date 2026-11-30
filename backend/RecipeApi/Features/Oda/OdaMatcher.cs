using System.Globalization;
using System.Text.RegularExpressions;
using RecipeApi.Features.ShoppingList;

namespace RecipeApi.Features.Oda;

/// <summary>How a list item got its product (spec 076 R7).</summary>
public enum OdaMatchKind
{
    /// <summary>The group chose this product before.</summary>
    Remembered,

    /// <summary>Picked without asking: a usual item, or a search hit naming the item.</summary>
    Automatic,

    /// <summary>Search found products, none clearly the item: the user picks.</summary>
    Uncertain,

    NotFound,
}

/// <summary>An item to match. <see cref="NormalizedName"/> is <see cref="IngredientNames.Normalize"/> of the name.</summary>
public record OdaMatchItem(int Id, string Name, string NormalizedName, decimal? Quantity, string? Unit);

public record OdaRememberedChoice(long ProductId, string ProductName);

public record OdaMatch(
    OdaMatchItem Item,
    OdaMatchKind Kind,
    OdaProduct? Product,
    int Quantity,
    IReadOnlyList<OdaProduct> Alternatives);

/// <summary>
/// The matching rules (R7) and pack counts (R9), without any I/O. The caller fetches
/// what is needed (choices, usual items, search results) and this decides.
/// </summary>
public static partial class OdaMatcher
{
    /// <summary>How many search hits an uncertain item offers to pick from.</summary>
    public const int MaxAlternatives = 5;

    /// <summary>A word of the item may match the start or end of a product word this long or longer ("melk" in "lettmelk").</summary>
    private const int MinCompoundLength = 4;

    public const int MaxPacks = 99;

    /// <summary>Step 1: a remembered choice. Oda itself reports an unavailable product when it is added (R11).</summary>
    public static OdaMatch? FromChoice(OdaMatchItem item, OdaRememberedChoice? choice) =>
        choice == null
            ? null
            : new OdaMatch(item, OdaMatchKind.Remembered,
                new OdaProduct(choice.ProductId, choice.ProductName, null, null, null, null, null, null, true),
                PackCount(item, choice.ProductName, null), []);

    /// <summary>Step 2: an available usual item whose name contains the item's name.</summary>
    public static OdaMatch? FromUsual(OdaMatchItem item, IReadOnlyList<OdaProduct> usual)
    {
        var product = usual.FirstOrDefault(p => p.IsAvailable && NamesItem(p, item));
        return product == null
            ? null
            : new OdaMatch(item, OdaMatchKind.Automatic, product, PackCount(item, product.Name, product.Description), []);
    }

    /// <summary>Steps 3 and 4: the first available hit naming the item, otherwise a choice, otherwise nothing.</summary>
    public static OdaMatch FromSearch(OdaMatchItem item, IReadOnlyList<OdaProduct> hits)
    {
        var available = hits.Where(p => p.IsAvailable).ToList();
        var alternatives = available.Take(MaxAlternatives).ToList();
        var named = available.FirstOrDefault(p => NamesItem(p, item));

        if (named != null)
            return new OdaMatch(item, OdaMatchKind.Automatic, named, PackCount(item, named.Name, named.Description), alternatives);
        if (alternatives.Count > 0)
            return new OdaMatch(item, OdaMatchKind.Uncertain, null, 1, alternatives);
        return new OdaMatch(item, OdaMatchKind.NotFound, null, 0, []);
    }

    /// <summary>
    /// True when every word of the item's name appears in the product's name, as a whole
    /// word or as the start or end of a compound ("melk" in "Tine Lettmelk 1 l").
    /// </summary>
    public static bool NamesItem(OdaProduct product, OdaMatchItem item)
    {
        var itemWords = item.NormalizedName.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (itemWords.Length == 0) return false;
        var productWords = IngredientNames.Normalize(product.Name).Split(' ', StringSplitOptions.RemoveEmptyEntries);

        return itemWords.All(w => productWords.Any(p =>
            p == w
            || (w.Length >= MinCompoundLength
                && (p.StartsWith(w, StringComparison.Ordinal) || p.EndsWith(w, StringComparison.Ordinal)))));
    }

    // ── Pack count (R9) ────────────────────────────────────────────────────

    private enum Dimension { Mass, Volume, Count }

    private readonly record struct Amount(decimal Value, Dimension Dimension);

    [GeneratedRegex(@"(\d+(?:[.,]\d+)?)\s*(kg|g|l|dl|cl|ml|stk|pk)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex SizeRegex();

    /// <summary>
    /// Packs needed: the item's amount divided by the product's size, rounded up, when
    /// both are known in comparable units ("2 l" of a 1 l product is 2). Otherwise 1.
    /// </summary>
    public static int PackCount(OdaMatchItem item, string productName, string? productDescription)
    {
        if (item.Quantity is not { } quantity || quantity <= 0) return 1;
        var need = ToAmount(quantity, item.Unit);
        var size = ParseSize(productName) ?? ParseSize(productDescription);
        if (need == null || size == null || need.Value.Dimension != size.Value.Dimension || size.Value.Value <= 0) return 1;

        var packs = (int)Math.Ceiling(need.Value.Value / size.Value.Value);
        return Math.Clamp(packs, 1, MaxPacks);
    }

    private static Amount? ParseSize(string? text)
    {
        if (string.IsNullOrEmpty(text)) return null;
        var match = SizeRegex().Match(text);
        if (!match.Success) return null;
        var value = decimal.Parse(match.Groups[1].Value.Replace(',', '.'), CultureInfo.InvariantCulture);
        return ToAmount(value, match.Groups[2].Value);
    }

    private static Amount? ToAmount(decimal value, string? unit) => unit?.Trim().ToLowerInvariant() switch
    {
        "kg" => new Amount(value * 1000, Dimension.Mass),
        "g" => new Amount(value, Dimension.Mass),
        "l" => new Amount(value * 1000, Dimension.Volume),
        "dl" => new Amount(value * 100, Dimension.Volume),
        "cl" => new Amount(value * 10, Dimension.Volume),
        "ml" => new Amount(value, Dimension.Volume),
        "stk" or "pk" => new Amount(value, Dimension.Count),
        // An item without a unit is a count ("3 løk"), matched against "stk" packs.
        null or "" => new Amount(value, Dimension.Count),
        _ => null,
    };
}
