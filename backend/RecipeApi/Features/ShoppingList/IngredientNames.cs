using System.Text.RegularExpressions;

namespace RecipeApi.Features.ShoppingList;

/// <summary>
/// Normalises ingredient and shopping-list names so "Revet ost" and "ost", or
/// "Løk, finhakket" and "løk", count as the same thing (061, 075).
/// </summary>
public static partial class IngredientNames
{
    private static readonly HashSet<string> PreparationWords = new(StringComparer.Ordinal)
    {
        "fersk", "frossen", "hakket", "revet", "kokt", "finhakket",
    };

    [GeneratedRegex(@"\([^)]*\)")]
    private static partial Regex ParenthesisRegex();

    [GeneratedRegex(@"[^\p{L}\p{N}\s]")]
    private static partial Regex PunctuationRegex();

    [GeneratedRegex(@"\s+")]
    private static partial Regex WhitespaceRegex();

    /// <summary>
    /// Lower-cases, drops parenthesised text and anything after the first comma, strips
    /// punctuation, and removes a leading preparation word ("revet ost" → "ost").
    /// </summary>
    public static string Normalize(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return string.Empty;

        var text = ParenthesisRegex().Replace(name.ToLowerInvariant(), " ");
        var comma = text.IndexOf(',');
        if (comma >= 0) text = text[..comma];

        text = PunctuationRegex().Replace(text, " ");
        text = WhitespaceRegex().Replace(text, " ").Trim();

        var words = text.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (words.Length > 1 && PreparationWords.Contains(words[0]))
            words = words[1..];

        return string.Join(' ', words);
    }
}
