using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using RecipeApi.Features.Recipes;
using RecipeApi.Features.Recipes.MentionTagging;
using Xunit;

namespace RecipeApi.Tests.Recipes;

public class RecipeTaggingEndpointTests
{
    /// <summary>Stands in for the model: tags every ingredient name in every step.</summary>
    private sealed class NameTagger : IIngredientMentionTagger
    {
        public Task<MentionTaggingResult> TagAsync(
            IReadOnlyList<StructuredIngredient> ingredients,
            IReadOnlyList<InstructionStep> steps,
            CancellationToken cancellationToken = default)
        {
            var proposals = steps.SelectMany((_, s) =>
                ingredients.Select((x, i) => new MentionProposal(s, x.Name, i)));
            var applied = MentionTagApplier.Apply(ingredients, steps, proposals);
            return Task.FromResult(new MentionTaggingResult(applied.Steps, applied.AddedCount, Available: true));
        }
    }

    private static TagIngredientsRequest SectionedRequest() => new()
    {
        Ingredients = [new() { Id = "id-løk", Name = "løk" }],
        IngredientSections = [new() { Heading = "Saus", Ingredients = [new() { Id = "id-fløte", Name = "fløte" }] }],
        InstructionSteps = [new() { Text = "Fres løk.", ImageUrl = "https://example.com/a.jpg" }],
        InstructionSections =
        [
            new() { Heading = "Saus", Steps = [new() { Text = "Rør." }, new() { Text = "Hell i fløte." }] }
        ]
    };

    private static TagIngredientsResponse Unwrap(ActionResult<TagIngredientsResponse> result) =>
        Assert.IsType<TagIngredientsResponse>(Assert.IsType<OkObjectResult>(result.Result).Value);

    [Fact]
    public async Task Tags_flat_and_sectioned_steps_in_their_own_places_without_saving()
    {
        using var ctx = new RecipeTestContext { MentionTagger = new NameTagger() };

        var recipesBefore = await ctx.Db.Recipes.CountAsync();

        var response = Unwrap(await ctx.CreateController().TagIngredients(SectionedRequest(), default));

        Assert.True(response.Available);
        Assert.Equal(2, response.AddedCount);
        Assert.Equal("Fres @[0].", response.InstructionSteps[0].Text);
        Assert.Equal("https://example.com/a.jpg", response.InstructionSteps[0].ImageUrl);
        var section = Assert.Single(response.InstructionSections);
        Assert.Equal("Saus", section.Heading);
        Assert.Equal("Rør.", section.Steps[0].Text);
        Assert.Equal("id-fløte", section.Steps[1].Mentions[0].IngredientId);
        Assert.Equal(recipesBefore, await ctx.Db.Recipes.CountAsync());
        Assert.False(ctx.Db.ChangeTracker.HasChanges());
    }

    [Fact]
    public async Task Reports_unavailable_and_returns_the_steps_as_sent_when_tagging_is_off()
    {
        using var ctx = new RecipeTestContext();

        var response = Unwrap(await ctx.CreateController().TagIngredients(SectionedRequest(), default));

        Assert.False(response.Available);
        Assert.Equal("Fres løk.", response.InstructionSteps[0].Text);
        Assert.Equal("Hell i fløte.", response.InstructionSections[0].Steps[1].Text);
    }

    [Fact]
    public async Task Rejects_a_recipe_too_large_to_send_to_the_model()
    {
        using var ctx = new RecipeTestContext();
        var request = SectionedRequest();
        request.InstructionSteps = [new() { Text = new string('a', 2001) }];

        var result = await ctx.CreateController().TagIngredients(request, default);

        Assert.IsType<BadRequestObjectResult>(result.Result);
    }

    [Fact]
    public async Task An_extracted_recipe_arrives_tagged_and_keeps_its_bindings_when_saved()
    {
        using var ctx = new RecipeTestContext { MentionTagger = new NameTagger() };
        ctx.UrlProcessor
            .Setup(p => p.ExtractRecipeFromUrlAsync(
                It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<Func<string, Task>?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(RecipeExtractionResult.Success(new ExtractedRecipeDto
            {
                Title = "Løksuppe",
                Ingredients = [new StructuredIngredient { Name = "løk" }],
                Instructions = ["Fres løk."]
            }));
        var controller = ctx.CreateController();

        var extraction = await controller.ExtractRecipeFromUrl(
            new ExtractFromUrlRequest { Url = "https://example.com/suppe" });
        var extracted = Assert.IsType<RecipeExtractionResponse>(
            Assert.IsType<OkObjectResult>(extraction.Result).Value).ExtractedRecipe!;

        var id = extracted.Ingredients[0].Id;
        Assert.False(string.IsNullOrEmpty(id));
        Assert.Equal("Fres @[0].", extracted.InstructionSteps[0].Text);
        Assert.Equal(id, extracted.InstructionSteps[0].Mentions[0].IngredientId);

        await controller.SaveExtractedRecipe(new SaveExtractedRecipeRequest
        {
            Title = extracted.Title,
            Ingredients = extracted.Ingredients,
            InstructionSteps = extracted.InstructionSteps
        });

        var saved = await ctx.Db.Recipes.SingleAsync(r => r.Title == "Løksuppe");
        Assert.Equal(id, saved.Ingredients[0].Id);
        Assert.Equal(id, saved.InstructionSteps[0].Mentions[0].IngredientId);
    }
}
