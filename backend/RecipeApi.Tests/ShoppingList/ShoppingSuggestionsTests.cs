using Microsoft.AspNetCore.Mvc;
using RecipeApi.Features.Matkasse;
using RecipeApi.Features.MealPlans;
using RecipeApi.Features.Recipes;
using RecipeApi.Features.ShoppingList;
using Xunit;

namespace RecipeApi.Tests.ShoppingList;

/// <summary>The suggestion rules (075 R4), without a database.</summary>
public class WeekIngredientsTests
{
    private static readonly DateOnly Monday = new(2026, 11, 30);

    private static StructuredIngredient Ing(string name, decimal? qty = null, string? unit = null) =>
        new() { Name = name, Quantity = qty, Unit = unit };

    private static WeekMeal Meal(int day, string title, params StructuredIngredient[] ingredients) =>
        new(Monday.AddDays(day), title, true, ingredients);

    private static ShoppingSuggestionsDto Build(IReadOnlyList<WeekMeal> meals, params string[] onList) =>
        WeekIngredients.Build(Monday, meals, onList.Select(IngredientNames.Normalize).ToHashSet());

    [Fact]
    public void MergesOnNormalisedName_AndListsEveryMealThatUsesIt()
    {
        var result = Build([
            Meal(0, "Taco", Ing("Løk, finhakket", 1, "stk")),
            Meal(1, "Gryte", Ing("løk", 2, "stk")),
        ]);

        var onion = Assert.Single(result.Suggestions);
        Assert.Equal("Løk, finhakket", onion.Name);
        Assert.Equal("løk", onion.NormalizedName);
        Assert.Equal(3m, Assert.Single(onion.Quantities).Quantity);
        Assert.Equal(["Taco", "Gryte"], onion.Recipes);
    }

    [Fact]
    public void SumsOnlyWithinTheSameUnit_IgnoringCase()
    {
        var result = Build([
            Meal(0, "A", Ing("melk", 2, "dl"), Ing("melk", 1, "L")),
            Meal(1, "B", Ing("melk", 3, "DL"), Ing("melk")),
        ]);

        var milk = Assert.Single(result.Suggestions);
        Assert.Equal(3, milk.Quantities.Count);
        Assert.Equal(5m, milk.Quantities.Single(q => q.Unit?.ToLowerInvariant() == "dl").Quantity);
        Assert.Equal(1m, milk.Quantities.Single(q => q.Unit == "L").Quantity);
        Assert.Null(milk.Quantities.Single(q => q.Unit == null).Quantity);
    }

    [Fact]
    public void LeavesOutWhatIsAlreadyOnTheList()
    {
        var result = Build([Meal(0, "Taco", Ing("Revet ost"), Ing("tortilla"))], "Ost");

        Assert.Equal(["tortilla"], result.Suggestions.Select(s => s.NormalizedName));
    }

    [Fact]
    public void MealsWithoutIngredients_AreListedSeparately()
    {
        var result = Build([
            new WeekMeal(Monday.AddDays(2), "HelloFresh: Pasta", false, []),
            Meal(0, "Taco", Ing("tortilla")),
        ]);

        var meal = Assert.Single(result.WithoutIngredients);
        Assert.Equal("2026-12-02", meal.Date);
        Assert.Equal("HelloFresh: Pasta", meal.Title);
        Assert.Single(result.Suggestions);
    }

    [Fact]
    public void SkipsIngredientsWithoutAName()
    {
        var result = Build([Meal(0, "Taco", Ing("  "), Ing("(valgfritt)"))]);

        Assert.Empty(result.Suggestions);
    }

    [Fact]
    public void ForMeal_IncludesSectionsAndSideDishesInOrder()
    {
        var side2 = new Recipe { Title = "Salat", Ingredients = [Ing("salat")] };
        var side1 = new Recipe { Title = "Poteter", Ingredients = [Ing("poteter")] };
        var main = new Recipe
        {
            Title = "Kjøttkaker",
            Ingredients = [Ing("kjøttdeig")],
            IngredientSections = [new IngredientSection { Heading = "Saus", Ingredients = [Ing("brun saus")] }],
            SideDishes =
            [
                new RecipeSideDish { SideDishRecipe = side2, SortOrder = 1 },
                new RecipeSideDish { SideDishRecipe = side1, SortOrder = 0 },
            ],
        };

        Assert.Equal(["kjøttdeig", "brun saus", "poteter", "salat"], WeekIngredients.ForMeal(main).Select(i => i.Name));
    }
}

/// <summary>GET shopping-list/suggestions against an in-memory database.</summary>
public sealed class ShoppingSuggestionsEndpointTests : IDisposable
{
    private static readonly DateOnly Monday = new(2026, 11, 30);

    private readonly GroupTestContext _ctx = new();

    public void Dispose() => _ctx.Dispose();

    private ShoppingListController Controller(string? email = GroupTestContext.MemberEmail) =>
        GroupTestContext.WithCaller(new ShoppingListController(_ctx.Db), email);

    private Recipe AddRecipe(string title, params string[] ingredients)
    {
        var recipe = new Recipe
        {
            Title = title,
            Visibility = "Public",
            Ingredients = ingredients.Select(n => new StructuredIngredient { Name = n }).ToList(),
        };
        _ctx.Db.Recipes.Add(recipe);
        _ctx.Db.SaveChanges();
        return recipe;
    }

    private static T Value<T>(ActionResult<T> result) =>
        (T)Assert.IsType<OkObjectResult>(result.Result).Value!;

    [Fact]
    public async Task ReturnsTheWeeksIngredients_IncludingSideDishes()
    {
        var main = AddRecipe("Kjøttkaker", "kjøttdeig");
        var side = AddRecipe("Kokte poteter", "poteter");
        _ctx.Db.RecipeSideDishes.Add(new RecipeSideDish { RecipeId = main.Id, SideDishRecipeId = side.Id, SortOrder = 0 });
        _ctx.Db.MealPlans.Add(new MealPlan { GroupId = _ctx.GroupId, Date = Monday, RecipeId = main.Id });
        _ctx.Db.SaveChanges();

        var result = Value(await Controller().GetSuggestions(_ctx.GroupId, "2026-11-30"));

        Assert.Equal("2026-11-30", result.WeekStart);
        Assert.Equal(["kjøttdeig", "poteter"], result.Suggestions.Select(s => s.NormalizedName));
        Assert.All(result.Suggestions, s => Assert.Equal(["Kjøttkaker"], s.Recipes));
    }

    [Fact]
    public async Task OnlyCoversTheSevenDaysAndThisGroup()
    {
        _ctx.Db.MealPlans.AddRange(
            new MealPlan { GroupId = _ctx.GroupId, Date = Monday.AddDays(6), RecipeId = AddRecipe("Søndag", "søndagsmat").Id },
            new MealPlan { GroupId = _ctx.GroupId, Date = Monday.AddDays(7), RecipeId = AddRecipe("Neste uke", "nesteukemat").Id },
            new MealPlan { GroupId = _ctx.GroupId, Date = Monday.AddDays(-1), RecipeId = AddRecipe("Forrige uke", "forrigeukemat").Id },
            new MealPlan { GroupId = _ctx.OtherGroupId, Date = Monday, RecipeId = AddRecipe("Naboen", "nabomat").Id });
        _ctx.Db.SaveChanges();

        var result = Value(await Controller().GetSuggestions(_ctx.GroupId, "2026-11-30"));

        Assert.Equal(["søndagsmat"], result.Suggestions.Select(s => s.NormalizedName));
    }

    [Fact]
    public async Task LeavesOutOpenAndBoughtItemsOnThisGroupsList()
    {
        var recipe = AddRecipe("Taco", "tortilla", "ost", "salsa", "mais");
        _ctx.Db.MealPlans.Add(new MealPlan { GroupId = _ctx.GroupId, Date = Monday, RecipeId = recipe.Id });
        _ctx.Db.ShoppingListItems.AddRange(
            new ShoppingListItem { GroupId = _ctx.GroupId, Name = "Ost", NormalizedName = "ost", Status = ShoppingListStatuses.Open },
            new ShoppingListItem { GroupId = _ctx.GroupId, Name = "Salsa", NormalizedName = "salsa", Status = ShoppingListStatuses.Bought },
            // Another group's list must not hide anything here.
            new ShoppingListItem { GroupId = _ctx.OtherGroupId, Name = "Mais", NormalizedName = "mais" });
        _ctx.Db.SaveChanges();

        var result = Value(await Controller().GetSuggestions(_ctx.GroupId, "2026-11-30"));

        Assert.Equal(["mais", "tortilla"], result.Suggestions.Select(s => s.NormalizedName));
    }

    [Fact]
    public async Task MatkasseAndCustomEntries_AreNamedWithoutIngredients()
    {
        var matkasse = new MatkasseRecipe { GroupId = _ctx.GroupId, Tittel = "Pasta pesto", Leverandor = "Hellofresh", UkeStart = Monday };
        _ctx.Db.MatkasseRecipes.Add(matkasse);
        _ctx.Db.SaveChanges();
        _ctx.Db.MealPlans.AddRange(
            new MealPlan { GroupId = _ctx.GroupId, Date = Monday, MatkasseRecipeId = matkasse.Id },
            new MealPlan { GroupId = _ctx.GroupId, Date = Monday.AddDays(1), CustomTitle = "Rester" });
        _ctx.Db.SaveChanges();

        var result = Value(await Controller().GetSuggestions(_ctx.GroupId, "2026-11-30"));

        Assert.Empty(result.Suggestions);
        Assert.Equal(["Pasta pesto", "Rester"], result.WithoutIngredients.Select(m => m.Title));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("30.11.2026")]
    [InlineData("2026-13-01")]
    public async Task BadWeekStart_Is400(string? weekStart)
    {
        var result = await Controller().GetSuggestions(_ctx.GroupId, weekStart);

        Assert.IsType<BadRequestObjectResult>(result.Result);
    }

    [Fact]
    public async Task NonMember_Is403()
    {
        var result = await Controller(GroupTestContext.OutsiderEmail).GetSuggestions(_ctx.GroupId, "2026-11-30");

        Assert.Equal(403, Assert.IsType<ObjectResult>(result.Result).StatusCode);
    }

    [Fact]
    public async Task Anonymous_Is401()
    {
        var result = await Controller(email: null).GetSuggestions(_ctx.GroupId, "2026-11-30");

        Assert.IsType<UnauthorizedResult>(result.Result);
    }
}
