using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace MAVIS.Runner;

public sealed record StudioContainerEvidence(
    string Id,
    string Name,
    string Status,
    bool Running,
    bool Paused,
    int ExitCode,
    bool OomKilled,
    string? Health,
    DateTimeOffset? StartedAt,
    DateTimeOffset? FinishedAt,
    int RestartCount,
    string? ImageId,
    string? ImageReference);

public sealed record StudioActionBeforeState(int Total, int Running, int Paused, string[] RunningIds,
    string[]? PausedIds = null, string[]? AllIds = null, StudioContainerEvidence[]? Containers = null,
    bool? EvidenceComplete = null);

public sealed record StudioActionJournalEntry(
    int SchemaVersion,
    string SessionId,
    string ResourceProject,
    string ActionId,
    string CommandFingerprint,
    string Action,
    string Service,
    int? Replicas,
    int? CpuPercent,
    int? TargetRps,
    string? EnvKey,
    string? EnvValueHash,
    string? TargetImage,
    DateTimeOffset RequestedAt,
    DateTimeOffset? DispatchedAt,
    DateTimeOffset? StartedAt,
    DateTimeOffset? LastHeartbeatAt,
    DateTimeOffset? CompletedAt,
    string Phase,
    StudioActionBeforeState? Before,
    RuntimeInfrastructureActionResult? Result,
    string? Status,
    string? ErrorCode,
    string? ErrorMessage,
    string? RecoveryReason,
    JsonNode? RecoveryEvidence,
    string? OwnerId,
    string? LeaseTokenHash,
    long? FenceToken,
    DateTimeOffset? AckActivityAt = null);

public sealed record StudioCleanupDeferredMarker(
    int SchemaVersion,
    string SessionId,
    string ResourceProject,
    string Reason,
    DateTimeOffset RecordedAt,
    string? OwnerId = null,
    long? FenceToken = null,
    string? LeaseTokenHash = null,
    string[]? ActionIds = null);

/// <summary>
/// Durable per-session/action journal. Secrets and raw environment values are never stored: only an
/// env-key name and a SHA-256 digest of the value. Writes are flushed to disk before an atomic rename,
/// and every read-modify-write transition is serialized by an in-process gate plus an OS file lock.
/// </summary>
public static class StudioActionJournal
{
    public const int CurrentSchemaVersion = 1;
    public const string Executing = "EXECUTING";
    public const string AckPending = "ACK_PENDING";
    public const string Acked = "ACKED";
    public const string RecoveryRequired = "RECOVERY_REQUIRED";
    public const string CleanupDeferredMarker = ".cleanup-deferred.json";
    private const int MaxFileBytes = 1_048_576;
    private static readonly JsonSerializerOptions Json = RuntimeLifecycleJournal.Json;
    // Bounded striped locks: no per-path gate dictionary that could grow for every historical action.
    // The OS file lock still serializes across processes; stripes only avoid in-process lock contention races.
    private static readonly object[] LockStripes = Enumerable.Range(0, 256).Select(_ => new object()).ToArray();

    /// <summary>Deterministic test barriers; always null in production.</summary>
    public static Action<string>? TestAfterReadHook { get; set; }
    /// <summary>Deterministic test fault injection before the atomic rename; always null in production.</summary>
    public static Action<string>? TestBeforeReplaceHook { get; set; }

    public static string HashValue(string? value) =>
        value is null ? "" : Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();

    public static string Fingerprint(RuntimeInfrastructureActionDefinition item)
    {
        var canonical = new
        {
            action = (item.Action ?? "").Trim().ToUpperInvariant(),
            service = (item.Service ?? "").Trim(),
            replicas = item.Replicas,
            cpuPercent = item.CpuPercent,
            targetRps = item.TargetRps,
            envKey = item.EnvKey?.Trim(),
            envValueHash = item.EnvValue is null ? null : HashValue(item.EnvValue),
            targetImage = item.TargetImage?.Trim()
        };
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(canonical, Json)))).ToLowerInvariant();
    }

    public static StudioActionJournalEntry? TryRead(string stateRoot, string sessionId, string resourceProject, string actionId)
    {
        var path = EntryPath(stateRoot, resourceProject, actionId);
        RuntimeAllocation.RejectLinks(path);
        if (!File.Exists(path)) return null;
        var info = new FileInfo(path);
        if (info.Length > MaxFileBytes) throw new InvalidDataException("Action journal exceeds budget.");
        StudioActionJournalEntry? entry;
        try { entry = JsonSerializer.Deserialize<StudioActionJournalEntry>(File.ReadAllText(path, Encoding.UTF8), Json); }
        catch (JsonException ex) { throw new InvalidDataException("Action journal is unreadable.", ex); }
        if (entry is null || entry.SchemaVersion != CurrentSchemaVersion ||
            entry.SessionId != sessionId || entry.ResourceProject != resourceProject || entry.ActionId != actionId)
            throw new InvalidDataException("Action journal scope mismatch.");
        return entry;
    }

    public static IReadOnlyList<StudioActionJournalEntry> List(string stateRoot, string resourceProject, string? sessionId = null)
    {
        var directory = ProjectDirectory(stateRoot, resourceProject);
        if (!Directory.Exists(directory)) return [];
        var entries = new List<StudioActionJournalEntry>();
        foreach (var path in Directory.EnumerateFiles(directory, "*.json").Order(StringComparer.Ordinal))
        {
            var actionId = Path.GetFileNameWithoutExtension(path);
            if (!IsSafeActionId(actionId)) continue;
            try
            {
                var entry = ReadRaw(path, resourceProject, actionId);
                if (entry is not null && (sessionId is null || entry.SessionId == sessionId)) entries.Add(entry);
            }
            catch (Exception ex) when (ex is InvalidDataException or IOException or UnauthorizedAccessException)
            {
                // Corrupt journal entries are never ignored silently: expose a stable recovery blocker.
                entries.Add(new StudioActionJournalEntry(CurrentSchemaVersion, sessionId ?? "UNKNOWN", resourceProject,
                    actionId, "", "", "", null, null, null, null, null, null, DateTimeOffset.MinValue, null, null, null, null,
                    RecoveryRequired, null, null, null, "ACTION_JOURNAL_CORRUPT", "Action journal could not be read.",
                    "JOURNAL_CORRUPT", null, null, null, null));
            }
        }
        return entries;
    }

    /// <summary>Shared, total fence parser: blank is a valid absent pin; malformed/negative values report false
    /// instead of throwing, so cleanup-deferred evidence can still be persisted with a null pin.</summary>
    public static bool TryParseFenceToken(string? raw, out long? fenceToken)
    {
        fenceToken = null;
        if (string.IsNullOrWhiteSpace(raw)) return true;
        if (!long.TryParse(raw.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) || parsed < 0) return false;
        fenceToken = parsed;
        return true;
    }

    public static StudioActionJournalEntry CreateExecuting(string stateRoot, string sessionId, string resourceProject,
        string actionId, RuntimeInfrastructureActionDefinition item, DateTimeOffset requestedAt, DateTimeOffset dispatchedAt,
        StudioActionBeforeState before, string? ownerId = null, string? leaseToken = null, long? fenceToken = null)
    {
        return WithActionLock(stateRoot, resourceProject, actionId, () =>
        {
            var path = EntryPath(stateRoot, resourceProject, actionId);
            if (File.Exists(path)) throw new IOException("Action journal already exists.");
            var now = DateTimeOffset.UtcNow;
            var entry = new StudioActionJournalEntry(
                CurrentSchemaVersion, sessionId, resourceProject, actionId, Fingerprint(item),
                (item.Action ?? "").Trim().ToUpperInvariant(), (item.Service ?? "").Trim(), item.Replicas, item.CpuPercent,
                item.TargetRps, item.EnvKey?.Trim(), item.EnvValue is null ? null : HashValue(item.EnvValue),
                item.TargetImage?.Trim(), requestedAt, dispatchedAt, now, now, null, Executing, before, null, null, null, null,
                null, null, ownerId, leaseToken is null ? null : HashValue(leaseToken), fenceToken);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            WriteAtomic(path, Serialize(entry), overwrite: false);
            return entry;
        });
    }

    public static StudioActionJournalEntry Update(string stateRoot, StudioActionJournalEntry entry)
    {
        ValidateEntry(entry);
        return WithActionLock(stateRoot, entry.ResourceProject, entry.ActionId, () =>
        {
            var existing = TryRead(stateRoot, entry.SessionId, entry.ResourceProject, entry.ActionId);
            if (existing is not null) ValidateTransition(existing.Phase, entry.Phase);
            var path = EntryPath(stateRoot, entry.ResourceProject, entry.ActionId);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            WriteAtomic(path, Serialize(entry), overwrite: true);
            return entry;
        });
    }

    public static StudioActionJournalEntry? MarkHeartbeat(string stateRoot, string sessionId, string resourceProject,
        string actionId, DateTimeOffset at)
    {
        return WithActionLock(stateRoot, resourceProject, actionId, () =>
        {
            var entry = TryRead(stateRoot, sessionId, resourceProject, actionId);
            if (entry is null || entry.Phase != Executing) return entry;
            var heartbeat = entry.LastHeartbeatAt is { } previous && previous > at ? previous : at;
            if (heartbeat == entry.LastHeartbeatAt) return entry;
            var updated = entry with { LastHeartbeatAt = heartbeat };
            WriteAtomic(EntryPath(stateRoot, resourceProject, actionId), Serialize(updated), overwrite: true);
            return updated;
        });
    }

    public static StudioActionJournalEntry? MarkAckPending(string stateRoot, string sessionId, string resourceProject,
        string actionId, RuntimeInfrastructureActionResult? result, string status, string? errorCode, string? errorMessage)
    {
        return WithActionLock(stateRoot, resourceProject, actionId, () =>
        {
            var entry = TryRead(stateRoot, sessionId, resourceProject, actionId);
            if (entry is null) return null;
            if (entry.Phase == Acked || entry.Phase == AckPending) return entry;
            var safeErrorCode = errorCode is { Length: > 0 } ? new string(errorCode.Where(c => c is >= 'A' and <= 'Z' or >= '0' and <= '9' or '_').Take(80).ToArray()) : null;
            var safeMessage = errorMessage is { Length: > 0 } ? new string(errorMessage.Where(c => !char.IsControl(c)).Take(500).ToArray()) : null;
            if (status is not ("CONFIRMED" or "FAILED")) throw new ArgumentException("Invalid ACK status.");
            var now = DateTimeOffset.UtcNow;
            // An ambiguous recovery stays RECOVERY_REQUIRED even when a conservative FAILED ACK is sent.
            var phase = entry.Phase == RecoveryRequired ? RecoveryRequired : AckPending;
            var updated = entry with
            {
                Phase = phase,
                Result = SanitizeResult(result),
                Status = status,
                ErrorCode = safeErrorCode,
                ErrorMessage = safeMessage,
                CompletedAt = entry.CompletedAt ?? now,
                AckActivityAt = now
            };
            WriteAtomic(EntryPath(stateRoot, resourceProject, actionId), Serialize(updated), overwrite: true);
            return updated;
        });
    }

    public static StudioActionJournalEntry? MarkAcked(string stateRoot, string sessionId, string resourceProject, string actionId)
    {
        return WithActionLock(stateRoot, resourceProject, actionId, () =>
        {
            var entry = TryRead(stateRoot, sessionId, resourceProject, actionId);
            if (entry is null) return null;
            if (entry.Phase is Acked or RecoveryRequired) return entry;
            if (entry.Phase != AckPending) return entry;
            var now = DateTimeOffset.UtcNow;
            var updated = entry with { Phase = Acked, CompletedAt = entry.CompletedAt ?? now, AckActivityAt = now };
            WriteAtomic(EntryPath(stateRoot, resourceProject, actionId), Serialize(updated), overwrite: true);
            return updated;
        });
    }

    /// <summary>Transitions EXECUTING to ACK_PENDING only when Docker inspection established the post-condition.</summary>
    public static StudioActionJournalEntry MarkReconstructed(string stateRoot, string sessionId, string resourceProject,
        string actionId, RuntimeInfrastructureActionResult result, JsonNode evidence)
    {
        return WithActionLock(stateRoot, resourceProject, actionId, () =>
        {
            var entry = TryRead(stateRoot, sessionId, resourceProject, actionId)
                ?? throw new InvalidOperationException("Action journal entry is missing.");
            if (entry.Phase != Executing) return entry;
            var updated = entry with
            {
                Phase = AckPending,
                Result = SanitizeResult(result),
                Status = "CONFIRMED",
                ErrorCode = null,
                ErrorMessage = null,
                CompletedAt = entry.CompletedAt ?? DateTimeOffset.UtcNow,
                RecoveryReason = "RECONSTRUCTED_FROM_DOCKER_STATE",
                RecoveryEvidence = evidence.DeepClone(),
                AckActivityAt = DateTimeOffset.UtcNow
            };
            WriteAtomic(EntryPath(stateRoot, resourceProject, actionId), Serialize(updated), overwrite: true);
            return updated;
        });
    }

    public static StudioActionJournalEntry MarkRecoveryRequired(string stateRoot, string sessionId, string resourceProject,
        string actionId, string reason, JsonNode evidence)
    {
        return WithActionLock(stateRoot, resourceProject, actionId, () =>
        {
            var entry = TryRead(stateRoot, sessionId, resourceProject, actionId)
                ?? throw new InvalidOperationException("Action journal entry is missing.");
            if (entry.Phase is Acked or AckPending) return entry;
            var safeReason = new string(reason.Where(c => c is >= 'A' and <= 'Z' or >= '0' and <= '9' or '_').Take(80).ToArray());
            if (safeReason.Length == 0) safeReason = "RECOVERY_REQUIRED";
            // Preserve the first recorded recovery evidence; a repeated observation must not erase it.
            var updated = entry with
            {
                Phase = RecoveryRequired,
                RecoveryReason = entry.Phase == RecoveryRequired && entry.RecoveryReason is not null ? entry.RecoveryReason : safeReason,
                RecoveryEvidence = entry.Phase == RecoveryRequired && entry.RecoveryEvidence is not null ? entry.RecoveryEvidence : evidence.DeepClone(),
                CompletedAt = entry.CompletedAt ?? DateTimeOffset.UtcNow
            };
            WriteAtomic(EntryPath(stateRoot, resourceProject, actionId), Serialize(updated), overwrite: true);
            return updated;
        });
    }

    public static bool MarkCleanupDeferred(string stateRoot, string resourceProject, string sessionId, string reason,
        string? ownerId = null, long? fenceToken = null, string? leaseToken = null, IEnumerable<string>? actionIds = null)
    {
        var safeReason = new string(reason.Where(c => c is >= 'A' and <= 'Z' or >= '0' and <= '9' or '_').Take(80).ToArray());
        if (safeReason.Length == 0) safeReason = "OWNERSHIP_UNVERIFIED";
        var ids = (actionIds ?? List(stateRoot, resourceProject).Select(entry => entry.ActionId))
            .Where(IsSafeActionId).Distinct(StringComparer.Ordinal).Take(64).ToArray();
        // Only a digest of the lease is persisted; raw tokens never enter the marker/journal/logs.
        var leaseHash = string.IsNullOrWhiteSpace(leaseToken) ? null : HashValue(leaseToken);
        return WithLock(stateRoot, resourceProject, CleanupDeferredMarker.TrimStart('.').Replace(".json", ""), () =>
        {
            var directory = ProjectDirectory(stateRoot, resourceProject);
            Directory.CreateDirectory(directory);
            var markerPath = Path.Combine(directory, CleanupDeferredMarker);
            var marker = new StudioCleanupDeferredMarker(2, sessionId, resourceProject, safeReason, DateTimeOffset.UtcNow,
                string.IsNullOrWhiteSpace(ownerId) ? null : ownerId, fenceToken, leaseHash, ids);
            WriteAtomic(markerPath, JsonSerializer.Serialize(marker, Json), overwrite: true);
            return true;
        });
    }

    public static StudioCleanupDeferredMarker? TryReadCleanupDeferred(string stateRoot, string resourceProject)
    {
        var directory = ProjectDirectory(stateRoot, resourceProject);
        var markerPath = Path.Combine(directory, CleanupDeferredMarker);
        if (!File.Exists(markerPath)) return null;
        try
        {
            RuntimeAllocation.RejectLinks(markerPath);
            var info = new FileInfo(markerPath);
            if (info.Length > MaxFileBytes) return null;
            var marker = JsonSerializer.Deserialize<StudioCleanupDeferredMarker>(File.ReadAllText(markerPath, Encoding.UTF8), Json);
            if (marker is null || marker.SchemaVersion is not (1 or 2) || string.IsNullOrWhiteSpace(marker.SessionId) ||
                marker.ResourceProject != resourceProject || string.IsNullOrWhiteSpace(marker.Reason))
                return null;
            return marker with
            {
                OwnerId = string.IsNullOrWhiteSpace(marker.OwnerId) ? null : marker.OwnerId,
                ActionIds = marker.ActionIds?.Where(IsSafeActionId).Distinct(StringComparer.Ordinal).Take(64).ToArray()
            };
        }
        catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException or InvalidDataException)
        {
            return null;
        }
    }

    public static bool HasCleanupDeferred(string stateRoot, string resourceProject) =>
        File.Exists(Path.Combine(ProjectDirectory(stateRoot, resourceProject), CleanupDeferredMarker));

    /// <summary>Callers hold the per-project runner-&lt;project&gt;.lock while clearing: DockerComposeSession
    /// cleanup still owns its _lease, and WorkerPoolLoop / ManagedRecovery hold the same lease around
    /// CompleteOrphanCleanup. That serializes Clear with any MarkCleanupDeferred writer in production.</summary>
    public static void ClearCleanupDeferred(string stateRoot, string resourceProject)
    {
        var directory = ProjectDirectory(stateRoot, resourceProject);
        var marker = Path.Combine(directory, CleanupDeferredMarker);
        if (File.Exists(marker)) File.Delete(marker);
    }

    public static IReadOnlyList<StudioActionJournalEntry> Unresolved(string stateRoot, string resourceProject, string sessionId,
        string? excludingActionId = null) =>
        List(stateRoot, resourceProject, sessionId)
            .Where(e => (e.Phase is Executing or RecoveryRequired) && e.ActionId != excludingActionId).ToArray();

    public static string? UnresolvedPhase(string stateRoot, string resourceProject, string sessionId, string actionId) =>
        TryRead(stateRoot, sessionId, resourceProject, actionId)?.Phase;

    /// <summary>Removes journals only after every action is ACKED and no deferred cleanup marker exists.</summary>
    public static bool FinalizeSession(string stateRoot, string resourceProject)
    {
        var directory = ProjectDirectory(stateRoot, resourceProject);
        if (!Directory.Exists(directory)) return true;
        RuntimeAllocation.RejectLinks(directory);
        if (File.Exists(Path.Combine(directory, CleanupDeferredMarker))) return false;
        var entries = List(stateRoot, resourceProject);
        if (entries.Count == 0)
        {
            // Leftover temp/lock files from an interrupted atomic write contain no committed journal.
            Directory.Delete(directory, recursive: true);
            return true;
        }
        if (entries.Any(e => e.Phase != Acked)) return false;
        Directory.Delete(directory, recursive: true);
        return true;
    }

    public static int FinalizeAcknowledgedSessions(string stateRoot)
    {
        var root = Path.Combine(Path.GetFullPath(stateRoot), "studio-actions");
        if (!Directory.Exists(root)) return 0;
        RuntimeAllocation.RejectLinks(root);
        var removed = 0;
        foreach (var directory in Directory.EnumerateDirectories(root))
        {
            var project = Path.GetFileName(directory);
            if (!Directory.Exists(Path.Combine(stateRoot, "receipts")) || !File.Exists(Path.Combine(stateRoot, "receipts", project + ".ack.json"))) continue;
            try { if (FinalizeSession(stateRoot, project)) removed++; } catch { /* retain on failure */ }
        }
        return removed;
    }

    private static T WithActionLock<T>(string stateRoot, string resourceProject, string actionId, Func<T> action) =>
        WithLock(stateRoot, resourceProject, actionId, action);

    private static T WithLock<T>(string stateRoot, string resourceProject, string key, Func<T> action)
    {
        var directory = ProjectDirectory(stateRoot, resourceProject);
        Directory.CreateDirectory(directory);
        RuntimeAllocation.RejectLinks(directory);
        var lockPath = Path.Combine(directory, "." + key + ".lock");
        var stripe = (int)((uint)StringComparer.Ordinal.GetHashCode(lockPath) % (uint)LockStripes.Length);
        var gate = LockStripes[stripe];
        lock (gate)
        {
            var deadline = DateTime.UtcNow.AddSeconds(5);
            FileStream? fileLock = null;
            while (fileLock is null)
            {
                try
                {
                    fileLock = new FileStream(lockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
                }
                catch (IOException) when (DateTime.UtcNow < deadline)
                {
                    Thread.Sleep(5);
                }
            }
            using (fileLock)
            {
                TestAfterReadHook?.Invoke(key);
                return action();
            }
        }
    }

    private static StudioActionJournalEntry? ReadRaw(string path, string resourceProject, string actionId)
    {
        var info = new FileInfo(path);
        if (info.Length > MaxFileBytes) throw new InvalidDataException("Action journal exceeds budget.");
        StudioActionJournalEntry? entry;
        try { entry = JsonSerializer.Deserialize<StudioActionJournalEntry>(File.ReadAllText(path, Encoding.UTF8), Json); }
        catch (JsonException ex) { throw new InvalidDataException("Action journal is unreadable.", ex); }
        if (entry is null || entry.SchemaVersion != CurrentSchemaVersion || entry.ResourceProject != resourceProject || entry.ActionId != actionId)
            throw new InvalidDataException("Action journal scope mismatch.");
        return entry;
    }

    private static void ValidateEntry(StudioActionJournalEntry entry)
    {
        if (entry.SchemaVersion != CurrentSchemaVersion || !IsSafeActionId(entry.ActionId) || string.IsNullOrWhiteSpace(entry.SessionId) ||
            string.IsNullOrWhiteSpace(entry.ResourceProject))
            throw new ArgumentException("Invalid action journal scope.");
        if (entry.Phase is not (Executing or AckPending or Acked or RecoveryRequired))
            throw new ArgumentException("Invalid action journal phase.");
    }

    private static void ValidateTransition(string from, string to)
    {
        if (from == to) return;
        if (from == Acked || from == AckPending)
            throw new InvalidOperationException("Committed action journal outcome cannot be rewritten.");
        if (from == RecoveryRequired && to != RecoveryRequired)
            throw new InvalidOperationException("Ambiguous recovery journal requires explicit reconciliation.");
        if (from == Executing && to == Acked)
            throw new InvalidOperationException("EXECUTING cannot jump directly to ACKED.");
    }

    private static string Serialize(StudioActionJournalEntry entry) => JsonSerializer.Serialize(entry, Json);

    private static RuntimeInfrastructureActionResult? SanitizeResult(RuntimeInfrastructureActionResult? result)
    {
        if (result is null) return null;
        return result with { MetricsBefore = SanitizeMetrics(result.MetricsBefore), MetricsAfter = SanitizeMetrics(result.MetricsAfter) };
    }

    private static JsonObject SanitizeMetrics(JsonObject metrics)
    {
        var copy = (JsonObject)metrics.DeepClone();
        // Environment values are never persisted in the journal; the env key/digest of the command is enough.
        copy.Remove("envValue");
        return copy;
    }

    private static void WriteAtomic(string target, string content, bool overwrite)
    {
        var directory = Path.GetDirectoryName(target) ?? throw new ArgumentException("Invalid journal path.");
        RuntimeAllocation.RejectLinks(directory);
        var temporary = Path.Combine(directory, "." + Path.GetFileName(target) + "." + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            var bytes = Encoding.UTF8.GetBytes(content);
            using (var file = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
            {
                file.Write(bytes);
                file.Flush(flushToDisk: true);
            }
            TestBeforeReplaceHook?.Invoke(Path.GetFileName(target));
            File.Move(temporary, target, overwrite);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    private static string ProjectDirectory(string stateRoot, string resourceProject)
    {
        _ = RuntimeAllocation.ProjectName(resourceProject);
        if (!Path.IsPathFullyQualified(stateRoot)) throw new ArgumentException("Absolute state root required.");
        var root = Path.Combine(Path.GetFullPath(stateRoot), "studio-actions");
        RuntimeAllocation.RejectLinks(root);
        return Path.Combine(root, resourceProject);
    }

    private static string EntryPath(string stateRoot, string resourceProject, string actionId)
    {
        if (!IsSafeActionId(actionId)) throw new ArgumentException("Invalid Studio action ID.");
        return Path.Combine(ProjectDirectory(stateRoot, resourceProject), actionId + ".json");
    }

    private static bool IsSafeActionId(string actionId) =>
        actionId.Length is >= 1 and <= 64 && actionId.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');
}
