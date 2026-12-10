using RecipeApi.Features.Recipes;
using RecipeApi.Features.Recipes.MentionTagging;
using Xunit;

namespace RecipeApi.Tests.Recipes;

public class MentionTagApplierTests
{
    private static StructuredIngredient Ingredient(string name, decimal? quantity = null, string? unit = null) =>
        new() { Id = $"id-{name}", Name = name, Quantity = quantity, Unit = unit };

    private static MentionApplyResult Apply(string text, StructuredIngredient ingredient, string phrase) =>
        MentionTagApplier.Apply(
            [ingredient],
            [new InstructionStep { Text = text }],
            [new MentionProposal(0, phrase, 0)]);

    [Theory]
    [InlineData("Fres løk i smør.", "løk", "Fres @[0] i smør.", "name")]
    [InlineData("Løk og gulrot.", "løk", "@[0] og gulrot.", "name")]
    [InlineData("Fres 1 stk løk til den er blank.", "1 stk løk", "Fres @[0] til den er blank.", "full")]
    [InlineData("Fres 1 løk til den er blank.", "1 løk", "Fres @[0] til den er blank.", "full")]
    [InlineData("Fres 1 stk løk til den er blank.", "løk", "Fres @[0] til den er blank.", "full")]
    public void Tags_name_or_whole_amount(string text, string phrase, string expected, string display)
    {
        var result = Apply(text, Ingredient("løk", 1, "stk"), phrase);

        Assert.Equal(1, result.AddedCount);
        Assert.Equal(expected, result.Steps[0].Text);
        var mention = Assert.Single(result.Steps[0].Mentions);
        Assert.Equal("id-løk", mention.IngredientId);
        Assert.Equal("løk", mention.FallbackName);
        Assert.Equal(display, mention.Display);
    }

    [Theory]
    [InlineData("½ dl fløte", 0.5)]
    [InlineData("1/2 dl fløte", 0.5)]
    [InlineData("1 1/2 dl fløte", 1.5)]
    [InlineData("1½ dl fløte", 1.5)]
    [InlineData("1,5 dl fløte", 1.5)]
    [InlineData("1.5dl fløte", 1.5)]
    public void Reads_the_ways_an_amount_is_written(string phrase, double quantity)
    {
        var result = Apply($"Hell i {phrase}.", Ingredient("fløte", (decimal)quantity, "dl"), phrase);

        Assert.Equal("Hell i @[0].", result.Steps[0].Text);
        Assert.Equal("full", result.Steps[0].Mentions[0].Display);
    }

    [Theory]
    [InlineData("Fres løken.", "løk")]              // inflected
    [InlineData("Fres hvitløk.", "løk")]            // part of another word
    [InlineData("Lag løk-blandingen.", "løk")]      // part of a compound
    [InlineData("Fres sjalott.", "løk")]            // not in the step
    [InlineData("Bruk halve løk.", "halve løk")]    // would delete "halve"
    [InlineData("Fres 2 stk løk.", "2 stk løk")]    // not the listed amount
    [InlineData("Fres 1-1 stk løk.", "1 stk løk")]  // part of a range
    public void Rejects_phrases_that_would_change_the_meaning(string text, string phrase)
    {
        var result = Apply(text, Ingredient("løk", 1, "stk"), phrase);

        Assert.Equal(0, result.AddedCount);
        Assert.Equal(text, result.Steps[0].Text);
        Assert.Empty(result.Steps[0].Mentions);
    }

    [Theory]
    [InlineData("Ha i 50 g sukker.")]
    [InlineData("Ha i 1 1/2 g sukker.")]
    public void Name_after_a_different_amount_leaves_that_amount_in_place(string text)
    {
        var result = Apply(text, Ingredient("sukker", 150, "g"), "sukker");

        Assert.Equal(text.Replace("sukker", "@[0]"), result.Steps[0].Text);
        Assert.Equal("name", result.Steps[0].Mentions[0].Display);
    }

    [Fact]
    public void Keeps_existing_mentions_and_renumbers_in_text_order()
    {
        var step = new InstructionStep
        {
            Text = "Fres løk og @[0] i pannen.",
            ImageUrl = "https://example.com/step.jpg",
            Mentions = [new IngredientMention { IngredientId = "id-smør", FallbackName = "smør", Display = "name" }]
        };

        var result = MentionTagApplier.Apply(
            [Ingredient("løk"), Ingredient("smør")],
            [step],
            [new MentionProposal(0, "løk", 0), new MentionProposal(0, "pannen", 1)]);

        Assert.Equal("Fres @[0] og @[1] i pannen.", result.Steps[0].Text);
        Assert.Equal(["id-løk", "id-smør"], result.Steps[0].Mentions.Select(m => m.IngredientId));
        Assert.Equal("https://example.com/step.jpg", result.Steps[0].ImageUrl);
        Assert.Equal(1, result.AddedCount);
    }

    [Fact]
    public void Tags_an_ingredient_once_per_step_and_a_second_run_adds_nothing()
    {
        StructuredIngredient[] ingredients = [Ingredient("løk")];
        InstructionStep[] steps = [new() { Text = "Ha løk over løk." }, new() { Text = "Mer løk." }];
        MentionProposal[] proposals = [new(0, "løk", 0), new(0, "løk", 0), new(1, "løk", 0)];

        var first = MentionTagApplier.Apply(ingredients, steps, proposals);
        var second = MentionTagApplier.Apply(ingredients, first.Steps, proposals);

        Assert.Equal("Ha @[0] over løk.", first.Steps[0].Text);
        Assert.Equal(2, first.AddedCount);
        Assert.Equal(0, second.AddedCount);
        Assert.Equal(first.Steps.Select(s => s.Text), second.Steps.Select(s => s.Text));
    }

    [Fact]
    public void Ignores_unknown_indexes_and_ingredients_without_an_id()
    {
        var result = MentionTagApplier.Apply(
            [new StructuredIngredient { Name = "løk" }],
            [new InstructionStep { Text = "Fres løk." }],
            [new(0, "løk", 0), new(0, "løk", 5), new(0, "løk", -1), new(3, "løk", 0)]);

        Assert.Equal(0, result.AddedCount);
        Assert.Equal("Fres løk.", result.Steps[0].Text);
    }
}
