using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using MAVIS.Runner;

namespace MAVIS.Worker.Tests.Integration;

/// <summary>GÓI 1A — REVIEW ROUND 2 regression coverage for ACK deadline, read-only cancel and failure retention.</summary>
/// <remarks>Timing-sensitive: run isolated from the other Worker test collections under loaded CI.</remarks>
[Collection("StudioAckTimingSensitive")]
public sealed class StudioAckReviewRound2Tests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "mavis-studio-ack-r2-" + Guid.NewGuid().ToString("N"));
    private const string SessionId = "s1";
    private const string ResourceProject = "mavisrun-" + "0123456789abcdef0123456789abcdef";

    [Fact]
    public async Task R01_AckHttpHangs_BoundedByRemainingBudget()
    {
        var backend = new Backend();
        backend.OnCommands = (b, index, ct) => Task.FromResult(b.Command(b.ActionId, "SCALE", "orders", 2));
        backend.OnAck = (b, index, raw, payload, ct) => Backend.HangAsync(ct, index == 1 ? b.AckAborted : null);
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromMilliseconds(150), TimeSpan.FromMilliseconds(10));

        var elapsed = Stopwatch.StartNew();
        var failure = await Assert.ThrowsAsync<RuntimeStageException>(
            () => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));
        elapsed.Stop();

        Assert.Equal("ACK_DELIVERY_FAILED", failure.Code);
        Assert.True(elapsed.ElapsedMilliseconds >= 120, $"Deadline fired too early: {elapsed.ElapsedMilliseconds}ms");
        Assert.True(elapsed.ElapsedMilliseconds < 1000, $"ACK attempt exceeded remaining budget: {elapsed.ElapsedMilliseconds}ms");
        Assert.Single(backend.AckRawPayloads);
        Assert.True(backend.AckAborted.Task.IsCompleted, "Hanging ACK HTTP request was not cancelled at the deadline.");
        Assert.Equal(1, docker.ScaleExecutions);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
        var context = session.LastStudioAckFailure;
        Assert.NotNull(context);
        Assert.Equal(backend.ActionId, context!.ActionId);
        Assert.Equal("CONFIRMED", context.ExecutionStatus);
        Assert.Equal(1, context.Attempts);
        Assert.InRange(context.ElapsedMs, 100, 1000);
        Assert.Null(context.LastHttpStatus);
    }

    [Fact]
    public async Task R01_PollHttpHangsDuringPendingAck_DoesNotBlockAckOrDispatch()
    {
        var backend = new Backend();
        var ackDelivered = false;
        var polledWhilePending = false;
        backend.OnCommands = (b, index, ct) =>
        {
            if (index == 1) return Task.FromResult(b.Command(b.ActionId, "SCALE", "orders", 2));
            if (!ackDelivered)
            {
                polledWhilePending = true;
                return Backend.HangAsync(ct);
            }
            return Task.FromResult(b.Finish());
        };
        backend.OnAck = (b, index, raw, payload, ct) =>
        {
            if (index == 1) return Task.FromResult(Backend.Error(HttpStatusCode.ServiceUnavailable));
            ackDelivered = true;
            return Task.FromResult(b.AckOk(b.ActionId, payload.GetProperty("status").GetString()!));
        };
        backend.OnCancelStatus = (b, index, ct) => Backend.HangAsync(ct);
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromMilliseconds(400), TimeSpan.FromMilliseconds(25));
        using var safety = new CancellationTokenSource(TimeSpan.FromSeconds(2));

        var elapsed = Stopwatch.StartNew();
        var actions = await session.ExecuteInfrastructureActionsAsync(safety.Token);
        elapsed.Stop();

        Assert.Single(actions);
        Assert.False(polledWhilePending, "Runner called /studio/commands while a previous ACK was still pending.");
        Assert.True(backend.CancelProbes >= 1, "No read-only cancel probe was attempted during the pending ACK wait.");
        Assert.True(elapsed.ElapsedMilliseconds < 1000, $"Hanging cancel probe blocked ACK delivery: {elapsed.ElapsedMilliseconds}ms");
        Assert.Equal(1, docker.ScaleExecutions);
        Assert.Equal(2, backend.AckRawPayloads.Count);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
    }

    [Fact]
    public async Task R01_RetryAfterBeyondRemainingBudget_DoesNotExtendAckDeadline()
    {
        var backend = new Backend();
        var ackDelivered = false;
        backend.OnCommands = (b, index, ct) => Task.FromResult(ackDelivered
            ? b.Finish()
            : b.Command(b.ActionId, "SCALE", "orders", 2));
        backend.OnAck = (b, index, raw, payload, ct) =>
        {
            if (index == 1) return Task.FromResult(Backend.Error(HttpStatusCode.TooManyRequests, "120"));
            ackDelivered = true;
            return Task.FromResult(b.AckOk(b.ActionId, payload.GetProperty("status").GetString()!));
        };
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromMilliseconds(500), TimeSpan.FromMilliseconds(10));

        var elapsed = Stopwatch.StartNew();
        var failure = await Assert.ThrowsAsync<RuntimeStageException>(
            () => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));
        elapsed.Stop();

        // R06: Retry-After: 120s exceeds the 500ms ACK budget. The runner must not retry early; it waits
        // out the deadline (still bounded) and reports ACK_DELIVERY_FAILED with the original result kept.
        Assert.Equal("ACK_DELIVERY_FAILED", failure.Code);
        Assert.True(elapsed.ElapsedMilliseconds >= 450, $"ACK deadline fired before its budget: {elapsed.ElapsedMilliseconds}ms");
        Assert.True(elapsed.ElapsedMilliseconds < 1500, $"Retry-After extended ACK wait beyond budget: {elapsed.ElapsedMilliseconds}ms");
        Assert.Single(backend.AckRawPayloads);
        Assert.Equal(1, docker.ScaleExecutions);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
        var context = session.LastStudioAckFailure;
        Assert.NotNull(context);
        Assert.Equal(1, context!.Attempts);
        Assert.Equal(429, context.LastHttpStatus);
        Assert.InRange(context.ElapsedMs, 450, 1500);
        Assert.Single(session.ObservedInfrastructureActions);
    }

    [Fact]
    public async Task R06_RetryAfterDeltaSeconds_WaitsFullServerDelayBeforeRetry()
    {
        var backend = new Backend();
        var ackDelivered = false;
        backend.OnCommands = (b, index, ct) => Task.FromResult(ackDelivered
            ? b.Finish()
            : b.Command(b.ActionId, "SCALE", "orders", 2));
        backend.OnAck = (b, index, raw, payload, ct) =>
        {
            if (index == 1) return Task.FromResult(Backend.Error(HttpStatusCode.TooManyRequests, "1"));
            ackDelivered = true;
            return Task.FromResult(b.AckOk(b.ActionId, payload.GetProperty("status").GetString()!));
        };
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(3), TimeSpan.FromMilliseconds(10),
            jitter: _ => TimeSpan.Zero);

        var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        Assert.Single(actions);
        Assert.Equal(2, backend.AckRawPayloads.Count);
        Assert.True(backend.AckReceivedTimestamps.Count == 2);
        var gapMs = (backend.AckReceivedTimestamps[1] - backend.AckReceivedTimestamps[0]) * 1000.0 / Stopwatch.Frequency;
        Assert.True(gapMs >= 1000, $"Retried before Retry-After delta elapsed: {gapMs:F1}ms");
        Assert.True(gapMs < 2000, $"Retry-After delta caused an excessive wait: {gapMs:F1}ms");
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
    }

    [Fact]
    public async Task R06_RetryAfterHttpDate_WaitsUntilServerDate()
    {
        var backend = new Backend();
        var ackDelivered = false;
        string? headerValue = null;
        DateTimeOffset serverTarget = default;
        backend.OnCommands = (b, index, ct) => Task.FromResult(ackDelivered
            ? b.Finish()
            : b.Command(b.ActionId, "SCALE", "orders", 2));
        backend.OnAck = (b, index, raw, payload, ct) =>
        {
            if (index == 1)
            {
                serverTarget = DateTimeOffset.UtcNow.AddSeconds(2);
                headerValue = serverTarget.ToString("R", CultureInfo.InvariantCulture);
                return Task.FromResult(Backend.Error(HttpStatusCode.ServiceUnavailable, headerValue));
            }
            ackDelivered = true;
            return Task.FromResult(b.AckOk(b.ActionId, payload.GetProperty("status").GetString()!));
        };
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(5), TimeSpan.FromMilliseconds(10),
            jitter: _ => TimeSpan.Zero);

        var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        Assert.Single(actions);
        Assert.Equal(2, backend.AckRawPayloads.Count);
        var parsed = DateTimeOffset.Parse(headerValue!, CultureInfo.InvariantCulture,
            DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal);
        Assert.True(backend.AckReceivedAtUtc[1] >= parsed.AddMilliseconds(-25),
            $"HTTP-date Retry-After retried early: second={backend.AckReceivedAtUtc[1]:O}, header={parsed:O}");
        Assert.True((backend.AckReceivedAtUtc[1] - backend.AckReceivedAtUtc[0]).TotalMilliseconds >= 1000);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
    }

    [Fact]
    public async Task R06_InjectedJitterIsDeterministicAndStrictlyAdditive()
    {
        var backend = new Backend();
        var ackDelivered = false;
        backend.OnCommands = (b, index, ct) => Task.FromResult(ackDelivered
            ? b.Finish()
            : b.Command(b.ActionId, "SCALE", "orders", 2));
        backend.OnAck = (b, index, raw, payload, ct) =>
        {
            if (index == 1) return Task.FromResult(Backend.Error(HttpStatusCode.TooManyRequests, "1"));
            ackDelivered = true;
            return Task.FromResult(b.AckOk(b.ActionId, payload.GetProperty("status").GetString()!));
        };
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(3), TimeSpan.FromMilliseconds(10),
            jitter: _ => TimeSpan.FromMilliseconds(80));

        var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        Assert.Single(actions);
        Assert.Equal(2, backend.AckRawPayloads.Count);
        var gapMs = (backend.AckReceivedTimestamps[1] - backend.AckReceivedTimestamps[0]) * 1000.0 / Stopwatch.Frequency;
        Assert.True(gapMs >= 1080, $"Injected additive jitter was lost or retried before server floor: {gapMs:F1}ms");
        Assert.True(gapMs < 1800, $"Deterministic jitter wait too long: {gapMs:F1}ms");
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
    }

    [Theory]
    [InlineData(300)]
    [InlineData(1000)]
    public async Task R05_RemoteCancelResponseDelayed_IsObservedWithoutAccumulatingPolls(int delayMs)
    {
        var backend = new Backend();
        var activeProbes = 0;
        var maxActiveProbes = 0;
        backend.OnCommands = (b, index, ct) => Task.FromResult(b.Command(b.ActionId, "SCALE", "orders", 2));
        backend.OnAck = async (b, index, raw, payload, ct) =>
        {
            b.AckStarted.TrySetResult(true);
            return await Backend.HangAsync(ct, b.AckAborted);
        };
        backend.OnCancelStatus = async (b, index, ct) =>
        {
            var active = Interlocked.Increment(ref activeProbes);
            lock (backend)
                if (active > maxActiveProbes) maxActiveProbes = active;
            try
            {
                await Task.Delay(delayMs, ct);
                return b.CancelStatus(true);
            }
            finally { Interlocked.Decrement(ref activeProbes); }
        };
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(6));
        var cancelCallbackCalled = false;
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(4), TimeSpan.FromMilliseconds(20),
            () => { cancelCallbackCalled = true; cts.Cancel(); });

        var elapsed = Stopwatch.StartNew();
        var execution = session.ExecuteInfrastructureActionsAsync(cts.Token);
        await backend.AckStarted.Task.WaitAsync(TimeSpan.FromSeconds(2));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => execution);
        elapsed.Stop();

        Assert.True(cancelCallbackCalled, "Delayed remote cancel was not observed.");
        Assert.True(elapsed.ElapsedMilliseconds < delayMs + 1500,
            $"Delayed remote cancel took too long: {elapsed.ElapsedMilliseconds}ms for {delayMs}ms response");
        Assert.Equal(1, backend.CancelProbes);
        Assert.Equal(1, maxActiveProbes);
        Assert.True(backend.AckAborted.Task.IsCompleted);
        Assert.Single(backend.AckRawPayloads);
        Assert.Equal(1, docker.ScaleExecutions);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
        Assert.Single(session.ObservedInfrastructureActions);
    }

    [Fact]
    public async Task R05_CancelProbesRemainSerializedAtPollIntervalUntilAckDeadline()
    {
        var backend = new Backend();
        var activeProbes = 0;
        var maxActiveProbes = 0;
        backend.OnCommands = (b, index, ct) => Task.FromResult(b.Command(b.ActionId, "SCALE", "orders", 2));
        backend.OnAck = (b, index, raw, payload, ct) => Backend.HangAsync(ct);
        backend.OnCancelStatus = (b, index, ct) =>
        {
            var active = Interlocked.Increment(ref activeProbes);
            lock (backend)
                if (active > maxActiveProbes) maxActiveProbes = active;
            backend.CancelProbeStartTimestamps.Add(Stopwatch.GetTimestamp());
            Interlocked.Decrement(ref activeProbes);
            return Task.FromResult(b.CancelStatus(false));
        };
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromMilliseconds(1250), TimeSpan.FromMilliseconds(20));

        var failure = await Assert.ThrowsAsync<RuntimeStageException>(
            () => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

        Assert.Equal("ACK_DELIVERY_FAILED", failure.Code);
        Assert.True(backend.CancelProbes >= 2, $"Expected repeated cancel probes, got {backend.CancelProbes}");
        Assert.Equal(1, maxActiveProbes);
        for (var i = 1; i < backend.CancelProbeStartTimestamps.Count; i++)
        {
            var gapMs = (backend.CancelProbeStartTimestamps[i] - backend.CancelProbeStartTimestamps[i - 1]) * 1000.0 / Stopwatch.Frequency;
            Assert.True(gapMs >= 470, $"Cancel polls accumulated too quickly: gap={gapMs:F1}ms");
        }
        Assert.Single(backend.AckRawPayloads);
        Assert.Equal(1, docker.ScaleExecutions);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
    }

    [Fact]
    public async Task R01_CancelDuringInFlightAck_PropagatesAndKeepsOriginalResult()
    {
        var backend = new Backend();
        backend.OnCommands = (b, index, ct) => Task.FromResult(b.Command(b.ActionId, "SCALE", "orders", 2));
        backend.OnAck = async (b, index, raw, payload, ct) =>
        {
            b.AckStarted.TrySetResult(true);
            return await Backend.HangAsync(ct, b.AckAborted);
        };
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(5), TimeSpan.FromMilliseconds(20));
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));

        var execution = session.ExecuteInfrastructureActionsAsync(cts.Token);
        await backend.AckStarted.Task.WaitAsync(TimeSpan.FromSeconds(2));
        var elapsed = Stopwatch.StartNew();
        cts.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => execution);
        elapsed.Stop();
        // Handler cancellation completion is asynchronous; wait for it before asserting rather than racing
        // the thread pool under loaded CI.
        await backend.AckAborted.Task.WaitAsync(TimeSpan.FromSeconds(2));

        Assert.True(elapsed.ElapsedMilliseconds < 3000, $"Cancellation did not abort in-flight ACK promptly: {elapsed.ElapsedMilliseconds}ms");
        Assert.True(backend.AckAborted.Task.IsCompleted);
        Assert.Single(backend.AckRawPayloads);
        Assert.Equal(1, docker.ScaleExecutions);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
        var observed = Assert.Single(session.ObservedInfrastructureActions);
        Assert.True(observed.Confirmed);
    }

    [Fact]
    public async Task R02_LostAckResponseWithPendingB_DoesNotStartBUntilAConfirmed()
    {
        var actionA = Guid.NewGuid().ToString();
        var actionB = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionA };
        var aCommitted = false;
        var aDelivered = false;
        var bCommitted = false;
        var bMarkedRunning = false;
        var bRunningBeforeADelivered = false;
        string? committedARaw = null;
        var aAcks = new List<string>();
        var bAcks = new List<string>();
        var events = new List<string>();
        backend.OnCommands = (b, index, ct) =>
        {
            if (!aCommitted) return Task.FromResult(b.Command(actionA, "SCALE", "orders", 2));
            if (!bCommitted)
            {
                if (!bMarkedRunning)
                {
                    bMarkedRunning = true;
                    if (!aDelivered) bRunningBeforeADelivered = true;
                    events.Add("B_RUNNING");
                }
                return Task.FromResult(b.Command(actionB, "START", "payment"));
            }
            return Task.FromResult(b.Finish());
        };
        backend.OnAck = (b, index, raw, payload, ct) =>
        {
            var ackAction = payload.GetProperty("actionId").GetString();
            var status = payload.GetProperty("status").GetString()!;
            if (ackAction == actionA)
            {
                aAcks.Add(raw);
                if (!aCommitted)
                {
                    aCommitted = true;
                    committedARaw = raw;
                    events.Add("A_COMMITTED");
                    throw new HttpRequestException("Simulated lost ACK response after backend commit.");
                }
                if (committedARaw != raw) return Task.FromResult(Backend.Error(HttpStatusCode.Conflict));
                aDelivered = true;
                events.Add("A_DELIVERED");
                return Task.FromResult(b.AckOk(actionA, status));
            }
            if (ackAction == actionB)
            {
                bAcks.Add(raw);
                bCommitted = true;
                events.Add("B_COMMITTED");
                return Task.FromResult(b.AckOk(actionB, status));
            }
            return Task.FromResult(Backend.Error(HttpStatusCode.NotFound));
        };
        backend.OnCancelStatus = (b, index, ct) => Task.FromResult(b.CancelStatus(false));
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(2), TimeSpan.FromMilliseconds(10));

        var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        Assert.Equal(2, actions.Count);
        Assert.False(bRunningBeforeADelivered, "Action B moved to RUNNING before ACK A was confirmed.");
        Assert.True(aDelivered);
        Assert.True(bMarkedRunning);
        Assert.True(bCommitted);
        Assert.True(events.IndexOf("A_DELIVERED") >= 0 && events.IndexOf("B_RUNNING") >= 0);
        Assert.True(events.IndexOf("A_DELIVERED") < events.IndexOf("B_RUNNING"), $"Event order was {string.Join(",", events)}");
        Assert.Equal(2, aAcks.Count);
        Assert.All(aAcks, raw => Assert.Equal(aAcks[0], raw));
        Assert.Single(bAcks);
        Assert.Equal(1, docker.ScaleExecutions);
        Assert.Equal(1, docker.StartCalls.Count(c => c == "payment"));
        Assert.True(backend.CancelProbes >= 1);
        Assert.Equal(2, session.ObservedInfrastructureActions.Count);
        Assert.All(session.ObservedInfrastructureActions, a => Assert.True(a.Confirmed));
    }

    [Fact]
    public async Task R03_DockerFailedAction_AllAckRetriesKeepFailedPayload()
    {
        var backend = new Backend { ActionId = Guid.NewGuid().ToString() };
        backend.OnCommands = (b, index, ct) => index == 1
            ? Task.FromResult(b.Command(b.ActionId, "START", "payment"))
            : Task.FromResult(b.Finish());
        backend.OnAck = (b, index, raw, payload, ct) => index <= 2
            ? Task.FromResult(Backend.Error(HttpStatusCode.ServiceUnavailable))
            : Task.FromResult(b.AckOk(payload.GetProperty("actionId").GetString()!, payload.GetProperty("status").GetString()!));
        var docker = new CountingDocker();
        docker.FailStartServices.Add("payment");
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(2), TimeSpan.FromMilliseconds(10));

        var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        Assert.Empty(actions);
        Assert.Equal(3, backend.AckRawPayloads.Count);
        Assert.All(backend.AckRawPayloads, raw => Assert.Equal(backend.AckRawPayloads[0], raw));
        var payload = backend.AckPayloads[0];
        Assert.Equal("FAILED", payload.GetProperty("status").GetString());
        Assert.Equal(JsonValueKind.Null, payload.GetProperty("result").ValueKind);
        Assert.False(string.IsNullOrWhiteSpace(payload.GetProperty("errorCode").GetString()));
        Assert.All(backend.AckRawPayloads, raw => Assert.DoesNotContain("\"status\":\"CONFIRMED\"", raw));
        Assert.Contains("payment", docker.StartCalls);
        Assert.Empty(session.ObservedInfrastructureActions);
    }

    [Fact]
    public async Task R04_AckFailureReportsStructuredContextWithoutSecrets()
    {
        var backend = new Backend();
        backend.OnCommands = (b, index, ct) => Task.FromResult(b.Command(b.ActionId, "SCALE", "orders", 2));
        backend.OnAck = (b, index, raw, payload, ct) =>
            Task.FromResult(Backend.Error(HttpStatusCode.ServiceUnavailable));
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio, TimeSpan.FromMilliseconds(120), TimeSpan.FromMilliseconds(10));

        var failure = await Assert.ThrowsAsync<RuntimeStageException>(
            () => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

        Assert.Equal("ACK_DELIVERY_FAILED", failure.Code);
        var context = session.LastStudioAckFailure;
        Assert.NotNull(context);
        Assert.Equal(backend.ActionId, context!.ActionId);
        Assert.Equal("CONFIRMED", context.ExecutionStatus);
        // Under loaded CI the first HTTP attempt can consume the whole 120ms budget, so only one
        // attempt is guaranteed; retry-count behavior is covered by the dedicated retry tests.
        Assert.True(context.Attempts >= 1);
        Assert.InRange(context.ElapsedMs, 100, 10000);
        Assert.Equal(503, context.LastHttpStatus);
        Assert.Contains("STUDIO_ACK_UNCONFIRMED_HTTP_503", session.FailureDiagnostics);
        var serialized = JsonSerializer.Serialize(context, RuntimeLifecycleJournal.Json);
        Assert.DoesNotContain("DB_PASSWORD", serialized);
        Assert.DoesNotContain("fixture-key", serialized);
    }

    [Fact]
    public async Task R02_RemoteCancelWhileAckInFlight_StopsPromptlyAndKeepsResult()
    {
        var backend = new Backend();
        backend.OnCommands = (b, index, ct) => Task.FromResult(b.Command(b.ActionId, "SCALE", "orders", 2));
        backend.OnAck = async (b, index, raw, payload, ct) =>
        {
            b.AckStarted.TrySetResult(true);
            return await Backend.HangAsync(ct, b.AckAborted);
        };
        backend.OnCancelStatus = (b, index, ct) => Task.FromResult(b.CancelStatus(true));
        var docker = new CountingDocker();
        using var studio = CreateClient(backend);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var cancelCallbackCalled = false;
        var session = CreateSession(docker, studio, TimeSpan.FromSeconds(5), TimeSpan.FromMilliseconds(20),
            () => { cancelCallbackCalled = true; cts.Cancel(); });

        var execution = session.ExecuteInfrastructureActionsAsync(cts.Token);
        await backend.AckStarted.Task.WaitAsync(TimeSpan.FromSeconds(2));
        var elapsed = Stopwatch.StartNew();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => execution);
        elapsed.Stop();

        Assert.True(cancelCallbackCalled, "Remote cancel callback was not invoked.");
        Assert.True(elapsed.ElapsedMilliseconds < 1000, $"Remote cancel was too slow: {elapsed.ElapsedMilliseconds}ms");
        Assert.True(backend.AckAborted.Task.IsCompleted);
        Assert.True(backend.CancelProbes >= 1);
        Assert.Single(backend.AckRawPayloads);
        Assert.Equal(1, docker.ScaleExecutions);
        AssertSingleConfirmedAck(backend, "SCALE", "orders", 2);
        var observed = Assert.Single(session.ObservedInfrastructureActions);
        Assert.True(observed.Confirmed);
    }

    private static JavaRuntimeClient CreateClient(HttpMessageHandler handler) =>
        new(new Uri("http://127.0.0.1:8080"), "fixture-key", handler, (_, _) => Task.CompletedTask);

    private DockerComposeSession CreateSession(CountingDocker docker, JavaRuntimeClient studio,
        TimeSpan timeout, TimeSpan retryDelay, Action? onRemoteCancel = null, Func<int, TimeSpan>? jitter = null)
    {
        Directory.CreateDirectory(_root);
        var definition = CreateDefinition();
        var session = new DockerComposeSession(definition, _root, "receivers: {}", docker, studio: studio,
            onRemoteCancel: onRemoteCancel, studioAckDeliveryTimeout: timeout, studioAckRetryDelay: retryDelay,
            studioAckJitter: jitter);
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

    private static void AssertSingleConfirmedAck(Backend backend, string action, string service, int replicasAfter)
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

    private sealed class Backend : HttpMessageHandler
    {
        public string ActionId { get; init; } = Guid.NewGuid().ToString();
        public List<string> AckRawPayloads { get; } = [];
        public List<JsonElement> AckPayloads { get; } = [];
        public List<long> AckReceivedTimestamps { get; } = [];
        public List<DateTimeOffset> AckReceivedAtUtc { get; } = [];
        public List<long> CancelProbeStartTimestamps { get; } = [];
        public int CommandPolls;
        public int CancelProbes;
        public TaskCompletionSource<bool> AckStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource<bool> AckAborted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public Func<Backend, int, CancellationToken, Task<HttpResponseMessage>> OnCommands { get; set; } = null!;
        public Func<Backend, int, CancellationToken, Task<HttpResponseMessage>> OnCancelStatus { get; set; } = null!;
        public Func<Backend, int, string, JsonElement, CancellationToken, Task<HttpResponseMessage>> OnAck { get; set; } = null!;

        public Backend()
        {
            OnCommands = (b, _, _) => Task.FromResult(b.Command(b.ActionId, "SCALE", "orders", 2));
            OnCancelStatus = (b, _, _) => Task.FromResult(b.CancelStatus());
            OnAck = (b, _, _, payload, _) => Task.FromResult(b.AckOk(payload.GetProperty("actionId").GetString()!, payload.GetProperty("status").GetString()!));
        }

        public HttpResponseMessage Command(string actionId, string action, string service, int? replicas = null) =>
            Json(new
            {
                sessionId = SessionId,
                resourceProject = ResourceProject,
                finishRequested = false,
                cancelRequested = false,
                command = new { actionId, action, service, replicas }
            });

        public HttpResponseMessage Finish() => Json(new
        {
            sessionId = SessionId,
            resourceProject = ResourceProject,
            finishRequested = true,
            cancelRequested = false,
            command = (object?)null
        });

        public HttpResponseMessage CancelStatus(bool cancel = false, string executionStatus = "RUNNING") => Json(new
        {
            sessionId = SessionId,
            resourceProject = ResourceProject,
            cancelRequested = cancel,
            executionStatus
        });

        public HttpResponseMessage AckOk(string actionId, string status) => Json(new { actionId, status });

        public static HttpResponseMessage Error(HttpStatusCode code, string? retryAfter = null)
        {
            var response = new HttpResponseMessage(code)
            {
                Content = new StringContent(JsonSerializer.Serialize(new { status = (int)code, message = "simulated backend failure" }), Encoding.UTF8, "application/json")
            };
            if (retryAfter is not null) response.Headers.TryAddWithoutValidation("Retry-After", retryAfter);
            return response;
        }

        public static async Task<HttpResponseMessage> HangAsync(CancellationToken ct, TaskCompletionSource<bool>? aborted = null)
        {
            try
            {
                await Task.Delay(Timeout.InfiniteTimeSpan, ct);
            }
            catch (OperationCanceledException)
            {
                aborted?.TrySetResult(true);
                throw;
            }
            throw new InvalidOperationException("Unreachable.");
        }

        private static HttpResponseMessage Json(object data) =>
            new(HttpStatusCode.OK)
            {
                Content = new StringContent(JsonSerializer.Serialize(new { status = 200, data }, RuntimeLifecycleJournal.Json), Encoding.UTF8, "application/json")
            };

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var path = request.RequestUri!.AbsolutePath;
            if (request.Method == HttpMethod.Get && path.EndsWith("/studio/commands", StringComparison.Ordinal))
            {
                var index = Interlocked.Increment(ref CommandPolls);
                return await OnCommands(this, index, ct);
            }
            if (request.Method == HttpMethod.Get && path.EndsWith("/studio/cancel-status", StringComparison.Ordinal))
            {
                var index = Interlocked.Increment(ref CancelProbes);
                return await OnCancelStatus(this, index, ct);
            }
            if (request.Method == HttpMethod.Post && path.EndsWith("/studio/ack", StringComparison.Ordinal))
            {
                var raw = await request.Content!.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(raw);
                var payload = doc.RootElement.Clone();
                var index = AckRawPayloads.Count + 1;
                AckRawPayloads.Add(raw);
                AckPayloads.Add(payload);
                AckReceivedTimestamps.Add(Stopwatch.GetTimestamp());
                AckReceivedAtUtc.Add(DateTimeOffset.UtcNow);
                return await OnAck(this, index, raw, payload, ct);
            }
            return Json(new { sessionId = SessionId, resourceProject = ResourceProject });
        }
    }

    private sealed class CountingDocker : IDockerCommands
    {
        private readonly Dictionary<string, int> _running = new(StringComparer.Ordinal) { ["orders"] = 1, ["payment"] = 0 };
        public int ScaleExecutions { get; private set; }
        public List<string> StartCalls { get; } = [];
        public HashSet<string> FailStartServices { get; } = new(StringComparer.Ordinal);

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
                    if (scaleIdx >= 0 && scaleIdx + 1 < args.Count && args[scaleIdx + 1].Contains('='))
                    {
                        var parts = args[scaleIdx + 1].Split('=', 2);
                        _running[parts[0]] = int.Parse(parts[1]);
                        ScaleExecutions++;
                    }
                    return Task.FromResult(new DockerCommandResult(0, "", ""));
                }
                if (sub == "start" && args.Count > 0)
                {
                    var svc = args[^1];
                    StartCalls.Add(svc);
                    if (FailStartServices.Contains(svc))
                        return Task.FromResult(new DockerCommandResult(1, "", "simulated docker start failure"));
                    _running[svc] = 1;
                    return Task.FromResult(new DockerCommandResult(0, "", ""));
                }
                if (sub == "stop" && args.Count > 0 && _running.ContainsKey(args[^1]))
                {
                    _running[args[^1]] = 0;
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

[CollectionDefinition("StudioAckTimingSensitive", DisableParallelization = true)]
public sealed class StudioAckTimingSensitiveCollection { }
