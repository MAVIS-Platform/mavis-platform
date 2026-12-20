using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace MAVIS.Runner;

/// <summary>Explicit, server-declared ownership loss (stable code RUNNER_OWNERSHIP_LOST), never inferred from network errors.</summary>
public sealed class RunnerOwnershipLostException : Exception
{
    public int? HttpStatus { get; }
    public RunnerOwnershipLostException(string message, int? httpStatus = null) : base(message) { HttpStatus = httpStatus; }
}

/// <summary>Proposed round-2 Java callback transport. No credentials or response bodies in errors.</summary>
public sealed class JavaRuntimeClient : IRuntimeLifecycleObserver, IDisposable
{
    public sealed record StudioCommand(string ActionId, string Action, string Service, int? Replicas, int? CpuPercent = null, int? TargetRps = null, string? EnvKey = null, string? EnvValue = null, string? TargetImage = null, DateTimeOffset? RequestedAt = null);
    public sealed record StudioPoll(bool FinishRequested, StudioCommand? Command, bool CancelRequested = false);
    public sealed record StudioAckResult(bool Delivered, bool Retryable, int? HttpStatus, string? Failure, TimeSpan? RetryAfter = null);
    public sealed record StudioCancelStatus(bool CancelRequested, string? ExecutionStatus);
    public sealed record StudioActionHeartbeatResult(bool Accepted, bool OwnershipLost, bool CancelRequested, string? ActionStatus, string? Failure = null);
    public sealed record WorkerClaim(bool Claimed, string? SessionId, string? ResourceProject, string? OwnerId = null,
        string? LeaseToken = null, long? FenceToken = null, DateTimeOffset? LeaseExpiresAt = null);
    public sealed record RunnerLeaseRenewalResult(bool Renewed, bool Unsupported, DateTimeOffset? LeaseExpiresAt, string? Failure = null);
    public sealed record OrphanCleanupAuthorization(bool Known, bool Authorized, string Reason);

    public async Task<WorkerClaim?> ClaimWorkerJobAsync(
        string workerId,
        string isolationRuntime,
        CancellationToken ct,
        HostHardwareSnapshot? host = null,
        int activeSessionsOnWorker = 0,
        int workerConcurrency = 0)
    {
        if (string.IsNullOrWhiteSpace(workerId) || workerId.Length > 128)
            throw new ArgumentException("Invalid worker identifier.");
        var payload = new
        {
            workerId,
            isolationRuntime,
            hostCpuCores = host?.CpuCores,
            hostRamTotalMiB = host?.RamTotalMiB,
            hostRamAvailableMiB = host?.RamAvailableMiB,
            hostDiskTotalMiB = host?.DiskTotalMiB,
            hostDiskFreeMiB = host?.DiskFreeMiB,
            activeSessionsOnWorker,
            workerConcurrency,
            supportsRunnerLease = true
        };
        var json = await SendAsync(HttpMethod.Post, "api/v1/analyzer/runtime/workers/claim",
            JsonSerializer.Serialize(payload, RuntimeLifecycleJournal.Json), ct);
        using var doc = JsonDocument.Parse(json);
        var data = Data(doc.RootElement);
        var claim = data.Deserialize<WorkerClaim>(RuntimeLifecycleJournal.Json);
        return claim is { Claimed: true, SessionId.Length: > 0 } ? claim : null;
    }
    public async Task PublishStudioTelemetryAsync(string sessionId, string project, object telemetry, CancellationToken ct)
    {
        var json = await SendAsync(HttpMethod.Post, Route(sessionId, "studio/telemetry"),
            JsonSerializer.Serialize(new {sessionId,resourceProject=project,telemetry},RuntimeLifecycleJournal.Json),ct);
        using var doc=JsonDocument.Parse(json);
        RequireIdentity(Data(doc.RootElement),sessionId,project);
    }
    public async Task<StudioPoll> NextStudioCommandAsync(string sessionId, string project, CancellationToken ct)
    {
        var json = await SendAsync(HttpMethod.Get, Route(sessionId, "studio/commands") + "?resourceProject=" + Uri.EscapeDataString(project), null, ct);
        using var doc = JsonDocument.Parse(json);
        var data = Data(doc.RootElement);
        RequireIdentity(data, sessionId, project);
        return data.Deserialize<StudioPoll>(RuntimeLifecycleJournal.Json) ?? throw new InvalidOperationException("Invalid Studio command.");
    }
    public Task AcknowledgeStudioActionAsync(string sessionId, string project, string actionId, string status,
        RuntimeInfrastructureActionResult? result, CancellationToken ct) =>
        AcknowledgeStudioActionAsync(sessionId, project, actionId, status, result, null, null, ct);

    public async Task AcknowledgeStudioActionAsync(string sessionId, string project, string actionId, string status,
        RuntimeInfrastructureActionResult? result, string? errorCode, string? errorMessage, CancellationToken ct)
    {
        var delivery = await TryAcknowledgeStudioActionAsync(sessionId, project, actionId, status, result, errorCode, errorMessage, ct);
        if (!delivery.Delivered)
            throw new InvalidOperationException(delivery.HttpStatus is int code
                ? "Java runtime request rejected (HTTP " + code + ")."
                : "Studio acknowledgement delivery unavailable.");
    }

    /// <summary>One bounded HTTP attempt for a Studio ACK; the Studio loop owns retry/backoff so attempts do not multiply.</summary>
    public async Task<StudioAckResult> TryAcknowledgeStudioActionAsync(string sessionId, string project, string actionId, string status,
        RuntimeInfrastructureActionResult? result, string? errorCode, string? errorMessage, CancellationToken ct)
    {
        var body = JsonSerializer.Serialize(new { sessionId, resourceProject = project, actionId, status, result, errorCode, errorMessage }, RuntimeLifecycleJournal.Json);
        return await SendStudioAckOnceAsync(Route(sessionId, "studio/ack"), body, actionId, status, ct);
    }

    /// <summary>Read-only Runner-key check used while an ACK is pending; never dispatches actions or mutates Studio state.</summary>
    public async Task<StudioCancelStatus?> TryGetStudioCancelStatusAsync(string sessionId, string project, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(10));
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get,
                new Uri(baseUri, Route(sessionId, "studio/cancel-status") + "?resourceProject=" + Uri.EscapeDataString(project)));
            AddCommonHeaders(request);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
            if (!response.IsSuccessStatusCode)
            {
                if (response.StatusCode == HttpStatusCode.Conflict &&
                    await TryReadOwnershipLostAsync(response, deadline.Token))
                    throw new RunnerOwnershipLostException("Runner lease no longer owns this runtime session.", 409);
                return null;
            }
            using var input = await response.Content.ReadAsStreamAsync(deadline.Token);
            using var output = new MemoryStream();
            var buffer = new byte[8192];
            int count;
            while ((count = await input.ReadAsync(buffer, deadline.Token)) != 0)
            {
                if (output.Length + count > 1_048_576) return null;
                output.Write(buffer, 0, count);
            }
            using var doc = JsonDocument.Parse(output.ToArray());
            JsonElement data;
            try { data = Data(doc.RootElement); }
            catch (InvalidOperationException) { return null; }
            if (data.ValueKind != JsonValueKind.Object ||
                !data.TryGetProperty("sessionId", out var returnedSession) || returnedSession.GetString() != sessionId ||
                !data.TryGetProperty("resourceProject", out var returnedProject) || returnedProject.GetString() != project ||
                !data.TryGetProperty("cancelRequested", out var cancel) ||
                cancel.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                return null;
            var executionStatus = data.TryGetProperty("executionStatus", out var status) && status.ValueKind == JsonValueKind.String
                ? status.GetString()
                : null;
            return new StudioCancelStatus(cancel.GetBoolean(), executionStatus);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (OperationCanceledException) { return null; }
        catch (HttpRequestException) { return null; }
        catch (IOException) { return null; }
        catch (JsonException) { return null; }
        catch (InvalidOperationException) { return null; }
    }
    /// <summary>
    /// Read-only ownership probe used before destructive cleanup. Works for interactive and non-interactive owned
    /// sessions. Returns true only for an explicit owned response; explicit ownership conflict throws; network/5xx
    /// or an unknown response returns null (caller must defer teardown rather than guess).
    /// </summary>
    public async Task<bool?> TryVerifyRunnerOwnershipAsync(string sessionId, string project, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get,
                new Uri(baseUri, Route(sessionId, "studio/runner-ownership") + "?resourceProject=" + Uri.EscapeDataString(project)));
            AddCommonHeaders(request);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
            if (!response.IsSuccessStatusCode)
            {
                if (response.StatusCode == HttpStatusCode.Conflict && await TryReadOwnershipLostAsync(response, deadline.Token))
                    throw new RunnerOwnershipLostException("Runner lease no longer owns this runtime session.", 409);
                if (response.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.MethodNotAllowed
                    or HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                {
                    // Rolling upgrade: the previous backend has no ownership-probe route (possibly rejected by
                    // its security layer with 401/403). Its lease-guarded run-definition endpoint is a valid
                    // read-only ownership check; a stale/mismatched token there still yields explicit loss.
                    return await TryLegacyOwnershipProbeAsync(sessionId, ct);
                }
                return null;
            }
            using var input = await response.Content.ReadAsStreamAsync(deadline.Token);
            using var output = new MemoryStream();
            var buffer = new byte[8192];
            int count;
            while ((count = await input.ReadAsync(buffer, deadline.Token)) != 0)
            {
                if (output.Length + count > 65_536) return null;
                output.Write(buffer, 0, count);
            }
            using var document = JsonDocument.Parse(output.ToArray());
            var data = Data(document.RootElement);
            RequireIdentity(data, sessionId, project);
            return data.TryGetProperty("owned", out var owned) && owned.ValueKind == JsonValueKind.True ? true : null;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (RunnerOwnershipLostException) { throw; }
        catch (OperationCanceledException) { return null; }
        catch (HttpRequestException) { return null; }
        catch (IOException) { return null; }
        catch (JsonException) { return null; }
        catch (InvalidOperationException) { return null; }
    }

    /// <summary>
    /// Asks the backend whether deferred cleanup of an orphan project is authorized. A refusal or an unavailable/
    /// unparseable response is never treated as permission; the caller must keep the deferred marker and retry.
    /// </summary>
    public async Task<OrphanCleanupAuthorization> TryAuthorizeOrphanCleanupAsync(string sessionId, string project,
        string? ownerId, long? fenceToken, string? leaseTokenHash, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(baseUri, Route(sessionId, "studio/cleanup-authorization")));
            AddCommonHeaders(request);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            request.Content = new StringContent(JsonSerializer.Serialize(new
            {
                sessionId,
                resourceProject = project,
                ownerId,
                fenceToken,
                leaseTokenHash
            }, RuntimeLifecycleJournal.Json), Encoding.UTF8, "application/json");
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
            if (!response.IsSuccessStatusCode)
                return new OrphanCleanupAuthorization(false, false, "HTTP_" + (int)response.StatusCode);
            using var input = await response.Content.ReadAsStreamAsync(deadline.Token);
            using var output = new MemoryStream();
            var buffer = new byte[8192];
            int count;
            while ((count = await input.ReadAsync(buffer, deadline.Token)) != 0)
            {
                if (output.Length + count > 65_536) return new OrphanCleanupAuthorization(false, false, "RESPONSE_BUDGET");
                output.Write(buffer, 0, count);
            }
            using var document = JsonDocument.Parse(output.ToArray());
            var data = Data(document.RootElement);
            RequireIdentity(data, sessionId, project);
            if (!data.TryGetProperty("authorized", out var authorized) ||
                authorized.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                return new OrphanCleanupAuthorization(false, false, "INVALID_AUTHORIZATION_RESPONSE");
            var reason = data.TryGetProperty("reason", out var reasonNode) && reasonNode.ValueKind == JsonValueKind.String
                ? reasonNode.GetString() ?? "UNSPECIFIED" : "UNSPECIFIED";
            return new OrphanCleanupAuthorization(true, authorized.GetBoolean(), reason);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (OperationCanceledException) { return new OrphanCleanupAuthorization(false, false, "TIMEOUT"); }
        catch (HttpRequestException) { return new OrphanCleanupAuthorization(false, false, "BACKEND_UNAVAILABLE"); }
        catch (IOException) { return new OrphanCleanupAuthorization(false, false, "BACKEND_IO"); }
        catch (JsonException) { return new OrphanCleanupAuthorization(false, false, "INVALID_JSON"); }
        catch (InvalidOperationException) { return new OrphanCleanupAuthorization(false, false, "INVALID_RESPONSE"); }
    }

    private async Task<bool?> TryLegacyOwnershipProbeAsync(string sessionId, CancellationToken ct)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(baseUri, Route(sessionId, "run-definition")));
            AddCommonHeaders(request);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
            if (response.IsSuccessStatusCode) return true;
            if (response.StatusCode == HttpStatusCode.Conflict && await TryReadOwnershipLostAsync(response, deadline.Token))
                throw new RunnerOwnershipLostException("Runner lease no longer owns this runtime session.", 409);
            return null;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (RunnerOwnershipLostException) { throw; }
        catch (OperationCanceledException) { return null; }
        catch (HttpRequestException) { return null; }
        catch (IOException) { return null; }
        catch (InvalidOperationException) { return null; }
    }

    private readonly HttpClient client;
    private readonly Uri baseUri;
    private readonly string serviceKey;
    private readonly Func<TimeSpan, CancellationToken, Task> delay;
    private readonly string? ownerId;
    private readonly string? leaseToken;
    private readonly string? fenceToken;
    private readonly bool ownsClient;

    public bool HasOwnership => !string.IsNullOrWhiteSpace(leaseToken);
    public string? OwnerId => ownerId;
    public string? LeaseToken => leaseToken;
    public string? FenceToken => fenceToken;

    private JavaRuntimeClient(HttpClient client, Uri baseUri, string serviceKey, Func<TimeSpan, CancellationToken, Task> delay,
        string? ownerId, string? leaseToken, string? fenceToken, bool ownsClient)
    {
        this.client = client;
        this.baseUri = baseUri;
        this.serviceKey = serviceKey;
        this.delay = delay;
        this.ownerId = ownerId;
        this.leaseToken = leaseToken;
        this.fenceToken = fenceToken;
        this.ownsClient = ownsClient;
    }

    public JavaRuntimeClient(Uri baseUri, string serviceKey, HttpMessageHandler? handler = null,
        Func<TimeSpan, CancellationToken, Task>? delay = null, string? ownerId = null, string? leaseToken = null,
        string? fenceToken = null)
    {
        if (!baseUri.IsAbsoluteUri || (baseUri.Scheme != "https" && !(baseUri.Scheme == "http" && baseUri.IsLoopback)) ||
            baseUri.UserInfo.Length != 0 || baseUri.Query.Length != 0 || baseUri.Fragment.Length != 0 ||
            string.IsNullOrWhiteSpace(serviceKey) || serviceKey.Length > 512 || serviceKey.Any(char.IsControl))
            throw new ArgumentException("Invalid Java runtime transport configuration.");
        client = new HttpClient(handler ?? new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = Timeout.InfiniteTimeSpan };
        this.baseUri = new Uri(baseUri.AbsoluteUri.TrimEnd('/') + "/");
        this.serviceKey = serviceKey;
        this.delay = delay ?? ((duration, ct) => Task.Delay(duration, ct));
        this.ownerId = ownerId;
        this.leaseToken = leaseToken;
        this.fenceToken = fenceToken;
        ownsClient = true;
    }

    /// <summary>Per-session scoped transport sharing the underlying HTTP client but carrying this session's lease token.</summary>
    public JavaRuntimeClient WithOwnership(string workerId, string leaseToken, long? fenceToken = null) =>
        new(client, baseUri, serviceKey, delay, workerId, leaseToken,
            fenceToken is null ? this.fenceToken : fenceToken.Value.ToString(System.Globalization.CultureInfo.InvariantCulture), ownsClient: false);

    private void AddCommonHeaders(HttpRequestMessage request)
    {
        request.Headers.Add("X-Mavis-Runner-Key", serviceKey);
        if (!string.IsNullOrWhiteSpace(leaseToken))
        {
            if (!string.IsNullOrWhiteSpace(ownerId)) request.Headers.Add("X-Mavis-Runner-Owner", ownerId);
            request.Headers.Add("X-Mavis-Runner-Lease", leaseToken);
            if (!string.IsNullOrWhiteSpace(fenceToken)) request.Headers.Add("X-Mavis-Runner-Fence", fenceToken);
        }
    }

    /// <summary>Action-level heartbeat/fence check sent independently of Docker CLI waits and ACK retries.</summary>
    public async Task<StudioActionHeartbeatResult?> TrySendActionHeartbeatAsync(string sessionId, string project, string actionId,
        string phase, CancellationToken ct)
    {
        if (!HasOwnership) return new StudioActionHeartbeatResult(true, false, false, "EXECUTING");
        ct.ThrowIfCancellationRequested();
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(baseUri, Route(sessionId, "studio/action-heartbeat")));
            AddCommonHeaders(request);
            request.Content = new StringContent(JsonSerializer.Serialize(new { sessionId, resourceProject = project, actionId, phase },
                RuntimeLifecycleJournal.Json), Encoding.UTF8, "application/json");
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
            if (response.StatusCode == HttpStatusCode.Conflict)
            {
                if (await TryReadOwnershipLostAsync(response, deadline.Token))
                    return new StudioActionHeartbeatResult(false, true, false, null, "ownership-lost");
                return new StudioActionHeartbeatResult(false, false, false, null, "http-409");
            }
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                return new StudioActionHeartbeatResult(false, false, false, null, "http-" + (int)response.StatusCode);
            if (response.StatusCode == HttpStatusCode.NotFound)
                return new StudioActionHeartbeatResult(false, false, true, null, "action-not-found");
            if (!response.IsSuccessStatusCode)
                return new StudioActionHeartbeatResult(false, false, false, null, "http-" + (int)response.StatusCode);
            using var input = await response.Content.ReadAsStreamAsync(deadline.Token);
            using var output = new MemoryStream();
            var buffer = new byte[8192];
            int count;
            while ((count = await input.ReadAsync(buffer, deadline.Token)) != 0)
            {
                if (output.Length + count > 262_144) return new StudioActionHeartbeatResult(false, false, false, null, "response-budget");
                output.Write(buffer, 0, count);
            }
            using var document = JsonDocument.Parse(output.ToArray());
            var data = Data(document.RootElement);
            RequireIdentity(data, sessionId, project);
            if (!data.TryGetProperty("actionId", out var returnedAction) || returnedAction.GetString() != actionId)
                return new StudioActionHeartbeatResult(false, false, true, null, "action-mismatch");
            var actionStatus = data.TryGetProperty("actionStatus", out var statusNode) && statusNode.ValueKind == JsonValueKind.String
                ? statusNode.GetString() : null;
            var cancelRequested = data.TryGetProperty("cancelRequested", out var cancelNode) && cancelNode.ValueKind == JsonValueKind.True;
            var accepted = !data.TryGetProperty("accepted", out var acceptedNode) || acceptedNode.ValueKind != JsonValueKind.False;
            return new StudioActionHeartbeatResult(accepted, false, cancelRequested, actionStatus);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (OperationCanceledException) { return new StudioActionHeartbeatResult(false, false, false, null, "timeout"); }
        catch (HttpRequestException) { return new StudioActionHeartbeatResult(false, false, false, null, "network"); }
        catch (IOException) { return new StudioActionHeartbeatResult(false, false, false, null, "io"); }
        catch (JsonException) { return new StudioActionHeartbeatResult(false, false, false, null, "invalid-json"); }
        catch (InvalidOperationException) { return new StudioActionHeartbeatResult(false, false, true, null, "contract"); }
    }

    public async Task<RuntimeRunDefinition> GetDefinitionAsync(string sessionId, CancellationToken ct)
    {
        var json = await SendAsync(HttpMethod.Get, Route(sessionId, "run-definition"), null, ct);
        return RuntimeDefinitionReader.Read(json, sessionId);
    }

    public async Task<IReadOnlyDictionary<string,string>> GetEnvironmentAsync(RuntimeRunDefinition definition, CancellationToken ct)
    {
        var response = await SendAsync(HttpMethod.Get, Route(definition.SessionId, "protected-environment"), null, ct);
        using var document = JsonDocument.Parse(response);
        var data = Data(document.RootElement);
        RequireIdentity(data, definition.SessionId, definition.ResourceProject!);
        var values = data.GetProperty("values").Deserialize<Dictionary<string,string>>() ?? throw new InvalidOperationException("Missing protected environment.");
        if (values.Count > 64 || values.Any(pair => pair.Key.Length is < 1 or > 64 || pair.Value.Length > 16000 || pair.Key.Any(c => !char.IsAsciiLetterOrDigit(c) && c != '_')))
            throw new InvalidOperationException("Invalid protected environment.");
        return values;
    }

    public async Task AcknowledgeAsync(RuntimeLifecycleEvent notification, CancellationToken ct)
    {
        _ = RuntimeAllocation.ProjectName(notification.ResourceProject);
        if ((notification.Stage == "ALLOCATED" ? notification.Sequence != 1 : notification.Stage != "RUNNING" || notification.Sequence != 2) ||
            new[] { notification.ModelVersionId, notification.SourceSnapshotId, notification.ProfileVersionId,
                notification.RunConfigurationVersionId, notification.ScenarioVersionId }.Any(string.IsNullOrWhiteSpace))
            throw new ArgumentException("Invalid lifecycle event scope/stage.");
        var json = await SendAsync(HttpMethod.Post, Route(notification.SessionId, "lifecycle-ack"),
            JsonSerializer.Serialize(new { notification.SessionId, notification.ResourceProject, notification.Stage, observedAt = notification.OccurredAt }, RuntimeLifecycleJournal.Json), ct);
        using var document = JsonDocument.Parse(json);
        var data = Data(document.RootElement);
        RequireIdentity(data, notification.SessionId, notification.ResourceProject);
        if (!data.TryGetProperty("stage", out var stage) || stage.GetString() != notification.Stage)
            throw new InvalidOperationException("Lifecycle acknowledgement stage mismatch.");
    }

    public async Task<string> PostReceiptAsync(string sessionId, string receipt, CancellationToken ct) =>
        await SendAsync(HttpMethod.Post, Route(sessionId, "ingest-receipt-ack"), receipt, ct);

    public async Task<string> PostRecoveryAsync(string sessionId, string result, CancellationToken ct) =>
        await SendAsync(HttpMethod.Post, Route(sessionId, "recovery-result"), result, ct);

    public static JsonElement Data(JsonElement root)
    {
        if (!root.TryGetProperty("data", out var data)) return root;
        if (root.TryGetProperty("code", out var apiCode) && (!apiCode.TryGetInt32(out var codeNum) || codeNum != 200))
            throw new InvalidOperationException("Java runtime envelope indicates failure.");
        if (root.TryGetProperty("status", out var status) && (!status.TryGetInt32(out var code) || code != 200))
            throw new InvalidOperationException("Java runtime envelope indicates failure.");
        return data;
    }

    public static void RequireIdentity(JsonElement data, string sessionId, string project)
    {
        if (data.GetProperty("sessionId").GetString() != sessionId || data.GetProperty("resourceProject").GetString() != project)
            throw new InvalidOperationException("Runtime acknowledgement scope mismatch.");
    }

    private static string Route(string sessionId, string action)
    {
        if (sessionId.Length is < 1 or > 128 || sessionId.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_')))
            throw new ArgumentException("Invalid runtime session ID.");
        return "api/v1/analyzer/runtime/sessions/" + sessionId + "/" + action;
    }

    private static int? EnvelopeCode(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object) return null;
        if (root.TryGetProperty("code", out var code) && code.TryGetInt32(out var codeValue)) return codeValue;
        if (root.TryGetProperty("status", out var status) && status.TryGetInt32(out var statusValue)) return statusValue;
        return null;
    }

    private async Task<StudioAckResult> SendStudioAckOnceAsync(string route, string body, string actionId, string status, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(10));
        int? httpStatus = null;
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(baseUri, route));
            AddCommonHeaders(request);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            request.Content = new StringContent(body, Encoding.UTF8, "application/json");
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
            httpStatus = (int)response.StatusCode;
            if (!response.IsSuccessStatusCode)
            {
                if (response.StatusCode == HttpStatusCode.Conflict &&
                    await TryReadOwnershipLostAsync(response, deadline.Token))
                    throw new RunnerOwnershipLostException("Runner lease no longer owns this runtime session.", 409);
                var retryable = response.StatusCode is HttpStatusCode.RequestTimeout or HttpStatusCode.TooManyRequests || httpStatus >= 500;
                var retryAfter = retryable ? ParseRetryAfter(response.Headers.RetryAfter) : null;
                return new StudioAckResult(false, retryable, httpStatus, null, retryAfter);
            }
            var mediaType = response.Content.Headers.ContentType?.MediaType;
            if (mediaType != "application/json" && mediaType?.EndsWith("+json", StringComparison.Ordinal) != true)
                return new StudioAckResult(false, false, httpStatus, "content-type");
            using var input = await response.Content.ReadAsStreamAsync(deadline.Token);
            using var output = new MemoryStream();
            var buffer = new byte[8192];
            int count;
            while ((count = await input.ReadAsync(buffer, deadline.Token)) != 0)
            {
                if (output.Length + count > 1_048_576)
                    return new StudioAckResult(false, false, httpStatus, "response-budget");
                output.Write(buffer, 0, count);
            }
            using var doc = JsonDocument.Parse(output.ToArray());
            JsonElement data;
            try { data = Data(doc.RootElement); }
            catch (InvalidOperationException)
            {
                var envelopeStatus = EnvelopeCode(doc.RootElement);
                var envelopeRetryable = envelopeStatus is >= 500 or 408 or 429;
                return new StudioAckResult(false, envelopeRetryable, envelopeStatus, "envelope",
                    envelopeRetryable ? ParseRetryAfter(response.Headers.RetryAfter) : null);
            }
            if (data.ValueKind != JsonValueKind.Object ||
                !data.TryGetProperty("actionId", out var ackActionId) || ackActionId.ValueKind != JsonValueKind.String ||
                ackActionId.GetString() != actionId ||
                !data.TryGetProperty("status", out var ackStatus) || ackStatus.ValueKind != JsonValueKind.String ||
                ackStatus.GetString() != status)
                return new StudioAckResult(false, false, httpStatus, "mismatch");
            return new StudioAckResult(true, false, httpStatus, null);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (OperationCanceledException) { return new StudioAckResult(false, true, null, "timeout"); }
        catch (HttpRequestException) { return new StudioAckResult(false, true, null, "network"); }
        catch (IOException) { return new StudioAckResult(false, true, null, "io"); }
        catch (JsonException) { return new StudioAckResult(false, false, httpStatus, "invalid-json"); }
        catch (InvalidOperationException) { return new StudioAckResult(false, false, httpStatus, "contract"); }
    }

    private static TimeSpan? ParseRetryAfter(System.Net.Http.Headers.RetryConditionHeaderValue? header)
    {
        if (header is null) return null;
        TimeSpan wait;
        if (header.Delta is { } delta)
            wait = delta < TimeSpan.Zero ? TimeSpan.Zero : delta;
        else if (header.Date is { } date)
        {
            var until = date - DateTimeOffset.UtcNow;
            wait = until < TimeSpan.Zero ? TimeSpan.Zero : until;
        }
        else return null;
        var max = TimeSpan.FromHours(24);
        return wait > max ? max : wait;
    }

    /// <summary>Renews only this session's active Runner lease; 404/405 means an older backend without renewal support.</summary>
    public async Task<RunnerLeaseRenewalResult> TryRenewRunnerLeaseAsync(string sessionId, string project, CancellationToken ct)
    {
        if (!HasOwnership) return new RunnerLeaseRenewalResult(true, true, null);
        ct.ThrowIfCancellationRequested();
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(baseUri, Route(sessionId, "studio/runner-lease/renew")));
            AddCommonHeaders(request);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            request.Content = new StringContent(JsonSerializer.Serialize(new { sessionId, resourceProject = project }, RuntimeLifecycleJournal.Json),
                Encoding.UTF8, "application/json");
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
            if (!response.IsSuccessStatusCode)
            {
                if (response.StatusCode == HttpStatusCode.Conflict && await TryReadOwnershipLostAsync(response, deadline.Token))
                    throw new RunnerOwnershipLostException("Runner lease expired or was superseded.", 409);
                if (response.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.MethodNotAllowed)
                    return new RunnerLeaseRenewalResult(false, true, null, "unsupported");
                return new RunnerLeaseRenewalResult(false, false, null, "http-" + (int)response.StatusCode);
            }
            using var input = await response.Content.ReadAsStreamAsync(deadline.Token);
            using var output = new MemoryStream();
            var buffer = new byte[8192];
            int count;
            while ((count = await input.ReadAsync(buffer, deadline.Token)) != 0)
            {
                if (output.Length + count > 65_536) return new RunnerLeaseRenewalResult(false, false, null, "response-budget");
                output.Write(buffer, 0, count);
            }
            using var document = JsonDocument.Parse(output.ToArray());
            var data = Data(document.RootElement);
            RequireIdentity(data, sessionId, project);
            DateTimeOffset? expiresAt = data.TryGetProperty("leaseExpiresAt", out var expiry) && expiry.ValueKind == JsonValueKind.String &&
                DateTimeOffset.TryParse(expiry.GetString(), System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var parsed)
                ? parsed : null;
            return new RunnerLeaseRenewalResult(true, false, expiresAt);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (RunnerOwnershipLostException) { throw; }
        catch (OperationCanceledException) { return new RunnerLeaseRenewalResult(false, false, null, "timeout"); }
        catch (HttpRequestException) { return new RunnerLeaseRenewalResult(false, false, null, "network"); }
        catch (IOException) { return new RunnerLeaseRenewalResult(false, false, null, "io"); }
        catch (JsonException) { return new RunnerLeaseRenewalResult(false, false, null, "invalid-json"); }
        catch (InvalidOperationException) { return new RunnerLeaseRenewalResult(false, false, null, "contract"); }
    }

    private static async Task<bool> TryReadOwnershipLostAsync(HttpResponseMessage response, CancellationToken ct)
    {
        try
        {
            if (response.Content is null) return false;
            await using var input = await response.Content.ReadAsStreamAsync(ct);
            using var output = new MemoryStream();
            var buffer = new byte[4096];
            int count;
            while ((count = await input.ReadAsync(buffer, ct)) != 0)
            {
                if (output.Length + count > 65_536) return false;
                output.Write(buffer, 0, count);
            }
            using var document = JsonDocument.Parse(output.ToArray());
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return false;
            if (root.TryGetProperty("errorCode", out var errorCode) && errorCode.ValueKind == JsonValueKind.String &&
                string.Equals(errorCode.GetString(), "RUNNER_OWNERSHIP_LOST", StringComparison.Ordinal))
                return true;
            if (root.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Object &&
                data.TryGetProperty("errorCode", out var nested) && nested.ValueKind == JsonValueKind.String &&
                string.Equals(nested.GetString(), "RUNNER_OWNERSHIP_LOST", StringComparison.Ordinal))
                return true;
            return false;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch { return false; }
    }

    private async Task<string> SendAsync(HttpMethod method, string route, string? body, CancellationToken ct)
    {
        // At most five retries (six total attempts). Never retries permanent 4xx or follows redirects.
        for (var attempt = 0; ; attempt++)
        {
            ct.ThrowIfCancellationRequested();
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
            deadline.CancelAfter(TimeSpan.FromSeconds(10));
            TimeSpan backoff = TimeSpan.FromSeconds(Math.Min(1 << attempt, 16));
            try
            {
                using var request = new HttpRequestMessage(method, new Uri(baseUri, route));
                AddCommonHeaders(request);
                if (route.EndsWith("/ingest-receipt-ack", StringComparison.Ordinal) && body is not null) {
                    var signature=System.Security.Cryptography.HMACSHA256.HashData(Encoding.UTF8.GetBytes(serviceKey),
                        Encoding.UTF8.GetBytes(ReceiptCanonicalJson.Digest(body)));
                    request.Headers.Add("X-Mavis-Receipt-Signature","hmac-sha256:"+Convert.ToHexString(signature).ToLowerInvariant());
                }
                request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                if (body is not null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
                using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
                if (!response.IsSuccessStatusCode)
                {
                    if (response.StatusCode == HttpStatusCode.Conflict &&
                        await TryReadOwnershipLostAsync(response, deadline.Token))
                        throw new RunnerOwnershipLostException("Runner lease no longer owns this runtime session.", 409);
                    var retryable = response.StatusCode is HttpStatusCode.RequestTimeout or HttpStatusCode.TooManyRequests || (int)response.StatusCode >= 500;
                    if (!retryable || attempt >= 5) throw new InvalidOperationException("Java runtime request rejected (HTTP " + (int)response.StatusCode + ").");
                    var retryAfter = response.Headers.RetryAfter;
                    var wait = retryAfter?.Delta ?? (retryAfter?.Date - DateTimeOffset.UtcNow);
                    if (wait is not null) backoff = TimeSpan.FromSeconds(Math.Clamp(wait.Value.TotalSeconds, 0, 30));
                }
                else
                {
                    var mediaType = response.Content.Headers.ContentType?.MediaType;
                    if (mediaType != "application/json" && mediaType?.EndsWith("+json", StringComparison.Ordinal) != true)
                        throw new InvalidOperationException("Expected JSON runtime response.");
                    using var input = await response.Content.ReadAsStreamAsync(deadline.Token);
                    using var output = new MemoryStream();
                    var buffer = new byte[8192];
                    int count;
                    while ((count = await input.ReadAsync(buffer, deadline.Token)) != 0)
                    {
                        if (output.Length + count > 1_048_576) throw new InvalidOperationException("Runtime response exceeds budget.");
                        output.Write(buffer, 0, count);
                    }
                    return Encoding.UTF8.GetString(output.ToArray());
                }
            }
            catch (RunnerOwnershipLostException) { throw; }
            catch (HttpRequestException) { if (attempt >= 5) throw new InvalidOperationException("Java runtime delivery unavailable."); }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested && attempt < 5) { }
            await delay(backoff, ct);
        }
    }

    public void Dispose() { if (ownsClient) client.Dispose(); }
}
