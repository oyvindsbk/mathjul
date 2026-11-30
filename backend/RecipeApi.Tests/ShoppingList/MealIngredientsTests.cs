using Microsoft.AspNetCore.Mvc;
using RecipeApi.Features.Matkasse;
using RecipeApi.Features.MealPlans;
using RecipeApi.Features.Recipes;
using RecipeApi.Features.ShoppingList;
using Xunit;

namespace RecipeApi.Tests.ShoppingList;

/// <summary>The rules for a picked meal's ingredients (075 R4), without a database.</summary>
public class MealIngredientsTests
{
    private static StructuredIngredient Ing(string name, decimal? qty = null, string? unit = null) =>
        new() { Name = name, Quantity = qty, Unit = unit };

    private static PickedMeal Meal(string title, params StructuredIngredient[] ingredients) => new(title, ingredients);

    private static List<ShoppingSuggestionDto> Build(IReadOnlyList<PickedMeal> meals, params string[] onList) =>
        MealIngredients.Build(meals, onList.Select(IngredientNames.Normalize).ToHashSet());

    [Fact]
    public void MergesOnNormalisedName_AndListsEveryMealThatUsesIt()
    {
        var result = Build([
            Meal("Taco", Ing("Løk, finhakket", 1, "stk")),
            Meal("Gryte", Ing("løk", 2, "stk")),
        ]);

        var onion = Assert.Single(result);
        Assert.Equal("Løk, finhakket", onion.Name);
        Assert.Equal("løk", onion.NormalizedName);
        Assert.Equal(3m, Assert.Single(onion.Quantities).Quantity);
        Assert.Equal(["Taco", "Gryte"], onion.Recipes);
    }

    [Fact]
    public void SumsOnlyWithinTheSameUnit_IgnoringCase()
    {
        var result = Build([
            Meal("A", Ing("melk", 2, "dl"), Ing("melk", 1, "L")),
            Meal("B", Ing("melk", 3, "DL"), Ing("melk")),
        ]);

        var milk = Assert.Single(result);
        Assert.Equal(3, milk.Quantities.Count);
        Assert.Equal(5m, milk.Quantities.Single(q => q.Unit?.ToLowerInvariant() == "dl").Quantity);
        Assert.Equal(1m, milk.Quantities.Single(q => q.Unit == "L").Quantity);
        Assert.Null(milk.Quantities.Single(q => q.Unit == null).Quantity);
    }

    [Fact]
    public void LeavesOutWhatIsAlreadyOnTheList() =>
        Assert.Equal(["tortilla"], Build([Meal("Taco", Ing("Revet ost"), Ing("tortilla"))], "Ost").Select(s => s.NormalizedName));

    [Fact]
    public void SkipsIngredientsWithoutAName() =>
        Assert.Empty(Build([Meal("Taco", Ing("  "), Ing("(valgfritt)"))]));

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

        Assert.Equal(["kjøttdeig", "brun saus", "poteter", "salat"], MealIngredients.ForMeal(main).Select(i => i.Name));
    }
}

/// <summary>GET shopping-list/meals and shopping-list/ingredients against an in-memory database.</summary>
public sealed class MealIngredientsEndpointTests : IDisposable
{
    private static readonly DateOnly Today = new(2026, 11, 30);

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

    private MealPlan Plan(DateOnly date, Recipe? recipe = null, string? customTitle = null, int? groupId = null, int? matkasseId = null)
    {
        var plan = new MealPlan
        {
            GroupId = groupId ?? _ctx.GroupId, Date = date, RecipeId = recipe?.Id,
            CustomTitle = customTitle, MatkasseRecipeId = matkasseId,
        };
        _ctx.Db.MealPlans.Add(plan);
        _ctx.Db.SaveChanges();
        return plan;
    }

    private static T Value<T>(ActionResult<T> result) =>
        (T)Assert.IsType<OkObjectResult>(result.Result).Value!;

    // ── Upcoming meals ─────────────────────────────────────────────────────

    [Fact]
    public async Task Meals_FromTodayOnward_InDateOrder_NoWeekLimit()
    {
        var taco = AddRecipe("Taco");
        Plan(Today.AddDays(-1), AddRecipe("I går"));
        Plan(Today.AddDays(40), AddRecipe("Langt fram"));
        Plan(Today, taco);
        Plan(Today.AddDays(3), customTitle: "Rester");
        Plan(Today, AddRecipe("Naboens"), groupId: _ctx.OtherGroupId);

        var meals = Value(await Controller().GetUpcomingMeals(_ctx.GroupId, "2026-11-30"));

        Assert.Equal(["Taco", "Rester", "Langt fram"], meals.Select(m => m.Title));
        Assert.Equal(["2026-11-30", "2026-12-03", "2027-01-09"], meals.Select(m => m.Date));
        Assert.Equal([true, false, true], meals.Select(m => m.HasIngredients));
    }

    [Fact]
    public async Task Meals_MatkasseEntriesAreNamedButHaveNoIngredients()
    {
        var matkasse = new MatkasseRecipe { GroupId = _ctx.GroupId, Tittel = "Pasta pesto", Leverandor = "Hellofresh", UkeStart = Today };
        _ctx.Db.MatkasseRecipes.Add(matkasse);
        _ctx.Db.SaveChanges();
        Plan(Today, matkasseId: matkasse.Id);

        var meal = Assert.Single(Value(await Controller().GetUpcomingMeals(_ctx.GroupId, "2026-11-30")));

        Assert.Equal(("Pasta pesto", false), (meal.Title, meal.HasIngredients));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("30.11.2026")]
    public async Task Meals_BadFrom_Is400(string? from) =>
        Assert.IsType<BadRequestObjectResult>((await Controller().GetUpcomingMeals(_ctx.GroupId, from)).Result);

    // ── Ingredients of picked meals ────────────────────────────────────────

    [Fact]
    public async Task Ingredients_OfThePickedMealsOnly_IncludingSideDishes()
    {
        var main = AddRecipe("Kjøttkaker", "kjøttdeig");
        var side = AddRecipe("Kokte poteter", "poteter");
        _ctx.Db.RecipeSideDishes.Add(new RecipeSideDish { RecipeId = main.Id, SideDishRecipeId = side.Id, SortOrder = 0 });
        _ctx.Db.SaveChanges();
        var picked = Plan(Today, main);
        Plan(Today.AddDays(1), AddRecipe("Taco", "tortilla"));

        var result = Value(await Controller().GetMealIngredients(_ctx.GroupId, $"{picked.Id}"));

        Assert.Equal(["kjøttdeig", "poteter"], result.Select(s => s.NormalizedName));
        Assert.All(result, s => Assert.Equal(["Kjøttkaker"], s.Recipes));
    }

    [Fact]
    public async Task Ingredients_LeaveOutOpenAndBoughtItems_AndIgnoreOtherGroupsMeals()
    {
        var mine = Plan(Today, AddRecipe("Taco", "tortilla", "ost", "salsa"));
        var theirs = Plan(Today, AddRecipe("Naboens", "nabomat"), groupId: _ctx.OtherGroupId);
        _ctx.Db.ShoppingListItems.AddRange(
            new ShoppingListItem { GroupId = _ctx.GroupId, Name = "Ost", NormalizedName = "ost", Status = ShoppingListStatuses.Open },
            new ShoppingListItem { GroupId = _ctx.GroupId, Name = "Salsa", NormalizedName = "salsa", Status = ShoppingListStatuses.Bought });
        _ctx.Db.SaveChanges();

        var result = Value(await Controller().GetMealIngredients(_ctx.GroupId, $"{mine.Id},{theirs.Id}"));

        Assert.Equal(["tortilla"], result.Select(s => s.NormalizedName));
    }

    [Fact]
    public async Task Ingredients_NothingPicked_IsEmpty() =>
        Assert.Empty(Value(await Controller().GetMealIngredients(_ctx.GroupId, "")));

    [Theory]
    [InlineData("1,abc")]
    [InlineData("1;2")]
    public async Task Ingredients_BadIds_Are400(string ids) =>
        Assert.IsType<BadRequestObjectResult>((await Controller().GetMealIngredients(_ctx.GroupId, ids)).Result);

    [Fact]
    public async Task Ingredients_TooManyMeals_Is400()
    {
        var ids = string.Join(',', Enumerable.Range(1, 51));
        Assert.IsType<BadRequestObjectResult>((await Controller().GetMealIngredients(_ctx.GroupId, ids)).Result);
    }

    // ── Access ─────────────────────────────────────────────────────────────

    [Fact]
    public async Task NonMember_Is403_Anonymous_Is401()
    {
        var outsider = Controller(GroupTestContext.OutsiderEmail);
        Assert.Equal(403, Assert.IsType<ObjectResult>((await outsider.GetUpcomingMeals(_ctx.GroupId, "2026-11-30")).Result).StatusCode);
        Assert.Equal(403, Assert.IsType<ObjectResult>((await outsider.GetMealIngredients(_ctx.GroupId, "1")).Result).StatusCode);

        var anonymous = Controller(email: null);
        Assert.IsType<UnauthorizedResult>((await anonymous.GetUpcomingMeals(_ctx.GroupId, "2026-11-30")).Result);
        Assert.IsType<UnauthorizedResult>((await anonymous.GetMealIngredients(_ctx.GroupId, "1")).Result);
    }
}
