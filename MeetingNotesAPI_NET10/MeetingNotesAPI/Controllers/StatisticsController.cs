using MeetingNotesAPI.Identity;
using MeetingNotesAPI.Infrastructure;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;

namespace MeetingNotesAPI.Controllers;

/// <summary> Bejelentkezett felhasználó saját megbeszéléseinek statisztikai adatai </summary>
[ApiController]
[Route("api/statistics")]
public sealed class StatisticsController(MeetingNotesAuthDbContext db, OmegaAiGateway omega) : ControllerBase
{
    private const int MaxJobs = 1000; // Max feldolgozott kérés

    /// <summary>Adott intervallumban feldolgozott kérések állapota</summary>
    [HttpGet("meetings")]
    public async Task<IResult> Meetings([FromQuery] DateTimeOffset fromUtc, [FromQuery] DateTimeOffset toUtc)
    {
        if (fromUtc == default || toUtc == default || fromUtc >= toUtc || toUtc - fromUtc > TimeSpan.FromDays(366))
            return Results.BadRequest(new { error = "Érvényes, legfeljebb 366 napos dátumtartomány szükséges." });

        // Bejelentkezett felhasználó saját megbeszéléseinek lekérdezése
        var client = RequestClient.Get(HttpContext);
        var jobs = await db.MeetingJobs.AsNoTracking()
            .Where(x =>
                        x.OwnerId == client.OwnerId &&
                        x.CreatedAtUtc >= fromUtc.UtcDateTime &&
                        x.CreatedAtUtc < toUtc.UtcDateTime
                    )
            .OrderBy(x => x.CreatedAtUtc)
            .Select(x => new { x.Id, x.CreatedAtUtc })
            .Take(MaxJobs + 1)
            .ToListAsync(HttpContext.RequestAborted);

        if (jobs.Count > MaxJobs)
            return Results.Json(new { error = "Túl sok adat! Válassz rövidebb időszakot (max. 1000 rekord)." }, statusCode: 413);

        // Megbeszélések aktuális státuszának lekérdezése OmegaAI-tól (limitálva)
        using var limit = new SemaphoreSlim(6);
        var cancellation = HttpContext.RequestAborted;
        var rows = await Task.WhenAll(jobs.Select(async job =>
        {
            await limit.WaitAsync(cancellation);
            try
            {
                var status = await ReadStatus(job.Id, client, cancellation);
                return new { createdAtUtc = job.CreatedAtUtc, status };
            }
            finally { limit.Release(); }
        }));

        // Csak szükséges időpont és státusz visszaadása
        return Results.Ok(new { records = rows, unavailableStatuses = rows.Count(x => x.status == "unknown") });
    }

    /// <summary>Státusz lekérdezése, normalizálása</summary>
    private async Task<string> ReadStatus(string id, MeetingNotesAPI.Models.ClientOptions client, CancellationToken cancellation)
    {
        try
        {
            using var response = await omega.SendRawAsync(HttpMethod.Get, $"/v1/jobs/{OmegaAiGateway.Encode(id)}", client, null, cancellation);

            if (!response.IsSuccessStatusCode) return "unknown";

            await using var stream = await response.Content.ReadAsStreamAsync(cancellation);
            using var data = await JsonDocument.ParseAsync(stream, cancellationToken: cancellation);

            if (!data.RootElement.TryGetProperty("status", out var status) || status.ValueKind != JsonValueKind.String)
                return "unknown";

            return status.GetString()?.ToLowerInvariant() switch
            {
                "completed" or "done" => "completed",                   // Kész
                "completed_with_errors" => "failed",                     // Hibával zárult, nem teljesen sikeres
                "queued" or "waiting" or "pending" => "queued",         // Várakozik
                "running" or "processing" => "running",                 // Folyamatban
                "failed" or "error" => "failed",                        // Hibás
                "cancelled" or "canceled" => "cancelled",               // Leállított
                _ => "unknown"                                          // Ismeretlen, nem elérhető
            };
        }

        catch (OperationCanceledException) when (!cancellation.IsCancellationRequested) { return "unknown"; }
        catch (HttpRequestException) { return "unknown"; }
        catch (JsonException) { return "unknown"; }
    }
}
