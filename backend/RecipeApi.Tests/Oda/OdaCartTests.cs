using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Features.Auth;
using RecipeApi.Features.Groups;
using RecipeApi.Features.Oda;
using RecipeApi.Features.ShoppingList;
using RecipeApi.Tests.ShoppingList;
using Xunit;

namespace RecipeApi.Tests.Oda;

public class OdaMatcherTests
{
    private static OdaMatchItem Item(string name, decimal? qty = null, string? unit = null) =>
        new(1, name, IngredientNames.Normalize(name), qty, unit);

    private static OdaProduct Product(long id, string name, bool available = true, string? description = null) =>
        new(id, name, description, "kr 10", null, null, null, null, available);

    // ── Names the item ─────────────────────────────────────────────────────

    [Theory]
    [InlineData("melk", "Tine Lettmelk 1 l", true)]       // compound suffix
    [InlineData("melk", "Melk 1 l", true)]                // whole word
    [InlineData("kylling", "Kyllingfilet 400 g", true)]   // compound prefix
    [InlineData("rød paprika", "Paprika Rød 3 stk", true)] // every word, any order
    [InlineData("rød paprika", "Paprika Gul", false)]
    [InlineData("ris", "Kapris i lake", false)]           // too short for a compound match
    [InlineData("ris", "Jasminris 1 kg", false)]
    [InlineData("ris", "Ris Basmati 1 kg", true)]
    public void NamesItem(string item, string product, bool expected) =>
        Assert.Equal(expected, OdaMatcher.NamesItem(Product(1, product), Item(item)));

    // ── Rules ──────────────────────────────────────────────────────────────

    [Fact]
    public void Remembered_IsUsedWithoutSearching()
    {
        var match = OdaMatcher.FromChoice(Item("melk", 2, "l"), new OdaRememberedChoice(7, "Tine Lettmelk 1 l"));

        Assert.Equal(OdaMatchKind.Remembered, match!.Kind);
        Assert.Equal(7, match.Product!.Id);
        Assert.Equal(2, match.Quantity);
    }

    [Fact]
    public void Usual_OnlyAvailableProductsNamingTheItem()
    {
        var usual = new[] { Product(1, "Egg 12 stk"), Product(2, "Lettmelk 1 l", available: false), Product(3, "Helmelk 1 l") };

        Assert.Equal(3, OdaMatcher.FromUsual(Item("melk"), usual)!.Product!.Id);
        Assert.Null(OdaMatcher.FromUsual(Item("smør"), usual));
    }

    [Fact]
    public void Search_TakesTheFirstAvailableHitNamingTheItem()
    {
        var hits = new[] { Product(1, "Tacokrydder"), Product(2, "Tortilla", available: false), Product(3, "Tortilla Original 8 stk") };

        var match = OdaMatcher.FromSearch(Item("tortilla", 8), hits);

        Assert.Equal(OdaMatchKind.Automatic, match.Kind);
        Assert.Equal(3, match.Product!.Id);
        Assert.Equal(1, match.Quantity);
        Assert.Equal([1L, 3L], match.Alternatives.Select(p => p.Id));
    }

    [Fact]
    public void Search_WithoutAClearHit_IsUncertain_WithUpToFiveAvailableAlternatives()
    {
        var hits = Enumerable.Range(1, 8).Select(i => Product(i, $"Saus nr {i}", available: i != 2)).ToList();

        var match = OdaMatcher.FromSearch(Item("bearnaise"), hits);

        Assert.Equal(OdaMatchKind.Uncertain, match.Kind);
        Assert.Null(match.Product);
        Assert.Equal([1L, 3L, 4L, 5L, 6L], match.Alternatives.Select(p => p.Id));
    }

    [Fact]
    public void Search_NothingAvailable_IsNotFound()
    {
        var match = OdaMatcher.FromSearch(Item("safran"), [Product(1, "Safran", available: false)]);

        Assert.Equal(OdaMatchKind.NotFound, match.Kind);
        Assert.Empty(match.Alternatives);
    }

    // ── Pack count ─────────────────────────────────────────────────────────

    [Theory]
    [InlineData(2, "l", "Tine Lettmelk 1 l", null, 2)]
    [InlineData(1.5, "l", "Lettmelk 1 l", null, 2)]          // rounded up
    [InlineData(5, "dl", "Matfløte 3 dl", null, 2)]
    [InlineData(500, "g", "Kjøttdeig 400 g", null, 2)]
    [InlineData(1, "kg", "Poteter 2 kg", null, 1)]
    [InlineData(12, "stk", "Egg 6 stk", null, 2)]
    [InlineData(3, null, "Løk 3 stk", null, 1)]               // no unit counts pieces
    [InlineData(2, "l", "Lettmelk", "Holdbar melk, 1,75 l", 2)] // size from the description
    [InlineData(300, "g", "Ost", null, 1)]                   // product size unknown
    [InlineData(2, "fedd", "Hvitløk 100 g", null, 1)]        // item unit unknown
    [InlineData(2, "l", "Smør 500 g", null, 1)]              // not comparable
    [InlineData(1000, "kg", "Mel 1 kg", null, 99)]           // capped
    public void PackCount(double qty, string? unit, string name, string? description, int expected) =>
        Assert.Equal(expected, OdaMatcher.PackCount(Item("x", (decimal)qty, unit), name, description));

    [Fact]
    public void PackCount_WithoutQuantity_IsOne() =>
        Assert.Equal(1, OdaMatcher.PackCount(Item("melk"), "Lettmelk 1 l", null));
}

public sealed class OdaCartEndpointTests : IDisposable
{
    private const string SecondMemberEmail = "second@example.com";

    private sealed class FakeOda : IOdaMcpClient
    {
        public List<OdaProduct> Usual { get; } = [];
        public Dictionary<string, List<OdaProduct>> Search { get; } = [];
        public List<IReadOnlyList<string>> SearchCalls { get; } = [];
        public List<IReadOnlyList<(long, int)>> CartCalls { get; } = [];
        public int UsualCalls { get; private set; }
        public Exception? Failure { get; set; }

        public Task<IReadOnlyList<IReadOnlyList<OdaProduct>>> SearchProductsAsync(int groupId, IReadOnlyList<string> queries, int size, CancellationToken ct = default)
        {
            if (Failure != null) throw Failure;
            SearchCalls.Add(queries);
            return Task.FromResult<IReadOnlyList<IReadOnlyList<OdaProduct>>>(
                queries.Select(q => (IReadOnlyList<OdaProduct>)(Search.GetValueOrDefault(q) ?? [])).ToList());
        }

        public Task<IReadOnlyList<OdaProduct>> LikelyToBuyAsync(int groupId, CancellationToken ct = default)
        {
            if (Failure != null) throw Failure;
            UsualCalls++;
            return Task.FromResult<IReadOnlyList<OdaProduct>>(Usual);
        }

        public Task<OdaCart> AddToCartAsync(int groupId, IReadOnlyList<(long ProductId, int Quantity)> lines, CancellationToken ct = default)
        {
            if (Failure != null) throw Failure;
            CartCalls.Add(lines);
            return Task.FromResult(new OdaCart(lines.Sum(l => l.Quantity), "kr 99,00", ["Minstebeløp ikke nådd"], "https://oda.test/cart"));
        }

        public Task<OdaCart> GetCartAsync(int groupId, CancellationToken ct = default) => throw new NotSupportedException();
    }

    private readonly GroupTestContext _ctx = new();
    private readonly FakeOda _oda = new();

    public OdaCartEndpointTests()
    {
        var second = new User { Email = SecondMemberEmail, DisplayName = "Andre" };
        _ctx.Db.Users.Add(second);
        _ctx.Db.SaveChanges();
        _ctx.Db.GroupMembers.Add(new GroupMember { GroupId = _ctx.GroupId, UserId = second.Id });
        _ctx.Db.SaveChanges();
    }

    public void Dispose() => _ctx.Dispose();

    private OdaCartController Controller(string? email = GroupTestContext.MemberEmail) =>
        GroupTestContext.WithCaller(new OdaCartController(_ctx.Db, _oda, TimeProvider.System), email);

    private ShoppingListItem Seed(string name, decimal? qty = null, string? unit = null, string status = ShoppingListStatuses.Open, int? groupId = null)
    {
        var item = new ShoppingListItem
        {
            GroupId = groupId ?? _ctx.GroupId, Name = name, NormalizedName = IngredientNames.Normalize(name),
            Quantity = qty, Unit = unit, Status = status,
        };
        _ctx.Db.ShoppingListItems.Add(item);
        _ctx.Db.SaveChanges();
        return item;
    }

    private static OdaProduct P(long id, string name, bool available = true) => new(id, name, null, "kr 10", null, null, null, null, available);

    private static T Value<T>(ActionResult<T> result) => (T)Assert.IsType<OkObjectResult>(result.Result).Value!;

    // ── Preview ────────────────────────────────────────────────────────────

    [Fact]
    public async Task Preview_RememberedUsualSearchUncertainAndNotFound()
    {
        Seed("Melk", 2, "l");
        Seed("Egg", 12, "stk");
        Seed("Tortilla");
        Seed("Bearnaise");
        Seed("Safran");
        _ctx.Db.OdaProductChoices.Add(new OdaProductChoice { GroupId = _ctx.GroupId, NormalizedName = "melk", ProductId = 1, ProductName = "Tine Lettmelk 1 l" });
        _ctx.Db.SaveChanges();
        _oda.Usual.Add(P(2, "Egg Frittgående 6 stk"));
        _oda.Search["tortilla"] = [P(3, "Tortilla 8 stk")];
        _oda.Search["bearnaise"] = [P(4, "Toro Bearnaisesaus"), P(5, "Hollandaise")];

        var lines = Value(await Controller().Preview(_ctx.GroupId, default));

        var byName = lines.ToDictionary(l => l.ItemName);
        Assert.Equal(("husket", 1L, 2), (byName["Melk"].Kind, byName["Melk"].Product!.Id, byName["Melk"].Quantity));
        Assert.Equal(("automatisk", 2L, 2), (byName["Egg"].Kind, byName["Egg"].Product!.Id, byName["Egg"].Quantity));
        Assert.Equal(("automatisk", 3L), (byName["Tortilla"].Kind, byName["Tortilla"].Product!.Id));
        // "bearnaise" is a compound part of "bearnaisesaus", so it is found automatically.
        Assert.Equal(("automatisk", 4L), (byName["Bearnaise"].Kind, byName["Bearnaise"].Product!.Id));
        Assert.Equal("ikke-funnet", byName["Safran"].Kind);

        // Remembered and usual items are not searched; the rest go in one batch.
        var searched = Assert.Single(_oda.SearchCalls);
        Assert.Equal(["bearnaise", "safran", "tortilla"], searched.OrderBy(q => q));
    }

    [Fact]
    public async Task Preview_SearchesInBatchesOfTen()
    {
        for (var i = 0; i < 23; i++) Seed($"vare{i:00}");

        await Controller().Preview(_ctx.GroupId, default);

        Assert.Equal([10, 10, 3], _oda.SearchCalls.Select(c => c.Count));
    }

    [Fact]
    public async Task Preview_AllRemembered_CallsNothingAtOda()
    {
        Seed("Melk");
        _ctx.Db.OdaProductChoices.Add(new OdaProductChoice { GroupId = _ctx.GroupId, NormalizedName = "melk", ProductId = 1, ProductName = "Melk" });
        _ctx.Db.SaveChanges();

        var lines = Value(await Controller().Preview(_ctx.GroupId, default));

        Assert.Single(lines);
        Assert.Equal(0, _oda.UsualCalls);
        Assert.Empty(_oda.SearchCalls);
    }

    [Fact]
    public async Task Preview_OnlyOpenItemsOfThisGroup()
    {
        Seed("Melk");
        Seed("Brød", status: ShoppingListStatuses.Bought);
        Seed("Ost", status: ShoppingListStatuses.InCart);
        Seed("Naboens melk", groupId: _ctx.OtherGroupId);

        var lines = Value(await Controller().Preview(_ctx.GroupId, default));

        Assert.Equal(["Melk"], lines.Select(l => l.ItemName));
    }

    [Fact]
    public async Task Preview_OnlyTheCreator()
    {
        Seed("Melk");

        var member = await Controller(SecondMemberEmail).Preview(_ctx.GroupId, default);
        var outsider = await Controller(GroupTestContext.OutsiderEmail).Preview(_ctx.GroupId, default);

        Assert.Equal(403, Assert.IsType<ObjectResult>(member.Result).StatusCode);
        Assert.Equal(403, Assert.IsType<ObjectResult>(outsider.Result).StatusCode);
        Assert.Equal(0, _oda.UsualCalls);
    }

    [Theory]
    [InlineData(typeof(OdaReconnectRequiredException), 409)]
    [InlineData(typeof(OdaRateLimitedException), 429)]
    [InlineData(typeof(OdaUnavailableException), 502)]
    public async Task Preview_OdaFailures_MapToStatusCodes(Type exception, int status)
    {
        Seed("Melk");
        _oda.Failure = exception == typeof(OdaUnavailableException)
            ? new OdaUnavailableException("ned")
            : (Exception)Activator.CreateInstance(exception)!;

        var result = await Controller().Preview(_ctx.GroupId, default);

        Assert.Equal(status, Assert.IsType<ObjectResult>(result.Result).StatusCode);
    }

    // ── Fill ───────────────────────────────────────────────────────────────

    [Fact]
    public async Task Fill_AddsToCart_RemembersChoices_AndMarksItemsInCart()
    {
        var milk = Seed("Melk", 2, "l");
        var onion = Seed("Løk");
        var bread = Seed("Brød");

        var result = Value(await Controller().Fill(_ctx.GroupId, new OdaFillRequest
        {
            Lines =
            [
                new OdaFillLine { ItemId = milk.Id, ProductId = 1, ProductName = "Tine Lettmelk 1 l", Quantity = 2 },
                new OdaFillLine { ItemId = onion.Id, ProductId = 5, ProductName = "Gul løk 1 kg", Quantity = 1 },
            ],
        }, default));

        Assert.Equal([(1L, 2), (5L, 1)], Assert.Single(_oda.CartCalls));
        Assert.Equal(2, result.ProductsAdded);
        Assert.Equal("https://oda.test/cart", result.CartUrl);
        Assert.Equal(["Minstebeløp ikke nådd"], result.ValidationMessages);

        var statuses = await _ctx.Db.ShoppingListItems.AsNoTracking().ToDictionaryAsync(i => i.Name, i => i.Status);
        Assert.Equal(ShoppingListStatuses.InCart, statuses["Melk"]);
        Assert.Equal(ShoppingListStatuses.InCart, statuses["Løk"]);
        Assert.Equal(ShoppingListStatuses.Open, statuses["Brød"]);

        var choices = await _ctx.Db.OdaProductChoices.AsNoTracking().OrderBy(c => c.NormalizedName).ToListAsync();
        Assert.Equal(["løk", "melk"], choices.Select(c => c.NormalizedName));
        Assert.Equal(1, choices.Single(c => c.NormalizedName == "melk").ProductId);
        _ = bread;
    }

    [Fact]
    public async Task Fill_UpdatesAnExistingChoice()
    {
        var milk = Seed("Melk");
        _ctx.Db.OdaProductChoices.Add(new OdaProductChoice { GroupId = _ctx.GroupId, NormalizedName = "melk", ProductId = 1, ProductName = "Gammel melk" });
        _ctx.Db.SaveChanges();

        await Controller().Fill(_ctx.GroupId, new OdaFillRequest
        {
            Lines = [new OdaFillLine { ItemId = milk.Id, ProductId = 9, ProductName = "Ny melk", Quantity = 1 }],
        }, default);

        var choice = await _ctx.Db.OdaProductChoices.AsNoTracking().SingleAsync();
        Assert.Equal((9L, "Ny melk"), (choice.ProductId, choice.ProductName));
    }

    [Fact]
    public async Task Fill_TwoItemsForOneProduct_AreOneCartLine()
    {
        var a = Seed("Løk");
        var b = Seed("Gul løk");

        await Controller().Fill(_ctx.GroupId, new OdaFillRequest
        {
            Lines =
            [
                new OdaFillLine { ItemId = a.Id, ProductId = 5, ProductName = "Løk", Quantity = 1 },
                new OdaFillLine { ItemId = b.Id, ProductId = 5, ProductName = "Løk", Quantity = 2 },
            ],
        }, default);

        Assert.Equal([(5L, 3)], Assert.Single(_oda.CartCalls));
    }

    [Fact]
    public async Task Fill_OdaRefuses_NothingIsMarkedOrRemembered()
    {
        var milk = Seed("Melk");
        _oda.Failure = new OdaToolException("Varen er utsolgt");

        var result = await Controller().Fill(_ctx.GroupId, new OdaFillRequest
        {
            Lines = [new OdaFillLine { ItemId = milk.Id, ProductId = 1, ProductName = "Melk", Quantity = 1 }],
        }, default);

        var failure = Assert.IsType<ObjectResult>(result.Result);
        Assert.Equal(422, failure.StatusCode);
        Assert.Equal(ShoppingListStatuses.Open, (await _ctx.Db.ShoppingListItems.AsNoTracking().SingleAsync()).Status);
        Assert.Empty(_ctx.Db.OdaProductChoices);
    }

    [Fact]
    public async Task Fill_RejectsItemsThatAreNotOpenOrNotInTheGroup()
    {
        var bought = Seed("Brød", status: ShoppingListStatuses.Bought);
        var foreign = Seed("Naboens", groupId: _ctx.OtherGroupId);

        foreach (var item in new[] { bought, foreign })
        {
            var result = await Controller().Fill(_ctx.GroupId, new OdaFillRequest
            {
                Lines = [new OdaFillLine { ItemId = item.Id, ProductId = 1, ProductName = "X", Quantity = 1 }],
            }, default);
            Assert.IsType<BadRequestObjectResult>(result.Result);
        }
        Assert.Empty(_oda.CartCalls);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(100)]
    public async Task Fill_RejectsQuantitiesOutsideOneToNinetyNine(int quantity)
    {
        var milk = Seed("Melk");

        var result = await Controller().Fill(_ctx.GroupId, new OdaFillRequest
        {
            Lines = [new OdaFillLine { ItemId = milk.Id, ProductId = 1, ProductName = "Melk", Quantity = quantity }],
        }, default);

        Assert.IsType<BadRequestObjectResult>(result.Result);
    }

    [Fact]
    public async Task Fill_EmptyOrDuplicateLines_AreRejected()
    {
        var milk = Seed("Melk");
        var line = new OdaFillLine { ItemId = milk.Id, ProductId = 1, ProductName = "Melk", Quantity = 1 };

        Assert.IsType<BadRequestObjectResult>((await Controller().Fill(_ctx.GroupId, new OdaFillRequest { Lines = [] }, default)).Result);
        Assert.IsType<BadRequestObjectResult>((await Controller().Fill(_ctx.GroupId, new OdaFillRequest { Lines = [line, line] }, default)).Result);
    }

    [Fact]
    public async Task Fill_OnlyTheCreator()
    {
        var milk = Seed("Melk");

        var result = await Controller(SecondMemberEmail).Fill(_ctx.GroupId, new OdaFillRequest
        {
            Lines = [new OdaFillLine { ItemId = milk.Id, ProductId = 1, ProductName = "Melk", Quantity = 1 }],
        }, default);

        Assert.Equal(403, Assert.IsType<ObjectResult>(result.Result).StatusCode);
        Assert.Empty(_oda.CartCalls);
    }

    // ── Usual items ────────────────────────────────────────────────────────

    [Fact]
    public async Task Usual_LeavesOutWhatTheListNames_AndUnavailableProducts()
    {
        Seed("melk");
        Seed("Brød", status: ShoppingListStatuses.Bought);
        _oda.Usual.AddRange([
            P(1, "Tine Lettmelk 1 l"), P(2, "Grovbrød"), P(3, "Bananer 5 stk"), P(4, "Kaffe 250 g", available: false),
        ]);

        var usual = Value(await Controller().Usual(_ctx.GroupId, default));

        // "brød" (bought) names "Grovbrød" as a compound end, so it is left out too.
        Assert.Equal([3L], usual.Select(p => p.Id));
    }

    [Fact]
    public async Task Usual_OnlyTheCreator_AndOdaFailuresMap()
    {
        var member = await Controller(SecondMemberEmail).Usual(_ctx.GroupId, default);
        Assert.Equal(403, Assert.IsType<ObjectResult>(member.Result).StatusCode);

        _oda.Failure = new OdaReconnectRequiredException();
        var failed = await Controller().Usual(_ctx.GroupId, default);
        Assert.Equal(409, Assert.IsType<ObjectResult>(failed.Result).StatusCode);
    }

    // ── Related list behaviour ─────────────────────────────────────────────

    [Fact]
    public async Task ItemsInCart_CanBeClearedLikeBoughtOnes()
    {
        Seed("Melk", status: ShoppingListStatuses.InCart);
        Seed("Brød");

        var controller = GroupTestContext.WithCaller(new ShoppingListController(_ctx.Db));
        Assert.IsType<OkObjectResult>(await controller.ClearBought(_ctx.GroupId, ShoppingListStatuses.InCart));

        Assert.Equal(["Brød"], _ctx.Db.ShoppingListItems.Select(i => i.Name));
    }
}
