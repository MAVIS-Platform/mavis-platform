using System.Text.Json;

namespace MAVIS.Runner;

/// <summary>Persistent no-reuse reservation. Call under the operator state-root allocator lease.</summary>
public static class RuntimeAllocation
{
    public static string ProjectName(string? supplied)
    {
        var project = supplied ?? "mavisrun-" + Guid.NewGuid().ToString("N");
        if (project.Length != 41 || !project.StartsWith("mavisrun-", StringComparison.Ordinal) ||
            project[9..].Any(c => c is not (>= '0' and <= '9') and not (>= 'a' and <= 'f')))
            throw new ArgumentException("Invalid runtime allocation ID.");
        return project;
    }

    public static void RejectLinks(string path)
    {
        for (var current = Path.GetFullPath(path); current is not null; current = Path.GetDirectoryName(current))
        {
            try
            {
                if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                    throw new ArgumentException("Linked allocation paths are not supported.");
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
        }
    }

    public static string Reserve(string stateRoot, string project, RuntimeRunDefinition definition)
    {
        var directory = Path.Combine(stateRoot, project);
        var receipt = Path.Combine(stateRoot, "receipts", project + ".json");
        var ack = Path.Combine(stateRoot, "receipts", project + ".ack.json");
        RejectLinks(directory);
        RejectLinks(receipt);
        RejectLinks(ack);
        if (Path.Exists(directory) || Path.Exists(receipt) || Path.Exists(ack))
            throw new IOException("Runtime allocation has already been used.");

        // The reservation survives directory cleanup, recovery, and a crash before receipt publication.
        WriteReservation(stateRoot, project, new
        {
            resourceProject = project, definition.SessionId, definition.ModelVersionId, definition.SourceSnapshotId,
            definition.ProfileVersionId, definition.RunConfigurationVersionId, definition.ScenarioVersionId
        });
        Directory.CreateDirectory(directory);
        return directory;
    }

    public sealed record AllocationManifestRead(bool Exists, string? SessionId, string? Error);
    public sealed record StandaloneMarkerRead(bool Exists, string? Error);

    private static string StandaloneMarkerPath(string stateRoot, string project) =>
        Path.Combine(Path.GetFullPath(stateRoot), ".standalone-" + project + ".json");

    /// <summary>Marks a local PoC "run" allocation (no backend lease) so the same operator can still use the
    /// local recover command after a crash. Managed runtimes never write this marker and remain protected.</summary>
    public static void MarkStandaloneLocalRun(string stateRoot, string project)
    {
        ProjectName(project);
        if (!Path.IsPathFullyQualified(stateRoot)) throw new ArgumentException("Absolute state root required.");
        var path = StandaloneMarkerPath(stateRoot, project);
        RejectLinks(path);
        if (File.Exists(path)) return;
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            var bytes = JsonSerializer.SerializeToUtf8Bytes(new
            {
                resourceProject = project, localPoc = true, createdAt = DateTimeOffset.UtcNow.ToString("O")
            });
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
            {
                file.Write(bytes);
                file.Flush(flushToDisk: true);
            }
            File.Move(temp, path, overwrite: false);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    public static StandaloneMarkerRead ReadStandaloneLocalMarker(string stateRoot, string project)
    {
        ProjectName(project);
        if (!Path.IsPathFullyQualified(stateRoot)) return new(false, "STANDALONE_MARKER_ROOT_INVALID");
        var path = StandaloneMarkerPath(stateRoot, project);
        try { RejectLinks(path); }
        catch (ArgumentException) { return new(true, "STANDALONE_MARKER_LINKED"); }
        catch (IOException) { return new(true, "STANDALONE_MARKER_LINKED"); }
        try
        {
            if (!File.Exists(path)) return new(false, null);
            if (new FileInfo(path).Length > 1_048_576) return new(true, "STANDALONE_MARKER_TOO_LARGE");
            using var document = JsonDocument.Parse(File.ReadAllBytes(path));
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return new(true, "STANDALONE_MARKER_MALFORMED");
            if (!root.TryGetProperty("resourceProject", out var rp) || rp.ValueKind != JsonValueKind.String ||
                !string.Equals(rp.GetString(), project, StringComparison.Ordinal))
                return new(true, "STANDALONE_MARKER_PROJECT_MISMATCH");
            if (!root.TryGetProperty("localPoc", out var local) || local.ValueKind != JsonValueKind.True)
                return new(true, "STANDALONE_MARKER_INVALID");
            return new(true, null);
        }
        catch (JsonException) { return new(true, "STANDALONE_MARKER_MALFORMED"); }
        catch (IOException) { return new(true, "STANDALONE_MARKER_UNREADABLE"); }
        catch (UnauthorizedAccessException) { return new(true, "STANDALONE_MARKER_UNREADABLE"); }
    }

    /// <summary>Bounded, link-safe read of the managed runtime allocation scope. Never treats a missing or broken
    /// manifest as proof that the project has no owner; callers decide their legacy policy explicitly.</summary>
    public static AllocationManifestRead ReadAllocationManifest(string stateRoot, string project)
    {
        ProjectName(project);
        if (!Path.IsPathFullyQualified(stateRoot)) return new(false, null, "MANIFEST_ROOT_INVALID");
        var path = ReservationPath(Path.GetFullPath(stateRoot), project);
        try { RejectLinks(path); }
        catch (ArgumentException) { return new(true, null, "MANIFEST_LINKED"); }
        catch (IOException) { return new(true, null, "MANIFEST_LINKED"); }
        try
        {
            if (!File.Exists(path)) return new(false, null, null);
            var info = new FileInfo(path);
            if (info.Length > 1_048_576) return new(true, null, "MANIFEST_TOO_LARGE");
            using var document = JsonDocument.Parse(File.ReadAllBytes(path));
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return new(true, null, "MANIFEST_MALFORMED");
            if (!root.TryGetProperty("resourceProject", out var rp) || rp.ValueKind != JsonValueKind.String ||
                !string.Equals(rp.GetString(), project, StringComparison.Ordinal))
                return new(true, null, "MANIFEST_PROJECT_MISMATCH");
            if (!root.TryGetProperty("SessionId", out var sidElement) || sidElement.ValueKind != JsonValueKind.String)
                return new(true, null, "MANIFEST_SESSION_MISSING");
            var sessionId = sidElement.GetString();
            if (string.IsNullOrWhiteSpace(sessionId) || sessionId.Length > 128 || sessionId.Any(char.IsControl) ||
                sessionId.Trim().Length != sessionId.Length)
                return new(true, null, "MANIFEST_SESSION_INVALID");
            return new(true, sessionId, null);
        }
        catch (JsonException) { return new(true, null, "MANIFEST_MALFORMED"); }
        catch (IOException) { return new(true, null, "MANIFEST_UNREADABLE"); }
        catch (UnauthorizedAccessException) { return new(true, null, "MANIFEST_UNREADABLE"); }
    }

    public static void RetainRecoveryReservation(string stateRoot, string project)
    {
        var reservation = ReservationPath(stateRoot, project);
        RejectLinks(reservation);
        if (!Path.Exists(reservation)) WriteReservation(stateRoot, project, new { resourceProject = project });
    }

    private static string ReservationPath(string stateRoot, string project) =>
        Path.Combine(stateRoot, ".allocation-" + project + ".json");

    private static void WriteReservation(string stateRoot, string project, object scope)
    {
        var path = ReservationPath(stateRoot, project);
        RejectLinks(path);
        using var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough);
        JsonSerializer.Serialize(file, scope);
        file.Flush(flushToDisk: true);
    }
}
