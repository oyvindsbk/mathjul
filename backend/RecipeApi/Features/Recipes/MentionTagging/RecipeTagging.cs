namespace RecipeApi.Features.Recipes.MentionTagging;

/// <summary>
/// Runs the tagger over the wire shapes, where ingredients and steps are each split
/// between a flat list and sections.
/// </summary>
public static class RecipeTagging
{
    /// <summary>Replaces the entries of both step collections with their tagged versions.</summary>
    public static async Task<MentionTaggingResult> TagInPlaceAsync(
        this IIngredientMentionTagger tagger,
        List<StructuredIngredientDto> ingredients,
        List<IngredientSectionDto> ingredientSections,
        List<InstructionStepDto> steps,
        List<InstructionSectionDto> instructionSections,
        CancellationToken cancellationToken)
    {
        var allIngredients = ingredients
            .Concat(ingredientSections.SelectMany(s => s.Ingredients))
            .Select(i => i.ToDomain())
            .ToList();

        var stepLists = instructionSections.Select(s => s.Steps).Prepend(steps).ToList();

        var result = await tagger.TagAsync(
            allIngredients,
            stepLists.SelectMany(l => l).Select(s => s.ToDomain()).ToList(),
            cancellationToken);

        // Same order and count as flattened above.
        var next = 0;
        foreach (var list in stepLists)
        {
            for (var i = 0; i < list.Count; i++)
                list[i] = result.Steps[next++].ToDto();
        }

        return result;
    }
}

public class TagIngredientsRequest
{
    public List<StructuredIngredientDto> Ingredients { get; set; } = new();
    public List<IngredientSectionDto> IngredientSections { get; set; } = new();
    public List<InstructionStepDto> InstructionSteps { get; set; } = new();
    public List<InstructionSectionDto> InstructionSections { get; set; } = new();

    private const int MaxIngredients = 100;
    private const int MaxSteps = 100;
    private const int MaxStepLength = 2000;
    private const int MaxNameLength = 200;

    /// <summary>Whether the recipe is small enough to send to a paid model.</summary>
    public bool IsWithinLimits()
    {
        var ingredients = Ingredients.Concat(IngredientSections.SelectMany(s => s.Ingredients)).ToList();
        var steps = InstructionSteps.Concat(InstructionSections.SelectMany(s => s.Steps)).ToList();

        return ingredients.Count <= MaxIngredients
            && steps.Count <= MaxSteps
            && ingredients.All(i => i.Name.Length <= MaxNameLength && (i.Unit?.Length ?? 0) <= MaxNameLength)
            && steps.All(s => s.Text.Length <= MaxStepLength);
    }
}

public class TagIngredientsResponse
{
    public List<InstructionStepDto> InstructionSteps { get; set; } = new();
    public List<InstructionSectionDto> InstructionSections { get; set; } = new();
    public int AddedCount { get; set; }
    /// <summary>False when tagging could not run; the steps are then as they were sent.</summary>
    public bool Available { get; set; }
}
