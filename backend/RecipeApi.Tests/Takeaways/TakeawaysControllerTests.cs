using Xunit;
using Microsoft.AspNetCore.Mvc;
using RecipeApi.Features.Takeaways;
using RecipeApi.Tests.ShoppingList;

namespace RecipeApi.Tests.Takeaways;

public class TakeawaysControllerTests : IDisposable
{
    private readonly GroupTestContext _ctx = new();

    public void Dispose() => _ctx.Dispose();

    private TakeawaysController Controller(string? email = GroupTestContext.MemberEmail) =>
        GroupTestContext.WithCaller(new TakeawaysController(_ctx.Db), email);

    private CreateTakeawayRequest Pizza(int? groupId = null) =>
        new() { GroupId = groupId ?? _ctx.GroupId, Name = " Pepperoni ", Place = " Peppes " };

    private static TakeawayDto Value(ActionResult<TakeawayDto> result) =>
        Assert.IsType<TakeawayDto>(Assert.IsType<OkObjectResult>(result.Result).Value);

    private async Task<List<TakeawayDto>> ListAsync(string email = GroupTestContext.MemberEmail)
    {
        var result = await Controller(email).GetTakeaways();
        return Assert.IsType<List<TakeawayDto>>(Assert.IsType<OkObjectResult>(result.Result).Value);
    }

    [Fact]
    public async Task Member_can_create_and_list_with_trimmed_fields()
    {
        Value(await Controller().CreateTakeaway(Pizza()));

        var entry = Assert.Single(await ListAsync());
        Assert.Equal("Pepperoni", entry.Name);
        Assert.Equal("Peppes", entry.Place);
        Assert.Equal("Husholdning", entry.GroupName);
        Assert.Null(entry.OrderUrl);
    }

    [Fact]
    public async Task Cannot_create_in_a_group_the_caller_is_not_in()
    {
        var result = await Controller().CreateTakeaway(Pizza(_ctx.OtherGroupId));

        Assert.Equal(403, Assert.IsType<ObjectResult>(result.Result).StatusCode);
        Assert.Empty(_ctx.Db.Takeaways);
    }

    [Fact]
    public async Task Outsider_cannot_see_change_or_delete()
    {
        var created = Value(await Controller().CreateTakeaway(Pizza()));
        const string outsider = GroupTestContext.OutsiderEmail;

        Assert.Empty(await ListAsync(outsider));
        Assert.IsType<NotFoundResult>((await Controller(outsider).UpdateTakeaway(created.Id, Pizza())).Result);
        Assert.IsType<NotFoundResult>(await Controller(outsider).DeleteTakeaway(created.Id));
        Assert.Single(_ctx.Db.Takeaways);
    }

    [Fact]
    public async Task Anonymous_caller_is_rejected()
    {
        Assert.IsType<UnauthorizedResult>((await Controller(null).GetTakeaways()).Result);
    }

    [Fact]
    public async Task Member_can_update_and_delete()
    {
        var created = Value(await Controller().CreateTakeaway(Pizza()));

        var updated = Value(await Controller().UpdateTakeaway(created.Id,
            new TakeawayRequest { Name = "Margherita", Place = "Peppes", OrderUrl = "https://peppes.no" }));
        Assert.Equal("Margherita", updated.Name);
        Assert.Equal("https://peppes.no", updated.OrderUrl);

        Assert.IsType<NoContentResult>(await Controller().DeleteTakeaway(created.Id));
        Assert.Empty(_ctx.Db.Takeaways);
    }

    [Theory]
    [InlineData("", "Peppes", null)]
    [InlineData("Pizza", "  ", null)]
    [InlineData("Pizza", "Peppes", "javascript:alert(1)")]
    [InlineData("Pizza", "Peppes", "peppes.no")]
    public async Task Invalid_fields_are_rejected(string name, string place, string? url)
    {
        var result = await Controller().CreateTakeaway(
            new CreateTakeawayRequest { GroupId = _ctx.GroupId, Name = name, Place = place, OrderUrl = url });

        Assert.IsType<BadRequestObjectResult>(result.Result);
        Assert.Empty(_ctx.Db.Takeaways);
    }
}
