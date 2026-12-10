namespace RecipeApi.Features.Recipes.MentionTagging;

/// <summary>Registered when no AI model is configured.</summary>
public sealed class DisabledIngredientMentionTagger : IIngredientMentionTagger
{
    public Task<MentionTaggingResult> TagAsync(
        IReadOnlyList<StructuredIngredient> ingredients,
        IReadOnlyList<InstructionStep> steps,
        CancellationToken cancellationToken = default) =>
        Task.FromResult(new MentionTaggingResult(steps.ToList(), 0, Available: false));
}
