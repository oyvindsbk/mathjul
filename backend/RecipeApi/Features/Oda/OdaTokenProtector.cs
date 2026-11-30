using System.Security.Cryptography;
using System.Text;

namespace RecipeApi.Features.Oda;

/// <summary>
/// Encrypts Oda tokens and client secrets at rest with AES-GCM (Oda developer terms
/// s.5.1). The 256-bit key comes from <c>Oda:TokenEncryptionKey</c> (base64): Key Vault
/// in production, user-secrets locally. Without a valid key the protector is disabled
/// and the Oda feature is off, so a token is never stored in plain text.
/// </summary>
public sealed class OdaTokenProtector
{
    private const int NonceSize = 12;
    private const int TagSize = 16;
    private const string Version = "v1";

    private readonly byte[]? _key;

    public OdaTokenProtector(string? base64Key)
    {
        if (string.IsNullOrWhiteSpace(base64Key)) return;
        try
        {
            var key = Convert.FromBase64String(base64Key.Trim());
            if (key.Length == 32) _key = key;
        }
        catch (FormatException)
        {
            // Not base64: treated as missing, so the feature stays off.
        }
    }

    public static OdaTokenProtector FromConfiguration(IConfiguration configuration) =>
        new(configuration["Oda:TokenEncryptionKey"]);

    public bool IsEnabled => _key != null;

    /// <summary>"v1.{base64(nonce | tag | ciphertext)}"</summary>
    public string Protect(string plaintext)
    {
        var key = _key ?? throw new InvalidOperationException("Oda token encryption is not configured.");
        var nonce = RandomNumberGenerator.GetBytes(NonceSize);
        var plain = Encoding.UTF8.GetBytes(plaintext);
        var cipher = new byte[plain.Length];
        var tag = new byte[TagSize];

        using (var aes = new AesGcm(key, TagSize))
            aes.Encrypt(nonce, plain, cipher, tag);

        return $"{Version}.{Convert.ToBase64String([.. nonce, .. tag, .. cipher])}";
    }

    public string Unprotect(string protectedText)
    {
        var key = _key ?? throw new InvalidOperationException("Oda token encryption is not configured.");
        var prefix = Version + ".";
        if (!protectedText.StartsWith(prefix, StringComparison.Ordinal))
            throw new CryptographicException("Unknown token format.");

        var data = Convert.FromBase64String(protectedText[prefix.Length..]);
        if (data.Length < NonceSize + TagSize) throw new CryptographicException("Token is too short.");

        var nonce = data.AsSpan(0, NonceSize);
        var tag = data.AsSpan(NonceSize, TagSize);
        var cipher = data.AsSpan(NonceSize + TagSize);
        var plain = new byte[cipher.Length];

        using (var aes = new AesGcm(key, TagSize))
            aes.Decrypt(nonce, cipher, tag, plain);

        return Encoding.UTF8.GetString(plain);
    }
}
