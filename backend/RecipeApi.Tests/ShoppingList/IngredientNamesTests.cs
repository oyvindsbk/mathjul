using RecipeApi.Features.ShoppingList;
using Xunit;

namespace RecipeApi.Tests.ShoppingList;

public class IngredientNamesTests
{
    [Theory]
    [InlineData("Løk", "løk")]
    [InlineData("  Melk  ", "melk")]
    [InlineData("Smør (usaltet)", "smør")]
    [InlineData("løk, finhakket", "løk")]
    [InlineData("Revet ost", "ost")]
    [InlineData("fersk basilikum", "basilikum")]
    [InlineData("frossen spinat", "spinat")]
    [InlineData("hvitløk-fedd", "hvitløk fedd")]
    [InlineData("rød   paprika", "rød paprika")]
    [InlineData("Æbleeddik", "æbleeddik")]
    [InlineData("kokt", "kokt")]
    [InlineData("", "")]
    [InlineData(null, "")]
    [InlineData("   ", "")]
    public void Normalize_CleansTheName(string? input, string expected) =>
        Assert.Equal(expected, IngredientNames.Normalize(input));

    [Fact]
    public void Normalize_OnlyStripsPreparationWordWhenItIsTheFirstWord() =>
        Assert.Equal("ost revet", IngredientNames.Normalize("ost revet"));
}
