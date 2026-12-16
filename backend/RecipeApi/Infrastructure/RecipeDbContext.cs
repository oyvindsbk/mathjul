using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using RecipeApi.Features.Auth;
using RecipeApi.Features.FeaturePlanner;
using RecipeApi.Features.Groups;
using RecipeApi.Features.Matkasse;
using RecipeApi.Features.MealPlans;
using RecipeApi.Features.HeftyMesterskapet;
using RecipeApi.Features.Oda;
using RecipeApi.Features.Recipes;
using RecipeApi.Features.ShoppingList;
using RecipeApi.Features.Takeaways;

namespace RecipeApi.Infrastructure;

public class RecipeDbContext : DbContext
{
    public RecipeDbContext(DbContextOptions<RecipeDbContext> options) : base(options)
    {
    }

    public DbSet<Recipe> Recipes { get; set; }
    public DbSet<Category> Categories { get; set; }
    public DbSet<User> Users { get; set; }
    public DbSet<Group> Groups { get; set; }
    public DbSet<GroupMember> GroupMembers { get; set; }
    public DbSet<RecipeGroup> RecipeGroups { get; set; }
    public DbSet<RecipeLike> RecipeLikes { get; set; }
    public DbSet<RecipeSideDish> RecipeSideDishes { get; set; }
    public DbSet<RecipeShare> RecipeShares { get; set; }
    public DbSet<MealPlan> MealPlans { get; set; }
    public DbSet<MatkasseRecipe> MatkasseRecipes { get; set; }
    public DbSet<ShoppingListItem> ShoppingListItems { get; set; }
    public DbSet<Takeaway> Takeaways { get; set; }
    public DbSet<OdaConnection> OdaConnections { get; set; }
    public DbSet<OdaClientRegistration> OdaClientRegistrations { get; set; }
    public DbSet<OdaProductChoice> OdaProductChoices { get; set; }
    public DbSet<FeatureColumn> FeatureColumns { get; set; }
    public DbSet<FeatureCard> FeatureCards { get; set; }
    public DbSet<HeftyMesterskapetCompetition> HeftyMesterskapetCompetitions { get; set; }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // Configure User entity
        modelBuilder.Entity<User>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Email).IsRequired().HasMaxLength(200);
            entity.Property(e => e.DisplayName).IsRequired().HasMaxLength(100);
            entity.Property(e => e.Name).HasMaxLength(100);
            entity.Property(e => e.Nickname).HasMaxLength(50);
            entity.HasIndex(e => e.Email).IsUnique();
        });

        // Configure Group entity
        modelBuilder.Entity<Group>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Name).IsRequired().HasMaxLength(100);
            entity.HasOne(e => e.Owner)
                  .WithMany()
                  .HasForeignKey(e => e.OwnerId)
                  .OnDelete(DeleteBehavior.Restrict);
        });

        // Configure GroupMember join table
        modelBuilder.Entity<GroupMember>(entity =>
        {
            entity.HasKey(e => new { e.GroupId, e.UserId });
            entity.HasOne(e => e.Group)
                  .WithMany(g => g.Members)
                  .HasForeignKey(e => e.GroupId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.User)
                  .WithMany()
                  .HasForeignKey(e => e.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // Configure RecipeGroup join table
        modelBuilder.Entity<RecipeGroup>(entity =>
        {
            entity.HasKey(e => new { e.RecipeId, e.GroupId });
            entity.HasOne(e => e.Recipe)
                  .WithMany(r => r.Groups)
                  .HasForeignKey(e => e.RecipeId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Group)
                  .WithMany()
                  .HasForeignKey(e => e.GroupId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // Configure RecipeLike join table
        modelBuilder.Entity<RecipeLike>(entity =>
        {
            entity.HasKey(e => new { e.RecipeId, e.UserEmail });
            entity.Property(e => e.UserEmail).IsRequired().HasMaxLength(200);
            entity.Property(e => e.LikedAt).IsRequired();
            entity.HasOne(e => e.Recipe)
                  .WithMany()
                  .HasForeignKey(e => e.RecipeId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // Configure RecipeSideDish self-referencing join table.
        // Both foreign keys point at Recipes.Id, and SQL Server rejects two cascading
        // paths from one table to itself, so the reverse side must be Restrict.
        // Deleting a recipe used as a side dish is handled explicitly in DeleteRecipe.
        modelBuilder.Entity<RecipeSideDish>(entity =>
        {
            entity.HasKey(e => new { e.RecipeId, e.SideDishRecipeId });
            entity.HasIndex(e => new { e.RecipeId, e.SortOrder });
            entity.HasOne(e => e.Recipe)
                  .WithMany(r => r.SideDishes)
                  .HasForeignKey(e => e.RecipeId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.SideDishRecipe)
                  .WithMany(r => r.UsedAsSideDishIn)
                  .HasForeignKey(e => e.SideDishRecipeId)
                  .OnDelete(DeleteBehavior.Restrict);
        });

        // Configure RecipeShare entity.
        // Filtered unique index on RecipeId enforces "at most one active share" in the
        // database, so concurrent create requests cannot both insert an active row.
        modelBuilder.Entity<RecipeShare>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Token).IsRequired().HasMaxLength(64);
            entity.Property(e => e.CreatedByEmail).IsRequired().HasMaxLength(200);
            entity.Property(e => e.CreatedAt).IsRequired();
            entity.HasIndex(e => e.Token).IsUnique();
            entity.HasIndex(e => e.RecipeId)
                  .IsUnique()
                  .HasFilter("[RevokedAt] IS NULL");
            entity.HasOne(e => e.Recipe)
                  .WithMany()
                  .HasForeignKey(e => e.RecipeId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // Configure Takeaway entity (spec 080): dies with its group.
        modelBuilder.Entity<Takeaway>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Name).IsRequired().HasMaxLength(Takeaway.MaxNameLength);
            entity.Property(e => e.Place).IsRequired().HasMaxLength(Takeaway.MaxPlaceLength);
            entity.Property(e => e.OrderUrl).HasMaxLength(Takeaway.MaxOrderUrlLength);
            entity.Property(e => e.Note).HasMaxLength(Takeaway.MaxNoteLength);
            entity.Property(e => e.CreatedByEmail).IsRequired().HasMaxLength(200);
            entity.HasOne(e => e.Group)
                  .WithMany()
                  .HasForeignKey(e => e.GroupId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // Configure Category entity
        modelBuilder.Entity<Category>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Name).IsRequired().HasMaxLength(100);
            entity.Property(e => e.Group).HasMaxLength(50);
            entity.HasIndex(e => e.Name).IsUnique();
        });

        // Configure many-to-many Recipe <-> Category
        modelBuilder.Entity<Recipe>()
            .HasMany(r => r.Categories)
            .WithMany(c => c.Recipes)
            .UsingEntity(j => j.ToTable("RecipeCategory"));

        // Configure Recipe entity
        modelBuilder.Entity<Recipe>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Title).IsRequired().HasMaxLength(200);
            entity.Property(e => e.Description).HasMaxLength(1000);
            entity.Property(e => e.CookTime).HasMaxLength(50);
            entity.Property(e => e.CreatedAt).IsRequired();
            entity.Property(e => e.UpdatedAt).IsRequired();
            entity.Property(e => e.Visibility).IsRequired().HasMaxLength(20).HasDefaultValue("Public");
            entity.Property(e => e.OwnerEmail).HasMaxLength(200);

            // Pan dimensions are centimetres to at most one decimal; the default
            // decimal(18,2) would be 16 digits of headroom no tin will ever use.
            entity.Property(e => e.PanShape).HasMaxLength(20);
            entity.Property(e => e.PanDiameter).HasPrecision(5, 1);
            entity.Property(e => e.PanLength).HasPrecision(5, 1);
            entity.Property(e => e.PanWidth).HasPrecision(5, 1);
            entity.Property(e => e.PanHeight).HasPrecision(5, 1);

            entity.Property(e => e.Ingredients)
                .HasConversion(
                    v => JsonSerializer.Serialize(v, (JsonSerializerOptions?)null),
                    v => string.IsNullOrWhiteSpace(v) ? new() : JsonSerializer.Deserialize<List<StructuredIngredient>>(v, (JsonSerializerOptions?)null) ?? new())
                .HasColumnType("nvarchar(max)")
                .Metadata.SetValueComparer(new ValueComparer<List<StructuredIngredient>>(
                    (c1, c2) => JsonSerializer.Serialize(c1, (JsonSerializerOptions?)null) == JsonSerializer.Serialize(c2, (JsonSerializerOptions?)null),
                    c => c == null ? 0 : JsonSerializer.Serialize(c, (JsonSerializerOptions?)null).GetHashCode(),
                    c => JsonSerializer.Deserialize<List<StructuredIngredient>>(JsonSerializer.Serialize(c, (JsonSerializerOptions?)null), (JsonSerializerOptions?)null)!));

            entity.Property(e => e.InstructionSteps)
                .HasConversion(
                    v => JsonSerializer.Serialize(v, (JsonSerializerOptions?)null),
                    v => string.IsNullOrWhiteSpace(v) ? new() : JsonSerializer.Deserialize<List<InstructionStep>>(v, (JsonSerializerOptions?)null) ?? new())
                .HasColumnType("nvarchar(max)")
                .Metadata.SetValueComparer(new ValueComparer<List<InstructionStep>>(
                    (c1, c2) => JsonSerializer.Serialize(c1, (JsonSerializerOptions?)null) == JsonSerializer.Serialize(c2, (JsonSerializerOptions?)null),
                    c => c == null ? 0 : JsonSerializer.Serialize(c, (JsonSerializerOptions?)null).GetHashCode(),
                    c => JsonSerializer.Deserialize<List<InstructionStep>>(JsonSerializer.Serialize(c, (JsonSerializerOptions?)null), (JsonSerializerOptions?)null)!));

            entity.Property(e => e.IngredientSections)
                .HasConversion(
                    v => JsonSerializer.Serialize(v, (JsonSerializerOptions?)null),
                    v => string.IsNullOrWhiteSpace(v) ? new() : JsonSerializer.Deserialize<List<IngredientSection>>(v, (JsonSerializerOptions?)null) ?? new())
                .HasColumnType("nvarchar(max)")
                .Metadata.SetValueComparer(new ValueComparer<List<IngredientSection>>(
                    (c1, c2) => JsonSerializer.Serialize(c1, (JsonSerializerOptions?)null) == JsonSerializer.Serialize(c2, (JsonSerializerOptions?)null),
                    c => c == null ? 0 : JsonSerializer.Serialize(c, (JsonSerializerOptions?)null).GetHashCode(),
                    c => JsonSerializer.Deserialize<List<IngredientSection>>(JsonSerializer.Serialize(c, (JsonSerializerOptions?)null), (JsonSerializerOptions?)null)!));

            entity.Property(e => e.InstructionSections)
                .HasConversion(
                    v => JsonSerializer.Serialize(v, (JsonSerializerOptions?)null),
                    v => string.IsNullOrWhiteSpace(v) ? new() : JsonSerializer.Deserialize<List<InstructionSection>>(v, (JsonSerializerOptions?)null) ?? new())
                .HasColumnType("nvarchar(max)")
                .Metadata.SetValueComparer(new ValueComparer<List<InstructionSection>>(
                    (c1, c2) => JsonSerializer.Serialize(c1, (JsonSerializerOptions?)null) == JsonSerializer.Serialize(c2, (JsonSerializerOptions?)null),
                    c => c == null ? 0 : JsonSerializer.Serialize(c, (JsonSerializerOptions?)null).GetHashCode(),
                    c => JsonSerializer.Deserialize<List<InstructionSection>>(JsonSerializer.Serialize(c, (JsonSerializerOptions?)null), (JsonSerializerOptions?)null)!));

            entity.Property(e => e.Tips)
                .HasConversion(
                    v => JsonSerializer.Serialize(v, (JsonSerializerOptions?)null),
                    v => string.IsNullOrWhiteSpace(v) ? new() : JsonSerializer.Deserialize<List<string>>(v, (JsonSerializerOptions?)null) ?? new())
                .HasColumnType("nvarchar(max)")
                .Metadata.SetValueComparer(new ValueComparer<List<string>>(
                    (c1, c2) => JsonSerializer.Serialize(c1, (JsonSerializerOptions?)null) == JsonSerializer.Serialize(c2, (JsonSerializerOptions?)null),
                    c => c == null ? 0 : JsonSerializer.Serialize(c, (JsonSerializerOptions?)null).GetHashCode(),
                    c => JsonSerializer.Deserialize<List<string>>(JsonSerializer.Serialize(c, (JsonSerializerOptions?)null), (JsonSerializerOptions?)null)!));

            entity.Property(e => e.SourceImageUrls)
                .HasConversion(
                    v => JsonSerializer.Serialize(v, (JsonSerializerOptions?)null),
                    v => string.IsNullOrWhiteSpace(v) ? new() : JsonSerializer.Deserialize<List<string>>(v, (JsonSerializerOptions?)null) ?? new())
                .HasColumnType("nvarchar(max)")
                .Metadata.SetValueComparer(new ValueComparer<List<string>>(
                    (c1, c2) => JsonSerializer.Serialize(c1, (JsonSerializerOptions?)null) == JsonSerializer.Serialize(c2, (JsonSerializerOptions?)null),
                    c => c == null ? 0 : JsonSerializer.Serialize(c, (JsonSerializerOptions?)null).GetHashCode(),
                    c => JsonSerializer.Deserialize<List<string>>(JsonSerializer.Serialize(c, (JsonSerializerOptions?)null), (JsonSerializerOptions?)null)!));

            entity.Property(e => e.AvailablePanPresetIds)
                .HasConversion(
                    v => JsonSerializer.Serialize(v, (JsonSerializerOptions?)null),
                    v => string.IsNullOrWhiteSpace(v) ? new() : JsonSerializer.Deserialize<List<string>>(v, (JsonSerializerOptions?)null) ?? new())
                .HasColumnType("nvarchar(max)")
                .Metadata.SetValueComparer(new ValueComparer<List<string>>(
                    (c1, c2) => JsonSerializer.Serialize(c1, (JsonSerializerOptions?)null) == JsonSerializer.Serialize(c2, (JsonSerializerOptions?)null),
                    c => c == null ? 0 : JsonSerializer.Serialize(c, (JsonSerializerOptions?)null).GetHashCode(),
                    c => JsonSerializer.Deserialize<List<string>>(JsonSerializer.Serialize(c, (JsonSerializerOptions?)null), (JsonSerializerOptions?)null)!));
        });

        // Configure HeftyMesterskapetCompetition entity
        modelBuilder.Entity<HeftyMesterskapetCompetition>(entity =>
        {
            // Pinned explicitly: the type and DbSet were renamed from HeftyMesterskapet, but the table
            // is already deployed. Without this, EF would infer a new name from the DbSet and
            // generate a destructive rename of a live table.
            entity.ToTable("NineKampCompetitions");

            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Slug).IsRequired().HasMaxLength(32);
            entity.HasIndex(e => e.Slug).IsUnique();
            entity.Property(e => e.Name).IsRequired().HasMaxLength(100);
            entity.Property(e => e.CreatedAt).IsRequired();
            entity.Property(e => e.UpdatedAt).IsRequired();
            entity.Property(e => e.RowVersion).IsRowVersion();

            // Soft delete: deleted competitions stay in the table but are invisible to the app.
            entity.HasQueryFilter(e => e.DeletedAt == null);

            entity.Property(e => e.State)
                .HasConversion(
                    v => JsonSerializer.Serialize(v, (JsonSerializerOptions?)null),
                    v => string.IsNullOrWhiteSpace(v) ? new() : JsonSerializer.Deserialize<HeftyMesterskapetState>(v, (JsonSerializerOptions?)null) ?? new())
                .HasColumnType("nvarchar(max)")
                .Metadata.SetValueComparer(new ValueComparer<HeftyMesterskapetState>(
                    (c1, c2) => JsonSerializer.Serialize(c1, (JsonSerializerOptions?)null) == JsonSerializer.Serialize(c2, (JsonSerializerOptions?)null),
                    c => c == null ? 0 : JsonSerializer.Serialize(c, (JsonSerializerOptions?)null).GetHashCode(),
                    c => JsonSerializer.Deserialize<HeftyMesterskapetState>(JsonSerializer.Serialize(c, (JsonSerializerOptions?)null), (JsonSerializerOptions?)null)!));
        });

        // Configure MealPlan entity
        modelBuilder.Entity<MealPlan>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Date).IsRequired().HasColumnType("date");
            entity.Property(e => e.CreatedByEmail).HasMaxLength(200);
            entity.Property(e => e.CreatedAt).IsRequired();
            entity.Property(e => e.UpdatedAt).IsRequired();
            entity.HasIndex(e => new { e.GroupId, e.Date });
            entity.HasOne(e => e.Group)
                  .WithMany()
                  .HasForeignKey(e => e.GroupId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Recipe)
                  .WithMany()
                  .HasForeignKey(e => e.RecipeId)
                  .IsRequired(false)
                  .OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(e => e.MatkasseRecipe)
                  .WithMany()
                  .HasForeignKey(e => e.MatkasseRecipeId)
                  .IsRequired(false)
                  .OnDelete(DeleteBehavior.ClientSetNull);
        });

        // Configure MatkasseRecipe entity
        modelBuilder.Entity<MatkasseRecipe>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Leverandor).IsRequired().HasMaxLength(50);
            entity.Property(e => e.UkeStart).IsRequired().HasColumnType("date");
            entity.Property(e => e.Tittel).IsRequired().HasMaxLength(200);
            entity.Property(e => e.Beskrivelse).HasMaxLength(2000);
            entity.Property(e => e.ImageUrl).HasMaxLength(500);
            entity.Property(e => e.CreatedByEmail).HasMaxLength(200);
            entity.Property(e => e.CreatedAt).IsRequired();
            entity.HasIndex(e => new { e.GroupId, e.UkeStart });
            entity.HasOne(e => e.Group)
                  .WithMany()
                  .HasForeignKey(e => e.GroupId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // Oda connection (076): one per group, removed with the group.
        modelBuilder.Entity<OdaConnection>(entity =>
        {
            entity.HasKey(e => e.GroupId);
            entity.Property(e => e.GroupId).ValueGeneratedNever();
            entity.Property(e => e.AccessTokenEncrypted).IsRequired().HasMaxLength(8000);
            entity.Property(e => e.RefreshTokenEncrypted).IsRequired().HasMaxLength(8000);
            entity.HasOne<Group>()
                  .WithOne()
                  .HasForeignKey<OdaConnection>(e => e.GroupId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<OdaProductChoice>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.NormalizedName).IsRequired().HasMaxLength(100);
            entity.Property(e => e.ProductName).IsRequired().HasMaxLength(300);
            entity.HasIndex(e => new { e.GroupId, e.NormalizedName }).IsUnique();
            entity.HasOne<Group>()
                  .WithMany()
                  .HasForeignKey(e => e.GroupId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<OdaClientRegistration>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.RedirectUri).IsRequired().HasMaxLength(500);
            entity.Property(e => e.ClientId).IsRequired().HasMaxLength(200);
            entity.Property(e => e.ClientSecretEncrypted).HasMaxLength(2000);
            entity.HasIndex(e => e.RedirectUri).IsUnique();
        });

        // Configure ShoppingListItem entity
        modelBuilder.Entity<ShoppingListItem>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Name).IsRequired().HasMaxLength(100);
            entity.Property(e => e.NormalizedName).IsRequired().HasMaxLength(100);
            entity.Property(e => e.Quantity).HasPrecision(10, 3);
            entity.Property(e => e.Unit).HasMaxLength(20);
            entity.Property(e => e.Note).HasMaxLength(200);
            entity.Property(e => e.Source).IsRequired().HasMaxLength(20);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
            entity.Property(e => e.CreatedByEmail).HasMaxLength(200);
            entity.Property(e => e.CreatedAt).IsRequired();
            entity.HasIndex(e => new { e.GroupId, e.Status });
            entity.HasOne(e => e.Group)
                  .WithMany()
                  .HasForeignKey(e => e.GroupId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // Configure FeatureColumn entity
        modelBuilder.Entity<FeatureColumn>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Name).IsRequired().HasMaxLength(100);
        });

        // Configure FeatureCard TPH hierarchy
        modelBuilder.Entity<FeatureCard>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Title).IsRequired().HasMaxLength(200);
            entity.Property(e => e.Summary).IsRequired().HasColumnType("nvarchar(max)");
            entity.Property(e => e.Requirements).IsRequired().HasColumnType("nvarchar(max)");
            entity.Property(e => e.UiSketch).HasColumnType("nvarchar(max)");
            entity.Property(e => e.CreatedAt).IsRequired();
            entity.Property(e => e.UpdatedAt).IsRequired();
            entity.HasOne(e => e.Column)
                  .WithMany(c => c.Cards)
                  .HasForeignKey(e => e.ColumnId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasDiscriminator<string>("CardType")
                  .HasValue<FeatureOnlyCard>("Feature")
                  .HasValue<BugCard>("Bug");
        });

        modelBuilder.Entity<FeatureOnlyCard>(entity =>
        {
            entity.Property(e => e.Motivation).IsRequired().HasColumnType("nvarchar(max)");
            entity.Property(e => e.OutOfScope).HasColumnType("nvarchar(max)");
            entity.Property(e => e.OpenQuestions).HasColumnType("nvarchar(max)");
            entity.Property(e => e.DataModel).HasColumnType("nvarchar(max)");
            entity.Property(e => e.ApiSketch).HasColumnType("nvarchar(max)");
        });

        modelBuilder.Entity<BugCard>(entity =>
        {
            entity.Property(e => e.BugUrl).IsRequired().HasColumnType("nvarchar(max)");
        });

        // Seed default feature columns
        modelBuilder.Entity<FeatureColumn>().HasData(
            new FeatureColumn { Id = 1, Name = "New", SortOrder = 0 },
            new FeatureColumn { Id = 2, Name = "Planned", SortOrder = 1 },
            new FeatureColumn { Id = 3, Name = "In Progress", SortOrder = 2 },
            new FeatureColumn { Id = 4, Name = "Done", SortOrder = 3 }
        );

        // Seed initial data
        var seedDate = new DateTime(2025, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        
        // Seed categories
        modelBuilder.Entity<Category>().HasData(
            // Måltidstype
            new Category { Id = 1, Name = "Frokost", Group = "Måltidstype" },
            new Category { Id = 2, Name = "Lunsj", Group = "Måltidstype" },
            new Category { Id = 3, Name = "Middag", Group = "Måltidstype" },
            new Category { Id = 4, Name = "Dessert", Group = "Måltidstype" },
            new Category { Id = 5, Name = "Kveldsmat", Group = "Måltidstype" },
            new Category { Id = 6, Name = "Søtbakst", Group = "Måltidstype" },
            new Category { Id = 7, Name = "Snacks", Group = "Måltidstype" },
            new Category { Id = 8, Name = "Drikke", Group = "Måltidstype" },
            // Vanskelighetsgrad
            new Category { Id = 9, Name = "Enkel", Group = "Vanskelighetsgrad" },
            new Category { Id = 10, Name = "Middels", Group = "Vanskelighetsgrad" },
            new Category { Id = 11, Name = "Avansert", Group = "Vanskelighetsgrad" },
            // Tilberedningstid
            new Category { Id = 12, Name = "Under 15 min", Group = "Tilberedningstid" },
            new Category { Id = 13, Name = "Under 30 min", Group = "Tilberedningstid" },
            new Category { Id = 14, Name = "Under 1 time", Group = "Tilberedningstid" },
            new Category { Id = 15, Name = "Over 1 time", Group = "Tilberedningstid" },
            // Tilbehør — marks a recipe as attachable as a side dish to other recipes
            new Category { Id = RecipeCategories.TilbehorId, Name = RecipeCategories.TilbehorName, Group = RecipeCategories.MealTypeGroup },
            // Kake — recipes scaled by pan area rather than portion count
            new Category { Id = RecipeCategories.KakeId, Name = RecipeCategories.KakeName, Group = RecipeCategories.MealTypeGroup },
            // Anledning — Jul gathers the Christmas recipes for the /jul page
            new Category { Id = RecipeCategories.JulId, Name = RecipeCategories.JulName, Group = RecipeCategories.OccasionGroup }
        );

        modelBuilder.Entity<Recipe>().HasData(
            new Recipe
            {
                Id = 1,
                Title = "Classic Spaghetti Carbonara",
                Description = "A traditional Italian pasta dish with eggs, cheese, and pancetta",
                CookTime = "20 minutes",

                ImageUrl = "/api/placeholder/300/200",
                CreatedAt = seedDate,
                UpdatedAt = seedDate
            },
            new Recipe
            {
                Id = 2,
                Title = "Chicken Tikka Masala",
                Description = "Creamy and flavorful Indian curry with tender chicken pieces",
                CookTime = "45 minutes",

                ImageUrl = "/api/placeholder/300/200",
                CreatedAt = seedDate,
                UpdatedAt = seedDate
            },
            new Recipe
            {
                Id = 3,
                Title = "Chocolate Chip Cookies",
                Description = "Soft and chewy homemade cookies with chocolate chips",
                CookTime = "25 minutes",

                ImageUrl = "/api/placeholder/300/200",
                CreatedAt = seedDate,
                UpdatedAt = seedDate
            },
            new Recipe
            {
                Id = 4,
                Title = "Caesar Salad",
                Description = "Fresh romaine lettuce with homemade caesar dressing and croutons",
                CookTime = "15 minutes",

                ImageUrl = "/api/placeholder/300/200",
                CreatedAt = seedDate,
                UpdatedAt = seedDate
            }
        );
    }
}

/// <summary>The SQL Server options every RecipeDbContext registration must use.</summary>
public static class RecipeDbContextOptions
{
    public static void Configure(Microsoft.EntityFrameworkCore.Infrastructure.SqlServerDbContextOptionsBuilder sql) =>
        // EF Core 11 assumes 160; the local Azure SQL Edge container only supports 150.
        sql.UseCompatibilityLevel(150);
}
