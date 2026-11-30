using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RecipeApi.Migrations
{
    /// <inheritdoc />
    public partial class AddOdaConnection : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "OdaClientRegistrations",
                columns: table => new
                {
                    Id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    RedirectUri = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: false),
                    ClientId = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: false),
                    ClientSecretEncrypted = table.Column<string>(type: "nvarchar(2000)", maxLength: 2000, nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_OdaClientRegistrations", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "OdaConnections",
                columns: table => new
                {
                    GroupId = table.Column<int>(type: "int", nullable: false),
                    ConnectedByUserId = table.Column<int>(type: "int", nullable: false),
                    AccessTokenEncrypted = table.Column<string>(type: "nvarchar(max)", maxLength: 8000, nullable: false),
                    RefreshTokenEncrypted = table.Column<string>(type: "nvarchar(max)", maxLength: 8000, nullable: false),
                    AccessTokenExpiresAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    ConnectedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    NeedsReconnect = table.Column<bool>(type: "bit", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_OdaConnections", x => x.GroupId);
                    table.ForeignKey(
                        name: "FK_OdaConnections_Groups_GroupId",
                        column: x => x.GroupId,
                        principalTable: "Groups",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_OdaClientRegistrations_RedirectUri",
                table: "OdaClientRegistrations",
                column: "RedirectUri",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "OdaClientRegistrations");

            migrationBuilder.DropTable(
                name: "OdaConnections");
        }
    }
}
