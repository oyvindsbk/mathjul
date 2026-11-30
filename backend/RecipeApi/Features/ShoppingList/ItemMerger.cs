namespace RecipeApi.Features.ShoppingList;

/// <summary>
/// Folds a new item into an existing list so repeated adds sum up instead of piling up
/// duplicate rows. Pure: works on the in-memory list, the caller persists the result.
/// </summary>
public static class ItemMerger
{
    /// <summary>
    /// Merges <paramref name="incoming"/> into the open shopping-list items when one has the
    /// same normalised name and unit; otherwise appends it. Returns the item that now holds
    /// the amount — the matched existing item, or <paramref name="incoming"/> itself.
    /// </summary>
    public static ShoppingListItem MergeIntoShoppingList(List<ShoppingListItem> items, ShoppingListItem incoming)
    {
        var unitKey = ShoppingListFields.UnitKey(incoming.Unit);
        var existing = items.FirstOrDefault(i =>
            i.Status == ShoppingListStatuses.Open
            && i.NormalizedName == incoming.NormalizedName
            && ShoppingListFields.UnitKey(i.Unit) == unitKey);

        if (existing == null)
        {
            items.Add(incoming);
            return incoming;
        }

        existing.Quantity = ShoppingListFields.AddQuantities(existing.Quantity, incoming.Quantity);
        existing.Note ??= incoming.Note;
        return existing;
    }
}
