using Microsoft.AspNetCore.Mvc;
using RecipeApi.Features.Auth;
using RecipeApi.Features.Groups;
using RecipeApi.Features.Recipes;
using Xunit;

namespace RecipeApi.Tests.Recipes;

/// <summary>
/// /api/recipes/offline-manifest drives what the frontend keeps on the device, so it
/// must list exactly the recipes the caller may open: no more (a private recipe would
/// leak to disk), no less (a visible one would be missing offline).
/// </summary>
public class RecipeOfflineManifestTests
{
    private const string OtherEmail = "other@example.com";

    private static Recipe SeedRecipe(
        RecipeTestContext ctx, string title, string ownerEmail, string visibility = "Public", string? imageUrl = null)
    {
        var recipe = new Recipe
        {
            Title = title,
            OwnerEmail = ownerEmail,
            Visibility = visibility,
            ImageUrl = imageUrl
        };

        ctx.Db.Recipes.Add(recipe);
        ctx.Db.SaveChanges();
        return recipe;
    }

    private static User SeedUser(RecipeTestContext ctx, string email)
    {
        var user = new User { Email = email, DisplayName = email, CreatedAt = DateTime.UtcNow };
        ctx.Db.Users.Add(user);
        ctx.Db.SaveChanges();
        return user;
    }

    /// <summary>Puts <paramref name="recipe"/> in a group whose only members are <paramref name="members"/>.</summary>
    private static void ShareWithGroup(RecipeTestContext ctx, Recipe recipe, params User[] members)
    {
        var group = new Group { Name = "Familien", OwnerId = members[0].Id, CreatedAt = DateTime.UtcNow };
        ctx.Db.Groups.Add(group);
        ctx.Db.SaveChanges();

        foreach (var member in members)
            ctx.Db.GroupMembers.Add(new GroupMember { GroupId = group.Id, UserId = member.Id, JoinedAt = DateTime.UtcNow });

        ctx.Db.RecipeGroups.Add(new RecipeGroup { RecipeId = recipe.Id, GroupId = group.Id });
        ctx.Db.SaveChanges();
    }

    /// <summary>
    /// The manifest entries for recipes this test seeded. EnsureCreated applies the
    /// HasData seed (four public demo recipes), which every caller can see; they are
    /// filtered out so each test asserts on its own rows only.
    /// </summary>
    private static List<OfflineManifestEntryDto> Unwrap(
        RecipeTestContext ctx, ActionResult<List<OfflineManifestEntryDto>> result)
    {
        var entries = result.Value
            ?? Assert.IsType<List<OfflineManifestEntryDto>>(Assert.IsType<OkObjectResult>(result.Result).Value);
        return entries.Where(e => !SeededIds(ctx).Contains(e.Id)).ToList();
    }

    private static HashSet<int> SeededIds(RecipeTestContext ctx) =>
        ctx.Db.Recipes.Where(r => r.OwnerEmail == null).Select(r => r.Id).ToHashSet();

    [Fact]
    public async Task IncludesPublicAndOwnPrivateRecipes()
    {
        using var ctx = new RecipeTestContext();
        var publicRecipe = SeedRecipe(ctx, "Offentlig", OtherEmail);
        var ownPrivate = SeedRecipe(ctx, "Min hemmelige", RecipeTestContext.OwnerEmail, visibility: "Private");

        var ids = Unwrap(ctx, await ctx.CreateController().GetOfflineManifest()).Select(e => e.Id).ToList();

        Assert.Equal([publicRecipe.Id, ownPrivate.Id], ids);
    }

    [Fact]
    public async Task ExcludesOtherUsersPrivateRecipes()
    {
        using var ctx = new RecipeTestContext();
        SeedRecipe(ctx, "Andres hemmelige", OtherEmail, visibility: "Private");

        var entries = Unwrap(ctx, await ctx.CreateController().GetOfflineManifest());

        Assert.Empty(entries);
    }

    [Fact]
    public async Task IncludesGroupRecipesOnlyForMembers()
    {
        using var ctx = new RecipeTestContext();
        var owner = SeedUser(ctx, OtherEmail);
        var me = SeedUser(ctx, RecipeTestContext.OwnerEmail);
        var outsider = SeedUser(ctx, "outsider@example.com");
        var recipe = SeedRecipe(ctx, "Gruppeoppskrift", OtherEmail, visibility: "Group");
        ShareWithGroup(ctx, recipe, owner, me);

        var mine = Unwrap(ctx, await ctx.CreateController().GetOfflineManifest());
        var outsiders = Unwrap(ctx, await ctx.CreateController(email: outsider.Email).GetOfflineManifest());

        Assert.Equal([recipe.Id], mine.Select(e => e.Id));
        Assert.Empty(outsiders);
    }

    [Fact]
    public async Task CarriesUpdatedAtAndImageUrl()
    {
        using var ctx = new RecipeTestContext();
        var recipe = SeedRecipe(ctx, "Med bilde", RecipeTestContext.OwnerEmail,
            imageUrl: RecipeTestContext.BlobContainerUrl + "main.jpg");
        var updatedAt = new DateTime(2026, 11, 1, 12, 0, 0, DateTimeKind.Utc);
        recipe.UpdatedAt = updatedAt;
        ctx.Db.SaveChanges();

        var entry = Assert.Single(Unwrap(ctx, await ctx.CreateController().GetOfflineManifest()));

        Assert.Equal(recipe.Id, entry.Id);
        Assert.Equal(updatedAt, entry.UpdatedAt);
        Assert.Equal(RecipeTestContext.BlobContainerUrl + "main.jpg", entry.ImageUrl);
    }

    [Fact]
    public async Task WithoutAuthentication_IsUnauthorized()
    {
        using var ctx = new RecipeTestContext();
        SeedRecipe(ctx, "Offentlig", OtherEmail);

        var result = await ctx.CreateController(email: null).GetOfflineManifest();

        Assert.IsType<UnauthorizedObjectResult>(result.Result);
    }
}
