using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using RecipeApi.Features.Recipes;
using RecipeApi.Features.Recipes.MentionTagging;
using Xunit;

namespace RecipeApi.Tests.Recipes;

public class IngredientMentionTaggerTests
{
    private static readonly StructuredIngredient[] Ingredients = [new() { Id = "id-løk", Name = "løk" }];
    private static readonly InstructionStep[] Steps = [new() { Text = "Fres løk." }];

    private static IngredientMentionTagger Tagger(Mock<IMentionTagModel> model) =>
        new(model.Object, NullLogger<IngredientMentionTagger>.Instance);

    private static Mock<IMentionTagModel> Replying(string reply)
    {
        var model = new Mock<IMentionTagModel>();
        model.Setup(m => m.CompleteJsonAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(reply);
        return model;
    }

    [Fact]
    public async Task Applies_the_models_tags_and_skips_malformed_entries()
    {
        var model = Replying("""
            {"tags":[null,{"step":"0","phrase":"løk","ingredient":0},{"step":0,"phrase":"løk"},
                     {"step":0,"phrase":"løk","ingredient":9},{"step":0,"phrase":"løk","ingredient":0}]}
            """);

        var result = await Tagger(model).TagAsync(Ingredients, Steps);

        Assert.True(result.Available);
        Assert.Equal(1, result.AddedCount);
        Assert.Equal("Fres @[0].", result.Steps[0].Text);
    }

    [Theory]
    [InlineData("beklager, nei")]
    [InlineData("[]")]
    [InlineData("""{"tags":"ingen"}""")]
    public async Task A_garbled_reply_leaves_the_steps_unchanged(string reply)
    {
        var result = await Tagger(Replying(reply)).TagAsync(Ingredients, Steps);

        Assert.False(result.Available);
        Assert.Equal("Fres løk.", result.Steps[0].Text);
    }

    [Fact]
    public async Task A_failed_call_leaves_the_steps_unchanged()
    {
        var model = new Mock<IMentionTagModel>();
        model.Setup(m => m.CompleteJsonAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new TaskCanceledException());

        var result = await Tagger(model).TagAsync(Ingredients, Steps);

        Assert.False(result.Available);
        Assert.Equal("Fres løk.", result.Steps[0].Text);
    }

    [Fact]
    public async Task Does_not_call_the_model_without_ingredients()
    {
        var model = new Mock<IMentionTagModel>(MockBehavior.Strict);

        var result = await Tagger(model).TagAsync([], Steps);

        Assert.True(result.Available);
        Assert.Equal(0, result.AddedCount);
    }
}
