using RecipeApi.Features.Recipes;

namespace RecipeApi.Features.ShoppingList;

/// <summary>
/// One planned meal. <see cref="Ingredients"/> covers the recipe and its side dishes,
/// and is empty for matkasse and custom entries (<see cref="HasIngredients"/> false).
/// </summary>
public record WeekMeal(DateOnly Date, string Title, bool HasIngredients, IReadOnlyList<StructuredIngredient> Ingredients);

/// <summary>
/// The week's ingredients as shopping-list suggestions (075 R4). Pure, so the rules
/// can be tested without a database: merge on normalised name, sum amounts per unit,
/// and leave out anything already on the list.
/// </summary>
public static class WeekIngredients
{
    /// <summary>The recipe's own ingredients: the flat list plus every section.</summary>
    public static List<StructuredIngredient> Flatten(Recipe recipe) =>
        [.. recipe.Ingredients, .. recipe.IngredientSections.SelectMany(s => s.Ingredients)];

    /// <summary>
    /// A recipe's ingredients followed by those of its side dishes, in their display order.
    /// Side dishes are part of the meal, so their ingredients are needed too.
    /// </summary>
    public static List<StructuredIngredient> ForMeal(Recipe recipe) =>
    [
        .. Flatten(recipe),
        .. recipe.SideDishes.OrderBy(sd => sd.SortOrder).SelectMany(sd => Flatten(sd.SideDishRecipe)),
    ];

    /// <param name="namesOnList">Normalised names of every item on the list, open or bought.</param>
    public static ShoppingSuggestionsDto Build(
        DateOnly weekStart,
        IReadOnlyList<WeekMeal> meals,
        IReadOnlySet<string> namesOnList)
    {
        // Keyed by normalised name so "Revet ost" and "ost" end up on one line.
        var byName = new Dictionary<string, Accumulator>();
        var withoutIngredients = new List<MealWithoutIngredientsDto>();

        foreach (var meal in meals.OrderBy(m => m.Date))
        {
            if (!meal.HasIngredients)
            {
                withoutIngredients.Add(new MealWithoutIngredientsDto { Date = meal.Date.ToString("yyyy-MM-dd"), Title = meal.Title });
                continue;
            }

            foreach (var ingredient in meal.Ingredients)
            {
                var normalized = IngredientNames.Normalize(ingredient.Name);
                if (normalized.Length == 0 || namesOnList.Contains(normalized)) continue;

                if (!byName.TryGetValue(normalized, out var acc))
                    byName[normalized] = acc = new Accumulator(ingredient.Name.Trim(), normalized);
                acc.Add(ingredient, meal.Title);
            }
        }

        return new ShoppingSuggestionsDto
        {
            WeekStart = weekStart.ToString("yyyy-MM-dd"),
            // The client sorts for display (Norwegian collation); this keeps the API stable.
            Suggestions = byName.Values.OrderBy(a => a.NormalizedName, StringComparer.Ordinal).Select(a => a.ToDto()).ToList(),
            WithoutIngredients = withoutIngredients,
        };
    }

    private sealed class Accumulator(string name, string normalizedName)
    {
        public string NormalizedName { get; } = normalizedName;

        private readonly List<(string? Unit, decimal? Quantity)> _amounts = [];
        private readonly List<string> _recipes = [];

        public void Add(StructuredIngredient ingredient, string mealTitle)
        {
            _amounts.Add((ShoppingListFields.CleanUnit(ingredient.Unit), ingredient.Quantity));
            if (!_recipes.Contains(mealTitle)) _recipes.Add(mealTitle);
        }

        public ShoppingSuggestionDto ToDto() => new()
        {
            Name = name,
            NormalizedName = NormalizedName,
            // Amounts are only added together when the unit is the same; otherwise each unit keeps its own line.
            Quantities = _amounts
                .GroupBy(a => ShoppingListFields.UnitKey(a.Unit))
                .Select(g => new SuggestionQuantityDto
                {
                    Unit = g.First().Unit,
                    Quantity = g.Aggregate((decimal?)null, (sum, a) => ShoppingListFields.AddQuantities(sum, a.Quantity)),
                })
                .ToList(),
            Recipes = _recipes,
        };
    }
}

public class ShoppingSuggestionsDto
{
    public string WeekStart { get; set; } = string.Empty;
    public List<ShoppingSuggestionDto> Suggestions { get; set; } = new();
    public List<MealWithoutIngredientsDto> WithoutIngredients { get; set; } = new();
}

public class ShoppingSuggestionDto
{
    public string Name { get; set; } = string.Empty;
    public string NormalizedName { get; set; } = string.Empty;

    /// <summary>One entry per distinct unit; amounts in the same unit are summed.</summary>
    public List<SuggestionQuantityDto> Quantities { get; set; } = new();

    /// <summary>Titles of the planned meals that use the ingredient.</summary>
    public List<string> Recipes { get; set; } = new();
}

public class SuggestionQuantityDto
{
    public decimal? Quantity { get; set; }
    public string? Unit { get; set; }
}

public class MealWithoutIngredientsDto
{
    public string Date { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
}
