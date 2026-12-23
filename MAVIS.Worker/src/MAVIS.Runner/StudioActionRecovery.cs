using System.Globalization;
using System.Text.Json.Nodes;

namespace MAVIS.Runner;

public sealed record StudioActionRecoveryVerdict(bool Proven, string Reason, RuntimeInfrastructureActionResult? Result, StudioActionBeforeState Observed);

public sealed record StudioActionReconciliationReport(bool AllowCleanup, bool ActiveJournal, int Reconstructed, int Acknowledged, int Pending, int Unresolved, string? BlockReason = null);
public sealed record StudioRecoveryScope(bool Legacy, string? SessionId, string? OwnerId, long? FenceToken, string? LeaseTokenHash, string? Error);

/// <summary>
/// Crash reconciliation of EXECUTING journals. Replica counts alone never confirm an action: container identity,
/// Docker state, exit code, OOMKilled, timestamps, health readiness, and paused identity are checked as applicable
/// to the action. Unverifiable or ambiguous evidence stays RECOVERY_REQUIRED and no action is re-executed.
/// </summary>
public static class StudioActionRecovery
{
    public static readonly TimeSpan ActiveJournalWindow = TimeSpan.FromSeconds(45);
    private const string InspectFormat = "{{.Id}}|{{.Name}}|{{.State.Status}}|{{.State.Running}}|{{.State.Paused}}|{{.State.ExitCode}}|{{.State.OOMKilled}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{.State.StartedAt}}|{{.State.FinishedAt}}|{{.RestartCount}}|{{.Image}}|{{.Config.Image}}|{{index .Config.Labels \"com.docker.compose.project\"}}|{{index .Config.Labels \"com.docker.compose.service\"}}";
    private sealed record ParsedInspect(StudioContainerEvidence Evidence, string? Project, string? Service);

    public static async Task<StudioActionBeforeState> InspectAsync(IDockerCommands docker, string directory, string project,
        string service, CancellationToken ct)
    {
        var ps = await docker.RunAsync(["compose", "--project-name", project, "ps", "--all", "--format", "{{.ID}}|{{.State}}", service],
            directory, 10, ct);
        if (ps.ExitCode != 0) throw new RuntimeStageException("RECOVERY_INSPECT_UNAVAILABLE");
        var psEntries = new List<(string Id, string State)>();
        foreach (var rawLine in ps.StandardOutput.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries))
        {
            var parts = rawLine.Split('|');
            var id = NormalizeId(parts[0]);
            if (id.Length == 0) continue;
            psEntries.Add((id, parts.Length > 1 ? parts[1].Trim().ToLowerInvariant() : ""));
        }
        if (psEntries.Count == 0)
            return new StudioActionBeforeState(0, 0, 0, [], [], [], [], true);

        var inspect = await docker.RunAsync(["inspect", "--format", InspectFormat, .. psEntries.Select(e => e.Id)], directory, 10, ct);
        if (inspect.ExitCode != 0) throw new RuntimeStageException("RECOVERY_INSPECT_UNAVAILABLE");
        var parsed = ParseInspect(inspect.StandardOutput);
        if (parsed.Count == 0) throw new RuntimeStageException("RECOVERY_INSPECT_INCOMPLETE");
        if (parsed.Any(p => p.Project != project || p.Service != service))
            throw new RuntimeStageException("RECOVERY_INSPECT_SCOPE_MISMATCH");
        if (parsed.Any(p => p.Evidence.Id.Length == 0) ||
            parsed.GroupBy(p => p.Evidence.Id, StringComparer.Ordinal).Any(g => g.Count() > 1))
            throw new RuntimeStageException("RECOVERY_INSPECT_INVALID");

        var canonicalContainers = new List<StudioContainerEvidence>();
        var matchedInspectIndexes = new HashSet<int>();
        foreach (var psEntry in psEntries)
        {
            var matches = parsed.Select((parsedContainer, index) => (parsedContainer, index))
                .Where(x => IdMatches(psEntry.Id, x.parsedContainer.Evidence.Id)).ToList();
            if (matches.Count == 0) throw new RuntimeStageException("RECOVERY_INSPECT_INCOMPLETE");
            if (matches.Count > 1) throw new RuntimeStageException("RECOVERY_INSPECT_AMBIGUOUS_ID");
            var (match, matchIndex) = matches[0];
            if (!matchedInspectIndexes.Add(matchIndex)) throw new RuntimeStageException("RECOVERY_INSPECT_AMBIGUOUS_ID");
            // Prefer the full 64-hex Docker ID when one side is a short Compose ID; never guess between candidates.
            var canonicalId = IsFullHexId(psEntry.Id) ? psEntry.Id
                : IsFullHexId(match.Evidence.Id) ? match.Evidence.Id : match.Evidence.Id;
            canonicalContainers.Add(match.Evidence with { Id = canonicalId });
        }
        if (matchedInspectIndexes.Count != parsed.Count)
            throw new RuntimeStageException("RECOVERY_INSPECT_INCOMPLETE");

        var observedRunning = canonicalContainers.Where(c => c.Running && !c.Paused).Select(c => c.Id).ToArray();
        var observedPaused = canonicalContainers.Where(c => c.Paused).Select(c => c.Id).ToArray();
        return new StudioActionBeforeState(psEntries.Count, observedRunning.Length, observedPaused.Length, observedRunning,
            observedPaused, canonicalContainers.Select(c => c.Id).ToArray(), canonicalContainers.ToArray(), true);
    }

    private static string NormalizeId(string? id) => (id ?? "").Trim().ToLowerInvariant();
    private static bool IsHexId(string id) => id.Length is >= 12 and <= 64 && id.All(Uri.IsHexDigit);
    private static bool IsFullHexId(string id) => id.Length == 64 && id.All(Uri.IsHexDigit);

    private static bool IdMatches(string left, string right)
    {
        var a = NormalizeId(left);
        var b = NormalizeId(right);
        if (a.Length == 0 || b.Length == 0) return false;
        if (string.Equals(a, b, StringComparison.Ordinal)) return true;
        if (!IsHexId(a) || !IsHexId(b)) return false;
        if (a.Length < b.Length && b.StartsWith(a, StringComparison.Ordinal)) return true;
        if (b.Length < a.Length && a.StartsWith(b, StringComparison.Ordinal)) return true;
        return false;
    }

    public static StudioActionRecoveryVerdict Evaluate(StudioActionJournalEntry entry, StudioActionBeforeState current)
    {
        if (entry.Before is null) return Fail("BEFORE_STATE_MISSING", current);
        var before = entry.Before;
        var action = (entry.Action ?? "").Trim().ToUpperInvariant();
        if (action is not ("STOP" or "START" or "PAUSE" or "RESUME" or "SCALE"))
            return Fail("ACTION_NOT_STATE_VERIFIABLE", current);
        if (current.EvidenceComplete != true || current.Containers is null)
            return Fail("CONTAINER_EVIDENCE_INCOMPLETE", current);
        if (before.RunningIds is null) return Fail("BEFORE_IDENTITY_MISSING", current);
        var currentById = new Dictionary<string, StudioContainerEvidence>(StringComparer.Ordinal);
        foreach (var container in current.Containers)
        {
            var normalized = NormalizeId(container.Id);
            if (normalized.Length == 0 || currentById.ContainsKey(normalized))
                return Fail("CONTAINER_IDENTITY_AMBIGUOUS", current);
            currentById[normalized] = container;
        }
        var currentIds = currentById.Keys.ToHashSet(StringComparer.Ordinal);
        var rawBeforeRunning = before.RunningIds.Select(NormalizeId).Where(id => id.Length > 0).Distinct(StringComparer.Ordinal).ToArray();
        var rawBeforeAll = (before.AllIds ?? before.RunningIds ?? []).Select(NormalizeId).Where(id => id.Length > 0).Distinct(StringComparer.Ordinal).ToArray();
        var rawBeforePaused = (before.PausedIds ?? []).Select(NormalizeId).Where(id => id.Length > 0).Distinct(StringComparer.Ordinal).ToArray();
        var startedAt = entry.StartedAt;

        // Resolve before IDs against canonical inspect IDs. Exact full IDs or a unique Docker-style short
        // prefix (>=12 hex chars) are accepted; missing or ambiguous prefixes never confirm an action.
        var scaleDown = action == "SCALE" && entry.Replicas is int scaleTarget && before.Running > scaleTarget;
        var beforeRunning = new HashSet<string>(StringComparer.Ordinal);
        var beforeAll = new HashSet<string>(StringComparer.Ordinal);
        var beforePaused = new HashSet<string>(StringComparer.Ordinal);
        if (!scaleDown)
        {
            var resolutionFailure = ResolveBeforeIds(rawBeforeRunning, currentById, beforeRunning);
            if (resolutionFailure is null) resolutionFailure = ResolveBeforeIds(rawBeforeAll, currentById, beforeAll);
            if (resolutionFailure is null && before.PausedIds is not null) resolutionFailure = ResolveBeforeIds(rawBeforePaused, currentById, beforePaused);
            if (resolutionFailure is not null) return Fail(resolutionFailure, current);
        }
        else
        {
            beforeAll = rawBeforeAll.ToHashSet(StringComparer.Ordinal);
        }

        string? failure = null;
        switch (action)
        {
            case "STOP":
                if (before.Running <= 0 || beforeRunning.Count == 0 || current.Total <= 0 || current.Running != 0 || current.Paused != 0)
                    failure = "POSTCONDITION_NOT_MET";
                else if (!IdentityPreserved(before, beforeAll, currentIds))
                    failure = "CONTAINER_IDENTITY_MISMATCH";
                else
                {
                    foreach (var id in beforeRunning)
                    {
                        if (!currentById.TryGetValue(id, out var c)) { failure = "CONTAINER_IDENTITY_MISSING"; break; }
                        if (c.OomKilled) { failure = "STOP_CONTAINER_OOM_KILLED"; break; }
                        if (!string.Equals(c.Status, "exited", StringComparison.OrdinalIgnoreCase))
                        { failure = "STOP_CONTAINER_NOT_EXITED"; break; }
                        if (c.ExitCode is not (0 or 143)) { failure = "STOP_CONTAINER_EXITED_ABNORMALLY"; break; }
                        if (c.FinishedAt is null || startedAt is null) { failure = "STOP_EXIT_TIME_MISSING"; break; }
                        if (c.FinishedAt.Value < startedAt.Value.AddSeconds(-2)) { failure = "STOP_EXIT_PREDATES_ACTION"; break; }
                    }
                }
                break;
            case "PAUSE":
                if (before.Running <= 0 || beforeRunning.Count == 0 || current.Total <= 0 || current.Running != 0 || current.Paused <= 0)
                    failure = "POSTCONDITION_NOT_MET";
                else if (!IdentityPreserved(before, beforeAll, currentIds))
                    failure = "CONTAINER_IDENTITY_MISMATCH";
                else
                {
                    foreach (var id in beforeRunning)
                    {
                        if (!currentById.TryGetValue(id, out var c) || !c.Paused || !string.Equals(c.Status, "paused", StringComparison.OrdinalIgnoreCase))
                        { failure = "PAUSED_CONTAINER_IDENTITY_MISMATCH"; break; }
                    }
                }
                break;
            case "START":
                if (before.Running != 0 || current.Running < 1 || current.Total < 1 || current.Paused != 0)
                    failure = "POSTCONDITION_NOT_MET";
                else if (beforeAll.Count == 0 || (before.Total > 0 && beforeRunning.Count == 0 && before.AllIds is null))
                    failure = "BEFORE_IDENTITY_MISSING";
                else if (!IdentityPreserved(before, beforeAll, currentIds))
                    failure = "CONTAINER_IDENTITY_MISMATCH";
                else
                {
                    foreach (var c in current.Containers)
                    {
                        failure = RunningReadinessFailure(c, startedAt, requireFreshStart: true);
                        if (failure is not null) break;
                    }
                }
                break;
            case "RESUME":
                if (before.Paused <= 0 || before.PausedIds is null || rawBeforePaused.Length == 0 || before.PausedIds.Any(string.IsNullOrWhiteSpace))
                    failure = before.Paused > 0 ? "PAUSED_IDENTITY_MISSING" : "POSTCONDITION_NOT_MET";
                else if (current.Running < 1 || current.Paused != 0 || current.Total != before.Total)
                    failure = "POSTCONDITION_NOT_MET";
                else if (!IdentityPreserved(before, beforeAll, currentIds))
                    failure = "CONTAINER_IDENTITY_MISMATCH";
                else if (beforePaused.Any(id => !currentIds.Contains(id)))
                    failure = "RESUMED_CONTAINER_IDENTITY_MISMATCH";
                else
                {
                    foreach (var c in current.Containers)
                    {
                        failure = RunningReadinessFailure(c, startedAt, requireFreshStart: false);
                        if (failure is not null) break;
                    }
                }
                break;
            case "SCALE":
                if (entry.Replicas is not int target || target < 1 || target > 8 || before.Running <= 0 || before.Running == target)
                    failure = "POSTCONDITION_NOT_MET";
                else if (current.Total != target || current.Running != target || current.Paused != 0)
                    failure = "POSTCONDITION_NOT_MET";
                else if (beforeAll.Count == 0 || current.Containers.Length != target)
                    failure = "BEFORE_IDENTITY_MISSING";
                else if (target > before.Running)
                {
                    if (!beforeRunning.All(currentIds.Contains))
                        failure = "SCALE_EXISTING_CONTAINER_MISSING";
                    else
                    {
                        var newIds = currentIds.Where(id => !beforeAll.Contains(id)).ToArray();
                        if (newIds.Length != target - before.Running) failure = "SCALE_NEW_CONTAINER_IDENTITY_MISMATCH";
                        else
                        {
                            foreach (var c in current.Containers)
                            {
                                failure = RunningReadinessFailure(c, startedAt, requireFreshStart: newIds.Contains(NormalizeId(c.Id)));
                                if (failure is not null) break;
                            }
                        }
                    }
                }
                else
                {
                    var identityFailure = ValidateCurrentAgainstRawBefore(currentIds, rawBeforeAll);
                    if (identityFailure is not null) failure = identityFailure;
                    else
                    {
                        foreach (var c in current.Containers)
                        {
                            failure = RunningReadinessFailure(c, startedAt, requireFreshStart: false);
                            if (failure is not null) break;
                        }
                    }
                }
                break;
        }
        if (failure is not null) return Fail(failure, current);

        var metricsBefore = new JsonObject { ["replicas"] = before.Total, ["runningReplicas"] = before.Running };
        if (before.Paused > 0) metricsBefore["pausedReplicas"] = before.Paused;
        var metricsAfter = new JsonObject
        {
            ["replicas"] = current.Total,
            ["runningReplicas"] = current.Running,
            ["metricSource"] = "DOCKER_INSPECT_RECOVERY"
        };
        if (current.Paused > 0) metricsAfter["pausedReplicas"] = current.Paused;
        var result = new RuntimeInfrastructureActionResult(action, entry.Service, before.Running, current.Running,
            metricsBefore, metricsAfter, DateTimeOffset.UtcNow, true, "VERIFIED", []);
        return new(true, "POSTCONDITION_AND_EVIDENCE_VERIFIED", result, current);
    }

    private static string? ResolveBeforeIds(string[] rawIds, IReadOnlyDictionary<string, StudioContainerEvidence> currentById,
        HashSet<string> resolved)
    {
        foreach (var raw in rawIds)
        {
            var id = NormalizeId(raw);
            if (id.Length == 0) continue;
            if (currentById.ContainsKey(id)) { resolved.Add(id); continue; }
            var candidates = currentById.Keys
                .Where(candidate => IsHexId(id) && id.Length >= 12 && id.Length < candidate.Length &&
                                    candidate.StartsWith(id, StringComparison.Ordinal))
                .ToArray();
            if (candidates.Length == 1) { resolved.Add(candidates[0]); continue; }
            return candidates.Length > 1 ? "CONTAINER_IDENTITY_AMBIGUOUS" : "CONTAINER_IDENTITY_MISMATCH";
        }
        return null;
    }

    private static string? ValidateCurrentAgainstRawBefore(HashSet<string> currentIds, string[] rawBeforeAll)
    {
        if (rawBeforeAll.Length == 0) return "BEFORE_IDENTITY_MISSING";
        foreach (var currentId in currentIds)
        {
            var matches = rawBeforeAll.Where(beforeId => IdMatches(beforeId, currentId)).Distinct(StringComparer.Ordinal).ToArray();
            if (matches.Length == 0) return "SCALE_REMOVED_IDENTITY_MISMATCH";
            if (matches.Length > 1) return "CONTAINER_IDENTITY_AMBIGUOUS";
        }
        return null;
    }

    private static bool IdentityPreserved(StudioActionBeforeState before, HashSet<string> knownBefore, HashSet<string> currentIds)
    {
        if (knownBefore.Count == 0) return false;
        if (before.AllIds is not null) return currentIds.SetEquals(knownBefore);
        return knownBefore.All(currentIds.Contains);
    }

    private static string? RunningReadinessFailure(StudioContainerEvidence c, DateTimeOffset? startedAt, bool requireFreshStart)
    {
        if (c.OomKilled) return "CONTAINER_OOM_KILLED";
        if (c.Paused || !c.Running || !string.Equals(c.Status, "running", StringComparison.OrdinalIgnoreCase))
            return "CONTAINER_NOT_RUNNING";
        if (startedAt is null) return "CONTAINER_START_TIME_MISSING";
        if (requireFreshStart && (c.StartedAt is null || c.StartedAt.Value < startedAt.Value.AddSeconds(-2)))
            return "CONTAINER_START_PREDATES_ACTION";
        if (string.Equals(c.Health, "unhealthy", StringComparison.OrdinalIgnoreCase)) return "CONTAINER_UNHEALTHY";
        if (string.Equals(c.Health, "starting", StringComparison.OrdinalIgnoreCase)) return "CONTAINER_HEALTH_STARTING";
        if (!string.Equals(c.Health, "healthy", StringComparison.OrdinalIgnoreCase)) return "READINESS_NOT_CONFIRMED";
        if (c.ExitCode != 0) return "CONTAINER_EXIT_CODE_NONZERO";
        return null;
    }

    private static StudioActionRecoveryVerdict Fail(string reason, StudioActionBeforeState current) =>
        new(false, reason, null, current);

    private static List<ParsedInspect> ParseInspect(string output)
    {
        var containers = new List<ParsedInspect>();
        foreach (var rawLine in output.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries))
        {
            if (string.IsNullOrWhiteSpace(rawLine)) continue;
            var p = rawLine.Split('|');
            if (p.Length < 15) throw new RuntimeStageException("RECOVERY_INSPECT_INVALID");
            try
            {
                var rawStatus = p[2].Trim().ToLowerInvariant();
                var rawRunning = bool.Parse(p[3].Trim());
                var rawPaused = bool.Parse(p[4].Trim());
                // Docker inspect reports Running=true + Paused=true + Status=paused for a paused container.
                // Normalize to ReadServiceState semantics: paused is never counted as running; restarting,
                // exited, dead and other non-running states are not counted as running either.
                var paused = rawPaused || rawStatus == "paused";
                var status = paused ? "paused" : rawStatus;
                var running = rawRunning && !paused && status == "running";
                var health = p[7].Trim();
                if (health.Length == 0 || health == "<no value>" || health.Equals("none", StringComparison.OrdinalIgnoreCase)) health = null;
                containers.Add(new ParsedInspect(new StudioContainerEvidence(
                    NormalizeId(p[0]), p[1].Trim().TrimStart('/'), status, running, paused,
                    int.Parse(p[5].Trim(), CultureInfo.InvariantCulture), bool.Parse(p[6].Trim()), health,
                    ParseTimestamp(p[8]), ParseTimestamp(p[9]), int.Parse(p[10].Trim(), CultureInfo.InvariantCulture),
                    NullIfEmpty(p[11]), NullIfEmpty(p[12])), NullIfEmpty(p[13]), NullIfEmpty(p[14])));
            }
            catch (Exception ex) when (ex is FormatException or OverflowException)
            {
                throw new RuntimeStageException("RECOVERY_INSPECT_INVALID");
            }
        }
        return containers;
    }

    private static string? NullIfEmpty(string value)
    {
        var trimmed = value.Trim();
        return trimmed.Length == 0 || trimmed == "<no value>" ? null : trimmed;
    }

    private static DateTimeOffset? ParseTimestamp(string raw)
    {
        var value = raw.Trim();
        if (value.Length == 0 || value.StartsWith("0001-01-01", StringComparison.Ordinal) || value == "<no value>") return null;
        return DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var parsed)
            ? parsed : null;
    }

    public static JsonObject Evidence(StudioActionBeforeState? before, StudioActionBeforeState current, string verdict,
        string source = "docker_inspect")
    {
        var evidence = new JsonObject
        {
            ["source"] = source,
            ["verdict"] = verdict,
            ["before"] = before is null ? null : StateNode(before),
            ["observed"] = StateNode(current)
        };
        return evidence;
    }

    public static StudioActionRecoveryVerdict ReconcileInMemory(StudioActionJournalEntry entry, StudioActionBeforeState current)
        => Evaluate(entry, current);

    public static async Task<StudioActionJournalEntry> ReconcileExecutingAsync(IDockerCommands docker, string stateRoot,
        string directory, StudioActionJournalEntry entry, CancellationToken ct)
    {
        if (entry.Phase != StudioActionJournal.Executing) return entry;
        try
        {
            var observed = await InspectAsync(docker, directory, entry.ResourceProject, entry.Service, ct);
            var verdict = Evaluate(entry, observed);
            var evidence = Evidence(entry.Before, observed, verdict.Proven ? "POSTCONDITION_VERIFIED_EVIDENCE" : verdict.Reason);
            if (verdict.Proven && verdict.Result is not null)
                return StudioActionJournal.MarkReconstructed(stateRoot, entry.SessionId, entry.ResourceProject, entry.ActionId,
                    verdict.Result, evidence);
            return StudioActionJournal.MarkRecoveryRequired(stateRoot, entry.SessionId, entry.ResourceProject, entry.ActionId,
                verdict.Reason, evidence);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex) when (ex is RuntimeStageException or IOException or UnauthorizedAccessException or InvalidOperationException or InvalidDataException)
        {
            var reason = ex is RuntimeStageException stage ? stage.Code : "RECOVERY_INSPECT_FAILED";
            var evidence = new JsonObject { ["source"] = "docker_inspect", ["error"] = reason };
            return StudioActionJournal.MarkRecoveryRequired(stateRoot, entry.SessionId, entry.ResourceProject, entry.ActionId,
                reason, evidence);
        }
    }

    public static async Task<int> ReconcileProjectAsync(IDockerCommands docker, string stateRoot, string project,
        CancellationToken ct, string? sessionId = null)
    {
        var directory = Path.Combine(Path.GetFullPath(stateRoot), project);
        var attempted = 0;
        foreach (var entry in StudioActionJournal.List(stateRoot, project, sessionId))
        {
            if (entry.Phase != StudioActionJournal.Executing) continue;
            attempted++;
            if (!Directory.Exists(directory))
            {
                var evidence = new JsonObject { ["source"] = "state_root", ["error"] = "SESSION_DIRECTORY_MISSING" };
                StudioActionJournal.MarkRecoveryRequired(stateRoot, entry.SessionId, entry.ResourceProject, entry.ActionId,
                    "STATE_UNAVAILABLE", evidence);
                continue;
            }
            await ReconcileExecutingAsync(docker, stateRoot, directory, entry, ct);
        }
        return attempted;
    }

    /// <summary>Replays only the stored ACK payloads for ACK_PENDING entries; immutable results are never rewritten.</summary>
    public static async Task<int> DeliverPendingAcknowledgementsAsync(JavaRuntimeClient? java, string stateRoot, string project,
        CancellationToken ct)
    {
        if (java is null) return 0;
        var delivered = 0;
        foreach (var entry in StudioActionJournal.List(stateRoot, project).Where(e => e.Phase == StudioActionJournal.AckPending))
        {
            ct.ThrowIfCancellationRequested();
            var status = entry.Status ?? (entry.Result?.Confirmed == true ? "CONFIRMED" : "FAILED");
            try
            {
                var ack = await java.TryAcknowledgeStudioActionAsync(entry.SessionId, entry.ResourceProject, entry.ActionId,
                    status, entry.Result, entry.ErrorCode, entry.ErrorMessage, ct);
                if (ack.Delivered)
                {
                    StudioActionJournal.MarkAcked(stateRoot, entry.SessionId, entry.ResourceProject, entry.ActionId);
                    delivered++;
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception) { /* retain ACK_PENDING journal for the next maintenance/operator cycle */ }
        }
        return delivered;
    }

    public static bool IsJournalActive(StudioActionJournalEntry entry, DateTimeOffset now)
    {
        DateTimeOffset? latest = null;
        foreach (var candidate in new[]
                 {
                     entry.LastHeartbeatAt, entry.CompletedAt, entry.StartedAt, entry.DispatchedAt,
                     entry.RequestedAt, entry.AckActivityAt
                 })
        {
            if (candidate is not { } timestamp || timestamp <= DateTimeOffset.UnixEpoch || timestamp.Year >= 9999) continue;
            if (latest is null || timestamp > latest.Value) latest = timestamp;
        }
        return latest is { } activity && now - activity < ActiveJournalWindow;
    }

    /// <summary>
    /// Must run before orphan teardown (including label fallback). Hot journals mean a Runner may still own the
    /// project: skip cleanup. Old EXECUTING entries are inspected/reconciled, old ACK_PENDING entries are replayed
    /// from stored outcomes, and RECOVERY_REQUIRED evidence is retained. Docker teardown is allowed afterwards,
    /// so an orphan cannot survive indefinitely once no live lease/journal activity remains.
    /// </summary>
    public static async Task<StudioActionReconciliationReport> PrepareOrphanTeardownAsync(JavaRuntimeClient java,
        IDockerCommands docker, string stateRoot, string project, DateTimeOffset now, CancellationToken ct)
    {
        var entries = StudioActionJournal.List(stateRoot, project);
        var hasMarker = StudioActionJournal.HasCleanupDeferred(stateRoot, project);
        var marker = hasMarker ? StudioActionJournal.TryReadCleanupDeferred(stateRoot, project) : null;
        var scope = ResolveRecoveryScope(stateRoot, project, entries, marker, hasMarker);
        if (scope.Error != null) return Blocked(entries, hasMarker, scope.Error);
        if (entries.Any(e => IsJournalActive(e, now)))
            return new StudioActionReconciliationReport(false, true, 0, 0, entries.Count(e => e.Phase == StudioActionJournal.AckPending),
                entries.Count(e => e.Phase is StudioActionJournal.Executing or StudioActionJournal.RecoveryRequired), "JOURNAL_ACTIVE");

        // Hot journal activity is only a conservative block. Any allocation manifest, journal, or deferred marker
        // makes this a managed project: only the backend can prove that no current/other owner remains.
        if (!scope.Legacy)
        {
            var authorization = await AuthorizeRecoveryScopeAsync(java, scope, project, ct);
            if (!authorization.Known || !authorization.Authorized)
                return Blocked(entries, hasMarker,
                    (authorization.Known ? "BACKEND_DENIED_" : "BACKEND_UNAVAILABLE_") + authorization.Reason);
        }

        var attempted = 0;
        foreach (var entry in entries.Where(e => e.Phase == StudioActionJournal.Executing))
        {
            attempted++;
            var directory = Path.Combine(Path.GetFullPath(stateRoot), project);
            if (!Directory.Exists(directory))
            {
                var missing = new JsonObject { ["source"] = "state_root", ["error"] = "SESSION_DIRECTORY_MISSING" };
                StudioActionJournal.MarkRecoveryRequired(stateRoot, entry.SessionId, entry.ResourceProject, entry.ActionId,
                    "STATE_UNAVAILABLE", missing);
                continue;
            }
            await ReconcileExecutingAsync(docker, stateRoot, directory, entry, ct);
        }
        var acknowledged = await DeliverPendingAcknowledgementsAsync(java, stateRoot, project, ct);
        var after = StudioActionJournal.List(stateRoot, project);
        if (!scope.Legacy)
        {
            // D04: reconcile/inspect/ACK delivery can take time. Revalidate ownership immediately before any
            // destructive teardown; a new/other lease or lost backend authority defers cleanup and retains state.
            var currentScope = ResolveRecoveryScope(stateRoot, project);
            if (currentScope.Error != null || currentScope.Legacy)
                return Blocked(after, hasMarker, currentScope.Error ?? "RECONCILIATION_SCOPE_LOST");
            var recheck = await AuthorizeRecoveryScopeAsync(java, currentScope, project, ct);
            if (!recheck.Known || !recheck.Authorized)
                return Blocked(after, hasMarker,
                    (recheck.Known ? "BACKEND_DENIED_" : "BACKEND_UNAVAILABLE_") + recheck.Reason);
        }
        return new StudioActionReconciliationReport(true, false, attempted, acknowledged,
            after.Count(e => e.Phase == StudioActionJournal.AckPending),
            after.Count(e => e.Phase is StudioActionJournal.Executing or StudioActionJournal.RecoveryRequired));
    }

    /// <summary>Reads manifest + journal + marker once and proves a single session scope. With no managed metadata
    /// at all, Legacy=true keeps the pre-existing plain-orphan local policy (callers must not claim a backend proof).</summary>
    public static StudioRecoveryScope ResolveRecoveryScope(string stateRoot, string project)
    {
        var entries = StudioActionJournal.List(stateRoot, project);
        var hasMarker = StudioActionJournal.HasCleanupDeferred(stateRoot, project);
        var marker = hasMarker ? StudioActionJournal.TryReadCleanupDeferred(stateRoot, project) : null;
        return ResolveRecoveryScope(stateRoot, project, entries, marker, hasMarker);
    }

    private static StudioRecoveryScope ResolveRecoveryScope(string stateRoot, string project,
        IReadOnlyList<StudioActionJournalEntry> entries, StudioCleanupDeferredMarker? marker, bool hasMarker)
    {
        if (hasMarker && marker is null) return new(false, null, null, null, null, "DEFERRED_MARKER_UNREADABLE");
        var manifest = RuntimeAllocation.ReadAllocationManifest(stateRoot, project);
        if (manifest.Error != null) return new(false, null, null, null, null, manifest.Error);
        var sessionIds = entries.Select(e => e.SessionId).Where(id => !string.IsNullOrWhiteSpace(id))
            .Concat(marker is null ? [] : [marker.SessionId])
            .Concat(manifest.Exists && manifest.SessionId is not null ? [manifest.SessionId] : [])
            .Distinct(StringComparer.Ordinal).ToArray();
        if (sessionIds.Length > 1) return new(false, null, null, null, null, "RECONCILIATION_SCOPE_AMBIGUOUS");
        if (sessionIds.Length == 0) return new(true, null, null, null, null, null);
        var generationEntry = entries
            .Where(e => !string.IsNullOrWhiteSpace(e.OwnerId) || e.FenceToken is not null || !string.IsNullOrWhiteSpace(e.LeaseTokenHash))
            .OrderByDescending(LatestActivity)
            .FirstOrDefault();
        return new(false, sessionIds[0], marker?.OwnerId ?? generationEntry?.OwnerId,
            marker?.FenceToken ?? generationEntry?.FenceToken, marker?.LeaseTokenHash ?? generationEntry?.LeaseTokenHash, null);
    }

    public static async Task<JavaRuntimeClient.OrphanCleanupAuthorization> AuthorizeRecoveryScopeAsync(
        JavaRuntimeClient java, StudioRecoveryScope scope, string project, CancellationToken ct)
    {
        if (scope.Legacy || string.IsNullOrWhiteSpace(scope.SessionId))
            return new JavaRuntimeClient.OrphanCleanupAuthorization(false, false, "NO_MANAGED_SCOPE");
        try
        {
            return await java.TryAuthorizeOrphanCleanupAsync(scope.SessionId, project, scope.OwnerId, scope.FenceToken,
                scope.LeaseTokenHash, ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception) { return new JavaRuntimeClient.OrphanCleanupAuthorization(false, false, "AUTHORIZATION_ERROR"); }
    }

    /// <summary>Revalidates immediately before compose down and again before fallback label cleanup.</summary>
    public static async Task<bool> RevalidateOrphanCleanupAsync(JavaRuntimeClient java, string stateRoot,
        string project, CancellationToken ct)
    {
        var scope = ResolveRecoveryScope(stateRoot, project);
        if (scope.Error != null) return false;
        if (scope.Legacy) return true; // plain legacy orphan policy: no managed metadata exists
        var authorization = await AuthorizeRecoveryScopeAsync(java, scope, project, ct);
        return authorization.Known && authorization.Authorized;
    }

    private static StudioActionReconciliationReport Blocked(IReadOnlyList<StudioActionJournalEntry> entries, bool marker, string reason) =>
        new(false, false, 0, 0, entries.Count(e => e.Phase == StudioActionJournal.AckPending),
            entries.Count(e => e.Phase is StudioActionJournal.Executing or StudioActionJournal.RecoveryRequired), reason);

    private static DateTimeOffset LatestActivity(StudioActionJournalEntry entry)
    {
        DateTimeOffset latest = DateTimeOffset.MinValue;
        foreach (var candidate in new[]
                 {
                     entry.LastHeartbeatAt, entry.CompletedAt, entry.StartedAt, entry.DispatchedAt,
                     entry.RequestedAt, entry.AckActivityAt
                 })
            if (candidate is { } value && value > latest) latest = value;
        return latest;
    }

    /// <summary>Clears a deferred-cleanup marker and finalizes ACKED journals; unresolved recovery evidence remains.</summary>
    public static void CompleteOrphanCleanup(string stateRoot, string project)
    {
        try { StudioActionJournal.ClearCleanupDeferred(stateRoot, project); }
        catch (Exception) { /* marker cleanup is retried next maintenance cycle */ }
        try { StudioActionJournal.FinalizeSession(stateRoot, project); }
        catch (Exception) { /* retain journal on failure */ }
    }

    private static JsonNode StateNode(StudioActionBeforeState state)
    {
        var node = new JsonObject
        {
            ["total"] = state.Total,
            ["running"] = state.Running,
            ["paused"] = state.Paused,
            ["runningIds"] = StringArray(state.RunningIds),
            ["pausedIds"] = state.PausedIds is null ? null : StringArray(state.PausedIds),
            ["allIds"] = state.AllIds is null ? null : StringArray(state.AllIds),
            ["evidenceComplete"] = state.EvidenceComplete
        };
        if (state.Containers is not null)
        {
            var array = new JsonArray();
            foreach (var c in state.Containers)
            {
                array.Add(new JsonObject
                {
                    ["id"] = c.Id,
                    ["name"] = c.Name,
                    ["status"] = c.Status,
                    ["running"] = c.Running,
                    ["paused"] = c.Paused,
                    ["exitCode"] = c.ExitCode,
                    ["oomKilled"] = c.OomKilled,
                    ["health"] = c.Health,
                    ["startedAt"] = c.StartedAt?.ToString("O", CultureInfo.InvariantCulture),
                    ["finishedAt"] = c.FinishedAt?.ToString("O", CultureInfo.InvariantCulture),
                    ["restartCount"] = c.RestartCount,
                    ["imageId"] = c.ImageId
                });
            }
            node["containers"] = array;
        }
        return node;
    }

    private static JsonArray StringArray(IEnumerable<string> values) =>
        new(values.Select(v => (JsonNode?)JsonValue.Create(v)).ToArray());
}
