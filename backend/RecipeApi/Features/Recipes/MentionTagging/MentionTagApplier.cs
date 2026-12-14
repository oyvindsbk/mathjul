using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace RecipeApi.Features.Recipes.MentionTagging;

/// <summary>"The phrase in step <paramref name="StepIndex"/> refers to ingredient <paramref name="IngredientIndex"/>."</summary>
public sealed record MentionProposal(int StepIndex, string Phrase, int IngredientIndex);

public sealed record MentionApplyResult(List<InstructionStep> Steps, int AddedCount);

/// <summary>
/// Turns proposed phrases into mention tokens. This is the only code that edits step
/// text during tagging, and it trusts nothing in a proposal.
///
/// A tagged ingredient shows its whole amount, so only places that use the whole amount
/// are tagged: not "1 dl mel" or "resten av melet" when the list says 15 dl. Each
/// ingredient is tagged once in a recipe, where it is first used, so a later step does
/// not read as if more should be added.
///
/// The name shown is the step's own wording (the mention's label), so any wording is
/// safe to cover as long as it plausibly names the ingredient.
/// </summary>
public static partial class MentionTagApplier
{
    private const string Amount =
        @"(?:\d+\s*[½¼¾⅓⅔⅛]|\d+\s+\d+/\d+|\d+/\d+|\d+(?:[.,]\d+)?|[½¼¾⅓⅔⅛])";

    private static readonly Dictionary<char, decimal> Fractions = new()
    {
        ['½'] = 0.5m, ['¼'] = 0.25m, ['¾'] = 0.75m,
        ['⅓'] = 1m / 3, ['⅔'] = 2m / 3, ['⅛'] = 0.125m
    };

    private const int MaxLabelWords = 4;

    /// <summary>An amount with a unit right before the word, possibly with one word between.</summary>
    [GeneratedRegex(@"\d\s*(?:dl|l|ml|cl|g|kg|ts|ss|stk|klype|pk)\b\.?(?:\s+\p{L}+)?\s+$", RegexOptions.IgnoreCase)]
    private static partial Regex OtherAmount();

    /// <summary>Wording that says only some of the ingredient is meant.</summary>
    [GeneratedRegex(@"\b(?:litt|av|halve|halv|mer|ekstra|resten|resterende)\s+$", RegexOptions.IgnoreCase)]
    private static partial Regex PartOfIt();

    [GeneratedRegex(@"\p{L}{3,}")]
    private static partial Regex Words();

    [GeneratedRegex(@"@\[(\d+)\]")]
    private static partial Regex TokenPattern();

    /// <summary>A number, range or fraction running into the phrase, which would make the match partial.</summary>
    [GeneratedRegex(@"\d[\s.,/\-–]*$")]
    private static partial Regex DanglingNumber();

    public static MentionApplyResult Apply(
        IReadOnlyList<StructuredIngredient> ingredients,
        IReadOnlyList<InstructionStep> steps,
        IEnumerable<MentionProposal> proposals)
    {
        var byStep = proposals.ToLookup(p => p.StepIndex);
        var result = new List<InstructionStep>(steps.Count);
        var added = 0;

        // Across the whole recipe, including what the author has already tagged.
        var mentioned = steps
            .SelectMany(s => s.Mentions)
            .Select(m => m.IngredientId)
            .ToHashSet();

        for (var i = 0; i < steps.Count; i++)
        {
            var (step, count) = ApplyToStep(ingredients, steps[i], byStep[i], mentioned);
            result.Add(step);
            added += count;
        }

        return new MentionApplyResult(result, added);
    }

    private static (InstructionStep Step, int Added) ApplyToStep(
        IReadOnlyList<StructuredIngredient> ingredients,
        InstructionStep step,
        IEnumerable<MentionProposal> proposals,
        HashSet<string> mentioned)
    {
        var text = step.Text;

        // Spans already taken, by existing tokens and then by accepted proposals.
        var spans = TokenPattern().Matches(text)
            .Select(m => new Span(m.Index, m.Index + m.Length, Existing(step, m)))
            .ToList();

        var added = 0;

        foreach (var proposal in proposals)
        {
            if (proposal.IngredientIndex < 0 || proposal.IngredientIndex >= ingredients.Count)
                continue;

            var ingredient = ingredients[proposal.IngredientIndex];
            if (string.IsNullOrEmpty(ingredient.Id) || mentioned.Contains(ingredient.Id))
                continue;

            var span = Locate(text, proposal.Phrase?.Trim(), ingredient, spans);
            if (span == null)
                continue;

            spans.Add(span);
            mentioned.Add(ingredient.Id);
            added++;
        }

        // An untouched step is returned as it was, orphan tokens and all.
        return added == 0 ? (step, 0) : (Rebuild(step, spans), added);
    }

    private static IngredientMention? Existing(InstructionStep step, Match token) =>
        int.TryParse(token.Groups[1].Value, out var n) && n >= 0 && n < step.Mentions.Count
            ? step.Mentions[n]
            : null;

    /// <summary>The first usable occurrence of <paramref name="phrase"/>, or null.</summary>
    private static Span? Locate(string text, string? phrase, StructuredIngredient ingredient, List<Span> taken)
    {
        var name = ingredient.Name.Trim();
        if (string.IsNullOrEmpty(phrase) || name.Length == 0)
            return null;

        var isName = phrase.Equals(name, StringComparison.OrdinalIgnoreCase);
        var isWholeAmount = !isName && IsWholeAmount(phrase, ingredient);
        if (!isName && !isWholeAmount && !IsPlausibleLabel(phrase, name))
            return null;

        for (var at = text.IndexOf(phrase, StringComparison.OrdinalIgnoreCase);
             at >= 0;
             at = text.IndexOf(phrase, at + 1, StringComparison.OrdinalIgnoreCase))
        {
            var start = at;
            var end = at + phrase.Length;

            if (!IsWordBounded(text, start, end))
                continue;

            // The words naming the ingredient, exactly as the step wrote them.
            var written = text[at..end];

            if (isWholeAmount)
            {
                if (DanglingNumber().IsMatch(text[..start]))
                    continue;
            }
            else if (AmountStart(text[..start], ingredient) is { } amountStart)
            {
                // The author wrote the whole amount before the name. Cover it too, or
                // the step would keep a number that does not follow the portions.
                start = amountStart;
            }
            else if (IsPartial(text[..start]))
            {
                continue;
            }

            if (taken.Any(s => start < s.End && end > s.Start))
                continue;

            var full = ingredient.Quantity != null;

            return new Span(start, end, new IngredientMention
            {
                IngredientId = ingredient.Id!,
                FallbackName = name,
                Display = full ? "full" : "name",
                Label = isWholeAmount ? null : LabelFor(written, name, full)
            });
        }

        return null;
    }

    /// <summary>
    /// Whether <paramref name="phrase"/> can stand as the author's wording for an
    /// ingredient called <paramref name="name"/>. Deliberately loose about form
    /// ("gjæren", "mel" for "hvetemel", "rosiner" for "rosiner til pynt") but not about
    /// meaning: some word must contain, or be contained in, a word of the name, so a
    /// model that picks the wrong ingredient is turned down rather than believed.
    /// </summary>
    private static bool IsPlausibleLabel(string phrase, string name)
    {
        if (phrase.Any(char.IsDigit)
            || phrase.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length > MaxLabelWords)
        {
            return false;
        }

        var nameWords = Words().Matches(name).Select(m => m.Value.ToLowerInvariant()).ToList();

        var words = Words().Matches(phrase).Select(m => m.Value.ToLowerInvariant()).ToList();

        // "melkeblandingen" contains "melk" but is something else by then.
        if (words.Any(w => w.Contains("blanding")) && !nameWords.Any(n => n.Contains("blanding")))
            return false;

        return words
            .Any(word => nameWords.Any(n => n.Contains(word) || word.Contains(n)));
    }

    private static bool IsPartial(string before) =>
        DanglingNumber().IsMatch(before) || OtherAmount().IsMatch(before) || PartOfIt().IsMatch(before);

    private static string? LabelFor(string written, string name, bool afterAmount)
    {
        if (!afterAmount)
            return written == name ? null : written;

        // "50 g gjær", not "50 g gjæren": an inflected form reads wrong after an amount.
        var isInflection = written.StartsWith(name, StringComparison.OrdinalIgnoreCase)
            && written.Length - name.Length <= 3;
        if (isInflection)
            return null;

        // The amount now opens the sentence, so the word no longer needs its capital.
        var label = char.ToLower(written[0]) + written[1..];
        return label == name ? null : label;
    }

    private static bool IsWordBounded(string text, int start, int end)
    {
        if (start > 0 && (char.IsLetterOrDigit(text[start - 1]) || text[start - 1] == '-'))
            return false;

        if (end >= text.Length)
            return true;

        // "løk-blandingen" is one word; "løk -" is not.
        return !char.IsLetterOrDigit(text[end])
            && !(text[end] == '-' && end + 1 < text.Length && char.IsLetter(text[end + 1]));
    }

    /// <summary>Amount and unit. "stk" is optional, since recipes write "2 egg" for "2 stk egg".</summary>
    private static string QuantityPattern(StructuredIngredient ingredient)
    {
        var unit = ingredient.Unit?.Trim().TrimEnd('.') ?? string.Empty;
        var unitPattern = unit.Length == 0
            ? string.Empty
            : unit.Equals("stk", StringComparison.OrdinalIgnoreCase)
                ? @"(?:\s*stk\.?)?"
                : $@"\s*{Regex.Escape(unit)}\.?";

        return $@"(?<amount>{Amount}){unitPattern}\s+";
    }

    private static bool IsWholeAmount(string phrase, StructuredIngredient ingredient)
    {
        if (ingredient.Quantity is not { } quantity)
            return false;

        var match = Regex.Match(
            phrase,
            $"^{QuantityPattern(ingredient)}{Regex.Escape(ingredient.Name.Trim())}$",
            RegexOptions.IgnoreCase);

        return match.Success && SameAmount(match.Groups["amount"].Value, quantity);
    }

    /// <summary>Where the ingredient's own amount begins, if <paramref name="before"/> ends with it.</summary>
    private static int? AmountStart(string before, StructuredIngredient ingredient)
    {
        if (ingredient.Quantity is not { } quantity)
            return null;

        var match = Regex.Match(before, $"{QuantityPattern(ingredient)}$", RegexOptions.IgnoreCase);

        if (!match.Success || !SameAmount(match.Groups["amount"].Value, quantity))
            return null;

        var prefix = before[..match.Index];
        if (DanglingNumber().IsMatch(prefix) || (prefix.Length > 0 && char.IsLetter(prefix[^1])))
            return null;

        return match.Index;
    }

    private static bool SameAmount(string written, decimal quantity) =>
        ParseAmount(written) is { } value && Math.Abs(value - quantity) < 0.01m;

    private static decimal? ParseAmount(string written)
    {
        if (Fractions.TryGetValue(written[^1], out var fraction))
        {
            var whole = written[..^1].Trim();
            if (whole.Length == 0)
                return fraction;

            return Parse(whole) + fraction;
        }

        var slash = written.IndexOf('/');
        if (slash < 0)
            return Parse(written);

        var parts = written[..slash].Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var denominator = Parse(written[(slash + 1)..]);
        if (denominator is null or 0)
            return null;

        var ratio = Parse(parts[^1]) / denominator;
        return parts.Length == 2 ? Parse(parts[0]) + ratio : ratio;
    }

    private static decimal? Parse(string number) =>
        decimal.TryParse(number.Replace(',', '.'), NumberStyles.Number, CultureInfo.InvariantCulture, out var value)
            ? value
            : null;

    /// <summary>
    /// Writes tokens numbered densely in text order, with the mentions array to match —
    /// the same invariant the client's <c>useMentions</c> holds. Orphan tokens are dropped.
    /// </summary>
    private static InstructionStep Rebuild(InstructionStep step, List<Span> spans)
    {
        var text = new StringBuilder();
        var mentions = new List<IngredientMention>();
        var cursor = 0;

        foreach (var span in spans.OrderBy(s => s.Start))
        {
            text.Append(step.Text, cursor, span.Start - cursor);
            cursor = span.End;

            if (span.Mention == null)
                continue;

            text.Append("@[").Append(mentions.Count).Append(']');
            mentions.Add(span.Mention);
        }

        text.Append(step.Text, cursor, step.Text.Length - cursor);

        return new InstructionStep
        {
            Text = text.ToString(),
            ImageUrl = step.ImageUrl,
            Mentions = mentions
        };
    }

    private sealed record Span(int Start, int End, IngredientMention? Mention);
}
