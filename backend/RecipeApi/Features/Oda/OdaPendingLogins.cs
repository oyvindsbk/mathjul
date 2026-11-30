using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Caching.Memory;

namespace RecipeApi.Features.Oda;

/// <summary>A login started by <see cref="OdaController.Connect"/> and finished by the callback.</summary>
public record OdaPendingLogin(int GroupId, int UserId, string CodeVerifier);

/// <summary>
/// Logins in flight, keyed by the OAuth <c>state</c>. Kept in memory for ten minutes and
/// usable once: a restart mid-login just means starting again (plan: Key Decisions).
/// </summary>
public sealed class OdaPendingLogins(IMemoryCache cache)
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(10);

    private static string Key(string state) => "oda-login:" + state;

    /// <summary>Starts a login. Returns the state to send to Oda and the PKCE challenge for the verifier.</summary>
    public (string State, string CodeChallenge) Start(int groupId, int userId)
    {
        var state = Base64Url(RandomNumberGenerator.GetBytes(32));
        var verifier = Base64Url(RandomNumberGenerator.GetBytes(32));
        cache.Set(Key(state), new OdaPendingLogin(groupId, userId, verifier), Lifetime);
        return (state, CodeChallengeFor(verifier));
    }

    /// <summary>The pending login for <paramref name="state"/>, removed so it cannot be replayed.</summary>
    public OdaPendingLogin? Take(string? state)
    {
        if (string.IsNullOrEmpty(state) || !cache.TryGetValue(Key(state), out OdaPendingLogin? login)) return null;
        cache.Remove(Key(state));
        return login;
    }

    /// <summary>PKCE S256: base64url(SHA-256(verifier)).</summary>
    public static string CodeChallengeFor(string verifier) =>
        Base64Url(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));

    private static string Base64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}
