using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace RecipeApi.Features.Oda;

/// <summary>Oda rejected the access token (401): refresh, or ask the creator to reconnect.</summary>
public class OdaUnauthorizedException() : Exception("Oda avviste innloggingen.");

/// <summary>Oda asked us to slow down (429, spec R12).</summary>
public class OdaRateLimitedException() : Exception("Oda ber oss vente litt før vi prøver igjen.");

/// <summary>Oda could not be reached, or answered with something we cannot use.</summary>
public class OdaUnavailableException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>A tool ran but reported an error (<c>isError</c>), e.g. an unavailable product.</summary>
public class OdaToolException(string message) : Exception(message);

/// <summary>
/// Minimal MCP client over streamable HTTP: initialize, then <c>tools/call</c>, with the
/// caller's bearer token. Plain JSON-RPC rather than the SDK, so the token and its 401
/// handling stay under our control (plan: Risks). Answers may come as JSON or as an SSE
/// stream; both are read.
/// </summary>
public sealed class OdaMcpTransport(HttpClient http)
{
    private const string ProtocolVersion = "2025-06-18";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>
    /// Calls <paramref name="tool"/> and returns its structured result (or the JSON in its
    /// first text block). Opens a fresh session per call: the volume is a few calls per
    /// user action, and it keeps the transport stateless.
    /// </summary>
    public async Task<JsonElement> CallToolAsync(string accessToken, string tool, object arguments, CancellationToken ct = default)
    {
        var (_, sessionId) = await SendAsync(accessToken, null, new
        {
            jsonrpc = "2.0",
            id = 1,
            method = "initialize",
            @params = new
            {
                protocolVersion = ProtocolVersion,
                capabilities = new { },
                clientInfo = new { name = "mathjul", version = "1.0" },
            },
        }, expectResponse: true, ct);

        await SendAsync(accessToken, sessionId, new { jsonrpc = "2.0", method = "notifications/initialized" },
            expectResponse: false, ct);

        var (response, _) = await SendAsync(accessToken, sessionId, new
        {
            jsonrpc = "2.0",
            id = 2,
            method = "tools/call",
            @params = new { name = tool, arguments },
        }, expectResponse: true, ct);

        return ReadToolResult(response!.Value, tool);
    }

    private async Task<(JsonElement? Response, string? SessionId)> SendAsync(
        string accessToken, string? sessionId, object message, bool expectResponse, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, OdaSettings.McpResource)
        {
            Content = new StringContent(JsonSerializer.Serialize(message, Json), Encoding.UTF8, "application/json"),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        request.Headers.Accept.ParseAdd("application/json");
        request.Headers.Accept.ParseAdd("text/event-stream");
        request.Headers.Add("MCP-Protocol-Version", ProtocolVersion);
        if (sessionId != null) request.Headers.Add("Mcp-Session-Id", sessionId);

        HttpResponseMessage response;
        try
        {
            response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        }
        catch (HttpRequestException ex)
        {
            throw new OdaUnavailableException("Fikk ikke kontakt med Oda.", ex);
        }
        catch (TaskCanceledException ex) when (!ct.IsCancellationRequested)
        {
            throw new OdaUnavailableException("Oda svarte ikke i tide.", ex);
        }

        using (response)
        {
            if (response.StatusCode == HttpStatusCode.Unauthorized) throw new OdaUnauthorizedException();
            if (response.StatusCode == HttpStatusCode.TooManyRequests) throw new OdaRateLimitedException();
            if (!response.IsSuccessStatusCode)
                throw new OdaUnavailableException($"Oda svarte med en feil ({(int)response.StatusCode}).");

            var newSession = response.Headers.TryGetValues("Mcp-Session-Id", out var values) ? values.FirstOrDefault() : null;
            if (!expectResponse) return (null, newSession ?? sessionId);

            var body = await response.Content.ReadAsStringAsync(ct);
            var isSse = response.Content.Headers.ContentType?.MediaType == "text/event-stream";
            var json = isSse ? LastSseData(body) : body;
            if (string.IsNullOrWhiteSpace(json)) throw new OdaUnavailableException("Tomt svar fra Oda.");

            JsonElement parsed;
            try
            {
                parsed = JsonDocument.Parse(json).RootElement.Clone();
            }
            catch (JsonException ex)
            {
                throw new OdaUnavailableException("Uforståelig svar fra Oda.", ex);
            }

            if (parsed.TryGetProperty("error", out var error))
            {
                var text = error.TryGetProperty("message", out var m) ? m.GetString() : null;
                throw new OdaUnavailableException($"Oda svarte med en feil: {text ?? "ukjent"}");
            }
            return (parsed, newSession ?? sessionId);
        }
    }

    /// <summary>The JSON-RPC message in an SSE body: the last <c>data:</c> event that carries a result or error.</summary>
    private static string? LastSseData(string body)
    {
        string? last = null;
        var data = new StringBuilder();
        foreach (var rawLine in body.Split('\n'))
        {
            var line = rawLine.TrimEnd('\r');
            if (line.StartsWith("data:", StringComparison.Ordinal))
            {
                data.Append(line.AsSpan(5).TrimStart());
            }
            else if (line.Length == 0 && data.Length > 0)
            {
                last = data.ToString();
                data.Clear();
            }
        }
        return data.Length > 0 ? data.ToString() : last;
    }

    private static JsonElement ReadToolResult(JsonElement response, string tool)
    {
        if (!response.TryGetProperty("result", out var result))
            throw new OdaUnavailableException($"Oda returnerte ikke noe resultat for {tool}.");

        var text = result.TryGetProperty("content", out var content) && content.ValueKind == JsonValueKind.Array
            ? content.EnumerateArray()
                .Where(c => c.TryGetProperty("type", out var t) && t.GetString() == "text")
                .Select(c => c.GetProperty("text").GetString())
                .FirstOrDefault()
            : null;

        if (result.TryGetProperty("isError", out var isError) && isError.ValueKind == JsonValueKind.True)
            throw new OdaToolException(text ?? $"Oda kunne ikke utføre {tool}.");

        if (result.TryGetProperty("structuredContent", out var structured) && structured.ValueKind == JsonValueKind.Object)
            return structured;

        if (text != null)
        {
            try
            {
                return JsonDocument.Parse(text).RootElement.Clone();
            }
            catch (JsonException ex)
            {
                throw new OdaUnavailableException($"Uforståelig svar fra Oda for {tool}.", ex);
            }
        }

        throw new OdaUnavailableException($"Oda returnerte et tomt resultat for {tool}.");
    }
}
