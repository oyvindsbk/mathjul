using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using RecipeApi.Features.Auth;
using RecipeApi.Features.Recipes;
using RecipeApi.Features.Recipes.MentionTagging;
using RecipeApi.Infrastructure;

namespace RecipeApi.Tests.Recipes;

/// <summary>
/// Builds an isolated in-memory database and a RecipesController wired to it.
///
/// Note: the InMemory provider enforces neither foreign keys nor unique indexes, so it
/// cannot verify the Cascade/Restrict behaviour of RecipeSideDishes. That is covered by
/// the migration applying against SQL Server. These tests target the validation logic.
/// </summary>
public sealed class RecipeTestContext : IDisposable
{
    public const string OwnerEmail = "owner@example.com";

    /// <summary>Container URL of <see cref="RealBlobStorage"/>; blob URLs in tests start with it.</summary>
    public const string BlobContainerUrl = "https://acct.blob.core.windows.net/recipe-images/";

    /// <summary>
    /// A real storage service on a fake account. Constructing it makes no network calls; it
    /// backs <see cref="IBlobStorageService.GetBlobPathFromUrl"/> on the mock so URL parsing
    /// in controller tests is the production code.
    /// </summary>
    private static readonly AzureBlobStorageService RealBlobStorage = new(new BlobStorageOptions
    {
        ContainerName = "recipe-images",
        ConnectionString = "DefaultEndpointsProtocol=https;AccountName=acct;AccountKey="
            + Convert.ToBase64String(new byte[64]) + ";EndpointSuffix=core.windows.net"
    });

    public RecipeDbContext Db { get; }

    /// <summary>The URL processor mock handed to the last created controller.</summary>
    public Mock<IRecipeUrlProcessor> UrlProcessor { get; } = new();

    /// <summary>The image processor mock handed to every created controller.</summary>
    public Mock<IRecipeImageProcessor> ImageProcessor { get; } = new();

    /// <summary>The blob storage mock handed to every created controller.</summary>
    public Mock<IBlobStorageService> BlobStorage { get; } = new();

    /// <summary>The tagger handed to every created controller. Tagging is off unless a test replaces it.</summary>
    public IIngredientMentionTagger MentionTagger { get; set; } = new DisabledIngredientMentionTagger();

    public RecipeTestContext()
    {
        var options = new DbContextOptionsBuilder<RecipeDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;

        Db = new RecipeDbContext(options);
        Db.Database.EnsureCreated();

        BlobStorage
            .Setup(b => b.DeleteByPrefixAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .Returns(Task.CompletedTask);
        BlobStorage
            .Setup(b => b.GetBlobPathFromUrl(It.IsAny<string>()))
            .Returns((string url) => RealBlobStorage.GetBlobPathFromUrl(url));
        BlobStorage
            .Setup(b => b.DeleteAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .Returns(Task.CompletedTask);
    }

    /// <summary>
    /// Creates a controller acting as <paramref name="email"/> (defaults to the recipe owner).
    /// <paramref name="configuration"/> and <paramref name="configureRequest"/> let share-URL
    /// tests supply Sharing:PublicBaseUrl and shape the incoming request (scheme, host,
    /// forwarded headers); both default to the previous empty-config / bare-request behaviour.
    /// </summary>
    public RecipesController CreateController(
        string? email = OwnerEmail,
        bool isAdmin = false,
        IConfiguration? configuration = null,
        Action<HttpRequest>? configureRequest = null)
    {
        var adminService = new Mock<IAdminService>();
        adminService.Setup(a => a.IsAdmin(It.IsAny<string>())).Returns(isAdmin);

        var controller = new RecipesController(
            Db,
            ImageProcessor.Object,
            UrlProcessor.Object,
            MentionTagger,
            BlobStorage.Object,
            adminService.Object,
            configuration ?? new ConfigurationBuilder().Build(),
            NullLogger<RecipesController>.Instance);

        var identity = email == null
            ? new ClaimsIdentity()
            : new ClaimsIdentity([new Claim(ClaimTypes.Email, email)], "Test");

        var httpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) };
        configureRequest?.Invoke(httpContext.Request);

        controller.ControllerContext = new ControllerContext
        {
            HttpContext = httpContext
        };

        return controller;
    }

    /// <summary>
    /// Returns the Tilbehør category. EnsureCreated applies the HasData seed on the
    /// InMemory provider, so the row already exists; this only resolves it.
    /// </summary>
    public Category SeedTilbehorCategory() => GetCategory(RecipeCategories.TilbehorId);

    /// <summary>Resolves a seeded category, or creates it if the seed did not cover it.</summary>
    public Category SeedCategory(int id, string name, string group)
    {
        var existing = Db.Categories.Find(id);
        if (existing != null)
            return existing;

        var category = new Category { Id = id, Name = name, Group = group };
        Db.Categories.Add(category);
        Db.SaveChanges();
        return category;
    }

    private Category GetCategory(int id) =>
        Db.Categories.Find(id)
        ?? throw new InvalidOperationException($"Category {id} is missing from the seed.");

    /// <summary>Seeds a recipe, optionally marked as Tilbehør.</summary>
    public Recipe SeedRecipe(string title, bool isTilbehor = false, string? ownerEmail = OwnerEmail)
    {
        var recipe = new Recipe
        {
            Title = title,
            OwnerEmail = ownerEmail,
            Visibility = "Public"
        };

        if (isTilbehor)
        {
            var tilbehor = Db.Categories.Find(RecipeCategories.TilbehorId)
                ?? throw new InvalidOperationException("Call SeedTilbehorCategory() first.");
            recipe.Categories.Add(tilbehor);
        }

        Db.Recipes.Add(recipe);
        Db.SaveChanges();
        return recipe;
    }

    /// <summary>Seeds a recipe carrying the given categories.</summary>
    public Recipe SeedRecipeWithCategories(string title, params Category[] categories)
    {
        var recipe = new Recipe
        {
            Title = title,
            OwnerEmail = OwnerEmail,
            Visibility = "Public"
        };

        foreach (var category in categories)
            recipe.Categories.Add(category);

        Db.Recipes.Add(recipe);
        Db.SaveChanges();
        return recipe;
    }

    /// <summary>Reads the persisted side-dish links for a recipe, in SortOrder.</summary>
    public List<RecipeSideDish> GetSideDishLinks(int recipeId) =>
        Db.RecipeSideDishes
            .AsNoTracking()
            .Where(sd => sd.RecipeId == recipeId)
            .OrderBy(sd => sd.SortOrder)
            .ToList();

    public void Dispose() => Db.Dispose();
}
