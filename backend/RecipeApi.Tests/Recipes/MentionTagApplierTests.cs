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

    [Theory]
    [InlineData("Fres sjalottløk.", "sjalottløk", "hvitløk")]    // unrelated ingredient
    [InlineData("Hell i vannet.", "vannet", "melk")]            // model picked the wrong ingredient
    [InlineData("Ha i 1 dl mel.", "1 dl mel", "hvetemel")]      // a number: not the whole amount
    [InlineData("Rør i melkeblandingen.", "melkeblandingen", "melk")] // a mixture, not the ingredient
    [InlineData("Bland alt godt sammen nå.", "Bland alt godt sammen nå", "melk")] // too many words
    public void Rejects_wording_that_does_not_name_the_ingredient(string text, string phrase, string name)
    {
        var result = Apply(text, Ingredient(name, 15, "dl"), phrase);

        Assert.Equal(0, result.AddedCount);
        Assert.Equal(text, result.Steps[0].Text);
    }

    [Theory]
    [InlineData("Smuldre gjæren i melken.", "gjæren", "gjær", "gjæren")]
    [InlineData("Ha mel, sukker og salt.", "mel", "hvetemel", "mel")]
    [InlineData("Pynt med rosiner.", "rosiner", "rosiner til pynt", "rosiner")]
    [InlineData("Pensle med egg.", "egg", "egg til pensling", "egg")]
    [InlineData("Ha i salt.", "salt", "1 ts salt", "salt")]
    [InlineData("Fres løk og gulrot.", "løk", "løk", null)]       // Written as the name: no label needed.
    [InlineData("Løk og gulrot fres.", "løk", "løk", "Løk")]      // Capital kept.
    [InlineData("Løk og gulrot fres.", "Løk", "rødløk", "Løk")]
    public void Tags_the_authors_wording_and_leaves_the_step_text_alone(
        string text, string phrase, string name, string? label)
    {
        var result = Apply(text, Ingredient(name, 15, "dl"), phrase);

        Assert.Equal(1, result.AddedCount);
        Assert.Equal(
            System.Text.RegularExpressions.Regex.Replace(
                text, System.Text.RegularExpressions.Regex.Escape(phrase), "@[0]",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase),
            result.Steps[0].Text);
        var mention = Assert.Single(result.Steps[0].Mentions);
        Assert.Equal("name", mention.Display);
        Assert.Equal(name, mention.FallbackName);
        Assert.Equal(label, mention.Label);
    }

    [Fact]
    public void Tags_a_whole_recipe_the_way_the_cook_wrote_it()
    {
        StructuredIngredient[] list =
        [
            Ingredient("hvetemel", 15, "dl"), Ingredient("1 ts salt", 1, "ts"), Ingredient("gjær", 50, "g"),
            Ingredient("egg", 2, "stk"), Ingredient("rosiner til pynt", 2, "ss"), Ingredient("egg til pensling", 1, "stk")
        ];
        InstructionStep[] steps =
        [
            new() { Text = "Ha mel og salt i en bakebolle. Hold tilbake 1 dl mel." },
            new() { Text = "Smuldre gjæren i melkeblandingen." },
            new() { Text = "Pynt med rosiner. Pensle med egg." }
        ];

        var result = MentionTagApplier.Apply(list, steps,
        [
            new(0, "mel", 0), new(0, "salt", 1), new(0, "1 dl mel", 0), new(1, "gjæren", 2),
            new(2, "rosiner", 4), new(2, "egg", 5)
        ]);

        Assert.Equal(5, result.AddedCount); // "1 dl mel" is a partial amount, and mel is already tagged
        Assert.Equal("Ha @[0] og @[1] i en bakebolle. Hold tilbake 1 dl mel.", result.Steps[0].Text);
        Assert.Equal("Smuldre @[0] i melkeblandingen.", result.Steps[1].Text);
        Assert.Equal("Pynt med @[0]. Pensle med @[1].", result.Steps[2].Text);
        Assert.Equal(["id-egg til pensling"], result.Steps[2].Mentions.Skip(1).Select(m => m.IngredientId));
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
