using System.Text;
using System.Text.Json;
using MAVIS.Runner;
using Xunit;

namespace MAVIS.Worker.Tests.Integration;

public sealed class TraceTelemetryV2Tests
{
    [Fact]
    public void CorrelatorKeepsRouteAndMethodButIgnoresRedactedSpanNames()
    {
        var trace = new string('a', 32);
        var json = """
        {"resourceSpans":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"orders"}}]},
          "scopeSpans":[{"spans":[
            {"traceId":"TRACE","spanId":"SPAN1","name":"GET /orders/{id}","kind":2,
             "startTimeUnixNano":"1000","endTimeUnixNano":"5000",
             "attributes":[{"key":"http.request.method","value":{"stringValue":"GET"}},
                           {"key":"http.route","value":{"stringValue":"/orders/{id}"}},
                           {"key":"http.response.status_code","value":{"intValue":"200"}}]},
            {"traceId":"TRACE","spanId":"SPAN2","parentSpanId":"SPAN1","name":"SELECT secret_table WHERE ssn=1","kind":3,
             "startTimeUnixNano":"2000","endTimeUnixNano":"3000",
             "attributes":[{"key":"db.system","value":{"stringValue":"postgresql"}},
                           {"key":"db.operation.name","value":{"stringValue":"SELECT"}}]}
          ]}]}]}
        """.Replace("TRACE", trace).Replace("SPAN1", new string('1', 16)).Replace("SPAN2", new string('2', 16));

        var result = TraceCorrelator.Correlate("s", "m", json, new Dictionary<string, string> { ["orders"] = "model-orders" });

        var server = result.Spans.Single(s => s.SpanId == new string('1', 16));
        Assert.Equal("GET", server.HttpMethod);
        Assert.Equal("/orders/{id}", server.Route);
        Assert.Equal(200, server.HttpStatusCode);
        var db = result.Spans.Single(s => s.SpanId == new string('2', 16));
        Assert.Equal("postgresql SELECT", db.Route);
        Assert.Null(db.HttpMethod);
        Assert.DoesNotContain("ssn", System.Text.Json.JsonSerializer.Serialize(result));
    }

    [Fact]
    public void CorrelatorSurfacesFailedOrphanClientSpanToDownedComposeService()
    {
        var trace = new string('b', 32);
        var failedClientId = new string('3', 16);
        var externalClientId = new string('4', 16);
        var okClientId = new string('5', 16);
        var json = """
        {"resourceSpans":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"payment-service"}}]},
          "scopeSpans":[{"spans":[
            {"traceId":"TRACE","spanId":"FAILED","name":"POST","kind":3,
             "startTimeUnixNano":"1000","endTimeUnixNano":"4000",
             "status":{"code":"STATUS_CODE_ERROR"},
             "attributes":[{"key":"url.full","value":{"stringValue":"http://notification-worker:8080/api/v1/notifications/dispatch"}}]},
            {"traceId":"TRACE","spanId":"EXT","name":"POST","kind":3,
             "startTimeUnixNano":"1000","endTimeUnixNano":"2000",
             "status":{"code":"STATUS_CODE_ERROR"},
             "attributes":[{"key":"url.full","value":{"stringValue":"https://external.example.com/hook"}}]},
            {"traceId":"TRACE","spanId":"OK","name":"GET","kind":3,
             "startTimeUnixNano":"1000","endTimeUnixNano":"2000",
             "status":{"code":"STATUS_CODE_OK"},
             "attributes":[{"key":"server.address","value":{"stringValue":"notification-worker"}}]}
          ]}]}]}
        """
            .Replace("TRACE", trace)
            .Replace("FAILED", failedClientId)
            .Replace("EXT", externalClientId)
            .Replace("OK", okClientId);

        var result = TraceCorrelator.Correlate("s", "m", json, new Dictionary<string, string>
        {
            ["payment-service"] = "model-payment",
            ["notification-worker"] = "model-notification",
        });

        var interaction = Assert.Single(result.Interactions!);
        Assert.Equal("payment-service", interaction.FromService);
        Assert.Equal("notification-worker", interaction.ToService);
        Assert.Equal("model-payment", interaction.FromModelServiceId);
        Assert.Equal("model-notification", interaction.ToModelServiceId);
        Assert.Equal(failedClientId, interaction.ParentSpanId);
        Assert.Equal(failedClientId, interaction.ChildSpanId);
    }

    [Fact]
    public void BudgetOrdersByRotationNameNotMtimeAndStopsAtFirstGap()
    {
        var root = Directory.CreateTempSubdirectory("mavis-trace-budget-").FullName;
        try
        {
            var oldest = Path.Combine(root, "traces-2026-11-20T10-00-00.000.json");
            var older = Path.Combine(root, "traces-2026-11-20T11-00-00.000.json");
            var live = Path.Combine(root, "traces.json");
            File.WriteAllText(oldest, new string('o', 100));
            File.WriteAllText(older, new string('x', 600));
            File.WriteAllText(live, new string('y', 600));
            // docker cp may give the live file the OLDEST mtime; selection must not depend on it.
            File.SetLastWriteTimeUtc(live, DateTime.UtcNow.AddHours(-3));
            File.SetLastWriteTimeUtc(older, DateTime.UtcNow);
            File.SetLastWriteTimeUtc(oldest, DateTime.UtcNow);

            var selected = TraceFileBudget.Select([oldest, older, live], 1000, out var truncated);

            Assert.True(truncated);
            // Newest (live) kept; "older" does not fit, so the small "oldest" must NOT be added after the gap.
            Assert.Equal([live], selected);

            var all = TraceFileBudget.Select([oldest, older, live], 5000, out var notTruncated);
            Assert.False(notTruncated);
            Assert.Equal([oldest, older, live], all);
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task SingleCommandTimeoutIsNotReportedAsSessionTimeout()
    {
        var outcome = await RuntimeSessionLifecycle.RunAsync(new CommandTimeoutBackend(), 30);
        Assert.Equal("Failed", outcome.ExecutionStatus);
        Assert.Contains("COMMAND_TIMED_OUT_AT_DOCKER_UP", outcome.Diagnostics);
        Assert.DoesNotContain(outcome.Diagnostics, d => d.StartsWith("SESSION_TIMED_OUT", StringComparison.Ordinal));
        Assert.Equal("Confirmed", outcome.CleanupStatus);
    }

    private sealed class CommandTimeoutBackend : IRuntimeSessionBackend
    {
        public string Stage => "DOCKER_UP";
        public async Task PrepareAndStartAsync(CancellationToken ct)
        {
            // Mirrors DockerCommands: a per-command timeout token linked to (but not equal to) the session deadline.
            using var perCommand = CancellationTokenSource.CreateLinkedTokenSource(ct);
            perCommand.CancelAfter(TimeSpan.FromMilliseconds(10));
            await Task.Delay(Timeout.Infinite, perCommand.Token);
        }
        public Task WaitUntilReadyAsync(CancellationToken ct) => Task.CompletedTask;
        public Task<HttpScenarioOutcome> ExecuteScenarioAsync(CancellationToken ct) => throw new InvalidOperationException();
        public Task<TraceCorrelationResult?> PreserveEvidenceAsync(CancellationToken ct) => Task.FromResult<TraceCorrelationResult?>(null);
        public Task<bool> CleanupAsync(CancellationToken ct) => Task.FromResult(true);
    }

    [Fact]
    public async Task TailReadDropsPartialFirstLineAndKeepsWholeRecords()
    {
        var path = Path.GetTempFileName();
        try
        {
            var builder = new StringBuilder();
            for (var i = 0; i < 50; i++) builder.Append("{\"line\":").Append(i).Append("}\n");
            await File.WriteAllTextAsync(path, builder.ToString());

            var (text, truncated) = await TraceFileBudget.ReadTailAsync(path, 64, CancellationToken.None);

            Assert.True(truncated);
            var lines = text.Split('\n', StringSplitOptions.RemoveEmptyEntries);
            Assert.NotEmpty(lines);
            Assert.All(lines, line => Assert.StartsWith("{\"line\":", line));
            Assert.EndsWith("{\"line\":49}", lines[^1]);

            var (whole, wholeTruncated) = await TraceFileBudget.ReadTailAsync(path, 1_000_000, CancellationToken.None);
            Assert.False(wholeTruncated);
            Assert.Equal(builder.ToString(), whole);
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void RedactSecretValuesRedactsRawUrlEncodedAndBase64Variants()
    {
        const string secret = "p@ss/word+123";
        var urlEncoded = Uri.EscapeDataString(secret);
        var base64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(secret));
        var log = $"raw={secret} url={urlEncoded} b64={base64} keep=ok";

        var redacted = DockerComposeSession.RedactSecretValues(log, [secret, "ok"]);

        Assert.DoesNotContain(secret, redacted);
        Assert.DoesNotContain(urlEncoded, redacted);
        Assert.DoesNotContain(base64, redacted);
        Assert.Contains("raw=[REDACTED] url=[REDACTED] b64=[REDACTED]", redacted);
    }

    [Fact]
    public async Task InteractiveStudioPublishesBaselineAndPostActionTelemetryForBackToBackActions()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-studio-telem-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080), ["payment"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n  payment:\n    image: payment@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1", ["payment"] = "id-2" },
                "cfg", "scn", project, InteractiveStudio: true);
            var docker = new BackToBackStudioDocker();
            using var handler = new BackToBackStudioHandler(definition);
            using var studio = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler);
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker, studio: studio);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);

            var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

            Assert.Equal(3, actions.Count);
            Assert.Equal(3, handler.AckCount);
            // Baseline + 3 post-action snapshots must never be dropped even when commands fire back-to-back.
            Assert.True(handler.TelemetryCount >= 4, $"Expected >= 4 telemetry frames, got {handler.TelemetryCount}");
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void ServiceGraphScraperComputesPerWindowRpsErrorRateAndHistogramP95()
    {
        var scraper = new PrometheusServiceGraphScraper();
        var scrape1 = """
        # TYPE traces_service_graph_request_total counter
        traces_service_graph_request_total{client="orders",server="payment"} 10
        traces_service_graph_request_failed_total{client="orders",server="payment"} 1
        traces_service_graph_request_server_seconds_bucket{client="orders",server="payment",le="0.01"} 5
        traces_service_graph_request_server_seconds_bucket{client="orders",server="payment",le="0.05"} 9
        traces_service_graph_request_server_seconds_bucket{client="orders",server="payment",le="0.1"} 10
        traces_service_graph_request_server_seconds_bucket{client="orders",server="payment",le="+Inf"} 10
        """;
        // A brand-new edge has no previous counter sample: the first scrape only records the baseline
        // (cumulative totals must not be divided by ~1s and reported as a synthetic spike).
        var baseline = scraper.Update("""
        traces_service_graph_request_total{client="orders",server="payment"} 0
        traces_service_graph_request_failed_total{client="orders",server="payment"} 0
        """, 1.0);
        Assert.Empty(baseline);
        var first = scraper.Update(scrape1, 2.0);
        var edge1 = Assert.Single(first);
        Assert.Equal("orders", edge1.Client);
        Assert.Equal("payment", edge1.Server);
        Assert.Equal(5.0, edge1.Rps);
        Assert.Equal(0.5, edge1.ErrorsPerSec);
        Assert.Equal(10.0, edge1.ErrorRatePercent);
        Assert.NotNull(edge1.P95Ms);
        Assert.InRange(edge1.P95Ms!.Value, 50.0, 100.0);

        // Second scrape 1s later: +20 requests, +4 failed (20%), all within 50ms bucket.
        var scrape2 = """
        traces_service_graph_request_total{client="orders",server="payment"} 30
        traces_service_graph_request_failed_total{client="orders",server="payment"} 5
        traces_service_graph_request_server_seconds_bucket{client="orders",server="payment",le="0.01"} 15
        traces_service_graph_request_server_seconds_bucket{client="orders",server="payment",le="0.05"} 29
        traces_service_graph_request_server_seconds_bucket{client="orders",server="payment",le="0.1"} 30
        traces_service_graph_request_server_seconds_bucket{client="orders",server="payment",le="+Inf"} 30
        """;
        var second = scraper.Update(scrape2, 1.0);
        var edge2 = Assert.Single(second);
        Assert.Equal(20.0, edge2.Rps);
        Assert.Equal(4.0, edge2.ErrorsPerSec);
        Assert.Equal(20.0, edge2.ErrorRatePercent);
        Assert.NotNull(edge2.P95Ms);
        Assert.InRange(edge2.P95Ms!.Value, 10.0, 50.0);
    }

    [Fact]
    public void ServiceGraphScraperFirstObservationIsBaselineWithoutCumulativeRpsSpike()
    {
        var scraper = new PrometheusServiceGraphScraper(["api-gateway", "order-service"]);
        var warm = """
            traces_service_graph_request_total{client="api-gateway",server="order-service"} 5000
            traces_service_graph_request_failed_total{client="api-gateway",server="order-service"} 50
            """;
        // First observation of an edge only records the baseline, even when the counter is already large.
        Assert.Empty(scraper.Update(warm, 1.0));

        var next = """
            traces_service_graph_request_total{client="api-gateway",server="order-service"} 5005
            traces_service_graph_request_failed_total{client="api-gateway",server="order-service"} 50
            """;
        var edge = Assert.Single(scraper.Update(next, 1.0));
        Assert.Equal(5.0, edge.Rps);
        Assert.Equal(0.0, edge.ErrorsPerSec);
        Assert.Equal(0.0, edge.ErrorRatePercent);
        Assert.False(edge.Stale);
    }

    [Fact]
    public void LiveProbePercentileUsesNearestRank()
    {
        var samples = Enumerable.Range(1, 20).Select(x => (double)x).ToArray();
        Assert.Equal(10.0, LiveProbeRunner.Percentile(samples, 0.50));
        Assert.Equal(19.0, LiveProbeRunner.Percentile(samples, 0.95));
        Assert.Equal(20.0, LiveProbeRunner.Percentile(samples, 0.99));
        Assert.Null(LiveProbeRunner.Percentile([], 0.95));
    }

    [Fact]
    public async Task PauseResumeAndThrottleCpuConfirmRealDockerStateAndCpus()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-faults-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                Cpus: 1.0, ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project,
                InfrastructureActions: [
                    new("THROTTLE_CPU", "orders", CpuPercent: 25),
                    new("PAUSE", "orders"),
                    new("RESUME", "orders")
                ]);
            var docker = new FaultActionMockDocker();
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);

            var results = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

            Assert.Equal(3, results.Count);
            Assert.All(results, r => Assert.True(r.Confirmed));
            Assert.Equal("THROTTLE_CPU", results[0].Action);
            Assert.Equal(25, results[0].MetricsAfter["cpuPercent"]!.GetValue<int>());
            Assert.Equal(0.25, results[0].MetricsAfter["targetCpus"]!.GetValue<double>());
            Assert.Equal(25, results[0].MetricsAfter["cpuQuotaDesiredPercent"]!.GetValue<int>());
            Assert.Equal(25.0, results[0].MetricsAfter["cpuQuotaObservedPercent"]!.GetValue<double>());
            Assert.True(results[0].MetricsAfter["cpuQuotaVerified"]!.GetValue<bool>());
            Assert.Contains(docker.Calls, c => c[0] == "inspect");
            Assert.Contains(docker.Calls, c => c[0] == "update" && c.Contains("--cpus") && c.Contains("0.25"));
            Assert.Equal("PAUSE", results[1].Action);
            Assert.Equal(1, results[1].ReplicasBefore);
            Assert.Equal(0, results[1].ReplicasAfter);
            Assert.Equal("RESUME", results[2].Action);
            Assert.Equal(0, results[2].ReplicasBefore);
            Assert.Equal(1, results[2].ReplicasAfter);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task CpuQuotaMismatchAfterThrottleIsNotConfirmed()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-cpu-mismatch-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                Cpus: 1.0, ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project, InfrastructureActions: [new("THROTTLE_CPU", "orders", CpuPercent: 25)]);
            var docker = new FaultActionMockDocker { ReportNanoCpusOverride = 500_000_000 };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);

            var error = await Assert.ThrowsAsync<RuntimeStageException>(() => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

            // 2A: a mismatch is a recorded partial failure, not a pre-result fatal throw.
            Assert.Equal("INFRASTRUCTURE_ACTION_UNCONFIRMED", error.Code);
            var observed = Assert.Single(session.ObservedInfrastructureActions);
            Assert.False(observed.Confirmed);
            Assert.Equal(1, observed.ReplicasBefore);
            Assert.Equal(1, observed.ReplicasAfter);
            Assert.Equal(25, observed.MetricsAfter["cpuQuotaDesiredPercent"]!.GetValue<int>());
            Assert.Equal(50.0, observed.MetricsAfter["cpuQuotaObservedPercent"]!.GetValue<double>());
            Assert.False(observed.MetricsAfter["cpuQuotaVerified"]!.GetValue<bool>());
            Assert.Equal("CPU_QUOTA_MISMATCH", observed.MetricsAfter["cpuQuotaError"]!.GetValue<string>());
            Assert.Contains(docker.Calls, c => c[0] == "inspect");
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task CpuQuotaUpdateFailureAfterThrottleRecordsPartialFailureResult()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-cpu-update-fail-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                Cpus: 1.0, ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project, InfrastructureActions: [new("THROTTLE_CPU", "orders", CpuPercent: 25)]);
            var docker = new FaultActionMockDocker { FailUpdates = true };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);

            var error = await Assert.ThrowsAsync<RuntimeStageException>(() => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

            Assert.Equal("INFRASTRUCTURE_ACTION_UNCONFIRMED", error.Code);
            var observed = Assert.Single(session.ObservedInfrastructureActions);
            Assert.False(observed.Confirmed);
            Assert.Equal(25, observed.MetricsAfter["cpuQuotaDesiredPercent"]!.GetValue<int>());
            Assert.False(observed.MetricsAfter["cpuQuotaVerified"]!.GetValue<bool>());
            Assert.Equal("DOCKER_UPDATE_FAILED", observed.MetricsAfter["cpuQuotaError"]!.GetValue<string>());
            Assert.False(observed.MetricsAfter.TryGetPropertyValue("cpuQuotaObservedPercent", out _));
            Assert.Contains(docker.Calls, c => c[0] == "update" && c.Contains("--cpus") && c.Contains("0.25"));
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task RebalanceCpuUpdateFailureRecordsUnverifiedObservation()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-cpu-rebalance-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                Cpus: 1.0, ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project);
            var docker = new FaultActionMockDocker { FailUpdates = true };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            var flags = System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance;
            typeof(DockerComposeSession).GetField("_directory", flags)!.SetValue(session, dir);
            typeof(DockerComposeSession).GetField("_composeServices", flags)!.SetValue(session, new[] { "orders" });
            typeof(DockerComposeSession).GetField("<SandboxEnforcementConfirmed>k__BackingField", flags)!.SetValue(session, true);

            await session.RebalanceCpuAsync(2.0, 512, CancellationToken.None);

            var observations = typeof(DockerComposeSession).GetField("_cpuQuotaObservations", flags)!.GetValue(session)!;
            var observation = observations.GetType().GetProperty("Item")!.GetValue(observations, new object[] { "orders" })!;
            Assert.False((bool)observation.GetType().GetProperty("Verified")!.GetValue(observation)!);
            Assert.Equal("DOCKER_UPDATE_FAILED", observation.GetType().GetProperty("Error")!.GetValue(observation));
            Assert.Equal(100, observation.GetType().GetProperty("DesiredPercent")!.GetValue(observation));
            Assert.Equal(2.0, observation.GetType().GetProperty("ExpectedCpus")!.GetValue(observation));

            docker.FailUpdates = false;
            await session.RebalanceCpuAsync(2.0, 512, CancellationToken.None);
            Assert.False(observations.GetType().GetMethod("ContainsKey")!.Invoke(observations, new object[] { "orders" }) is true);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void LiveProbeParsesAndClampsDynamicTargetRpsCommands()
    {
        Assert.True(LiveProbeRunner.TryParseTargetRpsCommand("{\"targetRps\":25}", out var rps25));
        Assert.Equal(25, rps25);
        Assert.True(LiveProbeRunner.TryParseTargetRpsCommand("{\"targetRps\":999}", out var clampedHigh));
        Assert.Equal(50, clampedHigh);
        Assert.True(LiveProbeRunner.TryParseTargetRpsCommand("{\"targetRps\":0}", out var clampedLow));
        Assert.Equal(1, clampedLow);
        Assert.False(LiveProbeRunner.TryParseTargetRpsCommand("not-json", out _));
        Assert.False(LiveProbeRunner.TryParseTargetRpsCommand("{}", out _));
    }

    [Fact]
    public void ServiceGraphScraperNormalizesPascalCaseOtelServiceNamesToCanonicalKeys()
    {
        var scraper = new PrometheusServiceGraphScraper(["api-gateway", "fruit-catalog-api"]);
        var exposition = """
            traces_service_graph_request_total{client="ApiGateway",server="FruitCatalog.API"} 10
            traces_service_graph_request_failed_total{client="ApiGateway",server="FruitCatalog.API"} 2
            """;

        scraper.Update("""
            traces_service_graph_request_total{client="ApiGateway",server="FruitCatalog.API"} 0
            traces_service_graph_request_failed_total{client="ApiGateway",server="FruitCatalog.API"} 0
            """, 2.0);
        var edges = scraper.Update(exposition, 2.0);

        var edge = Assert.Single(edges);
        Assert.Equal("api-gateway", edge.Client);
        Assert.Equal("fruit-catalog-api", edge.Server);
        Assert.Equal(20.0, edge.ErrorRatePercent);
    }

    [Fact]
    public void ServiceGraphScraperHandlesCounterAndHistogramResetsAndIdleExpiry()
    {
        var scraper = new PrometheusServiceGraphScraper(["api-gateway", "order-service"], maxStaleScrapes: 2);
        var first = """
            traces_service_graph_request_total{client="api-gateway",server="order-service"} 100
            traces_service_graph_request_failed_total{client="api-gateway",server="order-service"} 5
            traces_service_graph_request_server_seconds_bucket{client="api-gateway",server="order-service",le="0.05"} 80
            traces_service_graph_request_server_seconds_bucket{client="api-gateway",server="order-service",le="0.2"} 100
            traces_service_graph_request_server_seconds_bucket{client="api-gateway",server="order-service",le="+Inf"} 100
            """;
        // First observation records the baseline; no delta is emitted until the next scrape.
        Assert.Empty(scraper.Update(first, 1.0));

        // Simulate OTel Collector restart: counters & buckets reset below prior cumulative totals.
        var afterReset = """
            traces_service_graph_request_total{client="api-gateway",server="order-service"} 10
            traces_service_graph_request_failed_total{client="api-gateway",server="order-service"} 1
            traces_service_graph_request_server_seconds_bucket{client="api-gateway",server="order-service",le="0.01"} 9
            traces_service_graph_request_server_seconds_bucket{client="api-gateway",server="order-service",le="0.02"} 10
            traces_service_graph_request_server_seconds_bucket{client="api-gateway",server="order-service",le="+Inf"} 10
            """;
        var resetEdges = scraper.Update(afterReset, 1.0);
        var resetEdge = Assert.Single(resetEdges);
        Assert.Equal(10.0, resetEdge.Rps);
        Assert.Equal(10.0, resetEdge.ErrorRatePercent);
        Assert.NotNull(resetEdge.P95Ms);
        Assert.InRange(resetEdge.P95Ms!.Value, 0.1, 20.0);

        // Two idle ticks retain cached edge; third idle tick expires to empty; new traffic recovers cleanly.
        Assert.True(Assert.Single(scraper.Update(afterReset, 1.0)).Stale);
        Assert.True(Assert.Single(scraper.Update(afterReset, 1.0)).Stale);
        Assert.Empty(scraper.Update(afterReset, 1.0));

        var resumed = """
            traces_service_graph_request_total{client="api-gateway",server="order-service"} 14
            traces_service_graph_request_failed_total{client="api-gateway",server="order-service"} 1
            traces_service_graph_request_server_seconds_bucket{client="api-gateway",server="order-service",le="0.02"} 14
            traces_service_graph_request_server_seconds_bucket{client="api-gateway",server="order-service",le="+Inf"} 14
            """;
        var resumedEdge = Assert.Single(scraper.Update(resumed, 1.0));
        Assert.Equal(4.0, resumedEdge.Rps);
        Assert.False(resumedEdge.Stale);
    }

    [Fact]
    public void ServiceGraphScraperRetainsSiblingEdgesAcrossStaggeredFlushesAndTransientErrors()
    {
        var scraper = new PrometheusServiceGraphScraper(["api-gateway", "order-service", "cart-service"]);
        var bothActive = """
            traces_service_graph_request_total{client="api-gateway",server="order-service"} 20
            traces_service_graph_request_total{client="order-service",server="cart-service"} 20
            """;
        var zeroBoth = """
            traces_service_graph_request_total{client="api-gateway",server="order-service"} 0
            traces_service_graph_request_total{client="order-service",server="cart-service"} 0
            """;
        Assert.Empty(scraper.Update(zeroBoth, 1.0));
        var initial = scraper.Update(bothActive, 1.0);
        Assert.Equal(2, initial.Count);

        // Only api-gateway->order-service flushes on this tick; order-service->cart-service must stay visible as Stale.
        var onlyGatewayFlushed = """
            traces_service_graph_request_total{client="api-gateway",server="order-service"} 30
            traces_service_graph_request_total{client="order-service",server="cart-service"} 20
            """;
        var staggered = scraper.Update(onlyGatewayFlushed, 1.0);
        Assert.Equal(2, staggered.Count);
        var gw = Assert.Single(staggered, e => e.Client == "api-gateway");
        var cart = Assert.Single(staggered, e => e.Client == "order-service");
        Assert.False(gw.Stale);
        Assert.Equal(10.0, gw.Rps);
        Assert.True(cart.Stale);
        Assert.Equal(20.0, cart.Rps);

        // Transient Prometheus scrape timeout preserves both edges as Stale instead of blinking empty.
        var held = scraper.HoldOnTransientError(1.0);
        Assert.Equal(2, held.Count);
        Assert.All(held, e => Assert.True(e.Stale));
    }

    [Fact]
    public void ServiceGraphScraperHoldsEdgesThatTemporarilyLeaveTheExposition()
    {
        var scraper = new PrometheusServiceGraphScraper(["api-gateway", "order-service"], maxStaleScrapes: 2);
        var baseline = """
            traces_service_graph_request_total{client="api-gateway",server="order-service"} 10
            traces_service_graph_request_failed_total{client="api-gateway",server="order-service"} 0
            """;
        Assert.Empty(scraper.Update(baseline, 1.0));

        var increased = """
            traces_service_graph_request_total{client="api-gateway",server="order-service"} 15
            traces_service_graph_request_failed_total{client="api-gateway",server="order-service"} 0
            """;
        var fresh = Assert.Single(scraper.Update(increased, 1.0));
        Assert.Equal(5.0, fresh.Rps);
        Assert.False(fresh.Stale);

        // The connector evicts a series from the exposition for a tick (store TTL / staggered flush).
        // It must be held as stale for the same bounded grace as an unchanged counter, not blink out.
        var held1 = Assert.Single(scraper.Update("", 1.0));
        Assert.True(held1.Stale);
        Assert.Equal("api-gateway", held1.Client);
        Assert.Equal(5.0, held1.Rps);
        var held2 = Assert.Single(scraper.Update("", 1.0));
        Assert.True(held2.Stale);
        Assert.Empty(scraper.Update("", 1.0));

        // Grace expired. When the series returns with new traffic, only the fresh delta is reported.
        var returned = """
            traces_service_graph_request_total{client="api-gateway",server="order-service"} 20
            traces_service_graph_request_failed_total{client="api-gateway",server="order-service"} 0
            """;
        var resumed = Assert.Single(scraper.Update(returned, 1.0));
        Assert.False(resumed.Stale);
        Assert.Equal(5.0, resumed.Rps);
    }

    [Fact]
    public async Task LiveProbeEmitsFramesAndAppliesDynamicTargetRpsEvenWithSynchronizedBlockingStdin()
    {
        // Regression test: SyncTextReader (Console.In) blocks synchronously on ReadLineAsync; LiveProbeRunner must still emit frames and react to SET_LOAD.
        using var pipe = new BlockingQueueTextReader();
        var syncReader = TextReader.Synchronized(pipe);
        var frames = new System.Collections.Concurrent.ConcurrentQueue<string>();
        using var output = new CallbackTextWriter(line => frames.Enqueue(line));
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(20));

        var envelope = new LiveProbeEnvelope(
            new HttpScenarioDefinition("s1", []),
            new Dictionary<string, Uri>(),
            new Dictionary<string, string>(),
            TargetRps: 5,
            CollectorMetricsUrl: null);

        var runTask = new LiveProbeRunner().RunAsync(envelope, output, cts.Token, syncReader);

        // Wait for first frame with initial targetRps=5 while stdin remains open with no second line yet.
        var deadline = DateTimeOffset.UtcNow.AddSeconds(10);
        string? firstLine = null;
        while (DateTimeOffset.UtcNow < deadline && !frames.TryDequeue(out firstLine))
            await Task.Delay(50);
        Assert.NotNull(firstLine);
        using (var doc = System.Text.Json.JsonDocument.Parse(firstLine!))
            Assert.Equal(5, doc.RootElement.GetProperty("probe").GetProperty("targetRps").GetInt32());

        // Send dynamic SET_LOAD command over the open synchronized stdin.
        pipe.Enqueue("{\"targetRps\":25}");

        var updatedSeen = false;
        deadline = DateTimeOffset.UtcNow.AddSeconds(10);
        while (DateTimeOffset.UtcNow < deadline)
        {
            if (frames.TryDequeue(out var nextLine))
            {
                using var doc = System.Text.Json.JsonDocument.Parse(nextLine);
                if (doc.RootElement.GetProperty("probe").GetProperty("targetRps").GetInt32() == 25)
                {
                    updatedSeen = true;
                    break;
                }
            }
            await Task.Delay(50);
        }
        Assert.True(updatedSeen, "Expected LiveProbeRunner to update targetRps to 25 from open control stdin.");

        cts.Cancel();
        await runTask.WaitAsync(TimeSpan.FromSeconds(3));
    }

    private sealed class BlockingQueueTextReader : TextReader
    {
        private readonly System.Collections.Concurrent.BlockingCollection<string?> _lines = new();
        public void Enqueue(string? line) => _lines.Add(line);
        public override string? ReadLine() => _lines.TryTake(out var line, Timeout.Infinite) ? line : null;
        protected override void Dispose(bool disposing)
        {
            if (disposing) { _lines.CompleteAdding(); _lines.Dispose(); }
            base.Dispose(disposing);
        }
    }

    private sealed class CallbackTextWriter(Action<string> onLine) : TextWriter
    {
        public override Encoding Encoding => Encoding.UTF8;
        public override void WriteLine(string? value) { if (value is not null) onLine(value); }
        public override Task WriteLineAsync(string? value) { if (value is not null) onLine(value); return Task.CompletedTask; }
    }

    [Fact]
    public async Task SetLoadStreamsTargetRpsToInteractiveLiveProbeWithoutRestartingContainers()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-setload-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest, ProbeRps: 5);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project, InteractiveStudio: true);
            var probeStream = new RecordingLineStream();
            var docker = new SetLoadStudioDocker(probeStream);
            using var handler = new SetLoadStudioHandler(definition);
            using var studio = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler);
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker, studio: studio);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);
            var endpoints = (Dictionary<string, Uri>)typeof(DockerComposeSession)
                .GetField("_endpoints", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .GetValue(session)!;
            endpoints["orders"] = new Uri("http://orders:8080");

            var onProbeLine = typeof(DockerComposeSession).GetMethod("OnLiveProbeLine", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
            onProbeLine.Invoke(session, ["""{"probe":{"targetRps":5,"rps":5.0,"requests":10,"errors":0,"errorRatePercent":0.0,"p95Ms":100.0}}"""]);
            _ = Task.Run(async () =>
            {
                await Task.Delay(300);
                onProbeLine.Invoke(session, ["""{"probe":{"targetRps":30,"rps":29.5,"requests":30,"errors":0,"errorRatePercent":0.0,"p95Ms":150.0}}"""]);
            });

            var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

            var setLoad = Assert.Single(actions);
            Assert.True(setLoad.Confirmed);
            Assert.Equal("SET_LOAD", setLoad.Action);
            Assert.Equal(5, setLoad.MetricsBefore["targetRps"]!.GetValue<int>());
            Assert.Equal(30, setLoad.MetricsAfter["targetRps"]!.GetValue<int>());
            Assert.True(setLoad.MetricsAfter["probeTargetVerified"]!.GetValue<bool>());
            var written = Assert.Single(probeStream.WrittenLines);
            Assert.Equal("{\"targetRps\":30}", written);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void HttpScenarioRunnerClientRotatesPooledConnectionsForDockerDnsScaling()
    {
        using var client = HttpScenarioRunner.CreateClient();
        var invokerField = typeof(HttpMessageInvoker).GetField("_handler", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance);
        Assert.NotNull(invokerField);
        var handler = Assert.IsType<SocketsHttpHandler>(invokerField!.GetValue(client));
        Assert.True(handler.PooledConnectionLifetime > TimeSpan.Zero && handler.PooledConnectionLifetime <= TimeSpan.FromSeconds(10));
        Assert.False(handler.AllowAutoRedirect);
        Assert.False(handler.UseProxy);
    }

    [Fact]
    public async Task SetLoadWithoutObservedProbeTargetIsNotConfirmed()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-setload-miss-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest, ProbeRps: 5);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project, InteractiveStudio: true);
            var probeStream = new RecordingLineStream();
            var docker = new SetLoadStudioDocker(probeStream);
            using var handler = new SetLoadStudioHandler(definition) { AckStatus = "FAILED" };
            using var studio = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler);
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker, studio: studio);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);
            var endpoints = (Dictionary<string, Uri>)typeof(DockerComposeSession)
                .GetField("_endpoints", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .GetValue(session)!;
            endpoints["orders"] = new Uri("http://orders:8080");
            var onProbeLine = typeof(DockerComposeSession).GetMethod("OnLiveProbeLine", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
            // Only the old target is observed; no post-action frame with targetRps=30 arrives.
            onProbeLine.Invoke(session, ["""{"probe":{"targetRps":5,"rps":5.0,"requests":10,"errors":0,"errorRatePercent":0.0,"p95Ms":100.0}}"""]);

            var results = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

            var observed = Assert.Single(results);
            Assert.False(observed.Confirmed);
            Assert.False(observed.MetricsAfter["probeTargetVerified"]!.GetValue<bool>());
            Assert.Equal("TARGET_RPS_NOT_OBSERVED", observed.MetricsAfter["probeTargetError"]!.GetValue<string>());
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task LiveProbeMetricsAfterCapturesWarmProbeFrameForSetLoad()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-warmprobe-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest, ProbeRps: 15);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project, InteractiveStudio: true);
            var probeStream = new RecordingLineStream();
            var docker = new SetLoadStudioDocker(probeStream);
            using var handler = new SetLoadStudioHandler(definition);
            using var studio = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler);
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker, studio: studio);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);
            var endpoints = (Dictionary<string, Uri>)typeof(DockerComposeSession)
                .GetField("_endpoints", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .GetValue(session)!;
            endpoints["orders"] = new Uri("http://orders:8080");
            var onProbeLine = typeof(DockerComposeSession).GetMethod("OnLiveProbeLine", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
            onProbeLine.Invoke(session, ["""{"probe":{"targetRps":15,"rps":15.0,"requests":15,"errors":0,"errorRatePercent":0.0,"p95Ms":120.5}}"""]);
            using var warm = new WarmProbeInjector(session, onProbeLine);
            // The probe-stream write is the SET_LOAD side effect: once the target command is written, inject warm frames.
            probeStream.OnLine = _ => warm.Start("""{"probe":{"targetRps":30,"rps":29.5,"requests":30,"errors":2,"errorRatePercent":6.67,"p95Ms":410.25}}""");
            IReadOnlyList<RuntimeInfrastructureActionResult> actions;
            try
            {
                actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);
            }
            finally
            {
                warm.Dispose();
            }


            var setLoad = Assert.Single(actions);
            Assert.True(setLoad.Confirmed);
            Assert.Equal("LIVE_PROBE", setLoad.MetricsBefore["metricSource"]!.GetValue<string>());
            Assert.Equal(120.5, setLoad.MetricsBefore["p95LatencyMs"]!.GetValue<double>());
            Assert.Equal("LIVE_PROBE", setLoad.MetricsAfter["metricSource"]!.GetValue<string>());
            Assert.Equal(410.25, setLoad.MetricsAfter["p95LatencyMs"]!.GetValue<double>());
            Assert.Equal(6.67, setLoad.MetricsAfter["errorRatePercent"]!.GetValue<double>());
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task LiveProbeMetricsAfterCapturesWarmProbeFrameForStartRecovery()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-start-probe-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["payment"] = new("java", 8082) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest, ProbeRps: 5);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  payment:\n    image: payment@sha256:{digest}\n",
                profile, new("s1", [new("req", "payment", "GET", "/payments", 200)]),
                new Dictionary<string, string> { ["payment"] = "id-1" },
                "cfg", "scn", project, InteractiveStudio: true);
            var stream = new RecordingLineStream();
            var docker = new StartRecoveryStudioDocker(stream);
            var handler = new StartRecoveryStudioHandler(definition);
            using var studio = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler);
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker, studio: studio);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);
            var endpoints = (Dictionary<string, Uri>)typeof(DockerComposeSession)
                .GetField("_endpoints", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .GetValue(session)!;
            endpoints["payment"] = new Uri("http://payment:8082");
            var onProbeLine = typeof(DockerComposeSession).GetMethod("OnLiveProbeLine", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
            onProbeLine.Invoke(session, ["""{"probe":{"targetRps":5,"rps":5.0,"requests":10,"errors":10,"errorRatePercent":100.0,"p95Ms":840.0}}"""]);
            using var warm = new WarmProbeInjector(session, onProbeLine);
            // Inject the warm LIVE_PROBE stream only after the START side effect runs; no wall-clock race with warmProbeBefore.
            docker.OnStart = () => warm.Start("""{"probe":{"targetRps":5,"rps":5.0,"requests":10,"errors":0,"errorRatePercent":0.0,"p95Ms":42.5}}""");
            IReadOnlyList<RuntimeInfrastructureActionResult> actions;
            try
            {
                actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);
            }
            finally
            {
                warm.Dispose();
            }

            var started = Assert.Single(actions);
            Assert.True(started.Confirmed);
            Assert.Equal("START", started.Action);
            Assert.Equal(0, started.ReplicasBefore);
            Assert.Equal(1, started.ReplicasAfter);
            Assert.Equal("LIVE_PROBE", started.MetricsBefore["metricSource"]!.GetValue<string>());
            Assert.Equal(100.0, started.MetricsBefore["errorRatePercent"]!.GetValue<double>());
            Assert.Equal("LIVE_PROBE", started.MetricsAfter["metricSource"]!.GetValue<string>());
            Assert.Equal(0.0, started.MetricsAfter["errorRatePercent"]!.GetValue<double>());
            Assert.Equal(42.5, started.MetricsAfter["p95LatencyMs"]!.GetValue<double>());
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task LiveProbeMetricsAfterCapturesWarmProbeFrameForThrottleCpu()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-cpu-probe-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["payment"] = new("java", 8082) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest, ProbeRps: 15);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  payment:\n    image: payment@sha256:{digest}\n",
                profile, new("s1", [new("req", "payment", "GET", "/payments", 200)]),
                new Dictionary<string, string> { ["payment"] = "id-1" },
                "cfg", "scn", project, InteractiveStudio: true);
            var stream = new RecordingLineStream();
            var docker = new StartRecoveryStudioDocker(stream, initialRunning: 1);
            var handler = new StartRecoveryStudioHandler(definition, action: "THROTTLE_CPU", cpuPercent: 100);
            using var studio = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler);
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker, studio: studio);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);
            var endpoints = (Dictionary<string, Uri>)typeof(DockerComposeSession)
                .GetField("_endpoints", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .GetValue(session)!;
            endpoints["payment"] = new Uri("http://payment:8082");
            var onProbeLine = typeof(DockerComposeSession).GetMethod("OnLiveProbeLine", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
            onProbeLine.Invoke(session, ["""{"probe":{"targetRps":15,"rps":15.0,"requests":30,"errors":0,"errorRatePercent":0.0,"p95Ms":680.0}}"""]);
            using var warm = new WarmProbeInjector(session, onProbeLine);
            // Warm stream starts when the CPU update runs (after warmProbeBefore is captured); deterministic post-action frame.
            docker.OnCpuUpdate = () => warm.Start("""{"probe":{"targetRps":15,"rps":15.0,"requests":30,"errors":0,"errorRatePercent":0.0,"p95Ms":74.0}}""");
            IReadOnlyList<RuntimeInfrastructureActionResult> actions;
            try
            {
                actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);
            }
            finally
            {
                warm.Dispose();
            }


            var restored = Assert.Single(actions);
            Assert.True(restored.Confirmed);
            Assert.Equal("THROTTLE_CPU", restored.Action);
            Assert.Equal(100, restored.MetricsAfter["cpuPercent"]!.GetValue<int>());
            Assert.Equal("LIVE_PROBE", restored.MetricsBefore["metricSource"]!.GetValue<string>());
            Assert.Equal(680.0, restored.MetricsBefore["p95LatencyMs"]!.GetValue<double>());
            Assert.Equal("LIVE_PROBE", restored.MetricsAfter["metricSource"]!.GetValue<string>());
            Assert.Equal(74.0, restored.MetricsAfter["p95LatencyMs"]!.GetValue<double>());
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    /// <summary>
    /// Deterministic replacement for the old Task.Run + Task.Delay warm-probe injection: started from a fake
    /// side-effect hook on its own thread, so CI thread-pool jitter can never miss WaitForWarmProbeAfterAsync window.
    /// </summary>
    private sealed class WarmProbeInjector : IDisposable
    {
        private readonly CancellationTokenSource _cts = new();
        private readonly Action<string> _inject;
        private Thread? _thread;
        private bool _disposed;

        public WarmProbeInjector(DockerComposeSession session, System.Reflection.MethodInfo onProbeLine)
        {
            _inject = frame => onProbeLine.Invoke(session, [frame]);
        }

        public void Start(string frame)
        {
            if (_thread is not null) return;
            _thread = new Thread(() =>
            {
                while (!_cts.IsCancellationRequested)
                {
                    try { _inject(frame); } catch { return; }
                    Thread.Sleep(100);
                }
            }) { IsBackground = true };
            _thread.Start();
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            _cts.Cancel();
            _thread?.Join(2000);
            _cts.Dispose();
        }
    }

    private sealed class StartRecoveryStudioDocker(ILineStreamHandle stream, int initialRunning = 0) : IDockerCommands
    {
        private int _running = initialRunning;
        private long _nanoCpus = 1_000_000_000;
        private readonly TaskCompletionSource _readinessChecked = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public Task ReadinessChecked => _readinessChecked.Task;
        public Action? OnStart { get; set; }
        public Action? OnCpuUpdate { get; set; }

        public Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string workingDirectory, int timeoutSeconds, CancellationToken ct)
        {
            if (args[0] == "compose")
            {
                if (args.Contains("start")) { _running = 1; OnStart?.Invoke(); return Task.FromResult(new DockerCommandResult(0, "")); }
                if (args.Contains("ps"))
                {
                    var fmtIdx = args.ToList().IndexOf("--format");
                    var fmt = fmtIdx >= 0 ? args[fmtIdx + 1] : "";
                    var state = _running > 0 ? "running" : "exited";
                    return Task.FromResult(new DockerCommandResult(0,
                        fmt.Contains("{{.Service}}", StringComparison.Ordinal) ? $"payment|payment-1|{state}\n" : $"payment-1|{state}\n"));
                }
            }
            if (args[0] == "update")
            {
                var idx = args.ToList().IndexOf("--cpus");
                if (idx >= 0 && idx + 1 < args.Count && double.TryParse(args[idx + 1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var cpus))
                    _nanoCpus = (long)Math.Round(cpus * 1_000_000_000.0);
                OnCpuUpdate?.Invoke();
                return Task.FromResult(new DockerCommandResult(0, ""));
            }
            if (args[0] == "inspect")
            {
                var line = $"{_nanoCpus}|0|0|{(_running > 0).ToString().ToLowerInvariant()}";
                return Task.FromResult(new DockerCommandResult(0, string.Join("\n", Enumerable.Repeat(line, Math.Max(1, args.Count - 3)))));
            }
            return Task.FromResult(new DockerCommandResult(0, ""));
        }

        public Task<ILineStreamHandle?> StartInteractiveLineStreamAsync(IReadOnlyList<string> args, string workingDirectory, string initialLine, Action<string> onLine, CancellationToken ct)
            => Task.FromResult<ILineStreamHandle?>(stream);

        public Task<DockerCommandResult> RunWithInputAsync(IReadOnlyList<string> args, string workingDirectory, int timeoutSeconds, string input, CancellationToken ct)
        {
            _readinessChecked.TrySetResult();
            var outcome = new HttpScenarioOutcome("s1", "Passed",
                [new HttpStepOutcome("req", "Passed", 200, new string('1', 32), new string('2', 16), 9)]);
            var json = System.Text.Json.JsonSerializer.Serialize(outcome, new System.Text.Json.JsonSerializerOptions { PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase });
            return Task.FromResult(new DockerCommandResult(0, json));
        }
    }

    private sealed class StartRecoveryStudioHandler(RuntimeRunDefinition definition, string action = "START", int? cpuPercent = null) : HttpMessageHandler
    {
        private int _acked;
        private readonly string _actionId = Guid.NewGuid().ToString();
        private readonly TaskCompletionSource _commandDelivered = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public Task CommandDelivered => _commandDelivered.Task;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var route = request.RequestUri!.Segments.Last();
            object data = route switch
            {
                "commands" => NextCommand(),
                "telemetry" => new { definition.SessionId, definition.ResourceProject },
                _ => Acknowledge()
            };
            var body = System.Text.Json.JsonSerializer.Serialize(new { status = 200, data }, RuntimeLifecycleJournal.Json);
            return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.OK)
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json")
            });
        }

        private object Acknowledge()
        {
            _acked++;
            return new { actionId = _actionId, status = "CONFIRMED" };
        }

        private object NextCommand()
        {
            if (_acked >= 1)
                return new { definition.SessionId, definition.ResourceProject, finishRequested = true, command = (object?)null };
            _commandDelivered.TrySetResult();
            return new
            {
                definition.SessionId,
                definition.ResourceProject,
                finishRequested = false,
                command = new { actionId = _actionId, action, service = "payment", replicas = (int?)null, cpuPercent, targetRps = (int?)null }
            };
        }
    }

    private sealed class RecordingLineStream : ILineStreamHandle
    {
        public List<string> WrittenLines { get; } = [];
        public Action<string>? OnLine { get; set; }
        public Task WriteLineAsync(string line, CancellationToken ct) { WrittenLines.Add(line); OnLine?.Invoke(line); return Task.CompletedTask; }
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class SetLoadStudioDocker(ILineStreamHandle stream) : IDockerCommands
    {
        public Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string workingDirectory, int timeoutSeconds, CancellationToken ct)
        {
            if (args[0] == "compose" && args.Contains("ps"))
            {
                var fmtIdx = args.ToList().IndexOf("--format");
                var fmt = fmtIdx >= 0 ? args[fmtIdx + 1] : "";
                return Task.FromResult(new DockerCommandResult(0,
                    fmt.Contains("{{.Service}}", StringComparison.Ordinal) ? "orders|orders-1|running\n" : "orders-1|running\n"));
            }
            return Task.FromResult(new DockerCommandResult(0, ""));
        }

        public Task<ILineStreamHandle?> StartInteractiveLineStreamAsync(IReadOnlyList<string> args, string workingDirectory, string initialLine, Action<string> onLine, CancellationToken ct)
            => Task.FromResult<ILineStreamHandle?>(stream);

        public Task<DockerCommandResult> RunWithInputAsync(IReadOnlyList<string> args, string workingDirectory, int timeoutSeconds, string input, CancellationToken ct)
        {
            var outcome = new HttpScenarioOutcome("s1", "Passed",
                [new HttpStepOutcome("req", "Passed", 200, new string('1', 32), new string('2', 16), 4)]);
            var json = System.Text.Json.JsonSerializer.Serialize(outcome, new System.Text.Json.JsonSerializerOptions { PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase });
            return Task.FromResult(new DockerCommandResult(0, json));
        }
    }

    private sealed class SetLoadStudioHandler(RuntimeRunDefinition definition) : HttpMessageHandler
    {
        private int _acked;
        private readonly string _actionId = Guid.NewGuid().ToString();
        public string AckStatus { get; set; } = "CONFIRMED";
        private object Acknowledge() => new { actionId = _actionId, status = _acked++ == 0 ? AckStatus : "CONFIRMED" };

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var route = request.RequestUri!.Segments.Last();
            object data = route switch
            {
                "commands" => _acked >= 1
                    ? new { definition.SessionId, definition.ResourceProject, finishRequested = true, command = (object?)null }
                    : new
                    {
                        definition.SessionId,
                        definition.ResourceProject,
                        finishRequested = false,
                        command = new { actionId = _actionId, action = "SET_LOAD", service = "orders", replicas = (int?)null, cpuPercent = (int?)null, targetRps = (int?)30 }
                    },
                "telemetry" => new { definition.SessionId, definition.ResourceProject },
                _ => Acknowledge()
            };
            var body = System.Text.Json.JsonSerializer.Serialize(new { status = 200, data }, RuntimeLifecycleJournal.Json);
            return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.OK)
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json")
            });
        }
    }

    [Fact]
    public async Task UnhealthyReplicaBlocksActionConfirmation()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-healthy-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                Cpus: 1.0, ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project, InfrastructureActions: [new("THROTTLE_CPU", "orders", CpuPercent: 50)]);
            var docker = new FaultActionMockDocker { Health = "unhealthy" };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);

            var error = await Assert.ThrowsAsync<RuntimeStageException>(() => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

            Assert.Equal("INFRASTRUCTURE_ACTION_UNCONFIRMED", error.Code);
            var observed = Assert.Single(session.ObservedInfrastructureActions);
            Assert.False(observed.Confirmed);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task OptionalPostActionObservationFailureIsWarningNotActionFailure()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-observation-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                Cpus: 1.0, ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project, InfrastructureActions: [new("THROTTLE_CPU", "orders", CpuPercent: 50)]);
            var docker = new FaultActionMockDocker { FailWorkloadAfterCalls = 0 };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);
            typeof(DockerComposeSession).GetField("_scenario", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, new HttpScenarioOutcome("s1", "Passed",
                    [new HttpStepOutcome("req", "Passed", 200, new string('1', 32), new string('2', 16), 4)]));

            var results = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

            var action = Assert.Single(results);
            Assert.True(action.Confirmed);
            Assert.True(action.MetricsAfter["cpuQuotaVerified"]!.GetValue<bool>());
            var warnings = action.MetricsAfter["observationWarnings"]!.AsArray();
            Assert.Contains(warnings, w => w!.GetValue<string>() == "WORKLOAD_OBSERVATION_SCENARIO_CONTAINER_FAILED");
            // LIVE-08: auxiliary probe failure is a warning, not an execution/verification failure.
            Assert.Equal("VERIFIED", action.VerificationStatus);
            Assert.Equal("VERIFIED", action.MetricsAfter["verificationStatus"]!.GetValue<string>());
            Assert.Contains("WORKLOAD_OBSERVATION_SCENARIO_CONTAINER_FAILED", action.Warnings!);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task SetEnvReadinessFailureRestoresPreviousOverride()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-rollback-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var v1 = "orders@sha256:" + digest;
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest,
                AllowedEnvKeys: new Dictionary<string, IReadOnlyList<string>> { ["orders"] = ["FEATURE_FAST_CHECKOUT"] });
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: {v1}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project,
                InfrastructureActions: [new("SET_ENV", "orders", EnvKey: "FEATURE_FAST_CHECKOUT", EnvValue: "true$1")]);
            var docker = new FaultActionMockDocker { FailReadinessCalls = 1 };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);
            typeof(DockerComposeSession).GetField("_originalPinnedImages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, new Dictionary<string, string> { ["orders"] = v1 });
            typeof(DockerComposeSession).GetField("_readinessTimeoutSeconds", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, 1);

            var error = await Assert.ThrowsAsync<RuntimeStageException>(() => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

            Assert.Equal("INFRASTRUCTURE_ACTION_UNCONFIRMED", error.Code);
            var action = Assert.Single(session.ObservedInfrastructureActions);
            Assert.False(action.Confirmed);
            Assert.Equal("RESTORED", action.MetricsAfter["rollbackStatus"]!.GetValue<string>());
            Assert.True(action.MetricsAfter["rollbackEnvVerified"]!.GetValue<bool>());
            Assert.Equal(v1, action.MetricsAfter["preChangeImage"]!.GetValue<string>());
            Assert.Equal(1, action.MetricsAfter["preChangeReplicas"]!.GetValue<int>());
            Assert.Equal(100, action.MetricsAfter["preChangeCpuPercent"]!.GetValue<int>());
            Assert.Equal("NOT_VERIFIED", action.VerificationStatus);
            var overrideText = await File.ReadAllTextAsync(Path.Combine(dir, "action-override.json"));
            Assert.DoesNotContain("FEATURE_FAST_CHECKOUT", overrideText);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task T15_ReplicaCrashDuringReadinessIsNotConfirmed()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-t15-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project, InfrastructureActions: [new("SCALE", "orders", Replicas: 2)]);
            var docker = new BackToBackStudioDocker { DropOneReplicaAfterReadiness = true };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);

            var error = await Assert.ThrowsAsync<RuntimeStageException>(() => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

            Assert.Equal("INFRASTRUCTURE_ACTION_UNCONFIRMED", error.Code);
            var action = Assert.Single(session.ObservedInfrastructureActions);
            Assert.False(action.Confirmed);
            Assert.Equal(1, action.ReplicasAfter);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task SwapVersionReadinessFailureRestoresPreviousImageOverride()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-swap-rollback-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var v1 = "orders@sha256:" + digest;
            var v2 = "orders@sha256:" + new string('b', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest,
                AlternateImages: new Dictionary<string, string> { ["orders"] = v2 });
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: {v1}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project, InfrastructureActions: [new("SWAP_VERSION", "orders", TargetImage: v2)]);
            var docker = new FaultActionMockDocker { FailReadinessCalls = 1 };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);
            typeof(DockerComposeSession).GetField("_originalPinnedImages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, new Dictionary<string, string> { ["orders"] = v1 });
            typeof(DockerComposeSession).GetField("_readinessTimeoutSeconds", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, 1);

            var error = await Assert.ThrowsAsync<RuntimeStageException>(() => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

            Assert.Equal("INFRASTRUCTURE_ACTION_UNCONFIRMED", error.Code);
            var action = Assert.Single(session.ObservedInfrastructureActions);
            Assert.False(action.Confirmed);
            Assert.Equal("RESTORED", action.MetricsAfter["rollbackStatus"]!.GetValue<string>());
            var overrideText = await File.ReadAllTextAsync(Path.Combine(dir, "action-override.json"));
            Assert.DoesNotContain(v2, overrideText);
            Assert.True(docker.Calls.Count(c => c.Contains("up")) >= 2);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task T12_PauseResumeExactContainerSetIsConfirmed()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-t12-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project,
                InfrastructureActions: [new("PAUSE", "orders"), new("RESUME", "orders")]);
            var docker = new PauseSubsetDocker();
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.SetValue(session, dir);

            var results = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

            Assert.Equal(2, results.Count);
            Assert.All(results, r => Assert.True(r.Confirmed));
            Assert.All(results, r => Assert.Equal("VERIFIED", r.VerificationStatus));
            Assert.All(results, r => Assert.Empty(r.Warnings!));
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task T12_PauseSubsetIsNotConfirmed()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-t12-subset-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest);
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project, InfrastructureActions: [new("PAUSE", "orders")]);
            var docker = new PauseSubsetDocker { PauseDropsOneReplica = true };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.SetValue(session, dir);

            var error = await Assert.ThrowsAsync<RuntimeStageException>(() => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

            Assert.Equal("INFRASTRUCTURE_ACTION_UNCONFIRMED", error.Code);
            var observed = Assert.Single(session.ObservedInfrastructureActions);
            Assert.False(observed.Confirmed);
            Assert.Equal("NOT_VERIFIED", observed.VerificationStatus);
            Assert.Equal(2, observed.MetricsAfter["pausedReplicas"]!.GetValue<int>());
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task T13_SetEnvRecreateFailureRollsBackAndRecordsExecutionFailure()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-t13-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var v1 = "orders@sha256:" + digest;
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest,
                AllowedEnvKeys: new Dictionary<string, IReadOnlyList<string>> { ["orders"] = ["FEATURE_FAST_CHECKOUT"] });
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: {v1}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project,
                InfrastructureActions: [new("SET_ENV", "orders", EnvKey: "FEATURE_FAST_CHECKOUT", EnvValue: "true")]);
            var docker = new FaultActionMockDocker { FailUpCalls = 1 };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.SetValue(session, dir);
            typeof(DockerComposeSession).GetField("_originalPinnedImages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.SetValue(session, new Dictionary<string, string> { ["orders"] = v1 });
            typeof(DockerComposeSession).GetField("_readinessTimeoutSeconds", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.SetValue(session, 1);

            var error = await Assert.ThrowsAsync<RuntimeStageException>(() => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

            Assert.Equal("INFRASTRUCTURE_ACTION_UNCONFIRMED", error.Code);
            var action = Assert.Single(session.ObservedInfrastructureActions);
            Assert.False(action.Confirmed);
            Assert.Equal("EXECUTION_FAILED", action.VerificationStatus);
            Assert.Contains("RECREATE_FAILED", action.Warnings!);
            Assert.Equal("RESTORED", action.MetricsAfter["rollbackStatus"]!.GetValue<string>());
            Assert.True(action.MetricsAfter["rollbackEnvVerified"]!.GetValue<bool>());
            Assert.Equal(v1, action.MetricsAfter["preChangeImage"]!.GetValue<string>());
            Assert.Equal(2, docker.UpCalls);
            var overrideText = await File.ReadAllTextAsync(Path.Combine(dir, "action-override.json"));
            Assert.DoesNotContain("FEATURE_FAST_CHECKOUT", overrideText);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task T20_CancelDuringSetEnvRecreateSkipsRollbackRecreate()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-t20-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var v1 = "orders@sha256:" + digest;
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest,
                AllowedEnvKeys: new Dictionary<string, IReadOnlyList<string>> { ["orders"] = ["FEATURE_FAST_CHECKOUT"] });
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: {v1}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project,
                InfrastructureActions: [new("SET_ENV", "orders", EnvKey: "FEATURE_FAST_CHECKOUT", EnvValue: "true")]);
            using var cts = new CancellationTokenSource();
            var docker = new FaultActionMockDocker { CancelOnFirstUp = cts };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.SetValue(session, dir);
            typeof(DockerComposeSession).GetField("_originalPinnedImages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.SetValue(session, new Dictionary<string, string> { ["orders"] = v1 });

            await Assert.ThrowsAsync<OperationCanceledException>(() => session.ExecuteInfrastructureActionsAsync(cts.Token));

            Assert.Equal(1, docker.UpCalls);
            Assert.Empty(session.ObservedInfrastructureActions);
            var overrideText = await File.ReadAllTextAsync(Path.Combine(dir, "action-override.json"));
            Assert.DoesNotContain("FEATURE_FAST_CHECKOUT", overrideText);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task SetEnvAndSwapVersionEnforceAllowlistsAndWriteActionOverrideFile()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-envswap-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var v1 = "orders@sha256:" + new string('a', 64);
            var v2 = "orders@sha256:" + new string('b', 64);
            var unauthorized = "evil@sha256:" + new string('c', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + new string('a', 64), "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + new string('a', 64),
                AllowedEnvKeys: new Dictionary<string, IReadOnlyList<string>> { ["orders"] = ["FEATURE_FAST_CHECKOUT"] },
                AlternateImages: new Dictionary<string, string> { ["orders"] = v2 });
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: {v1}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project,
                InfrastructureActions: [
                    new("SET_ENV", "orders", EnvKey: "FEATURE_FAST_CHECKOUT", EnvValue: "true$1"),
                    new("SWAP_VERSION", "orders", TargetImage: v2)
                ]);
            var docker = new FaultActionMockDocker();
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);
            typeof(DockerComposeSession).GetField("_originalPinnedImages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, new Dictionary<string, string> { ["orders"] = v1 });

            var results = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

            Assert.Equal(2, results.Count);
            Assert.All(results, r => Assert.True(r.Confirmed));
            Assert.Equal("FEATURE_FAST_CHECKOUT", results[0].MetricsAfter["envKey"]!.GetValue<string>());
            Assert.True(results[0].MetricsAfter["envVerified"]!.GetValue<bool>());
            Assert.Equal(v2, results[1].MetricsAfter["image"]!.GetValue<string>());
            Assert.True(results[1].MetricsAfter["imageVerified"]!.GetValue<bool>());
            Assert.Equal(v2, results[1].MetricsAfter["imageObserved"]!.GetValue<string>());
            var overrideText = await File.ReadAllTextAsync(Path.Combine(dir, "action-override.json"));
            Assert.Contains("true$$1", overrideText);
            Assert.Contains(v2, overrideText);
            Assert.Contains(docker.Calls, c => c.Contains("action-override.json", StringComparer.OrdinalIgnoreCase) || c.Any(a => a.EndsWith("action-override.json", StringComparison.OrdinalIgnoreCase)));

            // Reject reserved OTEL_* key and unlisted alternate image
            var badEnvDef = definition with { InfrastructureActions = [new("SET_ENV", "orders", EnvKey: "OTEL_EXPORTER", EnvValue: "http://evil")] };
            var badEnvSession = new DockerComposeSession(badEnvDef, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.SetValue(badEnvSession, dir);
            var ex1 = await Assert.ThrowsAsync<RuntimeStageException>(() => badEnvSession.ExecuteInfrastructureActionsAsync(CancellationToken.None));
            Assert.Equal("ENV_OVERRIDE_INVALID", ex1.Code);

            // Reject dangerous runtime env var (NODE_OPTIONS) and missing allowlist
            var nodeOptsDef = definition with { InfrastructureActions = [new("SET_ENV", "orders", EnvKey: "NODE_OPTIONS", EnvValue: "--inspect")] };
            var nodeOptsSession = new DockerComposeSession(nodeOptsDef, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.SetValue(nodeOptsSession, dir);
            var exNode = await Assert.ThrowsAsync<RuntimeStageException>(() => nodeOptsSession.ExecuteInfrastructureActionsAsync(CancellationToken.None));
            Assert.Equal("ENV_OVERRIDE_INVALID", exNode.Code);

            var noAllowlistDef = definition with
            {
                Profile = profile with { AllowedEnvKeys = null },
                InfrastructureActions = [new("SET_ENV", "orders", EnvKey: "FEATURE_FAST_CHECKOUT", EnvValue: "true")]
            };
            var noAllowlistSession = new DockerComposeSession(noAllowlistDef, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.SetValue(noAllowlistSession, dir);
            var exNoAllow = await Assert.ThrowsAsync<RuntimeStageException>(() => noAllowlistSession.ExecuteInfrastructureActionsAsync(CancellationToken.None));
            Assert.Equal("ENV_OVERRIDE_INVALID", exNoAllow.Code);

            var badSwapDef = definition with { InfrastructureActions = [new("SWAP_VERSION", "orders", TargetImage: unauthorized)] };
            var badSwapSession = new DockerComposeSession(badSwapDef, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.SetValue(badSwapSession, dir);
            var ex2 = await Assert.ThrowsAsync<RuntimeStageException>(() => badSwapSession.ExecuteInfrastructureActionsAsync(CancellationToken.None));
            Assert.Equal("SWAP_IMAGE_INVALID", ex2.Code);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task SetEnvMissingObservedValueIsNotConfirmed()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-env-mismatch-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var v1 = "orders@sha256:" + new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + new string('a', 64), "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + new string('a', 64),
                AllowedEnvKeys: new Dictionary<string, IReadOnlyList<string>> { ["orders"] = ["FEATURE_FAST_CHECKOUT"] });
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: {v1}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project, InfrastructureActions: [new("SET_ENV", "orders", EnvKey: "FEATURE_FAST_CHECKOUT", EnvValue: "true$1")]);
            var docker = new FaultActionMockDocker { ReportEnvMissing = true };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);

            var error = await Assert.ThrowsAsync<RuntimeStageException>(() => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

            Assert.Equal("INFRASTRUCTURE_ACTION_UNCONFIRMED", error.Code);
            var observed = Assert.Single(session.ObservedInfrastructureActions);
            Assert.False(observed.Confirmed);
            Assert.False(observed.MetricsAfter["envVerified"]!.GetValue<bool>());
            Assert.Equal("ENV_MISMATCH", observed.MetricsAfter["envError"]!.GetValue<string>());
            Assert.False(observed.MetricsAfter.ContainsKey("envObserved"));
            // LIVE-06: a digest/env verification failure also rolls back to the pre-change config.
            Assert.Equal("RESTORED", observed.MetricsAfter["rollbackStatus"]!.GetValue<string>());
            Assert.True(observed.MetricsAfter["rollbackEnvVerified"]!.GetValue<bool>());
            Assert.Equal("NOT_VERIFIED", observed.VerificationStatus);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task SwapVersionImageMismatchIsNotConfirmed()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-swap-mismatch-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var v1 = "orders@sha256:" + new string('a', 64);
            var v2 = "orders@sha256:" + new string('b', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + new string('a', 64), "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + new string('a', 64),
                AlternateImages: new Dictionary<string, string> { ["orders"] = v2 });
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: {v1}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project, InfrastructureActions: [new("SWAP_VERSION", "orders", TargetImage: v2)]);
            var docker = new FaultActionMockDocker { ReportImageOverride = v1 };
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, dir);
            typeof(DockerComposeSession).GetField("_originalPinnedImages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .SetValue(session, new Dictionary<string, string> { ["orders"] = v1 });

            var error = await Assert.ThrowsAsync<RuntimeStageException>(() => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

            Assert.Equal("INFRASTRUCTURE_ACTION_UNCONFIRMED", error.Code);
            var observed = Assert.Single(session.ObservedInfrastructureActions);
            Assert.False(observed.Confirmed);
            Assert.False(observed.MetricsAfter["imageVerified"]!.GetValue<bool>());
            Assert.Equal(v1, observed.MetricsAfter["imageObserved"]!.GetValue<string>());
            Assert.Equal("IMAGE_MISMATCH", observed.MetricsAfter["imageError"]!.GetValue<string>());
            Assert.Equal("RESTORED", observed.MetricsAfter["rollbackStatus"]!.GetValue<string>());
            Assert.True(observed.MetricsAfter["rollbackImageVerified"]!.GetValue<bool>());
            Assert.Equal(v1, observed.MetricsAfter["preChangeImage"]!.GetValue<string>());
            Assert.Equal("NOT_VERIFIED", observed.VerificationStatus);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task DeterministicSeedHookRunsOnceAfterReadinessBeforeInitialStop()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-seed-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var dir = Path.Combine(root, project);
        Directory.CreateDirectory(dir);
        try
        {
            var digest = new string('a', 64);
            var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest,
                SeedHook: new SeedHookProfile("orders", "POST", "/internal/seed", 200));
            var definition = new RuntimeRunDefinition("s1", "m1", "snap1", "prof1",
                $"services:\n  orders:\n    image: orders@sha256:{digest}\n",
                profile, new("s1", [new("req", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "id-1" },
                "cfg", "scn", project);
            var inputs = new List<string>();
            var docker = new SeedHookDocker(inputs);
            var session = new DockerComposeSession(definition, root, "receivers: {}", docker);
            typeof(DockerComposeSession).GetField("_directory", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.SetValue(session, dir);
            var endpoints = (Dictionary<string, Uri>)typeof(DockerComposeSession)
                .GetField("_endpoints", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.GetValue(session)!;
            endpoints["orders"] = new Uri("http://orders:8080");
            endpoints["mavis-collector"] = new Uri("http://mavis-collector:13133");

            await session.WaitUntilReadyAsync(CancellationToken.None);

            Assert.Equal(2, inputs.Count); // 1 = readiness probe, 2 = studio-seed hook
            Assert.Contains("/internal/seed", inputs[1]);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    private sealed class SeedHookDocker(List<string> inputs) : IDockerCommands
    {
        public Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string workingDirectory, int timeoutSeconds, CancellationToken ct)
            => Task.FromResult(new DockerCommandResult(0, ""));

        public Task<DockerCommandResult> RunWithInputAsync(IReadOnlyList<string> args, string workingDirectory, int timeoutSeconds, string input, CancellationToken ct)
        {
            inputs.Add(input);
            var outcome = new HttpScenarioOutcome("s1", "Passed",
                [new HttpStepOutcome("seed", "Passed", 200, new string('1', 32), new string('2', 16), 3)]);
            var json = System.Text.Json.JsonSerializer.Serialize(outcome, new System.Text.Json.JsonSerializerOptions { PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase });
            return Task.FromResult(new DockerCommandResult(0, json));
        }
    }

    private sealed class FaultActionMockDocker : IDockerCommands
    {
        private string _state = "running";
        private long _nanoCpus = 1_000_000_000;
        private string _image = "orders@sha256:" + new string('a', 64);
        private readonly Dictionary<string, string> _environment = new(StringComparer.Ordinal);
        public bool FailUpdates { get; set; }
        public long? ReportNanoCpusOverride { get; set; }
        public string? ReportImageOverride { get; set; }
        public bool ReportEnvMissing { get; set; }
        public string Health { get; set; } = "healthy";
        public int? FailWorkloadAfterCalls { get; set; }
        private int _workloadCalls;
        public int FailReadinessCalls { get; set; }
        public int FailUpCalls { get; set; }
        public CancellationTokenSource? CancelOnFirstUp { get; set; }
        public int UpCalls { get; private set; }
        private int _readinessFailures;
        private static readonly string DefaultImage = "orders@sha256:" + new string('a', 64);
        public List<IReadOnlyList<string>> Calls { get; } = [];

        public Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string workingDirectory, int timeoutSeconds, CancellationToken ct)
        {
            Calls.Add(args);
            if (args[0] == "update")
            {
                if (FailUpdates) return Task.FromResult(new DockerCommandResult(1, "", "simulated update failure"));
                var idx = args.ToList().IndexOf("--cpus");
                if (idx >= 0 && idx + 1 < args.Count && double.TryParse(args[idx + 1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var cpus))
                    _nanoCpus = (long)Math.Round(cpus * 1_000_000_000.0);
                return Task.FromResult(new DockerCommandResult(0, ""));
            }
            if (args[0] == "inspect")
            {
                if (args.Count > 2 && args[2].Contains("Config.Env", StringComparison.Ordinal))
                {
                    var entries = ReportEnvMissing ? new List<string>() : _environment.Select(kv => kv.Key + "=" + kv.Value).ToList();
                    var envLine = JsonSerializer.Serialize(entries);
                    return Task.FromResult(new DockerCommandResult(0, string.Join("\n", Enumerable.Repeat(envLine, Math.Max(1, args.Count - 3)))));
                }
                if (args.Count > 2 && args[2].Contains("Config.Image", StringComparison.Ordinal))
                {
                    var image = ReportImageOverride ?? _image;
                    return Task.FromResult(new DockerCommandResult(0, string.Join("\n", Enumerable.Repeat(image, Math.Max(1, args.Count - 3)))));
                }
                var reported = ReportNanoCpusOverride ?? _nanoCpus;
                var line = $"{reported}|0|0|{(_state == "running").ToString().ToLowerInvariant()}";
                var count = Math.Max(1, args.Count - 3);
                return Task.FromResult(new DockerCommandResult(0, string.Join("\n", Enumerable.Repeat(line, count))));
            }
            if (args[0] == "compose")
            {
                if (args.Contains("up"))
                {
                    UpCalls++;
                    if (CancelOnFirstUp is not null && UpCalls == 1)
                    {
                        CancelOnFirstUp.Cancel();
                        throw new OperationCanceledException(ct);
                    }
                    if (UpCalls <= FailUpCalls) return Task.FromResult(new DockerCommandResult(1, "", "simulated up failure"));
                    _state = "running";
                    var overridePath = Path.Combine(workingDirectory, "action-override.json");
                    if (File.Exists(overridePath))
                    {
                        try
                        {
                            using var overrideDoc = JsonDocument.Parse(File.ReadAllText(overridePath));
                            if (overrideDoc.RootElement.TryGetProperty("services", out var services)
                                && services.TryGetProperty("orders", out var orders))
                            {
                                // Faithful Compose merge: no image/environment in the action override
                                // means the base pinned image / no action env applies (rollback state).
                                _image = orders.TryGetProperty("image", out var imageNode) && imageNode.ValueKind == JsonValueKind.String
                                    ? imageNode.GetString() ?? DefaultImage : DefaultImage;
                                _environment.Clear();
                                if (orders.TryGetProperty("environment", out var envNode) && envNode.ValueKind == JsonValueKind.Object)
                                {
                                    foreach (var pair in envNode.EnumerateObject())
                                        _environment[pair.Name] = (pair.Value.GetString() ?? "").Replace("$$", "$", StringComparison.Ordinal);
                                }
                            }
                            else
                            {
                                _image = DefaultImage;
                                _environment.Clear();
                            }
                        }
                        catch (JsonException) { }
                    }
                    else
                    {
                        _image = DefaultImage;
                        _environment.Clear();
                    }
                    return Task.FromResult(new DockerCommandResult(0, ""));
                }
                if (args.Contains("ps")) return Task.FromResult(new DockerCommandResult(0, $"orders-1|{_state}|{Health}\n"));
                if (args.Contains("pause")) { _state = "paused"; return Task.FromResult(new DockerCommandResult(0, "")); }
                if (args.Contains("unpause")) { _state = "running"; return Task.FromResult(new DockerCommandResult(0, "")); }
            }
            return Task.FromResult(new DockerCommandResult(0, ""));
        }

        public Task<DockerCommandResult> RunWithInputAsync(IReadOnlyList<string> args, string workingDirectory, int timeoutSeconds, string input, CancellationToken ct)
        {
            _workloadCalls++;
            if (FailWorkloadAfterCalls is int threshold && _workloadCalls > threshold)
                return Task.FromResult(new DockerCommandResult(1, "", "simulated observation failure"));
            if (_readinessFailures < FailReadinessCalls)
            {
                _readinessFailures++;
                var failed = new HttpScenarioOutcome("s1", "Failed",
                    [new HttpStepOutcome("ready", "Failed", 503, new string('1', 32), new string('2', 16), 4)]);
                var fjson = System.Text.Json.JsonSerializer.Serialize(failed, new System.Text.Json.JsonSerializerOptions { PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase });
                return Task.FromResult(new DockerCommandResult(0, fjson));
            }
            var outcome = new HttpScenarioOutcome("s1", "Passed",
                [new HttpStepOutcome("req", "Passed", 200, new string('1', 32), new string('2', 16), 4)]);
            var json = System.Text.Json.JsonSerializer.Serialize(outcome, new System.Text.Json.JsonSerializerOptions { PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase });
            return Task.FromResult(new DockerCommandResult(0, json));
        }
    }

    private sealed class PauseSubsetDocker : IDockerCommands
    {
        private readonly string[] _ids = ["orders-1", "orders-2", "orders-3"];
        private readonly Dictionary<string, string> _states = new(StringComparer.Ordinal)
        { ["orders-1"] = "running", ["orders-2"] = "running", ["orders-3"] = "running" };
        public bool PauseDropsOneReplica { get; set; }

        public Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string workingDirectory, int timeoutSeconds, CancellationToken ct)
        {
            if (args[0] == "compose" && args.Contains("ps"))
                return Task.FromResult(new DockerCommandResult(0, string.Join("\n", _ids.Select(id => $"{id}|{_states[id]}|healthy")) + "\n"));
            if (args[0] == "compose" && args.Contains("pause"))
            {
                foreach (var id in _ids.Take(PauseDropsOneReplica ? 2 : _ids.Length)) _states[id] = "paused";
                return Task.FromResult(new DockerCommandResult(0, ""));
            }
            if (args[0] == "compose" && args.Contains("unpause"))
            {
                foreach (var id in _ids) _states[id] = "running";
                return Task.FromResult(new DockerCommandResult(0, ""));
            }
            return Task.FromResult(new DockerCommandResult(0, ""));
        }

        public Task<DockerCommandResult> RunWithInputAsync(IReadOnlyList<string> args, string workingDirectory, int timeoutSeconds, string input, CancellationToken ct)
        {
            var outcome = new HttpScenarioOutcome("s1", "Passed",
                [new HttpStepOutcome("ready", "Passed", 200, new string('1', 32), new string('2', 16), 4)]);
            var json = System.Text.Json.JsonSerializer.Serialize(outcome, new System.Text.Json.JsonSerializerOptions { PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase });
            return Task.FromResult(new DockerCommandResult(0, json));
        }
    }

    private sealed class BackToBackStudioDocker : IDockerCommands
    {
        private readonly Dictionary<string, int> _running = new(StringComparer.Ordinal) { ["orders"] = 1, ["payment"] = 1 };
        public bool DropOneReplicaAfterReadiness { get; set; }
        private bool _droppedAfterReadiness;

        public Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string workingDirectory, int timeoutSeconds, CancellationToken ct)
        {
            if (args[0] == "compose")
            {
                var sub = args.FirstOrDefault(a => a is "ps" or "stop" or "start" or "up" or "logs" or "cp");
                if (sub == "ps")
                {
                    var fmtIdx = args.ToList().IndexOf("--format");
                    var fmt = fmtIdx >= 0 ? args[fmtIdx + 1] : "";
                    if (fmt.Contains("{{.Service}}", StringComparison.Ordinal))
                    {
                        var all = _running.SelectMany(kv => kv.Value > 0
                            ? Enumerable.Range(1, kv.Value).Select(i => $"{kv.Key}|{kv.Key}-{i}|running")
                            : [$"{kv.Key}|{kv.Key}-1|exited"]);
                        return Task.FromResult(new DockerCommandResult(0, string.Join("\n", all)));
                    }
                    var svc = args[^1];
                    var cnt = _running.GetValueOrDefault(svc);
                    var lines = cnt > 0
                        ? Enumerable.Range(1, cnt).Select(i => $"{svc}-{i}|running")
                        : [$"{svc}-1|exited"];
                    return Task.FromResult(new DockerCommandResult(0, string.Join("\n", lines)));
                }
                if (sub == "stop") { _running[args[^1]] = 0; return Task.FromResult(new DockerCommandResult(0, "")); }
                if (sub == "start") { _running[args[^1]] = 1; return Task.FromResult(new DockerCommandResult(0, "")); }
                if (sub == "up")
                {
                    var idx = args.ToList().IndexOf("--scale");
                    if (idx >= 0) { var p = args[idx + 1].Split('='); _running[p[0]] = int.Parse(p[1]); }
                    return Task.FromResult(new DockerCommandResult(0, ""));
                }
            }
            return Task.FromResult(new DockerCommandResult(0, ""));
        }

        public Task<DockerCommandResult> RunWithInputAsync(IReadOnlyList<string> args, string workingDirectory, int timeoutSeconds, string input, CancellationToken ct)
        {
            if (DropOneReplicaAfterReadiness && !_droppedAfterReadiness)
            {
                _droppedAfterReadiness = true;
                _running["orders"] = Math.Max(0, _running["orders"] - 1);
            }
            var outcome = new HttpScenarioOutcome("s1", "Passed",
                [new HttpStepOutcome("req", "Passed", 200, new string('1', 32), new string('2', 16), 5)]);
            var json = System.Text.Json.JsonSerializer.Serialize(outcome, new System.Text.Json.JsonSerializerOptions { PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase });
            return Task.FromResult(new DockerCommandResult(0, json));
        }
    }

    private sealed class BackToBackStudioHandler(RuntimeRunDefinition definition) : HttpMessageHandler
    {
        public int AckCount;
        public int TelemetryCount;
        private readonly string[] _ids = [Guid.NewGuid().ToString(), Guid.NewGuid().ToString(), Guid.NewGuid().ToString()];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var route = request.RequestUri!.Segments.Last();
            object data;
            if (route == "commands")
            {
                data = AckCount >= 3
                    ? new { definition.SessionId, definition.ResourceProject, finishRequested = true, command = (object?)null }
                    : new
                    {
                        definition.SessionId,
                        definition.ResourceProject,
                        finishRequested = false,
                        command = new
                        {
                            actionId = _ids[AckCount],
                            action = new[] { "STOP", "START", "SCALE" }[AckCount],
                            service = AckCount == 2 ? "orders" : "payment",
                            replicas = AckCount == 2 ? (int?)2 : null
                        }
                    };
            }
            else if (route == "telemetry")
            {
                Interlocked.Increment(ref TelemetryCount);
                data = new { definition.SessionId, definition.ResourceProject };
            }
            else
            {
                data = new { actionId = _ids[AckCount++], status = "CONFIRMED" };
            }
            var body = System.Text.Json.JsonSerializer.Serialize(new { status = 200, data }, RuntimeLifecycleJournal.Json);
            return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.OK)
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json")
            });
        }
    }
}
