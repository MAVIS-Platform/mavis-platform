using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace MAVIS.Runner;

public sealed record LiveProbeEnvelope(
    HttpScenarioDefinition Scenario,
    IReadOnlyDictionary<string, Uri> Endpoints,
    IReadOnlyDictionary<string, string> Secrets,
    int TargetRps = 1,
    string? CollectorMetricsUrl = "http://mavis-collector:8889/metrics");

public sealed record LiveProbeRouteMetrics(
    string StepId,
    string Service,
    string Method,
    string Path,
    double Rps,
    int Requests,
    int Errors,
    double ErrorRatePercent,
    double? P50Ms,
    double? P95Ms,
    double? P99Ms);

public sealed record LiveProbeMetrics(
    int TargetRps,
    double Rps,
    int Requests,
    int Errors,
    double ErrorRatePercent,
    double? P50Ms,
    double? P95Ms,
    double? P99Ms,
    IReadOnlyList<LiveProbeRouteMetrics> Routes);

public sealed record ServiceGraphEdgeMetrics(
    string Client,
    string Server,
    double Rps,
    double ErrorsPerSec,
    double ErrorRatePercent,
    double? P95Ms,
    bool Stale = false);

public sealed record LiveProbeFrame(
    DateTimeOffset ObservedAt,
    LiveProbeMetrics Probe,
    IReadOnlyList<ServiceGraphEdgeMetrics> ServiceGraph);

/// <summary>
/// Runs inside the isolated sandbox network to generate bounded read-only GET/HEAD traffic
/// and scrape OTel Collector Prometheus servicegraph metrics, emitting one NDJSON frame per second.
/// </summary>
public sealed class LiveProbeRunner
{
    private sealed record Sample(HttpScenarioStep Step, double ElapsedMs, bool Passed);

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    public async Task RunAsync(LiveProbeEnvelope envelope, TextWriter output, CancellationToken ct, TextReader? controlInput = null)
    {
        var currentTargetRps = Math.Clamp(envelope.TargetRps, 1, 50);
        var safeSteps = envelope.Scenario.Steps
            .Where(step => step.Method is "GET" or "HEAD" && envelope.Endpoints.ContainsKey(step.Service))
            .ToArray();
        using var client = HttpScenarioRunner.CreateClient();
        var samples = new ConcurrentQueue<Sample>();
        var scraper = new PrometheusServiceGraphScraper(envelope.Endpoints.Keys);
        using var inFlight = new SemaphoreSlim(32);

        // Run on a dedicated worker thread so even a synchronized TextReader (like Console.In) can never block load/emit startup.
        var controlTask = controlInput is not null
            ? Task.Run(() => ReadControlLoopAsync(controlInput, next => Volatile.Write(ref currentTargetRps, next), ct), CancellationToken.None)
            : Task.CompletedTask;

        var loadTask = safeSteps.Length > 0
            ? RunLoadLoopAsync(client, safeSteps, envelope.Endpoints, envelope.Secrets, () => Volatile.Read(ref currentTargetRps), inFlight, samples, ct)
            : Task.CompletedTask;

        try
        {
            using var emitTimer = new PeriodicTimer(TimeSpan.FromSeconds(1));
            var lastEmit = Stopwatch.StartNew();
            while (await emitTimer.WaitForNextTickAsync(ct))
            {
                var windowSeconds = Math.Max(0.2, lastEmit.Elapsed.TotalSeconds);
                lastEmit.Restart();
                var drained = new List<Sample>();
                while (samples.TryDequeue(out var s)) drained.Add(s);

                var activeTargetRps = Volatile.Read(ref currentTargetRps);
                var probe = AggregateProbe(activeTargetRps, windowSeconds, safeSteps, drained);
                var edges = await ScrapeServiceGraphAsync(client, envelope.CollectorMetricsUrl, scraper, windowSeconds, ct);
                var frame = new LiveProbeFrame(DateTimeOffset.UtcNow, probe, edges);
                await output.WriteLineAsync(JsonSerializer.Serialize(frame, JsonOptions));
                await output.FlushAsync(ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
        }
        finally
        {
            try { await loadTask; } catch (OperationCanceledException) { }
            try { await controlTask.WaitAsync(TimeSpan.FromMilliseconds(250)); } catch { }
        }
    }

    public static bool TryParseTargetRpsCommand(string line, out int targetRps)
    {
        targetRps = 0;
        if (string.IsNullOrWhiteSpace(line) || line.Length > 512) return false;
        try
        {
            using var doc = JsonDocument.Parse(line);
            if (doc.RootElement.ValueKind == JsonValueKind.Object
                && doc.RootElement.TryGetProperty("targetRps", out var prop)
                && prop.TryGetInt32(out var parsed))
            {
                targetRps = Math.Clamp(parsed, 1, 50);
                return true;
            }
        }
        catch (JsonException) { }
        return false;
    }

    private static async Task ReadControlLoopAsync(TextReader controlInput, Action<int> onTargetRps, CancellationToken ct)
    {
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var line = await controlInput.ReadLineAsync(ct);
                if (line is null) return; // EOF (e.g. non-interactive stdin closed after envelope).
                if (TryParseTargetRpsCommand(line, out var nextRps))
                    onTargetRps(nextRps);
            }
        }
        catch (OperationCanceledException) { }
        catch (IOException) { }
    }

    private static async Task RunLoadLoopAsync(
        HttpClient client,
        HttpScenarioStep[] steps,
        IReadOnlyDictionary<string, Uri> endpoints,
        IReadOnlyDictionary<string, string> secrets,
        Func<int> getTargetRps,
        SemaphoreSlim inFlight,
        ConcurrentQueue<Sample> samples,
        CancellationToken ct)
    {
        using var ticker = new PeriodicTimer(TimeSpan.FromMilliseconds(20));
        var clock = Stopwatch.StartNew();
        // Fire all configured probe routes together on startup (up to 4) so all live edges warm up in one wave.
        var tokens = (double)Math.Min(steps.Length, 4);
        var index = 0;
        while (await ticker.WaitForNextTickAsync(ct))
        {
            var elapsed = clock.Elapsed.TotalSeconds;
            clock.Restart();
            var targetRps = Math.Clamp(getTargetRps(), 1, 50);
            var maxBurst = Math.Max(2.0, targetRps * 0.25);
            tokens = tokens > maxBurst ? tokens : Math.Min(maxBurst, tokens + elapsed * targetRps);
            while (tokens >= 1.0)
            {
                tokens -= 1.0;
                if (!inFlight.Wait(0)) break; // Backpressure: never pile up unbounded tasks if services stall.
                var step = steps[index++ % steps.Length];
                _ = SendOneAsync(client, step, endpoints[step.Service], secrets, inFlight, samples, ct);
            }
        }
    }

    private static async Task SendOneAsync(
        HttpClient client,
        HttpScenarioStep step,
        Uri baseUri,
        IReadOnlyDictionary<string, string> secrets,
        SemaphoreSlim inFlight,
        ConcurrentQueue<Sample> samples,
        CancellationToken ct)
    {
        var watch = Stopwatch.StartNew();
        var passed = false;
        try
        {
            var trace = ActivityTraceId.CreateRandom().ToHexString();
            var span = ActivitySpanId.CreateRandom().ToHexString();
            using var request = new HttpRequestMessage(new HttpMethod(step.Method), new Uri(baseUri, step.Path));
            request.Headers.TryAddWithoutValidation("traceparent", $"00-{trace}-{span}-01");
            foreach (var h in step.Headers ?? new Dictionary<string, string>())
                if (!h.Key.Equals("Host", StringComparison.OrdinalIgnoreCase) && !h.Key.Equals("traceparent", StringComparison.OrdinalIgnoreCase))
                    request.Headers.TryAddWithoutValidation(h.Key, h.Value);
            foreach (var h in step.SecretHeaders ?? new Dictionary<string, string>())
                if (secrets.TryGetValue(h.Value, out var val)) request.Headers.TryAddWithoutValidation(h.Key, val);
            foreach (var h in step.EnvHeaders ?? [])
                if (secrets.TryGetValue(h.Reference, out var val)) request.Headers.TryAddWithoutValidation(h.Name, val);

            using var reqCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            reqCts.CancelAfter(TimeSpan.FromSeconds(3));
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, reqCts.Token);
            // Drain bounded body so keep-alive connections are cleanly reused.
            await using var stream = await response.Content.ReadAsStreamAsync(reqCts.Token);
            var buf = new byte[4096];
            var total = 0;
            while (total < 262_144)
            {
                var n = await stream.ReadAsync(buf, reqCts.Token);
                if (n <= 0) break;
                total += n;
            }
            var code = (int)response.StatusCode;
            passed = step.AllowClientError ? code is >= 200 and < 500 : code == step.ExpectedStatus;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            inFlight.Release();
            return;
        }
        catch (Exception ex)
        {
            if (Environment.GetEnvironmentVariable("MAVIS_RUNNER_DEBUG") == "1")
            {
                Console.Error.WriteLine($"[LiveProbe] Request to {step.Service}{step.Path} failed: {ex.Message}");
            }
            passed = false;
        }
        finally
        {
            watch.Stop();
        }
        samples.Enqueue(new Sample(step, watch.Elapsed.TotalMilliseconds, passed));
        inFlight.Release();
    }

    private static LiveProbeMetrics AggregateProbe(int targetRps, double windowSeconds, HttpScenarioStep[] steps, List<Sample> drained)
    {
        var allLatencies = drained.Select(s => s.ElapsedMs).Order().ToArray();
        var total = drained.Count;
        var errors = drained.Count(s => !s.Passed);
        var routes = new List<LiveProbeRouteMetrics>(steps.Length);
        foreach (var step in steps)
        {
            var group = drained.Where(s => s.Step.Id == step.Id).ToList();
            var lats = group.Select(s => s.ElapsedMs).Order().ToArray();
            var reqs = group.Count;
            var errs = group.Count(s => !s.Passed);
            routes.Add(new LiveProbeRouteMetrics(
                step.Id, step.Service, step.Method, step.Path,
                Math.Round(reqs / windowSeconds, 2),
                reqs, errs,
                reqs > 0 ? Math.Round(100.0 * errs / reqs, 2) : 0.0,
                Percentile(lats, 0.50), Percentile(lats, 0.95), Percentile(lats, 0.99)));
        }
        return new LiveProbeMetrics(
            targetRps,
            Math.Round(total / windowSeconds, 2),
            total, errors,
            total > 0 ? Math.Round(100.0 * errors / total, 2) : 0.0,
            Percentile(allLatencies, 0.50),
            Percentile(allLatencies, 0.95),
            Percentile(allLatencies, 0.99),
            routes);
    }

    private static async Task<IReadOnlyList<ServiceGraphEdgeMetrics>> ScrapeServiceGraphAsync(
        HttpClient client, string? metricsUrl, PrometheusServiceGraphScraper scraper, double windowSeconds, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(metricsUrl)) return [];
        try
        {
            using var scrapeCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            scrapeCts.CancelAfter(TimeSpan.FromMilliseconds(1500));
            var text = await client.GetStringAsync(metricsUrl, scrapeCts.Token);
            return scraper.Update(text, windowSeconds);
        }
        catch (Exception ex)
        {
            if (Environment.GetEnvironmentVariable("MAVIS_RUNNER_DEBUG") == "1")
            {
                Console.Error.WriteLine($"[LiveProbe] Service graph scrape failed: {ex.Message}");
            }
            return scraper.HoldOnTransientError(windowSeconds);
        }
    }

    public static double? Percentile(double[] sorted, double q)
    {
        if (sorted.Length == 0) return null;
        var index = Math.Clamp((int)Math.Ceiling(sorted.Length * q) - 1, 0, sorted.Length - 1);
        return Math.Round(sorted[index], 2);
    }
}

/// <summary>
/// Parses Prometheus cumulative counters/histograms from OTel servicegraph connector and computes per-window edge deltas.
/// </summary>
public sealed class PrometheusServiceGraphScraper
{
    private readonly Dictionary<string, string> _canonicalByNormalized = new(StringComparer.Ordinal);
    private readonly HashSet<string> _canonicalExact = new(StringComparer.Ordinal);

    private readonly int _maxStaleScrapes;

    public PrometheusServiceGraphScraper(IEnumerable<string>? canonicalServices = null, int maxStaleScrapes = 6)
    {
        _maxStaleScrapes = Math.Max(0, maxStaleScrapes);
        if (canonicalServices is null) return;
        var ambiguous = new HashSet<string>(StringComparer.Ordinal);
        foreach (var svc in canonicalServices)
        {
            if (string.IsNullOrWhiteSpace(svc)) continue;
            var trimmed = svc.Trim();
            _canonicalExact.Add(trimmed);
            var norm = NormalizeKey(trimmed);
            if (norm.Length == 0) continue;
            if (!_canonicalByNormalized.TryAdd(norm, trimmed)) ambiguous.Add(norm);
        }
        foreach (var dup in ambiguous) _canonicalByNormalized.Remove(dup);
    }

    private string ResolveService(string value)
    {
        if (_canonicalExact.Contains(value)) return value;
        return _canonicalByNormalized.TryGetValue(NormalizeKey(value), out var canonical) ? canonical : value;
    }

    private static string NormalizeKey(string value) =>
        new string(value.Where(char.IsLetterOrDigit).Select(char.ToLowerInvariant).ToArray());

    private sealed class EdgeCounters
    {
        public double Total;
        public double Failed;
        public Dictionary<double, double> ServerBuckets { get; } = new();
        public Dictionary<double, double> ClientBuckets { get; } = new();
    }

    private static readonly Regex MetricLine = new(
        @"^([a-zA-Z_:][a-zA-Z0-9_:]*)\{([^}]*)\}\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[+-]?Inf|NaN)",
        RegexOptions.Compiled | RegexOptions.NonBacktracking);

    private static readonly Regex LabelPair = new(
        @"([a-zA-Z_][a-zA-Z0-9_]*)=""((?:\\.|[^""\\])*)""",
        RegexOptions.Compiled | RegexOptions.NonBacktracking);

    private sealed class EdgeState
    {
        public EdgeCounters? Previous;
        public ServiceGraphEdgeMetrics? LastMetric;
        public double AccumulatedWindowSeconds;
        public int UnchangedScrapes;
    }

    private readonly Dictionary<(string Client, string Server), EdgeState> _edgeStates = new();

    public IReadOnlyList<ServiceGraphEdgeMetrics> Update(string expositionText, double windowSeconds)
    {
        var current = Parse(expositionText);
        var duration = Math.Max(0.2, windowSeconds);
        var results = new List<ServiceGraphEdgeMetrics>();

        // Track staleness per edge so an async/staggered OTel batch flush on one service
        // never wipes out active sibling edges that flush 2-5s later.
        foreach (var (key, cur) in current.OrderBy(kv => kv.Key.Client, StringComparer.Ordinal).ThenBy(kv => kv.Key.Server, StringComparer.Ordinal))
        {
            if (!_edgeStates.TryGetValue(key, out var state))
            {
                state = new EdgeState();
                _edgeStates[key] = state;
            }
            var prev = state.Previous;
            if (prev is null)
            {
                // Prometheus counters are cumulative since the collector started; a brand-new edge has no
                // previous sample to diff against. Record the baseline and skip this tick instead of dividing
                // the whole accumulated total by ~1s (which fabricates a huge first-window RPS spike).
                state.Previous = cur;
                state.AccumulatedWindowSeconds = 0.0;
                state.UnchangedScrapes = 0;
                continue;
            }
            var reset = cur.Total < prev.Total || cur.Failed < prev.Failed;
            var deltaTotal = reset ? Math.Max(0.0, cur.Total) : Math.Max(0.0, cur.Total - prev.Total);
            var deltaFailed = reset ? Math.Max(0.0, cur.Failed) : Math.Max(0.0, cur.Failed - prev.Failed);

            if (deltaTotal > 0.0 || deltaFailed > 0.0)
            {
                var effectiveDuration = state.AccumulatedWindowSeconds + duration;
                var buckets = cur.ServerBuckets.Count > 0 ? cur.ServerBuckets : cur.ClientBuckets;
                var prevBuckets = reset ? null : (cur.ServerBuckets.Count > 0 ? prev?.ServerBuckets : prev?.ClientBuckets);
                var p95Seconds = HistogramQuantile(buckets, prevBuckets, 0.95);
                var rps = Math.Round(deltaTotal / effectiveDuration, 2);
                var errPerSec = Math.Round(deltaFailed / effectiveDuration, 2);
                var errPct = deltaTotal > 0.0 ? Math.Round(100.0 * deltaFailed / deltaTotal, 2) : 0.0;
                var metric = new ServiceGraphEdgeMetrics(
                    key.Client, key.Server, rps, errPerSec, errPct,
                    p95Seconds is double s ? Math.Round(s * 1000.0, 2) : null);
                state.Previous = cur;
                state.LastMetric = metric;
                state.AccumulatedWindowSeconds = 0.0;
                state.UnchangedScrapes = 0;
                results.Add(metric);
                continue;
            }

            state.UnchangedScrapes++;
            if (state.UnchangedScrapes <= _maxStaleScrapes && state.LastMetric is not null)
            {
                state.AccumulatedWindowSeconds += duration;
                results.Add(state.LastMetric with { Stale = true });
            }
            else
            {
                state.Previous = cur;
                state.LastMetric = null;
                state.AccumulatedWindowSeconds = 0.0;
                state.UnchangedScrapes = 0;
            }
        }

        // The servicegraph connector evicts an idle series from its store after the configured TTL, so the
        // whole series can vanish from the exposition even though sibling edges still flush. The loop above
        // only walks `current`; without this pass such an edge disappears at once instead of getting the same
        // bounded stale grace as an unchanged counter. Low-rate edges then flicker out of the live graph (and
        // the UI falls back to a single-span duration badge) between collector flushes.
        foreach (var (key, state) in _edgeStates
                     .Where(kv => !current.ContainsKey(kv.Key))
                     .OrderBy(kv => kv.Key.Client, StringComparer.Ordinal)
                     .ThenBy(kv => kv.Key.Server, StringComparer.Ordinal)
                     .ToArray())
        {
            if (state.LastMetric is null) continue;
            state.UnchangedScrapes++;
            if (state.UnchangedScrapes <= _maxStaleScrapes)
            {
                state.AccumulatedWindowSeconds += duration;
                results.Add(state.LastMetric with { Stale = true });
            }
            else
            {
                // Stay in the state map with the last cumulative sample so resumed traffic computes a delta.
                state.LastMetric = null;
                state.AccumulatedWindowSeconds = 0.0;
                state.UnchangedScrapes = 0;
            }
        }

        return results;
    }

    public IReadOnlyList<ServiceGraphEdgeMetrics> HoldOnTransientError(double windowSeconds)
    {
        var duration = Math.Max(0.2, windowSeconds);
        var results = new List<ServiceGraphEdgeMetrics>();
        foreach (var (key, state) in _edgeStates.OrderBy(kv => kv.Key.Client, StringComparer.Ordinal).ThenBy(kv => kv.Key.Server, StringComparer.Ordinal))
        {
            if (state.LastMetric is null) continue;
            state.UnchangedScrapes++;
            if (state.UnchangedScrapes <= _maxStaleScrapes)
            {
                state.AccumulatedWindowSeconds += duration;
                results.Add(state.LastMetric with { Stale = true });
            }
            else
            {
                state.LastMetric = null;
                state.AccumulatedWindowSeconds = 0.0;
                state.UnchangedScrapes = 0;
            }
        }
        return results;
    }

    private Dictionary<(string Client, string Server), EdgeCounters> Parse(string text)
    {
        var map = new Dictionary<(string Client, string Server), EdgeCounters>();
        foreach (var raw in text.Split('\n'))
        {
            if (raw.Length == 0 || raw[0] == '#') continue;
            var match = MetricLine.Match(raw);
            if (!match.Success) continue;
            var name = match.Groups[1].Value;
            var isTotal = name.EndsWith("service_graph_request_total", StringComparison.Ordinal);
            var isFailed = name.EndsWith("service_graph_request_failed_total", StringComparison.Ordinal);
            var isServerBucket = name.EndsWith("service_graph_request_server_seconds_bucket", StringComparison.Ordinal);
            var isClientBucket = !isServerBucket && name.EndsWith("service_graph_request_client_seconds_bucket", StringComparison.Ordinal);
            if (!isTotal && !isFailed && !isServerBucket && !isClientBucket) continue;

            if (!double.TryParse(match.Groups[3].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var value) || !double.IsFinite(value))
                continue;

            string? client = null, server = null, leText = null;
            foreach (Match lp in LabelPair.Matches(match.Groups[2].Value))
            {
                var k = lp.Groups[1].Value;
                var v = lp.Groups[2].Value;
                if (k == "client") client = v;
                else if (k == "server") server = v;
                else if (k == "le") leText = v;
            }
            if (string.IsNullOrEmpty(client) || string.IsNullOrEmpty(server)) continue;

            var key = (ResolveService(client), ResolveService(server));
            if (!map.TryGetValue(key, out var counters)) map[key] = counters = new EdgeCounters();
            if (isTotal) counters.Total += value;
            else if (isFailed) counters.Failed += value;
            else if (leText is not null)
            {
                var le = leText == "+Inf" ? double.PositiveInfinity
                    : (double.TryParse(leText, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed) ? parsed : double.NaN);
                if (!double.IsNaN(le))
                {
                    var target = isServerBucket ? counters.ServerBuckets : counters.ClientBuckets;
                    target[le] = target.GetValueOrDefault(le) + value;
                }
            }
        }
        return map;
    }

    private static double? HistogramQuantile(Dictionary<double, double> cur, Dictionary<double, double>? prev, double q)
    {
        if (cur.Count == 0) return null;
        if (prev is not null && cur.Any(kv => prev.TryGetValue(kv.Key, out var pv) && kv.Value < pv))
        {
            prev = null;
        }
        var sorted = cur.Keys.Order().ToArray();
        var deltas = new double[sorted.Length];
        for (var i = 0; i < sorted.Length; i++)
        {
            var prevVal = prev is not null && prev.TryGetValue(sorted[i], out var pv) ? pv : 0.0;
            deltas[i] = Math.Max(0.0, cur[sorted[i]] - prevVal);
        }
        var total = deltas[^1];
        if (total <= 0.0) return null;
        var rank = q * total;
        var prevBound = 0.0;
        var prevCount = 0.0;
        for (var i = 0; i < sorted.Length; i++)
        {
            if (deltas[i] >= rank)
            {
                var upper = sorted[i];
                if (double.IsPositiveInfinity(upper)) return prevBound > 0.0 ? prevBound : null;
                var bucketCount = deltas[i] - prevCount;
                if (bucketCount <= 0.0) return upper;
                return prevBound + (upper - prevBound) * ((rank - prevCount) / bucketCount);
            }
            prevBound = sorted[i];
            prevCount = deltas[i];
        }
        return null;
    }
}
