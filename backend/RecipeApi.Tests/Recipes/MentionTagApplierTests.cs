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
    [InlineData("Fres løk i smør.", "løk", "Fres @[0] i smør.")]
    [InlineData("Løk og gulrot.", "løk", "@[0] og gulrot.")]
    [InlineData("Fres 1 stk løk til den er blank.", "1 stk løk", "Fres @[0] til den er blank.")]
    [InlineData("Fres 1 løk til den er blank.", "1 løk", "Fres @[0] til den er blank.")]
    [InlineData("Fres 1 stk løk til den er blank.", "løk", "Fres @[0] til den er blank.")]
    public void A_tag_shows_the_amount(string text, string phrase, string expected)
    {
        var result = Apply(text, Ingredient("løk", 1, "stk"), phrase);

        Assert.Equal(1, result.AddedCount);
        Assert.Equal(expected, result.Steps[0].Text);
        var mention = Assert.Single(result.Steps[0].Mentions);
        Assert.Equal("id-løk", mention.IngredientId);
        Assert.Equal("løk", mention.FallbackName);
        Assert.Equal("full", mention.Display);
        Assert.Null(mention.Label);
    }

    [Fact]
    public void An_ingredient_without_an_amount_is_tagged_by_name()
    {
        var result = Apply("Løk og gulrot.", Ingredient("løk"), "løk");

        var mention = Assert.Single(result.Steps[0].Mentions);
        Assert.Equal("name", mention.Display);
        Assert.Equal("Løk", mention.Label);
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
    [InlineData("Ha i 50 g sukker.", "sukker")]
    [InlineData("Ha i 1 1/2 g sukker.", "sukker")]
    [InlineData("Hold tilbake 1 dl sukker.", "sukker")]
    [InlineData("Ha i 50 g brunt sukker.", "sukker")]
    [InlineData("Strø på litt sukker.", "sukker")]
    [InlineData("Ha i resten av sukkeret.", "sukkeret")]
    [InlineData("Ha i halvparten av sukkeret.", "sukkeret")]
    [InlineData("Ha i mer sukker.", "sukker")]
    public void Part_of_an_ingredient_is_not_tagged(string text, string phrase)
    {
        var result = Apply(text, Ingredient("sukker", 150, "g"), phrase);

        Assert.Equal(0, result.AddedCount);
        Assert.Equal(text, result.Steps[0].Text);
    }

    [Theory]
    [InlineData("Smuldre gjæren i melken.", "gjæren", "gjær", null, "Smuldre @[0] i melken.")]
    [InlineData("Ha mel og salt.", "mel", "hvetemel", "mel", "Ha @[0] og salt.")]
    [InlineData("Pynt med rosiner.", "rosiner", "rosiner til pynt", "rosiner", "Pynt med @[0].")]
    [InlineData("Pensle med egg.", "egg", "egg til pensling", "egg", "Pensle med @[0].")]
    [InlineData("Ha i salt.", "salt", "1 ts salt", "salt", "Ha i @[0].")]
    [InlineData("Mel has i bollen.", "mel", "hvetemel", "mel", "@[0] has i bollen.")]
    [InlineData("Ha i 15 dl mel.", "mel", "hvetemel", "mel", "Ha i @[0].")]
    public void Keeps_the_steps_wording_after_the_amount(
        string text, string phrase, string name, string? label, string expected)
    {
        var result = Apply(text, Ingredient(name, 15, "dl"), phrase);

        Assert.Equal(expected, result.Steps[0].Text);
        var mention = Assert.Single(result.Steps[0].Mentions);
        Assert.Equal("full", mention.Display);
        Assert.Equal(label, mention.Label);
    }

    [Fact]
    public void Tags_each_ingredient_once_where_it_is_first_used_in_full()
    {
        StructuredIngredient[] list = [Ingredient("hvetemel", 15, "dl"), Ingredient("melk", 5, "dl")];
        InstructionStep[] steps =
        [
            new() { Text = "Hold tilbake 1 dl mel." },
            new() { Text = "Ha mel og melk i bollen." },
            new() { Text = "Kna til melk og mel er blandet." }
        ];
        MentionProposal[] proposals =
            [new(0, "mel", 0), new(1, "mel", 0), new(1, "melk", 1), new(2, "melk", 1), new(2, "mel", 0)];

        var first = MentionTagApplier.Apply(list, steps, proposals);
        var second = MentionTagApplier.Apply(list, first.Steps, proposals);

        Assert.Equal(
            ["Hold tilbake 1 dl mel.", "Ha @[0] og @[1] i bollen.", "Kna til melk og mel er blandet."],
            first.Steps.Select(s => s.Text));
        Assert.Equal(2, first.AddedCount);
        Assert.Equal(0, second.AddedCount);
    }

    [Fact]
    public void A_label_survives_the_round_trip_through_the_wire_shape()
    {
        var mention = new IngredientMention { IngredientId = "x", FallbackName = "gjær", Display = "name", Label = "gjæren" };

        Assert.Equal("gjæren", mention.ToDto().ToDomain().Label);
        Assert.Null(new IngredientMentionDto { IngredientId = "x", Label = " " }.ToDomain().Label);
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
