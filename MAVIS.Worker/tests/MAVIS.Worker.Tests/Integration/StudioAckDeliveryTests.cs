using System.Diagnostics;
using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using MAVIS.Runner;

namespace MAVIS.Worker.Tests.Integration;

/// <summary>GÓI 1A — LIVE-02 regression coverage for acknowledgement delivery.</summary>
public sealed class StudioAckDeliveryTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "mavis-studio-ack-" + Guid.NewGuid().ToString("N"));
    private const string SessionId = "s1";
    private const string ResourceProject = "mavisrun-" + "0123456789abcdef0123456789abcdef";

    [Fact]
    public async Task T02_LostAckBeforeCommit_KeepsConfirmedResultAndScalesOnlyOnce()
    {
        var backend = new StudioBackend { StopPollAfterAckRequests = 31 };
        backend.OnAck = (b, index, raw, payload) =>
        {
            if (index <= 32) throw new HttpRequestException("Simulated lost ACK request before backend commit.");
            if (payload.GetProperty("status").GetString() != "CONFIRMED")
                throw new HttpRequestException("Simulated lost ACK request before backend commit.");
            b.Commit(raw, payload);
            return b.AckOk("CONFIRMED");
        };
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(10), TimeSpan.FromMilliseconds(1));

        var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        Assert.Single(actions);
        Assert.Equal(1, docker.ScaleExecutions);
        Assert.Equal(33, backend.AckRawPayloads.Count);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
        var observed = Assert.Single(session.ObservedInfrastructureActions);
        Assert.True(observed.Confirmed);
        Assert.Equal(2, observed.ReplicasAfter);
    }

    [Fact]
    public async Task T03_CommitThenLostResponse_ConvergesWithSamePayloadAndNoNewAction()
    {
        var backend = new StudioBackend();
        backend.OnAck = (b, index, raw, payload) =>
        {
            if (!b.Committed)
            {
                Assert.Equal("CONFIRMED", payload.GetProperty("status").GetString());
                b.Commit(raw, payload);
                throw new HttpRequestException("Simulated lost response after backend commit.");
            }
            if (b.CommittedRaw != raw) return StudioBackend.Error(HttpStatusCode.Conflict);
            return b.AckOk(payload.GetProperty("status").GetString()!);
        };
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(10), TimeSpan.FromMilliseconds(1));

        var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        Assert.Single(actions);
        Assert.Equal(1, docker.ScaleExecutions);
        Assert.Equal(1, backend.CommittedCount);
        Assert.Equal(2, backend.AckRawPayloads.Count);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
        Assert.Single(session.ObservedInfrastructureActions);
    }

    [Fact]
    public async Task T04_Backend500ThenRecovery_AllAckPayloadsStayOriginal()
    {
        const int failures = 30;
        var backend = new StudioBackend { StopPollAfterAckRequests = 31 };
        backend.OnAck = (b, index, raw, payload) =>
        {
            if (index <= failures) return StudioBackend.Error(HttpStatusCode.ServiceUnavailable);
            if (payload.GetProperty("status").GetString() != "CONFIRMED")
                return StudioBackend.Error(HttpStatusCode.ServiceUnavailable);
            b.Commit(raw, payload);
            return b.AckOk("CONFIRMED");
        };
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(10), TimeSpan.FromMilliseconds(1));

        var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        Assert.Single(actions);
        Assert.Equal(1, docker.ScaleExecutions);
        Assert.Equal(31, backend.AckRawPayloads.Count);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
        Assert.Single(session.ObservedInfrastructureActions);
    }

    [Fact]
    public async Task T02_ExhaustedAckDelivery_ThrowsContextualTimeoutAndKeepsOriginalResult()
    {
        var backend = new StudioBackend { StopPollAfterAckRequests = 31 };
        backend.OnAck = (_, _, _, _) => StudioBackend.Error(HttpStatusCode.ServiceUnavailable);
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromMilliseconds(250), TimeSpan.FromMilliseconds(10));

        var elapsed = Stopwatch.StartNew();
        var failure = await Assert.ThrowsAsync<RuntimeStageException>(
            () => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));
        elapsed.Stop();

        Assert.Equal("ACK_DELIVERY_FAILED", failure.Code);
        Assert.True(elapsed.Elapsed < TimeSpan.FromSeconds(5), $"Ack wait was not bounded: {elapsed.Elapsed}");
        Assert.True(backend.AckRawPayloads.Count >= 2);
        Assert.Equal(1, docker.ScaleExecutions);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
        Assert.Contains("STUDIO_ACK_UNCONFIRMED_HTTP_503", session.FailureDiagnostics);
        var observed = Assert.Single(session.ObservedInfrastructureActions);
        Assert.True(observed.Confirmed);
        Assert.Equal(2, observed.ReplicasAfter);
    }

    [Fact]
    public async Task CancelWhileWaitingForAck_StopsWithoutReexecutionAndKeepsOriginalResult()
    {
        var backend = new StudioBackend { StopPollAfterAckRequests = 31, CancelOnPoll = 3 };
        backend.OnAck = (_, _, _, _) => StudioBackend.Error(HttpStatusCode.ServiceUnavailable);
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var cancelCalled = false;
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(5), TimeSpan.FromMilliseconds(20),
            () => cancelCalled = true);

        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

        Assert.True(cancelCalled);
        Assert.Equal(1, docker.ScaleExecutions);
        Assert.True(backend.AckRawPayloads.Count >= 1);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
        var observed = Assert.Single(session.ObservedInfrastructureActions);
        Assert.True(observed.Confirmed);
    }

    [Fact]
    public async Task AckContract409_IsNotRetriedAndReportsRejectedContext()
    {
        var backend = new StudioBackend { StopPollAfterAckRequests = 6 };
        backend.OnAck = (_, _, _, _) => StudioBackend.Error(HttpStatusCode.Conflict);
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(5), TimeSpan.FromMilliseconds(20));

        var failure = await Assert.ThrowsAsync<RuntimeStageException>(
            () => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

        Assert.Equal("ACK_DELIVERY_FAILED", failure.Code);
        Assert.Single(backend.AckRawPayloads);
        Assert.Equal(1, docker.ScaleExecutions);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
        Assert.Contains("STUDIO_ACK_REJECTED_HTTP_409", session.FailureDiagnostics);
        Assert.Single(session.ObservedInfrastructureActions);
    }

    private static JavaRuntimeClient CreateClient(HttpMessageHandler handler) =>
        new(new Uri("http://127.0.0.1:8080"), "fixture-key", handler, (_, _) => Task.CompletedTask);

    private DockerComposeSession CreateSession(CountingDocker docker, JavaRuntimeClient studio,
        TimeSpan? timeout = null, TimeSpan? retryDelay = null, Action? onRemoteCancel = null)
    {
        Directory.CreateDirectory(_root);
        var definition = CreateDefinition();
        var session = new DockerComposeSession(definition, _root, "receivers: {}", docker, studio: studio,
            onRemoteCancel: onRemoteCancel, studioAckDeliveryTimeout: timeout, studioAckRetryDelay: retryDelay);
        var directory = Path.Combine(_root, ResourceProject);
        Directory.CreateDirectory(directory);
        typeof(DockerComposeSession).GetField("_directory", BindingFlags.NonPublic | BindingFlags.Instance)!
            .SetValue(session, directory);
        return session;
    }

    private static RuntimeRunDefinition CreateDefinition()
    {
        var digest = new string('a', 64);
        var apps = new Dictionary<string, RuntimeServiceProfile>(StringComparer.Ordinal)
        {
            ["orders"] = new("java", 8080),
            ["payment"] = new("java", 8080)
        };
        var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1", apps,
            ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest);
        return new RuntimeRunDefinition(SessionId, "m1", "snap1", "prof1",
            $"services:\n  orders:\n    image: orders@sha256:{digest}\n  payment:\n    image: payment@sha256:{digest}\n",
            profile,
            new HttpScenarioDefinition(SessionId, [new HttpScenarioStep("req", "orders", "GET", "/orders", 200)]),
            new Dictionary<string, string> { ["orders"] = "id-1", ["payment"] = "id-2" },
            "cfg", "scn", ResourceProject: ResourceProject, InteractiveStudio: true);
    }

    private static void AssertSingleConfirmedAck(StudioBackend backend, string action, string service, int replicasAfter)
    {
        Assert.NotEmpty(backend.AckRawPayloads);
        var firstRaw = backend.AckRawPayloads[0];
        Assert.All(backend.AckRawPayloads, raw => Assert.Equal(firstRaw, raw));
        var payload = backend.AckPayloads[0];
        Assert.Equal(SessionId, payload.GetProperty("sessionId").GetString());
        Assert.Equal(ResourceProject, payload.GetProperty("resourceProject").GetString());
        Assert.Equal(backend.ActionId, payload.GetProperty("actionId").GetString());
        Assert.Equal("CONFIRMED", payload.GetProperty("status").GetString());
        var result = payload.GetProperty("result");
        Assert.True(result.GetProperty("confirmed").GetBoolean());
        Assert.Equal(action, result.GetProperty("action").GetString());
        Assert.Equal(service, result.GetProperty("service").GetString());
        Assert.Equal(replicasAfter, result.GetProperty("replicasAfter").GetInt32());
    }

    private sealed class StudioBackend : HttpMessageHandler
    {
        public string ActionId { get; init; } = Guid.NewGuid().ToString();
        public int? StopPollAfterAckRequests { get; set; }
        public int? CancelOnPoll { get; set; }
        public Func<StudioBackend, int, string, JsonElement, HttpResponseMessage>? OnAck { get; set; }
        public List<string> AckRawPayloads { get; } = [];
        public List<JsonElement> AckPayloads { get; } = [];
        public int Polls;
        public int CancelProbes;
        public int CommittedCount;
        public string? CommittedRaw;
        public bool Committed => CommittedCount > 0;

        public void Commit(string raw, JsonElement payload)
        {
            if (CommittedCount > 0)
            {
                if (CommittedRaw != raw) throw new InvalidOperationException("Conflicting committed ACK payload.");
                return;
            }
            CommittedCount = 1;
            CommittedRaw = raw;
            _ = payload;
        }

        public HttpResponseMessage AckOk(string status) =>
            Json(new { actionId = ActionId, status });

        public static HttpResponseMessage Error(HttpStatusCode code) =>
            new(code)
            {
                Content = new StringContent(JsonSerializer.Serialize(new { status = (int)code, message = "simulated backend failure" }),
                    Encoding.UTF8, "application/json")
            };

        private static HttpResponseMessage Json(object data) =>
            new(HttpStatusCode.OK)
            {
                Content = new StringContent(JsonSerializer.Serialize(new { status = 200, data }, RuntimeLifecycleJournal.Json),
                    Encoding.UTF8, "application/json")
            };

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var path = request.RequestUri!.AbsolutePath;
            if (request.Method == HttpMethod.Get && path.EndsWith("/studio/commands", StringComparison.Ordinal))
            {
                Polls++;
                var cancel = CancelOnPoll is int cancelAt && Polls >= cancelAt;
                var finish = Committed || (StopPollAfterAckRequests is int stop && AckRawPayloads.Count >= stop);
                object? command = !cancel && !finish
                    ? new { actionId = ActionId, action = "SCALE", service = "orders", replicas = (int?)2 }
                    : null;
                return Json(new
                {
                    sessionId = SessionId,
                    resourceProject = ResourceProject,
                    finishRequested = finish && !cancel,
                    cancelRequested = cancel,
                    command
                });
            }
            if (request.Method == HttpMethod.Get && path.EndsWith("/studio/cancel-status", StringComparison.Ordinal))
            {
                CancelProbes++;
                return Json(new
                {
                    sessionId = SessionId,
                    resourceProject = ResourceProject,
                    cancelRequested = CancelOnPoll is int cancelAt && CancelProbes >= cancelAt,
                    executionStatus = "RUNNING"
                });
            }
            if (request.Method == HttpMethod.Post && path.EndsWith("/studio/ack", StringComparison.Ordinal))
            {
                var raw = await request.Content!.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(raw);
                var payload = doc.RootElement.Clone();
                AckRawPayloads.Add(raw);
                AckPayloads.Add(payload);
                var index = AckRawPayloads.Count;
                return OnAck?.Invoke(this, index, raw, payload)
                    ?? throw new InvalidOperationException("No ACK behavior configured.");
            }
            return Json(new { sessionId = SessionId, resourceProject = ResourceProject });
        }
    }

    private sealed class CountingDocker : IDockerCommands
    {
        private readonly Dictionary<string, int> _running = new(StringComparer.Ordinal) { ["orders"] = 1, ["payment"] = 1 };
        public int ScaleExecutions { get; private set; }

        public Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string directory, int timeout, CancellationToken ct)
        {
            if (args.Count > 0 && args[0] == "compose")
            {
                var sub = args.FirstOrDefault(a => a is "ps" or "stop" or "start" or "up" or "logs" or "cp");
                if (sub == "ps")
                {
                    var fmtIdx = args.ToList().IndexOf("--format");
                    var fmt = fmtIdx >= 0 && fmtIdx + 1 < args.Count ? args[fmtIdx + 1] : "";
                    if (fmt.Contains("{{.Service}}", StringComparison.Ordinal))
                    {
                        var lines = _running.SelectMany(kv => kv.Value > 0
                            ? Enumerable.Range(1, kv.Value).Select(i => $"{kv.Key}|{kv.Key}-{i}|running")
                            : [$"{kv.Key}|{kv.Key}-1|exited"]);
                        return Task.FromResult(new DockerCommandResult(0, string.Join("\n", lines), ""));
                    }
                    var svc = args[^1];
                    var count = _running.GetValueOrDefault(svc);
                    var svcLines = count > 0
                        ? Enumerable.Range(1, count).Select(i => $"{svc}-{i}|running")
                        : [$"{svc}-1|exited"];
                    return Task.FromResult(new DockerCommandResult(0, string.Join("\n", svcLines), ""));
                }
                if (sub == "up")
                {
                    var scaleIdx = args.ToList().IndexOf("--scale");
                    if (scaleIdx >= 0 && scaleIdx + 1 < args.Count)
                    {
                        var parts = args[scaleIdx + 1].Split('=', 2);
                        _running[parts[0]] = int.Parse(parts[1]);
                        ScaleExecutions++;
                    }
                    return Task.FromResult(new DockerCommandResult(0, "", ""));
                }
                if (sub == "stop" && _running.ContainsKey(args[^1]))
                {
                    _running[args[^1]] = 0;
                    return Task.FromResult(new DockerCommandResult(0, "", ""));
                }
                if (sub == "start" && _running.ContainsKey(args[^1]))
                {
                    _running[args[^1]] = 1;
                    return Task.FromResult(new DockerCommandResult(0, "", ""));
                }
            }
            return Task.FromResult(new DockerCommandResult(0, "", ""));
        }

        public Task<DockerCommandResult> RunWithInputAsync(IReadOnlyList<string> args, string directory, int timeout, string input, CancellationToken ct)
        {
            var outcome = new HttpScenarioOutcome("s1", "Passed",
                [new HttpStepOutcome("req", "Passed", 200, new string('1', 32), new string('2', 16), 4)]);
            var json = JsonSerializer.Serialize(outcome, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
            return Task.FromResult(new DockerCommandResult(0, json, ""));
        }
    }

    public void Dispose()
    {
        try { if (Directory.Exists(_root)) Directory.Delete(_root, true); } catch { }
    }
}
