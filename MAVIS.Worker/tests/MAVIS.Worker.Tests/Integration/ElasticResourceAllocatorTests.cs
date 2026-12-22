using System.Net;
using System.Text;
using System.Text.Json;
using MAVIS.Runner;

namespace MAVIS.Worker.Tests.Integration;

public sealed class ElasticResourceAllocatorTests
{
    private static RunnerExecutionProfile EnterpriseBaseProfile() =>
        new(
            CollectorImage: "otel/opentelemetry-collector-contrib@sha256:" + new string('1', 64),
            InstrumentationVolume: "mavis-agents-java-2-32-0-dotnet-1-17-0-bundle-3",
            Applications: new Dictionary<string, RuntimeServiceProfile>
            {
                ["orders"] = new("java", 8080),
                ["payment"] = new("dotnet8-linux-x64-glibc", 8081),
                ["catalog"] = new("java", 8082)
            },
            MemoryMiB: 512,
            Cpus: 1.0,
            TimeoutSeconds: 120,
            ApprovedForLocalPoc: true);

    [Fact]
    public void ComputeSliceScalesSmoothlyAcrossUserCountsAndUpgradesAutomaticallyWithBiggerHardware()
    {
        var smallHost = new HostHardwareSnapshot(CpuCores: 4, RamTotalMiB: 8192, RamAvailableMiB: 6000, DiskTotalMiB: 30000, DiskFreeMiB: 10000);
        var bigHost = new HostHardwareSnapshot(CpuCores: 16, RamTotalMiB: 32768, RamAvailableMiB: 28000, DiskTotalMiB: 100000, DiskFreeMiB: 80000);
        var profile = EnterpriseBaseProfile();

        var small3 = ElasticResourceAllocator.ComputeSlice(smallHost, profile, appContainerCount: 3, infraContainerCount: 2, activeSessions: 3);
        var small10 = ElasticResourceAllocator.ComputeSlice(smallHost, profile, appContainerCount: 3, infraContainerCount: 2, activeSessions: 10);
        var small30 = ElasticResourceAllocator.ComputeSlice(smallHost, profile, appContainerCount: 3, infraContainerCount: 2, activeSessions: 30);

        // 3 users on 4c/8GB (6000 MiB available - 1024 MiB headroom) stay bounded without overcommit; 10/30 hit safe 256m floor.
        Assert.InRange(small3.MemoryMiB, 300, 512);
        Assert.True(small3.Cpus > small10.Cpus, $"Expected 3-user CPU ({small3.Cpus}) > 10-user CPU ({small10.Cpus})");
        Assert.True(small10.Cpus > small30.Cpus, $"Expected 10-user CPU ({small10.Cpus}) > 30-user CPU ({small30.Cpus})");
        Assert.True(small3.MemoryMiB > small10.MemoryMiB);
        Assert.Equal(256, small10.MemoryMiB);
        Assert.Equal(256, small30.MemoryMiB);
        Assert.True(small3.CpuShares > small10.CpuShares && small10.CpuShares > small30.CpuShares);
        Assert.InRange(small30.Cpus, 0.05, 0.15);
        Assert.True(small30.MemoryReservationMiB <= small30.MemoryMiB);
        Assert.True(ElasticResourceAllocator.HasSufficientHeadroom(smallHost));
        Assert.False(ElasticResourceAllocator.HasSufficientHeadroom(smallHost with { RamAvailableMiB = 800 }));

        // Upgrading hardware to 16c/32GB automatically gives 10 users full smooth resources without any code/config change.
        var big10 = ElasticResourceAllocator.ComputeSlice(bigHost, profile, appContainerCount: 3, infraContainerCount: 2, activeSessions: 10);
        Assert.Equal(512, big10.MemoryMiB);
        Assert.True(big10.Cpus > small10.Cpus * 2, $"Expected 16c/32GB 10-user CPU ({big10.Cpus}) >> 4c/8GB ({small10.Cpus})");
    }

    [Fact]
    public void ParseProcMeminfoReadsTotalAndAvailableMiB()
    {
        var sample = "MemTotal:        8388608 kB\nMemFree:         1048576 kB\nMemAvailable:    5242880 kB\n";
        var (total, avail) = ElasticResourceAllocator.ParseProcMeminfo(sample);
        Assert.Equal(8192, total);
        Assert.Equal(5120, avail);

        var fallbackSample = "MemTotal:        4194304 kB\nMemFree:         2097152 kB\n";
        var (t2, a2) = ElasticResourceAllocator.ParseProcMeminfo(fallbackSample);
        Assert.Equal(4096, t2);
        Assert.Equal(2048, a2);
    }

    [Fact]
    public void ParseWorkerConcurrencyDefaultsToZeroUncappedElastic()
    {
        Assert.Equal(0, RunnerProgram.ParseWorkerConcurrency(null));
        Assert.Equal(0, RunnerProgram.ParseWorkerConcurrency(""));
        Assert.Equal(0, RunnerProgram.ParseWorkerConcurrency("0"));
        Assert.Equal(0, RunnerProgram.ParseWorkerConcurrency("auto"));
        Assert.Equal(0, RunnerProgram.ParseWorkerConcurrency("unlimited"));
        Assert.Equal(0, RunnerProgram.ParseWorkerConcurrency("elastic"));
        Assert.Equal(12, RunnerProgram.ParseWorkerConcurrency("12"));
    }

    [Fact]
    public void ComposeOverrideBuilderEmitsElasticReservationCpuSharesAndCollectorBudget()
    {
        var baseProfile = EnterpriseBaseProfile();
        var host = new HostHardwareSnapshot(4, 8192, 5000, 30000, 10000);
        var slice = ElasticResourceAllocator.ComputeSlice(host, baseProfile, 3, 0, activeSessions: 10);
        var sliced = ElasticResourceAllocator.ApplySlice(baseProfile, slice);

        var compose = """
            services:
              orders:
                image: example/orders@sha256:1111111111111111111111111111111111111111111111111111111111111111
              payment:
                image: example/payment@sha256:2222222222222222222222222222222222222222222222222222222222222222
              catalog:
                image: example/catalog@sha256:3333333333333333333333333333333333333333333333333333333333333333
            """;
        var preflight = ComposePreflight.Check(compose);
        Assert.True(preflight.Compatible);

        var collectorPath = Path.Combine(Path.GetTempPath(), "mavis-elastic-collector.yaml");
        var overrideJson = ComposeOverrideBuilder.Build(preflight, sliced, collectorPath);
        using var doc = JsonDocument.Parse(overrideJson);
        var orders = doc.RootElement.GetProperty("services").GetProperty("orders");
        Assert.Equal(slice.MemoryMiB + "m", orders.GetProperty("mem_limit").GetString());
        Assert.False(orders.TryGetProperty("memswap_limit", out _));
        Assert.Equal(slice.MemoryReservationMiB + "m", orders.GetProperty("mem_reservation").GetString());
        Assert.Equal(slice.Cpus, orders.GetProperty("cpus").GetDouble(), precision: 2);
        Assert.Equal(slice.CpuShares, orders.GetProperty("cpu_shares").GetInt32());

        var collector = doc.RootElement.GetProperty("services").GetProperty("mavis-collector");
        Assert.Equal("128m", collector.GetProperty("mem_limit").GetString());
        Assert.False(collector.TryGetProperty("memswap_limit", out _));
    }

    [Fact]
    public void SingleSessionOn6GbWorkerAllocatesHealthyJvmMemoryWhileTwoSessionsStayBounded()
    {
        var profile = EnterpriseBaseProfile();
        var server2 = new HostHardwareSnapshot(CpuCores: 3, RamTotalMiB: 5925, RamAvailableMiB: 4744, DiskTotalMiB: 40200, DiskFreeMiB: 20900);

        var single = ElasticResourceAllocator.ComputeSlice(server2, profile, appContainerCount: 10, infraContainerCount: 0, activeSessions: 1);
        Assert.InRange(single.MemoryMiB, 384, 512);
        Assert.True(single.MemoryReservationMiB <= single.MemoryMiB);

        var dual = ElasticResourceAllocator.ComputeSlice(server2 with { RamAvailableMiB = 3136 }, profile, appContainerCount: 10, infraContainerCount: 0, activeSessions: 2);
        Assert.Equal(256, dual.MemoryMiB);
    }

    [Fact]
    public void LowProfileCeilingDoesNotStarveHotServiceOnSingleSession3CoreWorker()
    {
        // Production-like Studio profile: 10 Java services, runtime cpus=0.5, host 3 cores. The old 2x
        // equal-share formula capped every container at 0.50 and pinned pricing-service until timeouts.
        var profile = EnterpriseBaseProfile() with { Cpus = 0.5 };
        var host = new HostHardwareSnapshot(CpuCores: 3, RamTotalMiB: 5925, RamAvailableMiB: 3078, DiskTotalMiB: 40200, DiskFreeMiB: 19744);
        var single = ElasticResourceAllocator.ComputeSlice(host, profile, appContainerCount: 10, infraContainerCount: 0, activeSessions: 1);
        var dual = ElasticResourceAllocator.ComputeSlice(host with { RamAvailableMiB = 3136 }, profile, appContainerCount: 10, infraContainerCount: 0, activeSessions: 2);

        Assert.InRange(single.Cpus, 0.9, 1.3); // 40% of 2.7 usable cores = 1.08
        Assert.True(single.Cpus > profile.Cpus, "Single-session elastic burst must exceed the low profile ceiling");
        Assert.InRange(dual.Cpus, 0.45, 0.65); // half the session slice -> 0.54
        Assert.True(single.Cpus > dual.Cpus * 1.5);
    }

    [Fact]
    public async Task ClaimWorkerJobSendsHostHardwareTelemetryPayload()
    {
        string? capturedBody = null;
        var handler = new StubHttpHandler(async req =>
        {
            capturedBody = req.Content is null ? null : await req.Content.ReadAsStringAsync();
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("""{"status":200,"data":{"claimed":false}}""", Encoding.UTF8, "application/json")
            };
        });
        using var client = new JavaRuntimeClient(new Uri("https://maviss.site"), "test-runner-key", handler);
        var host = new HostHardwareSnapshot(CpuCores: 8, RamTotalMiB: 16384, RamAvailableMiB: 12000, DiskTotalMiB: 50000, DiskFreeMiB: 20000);

        var claim = await client.ClaimWorkerJobAsync("worker-vps-1", "runc", CancellationToken.None, host, activeSessionsOnWorker: 4, workerConcurrency: 0);
        Assert.Null(claim);
        Assert.NotNull(capturedBody);
        using var doc = JsonDocument.Parse(capturedBody!);
        Assert.Equal(8, doc.RootElement.GetProperty("hostCpuCores").GetInt32());
        Assert.Equal(16384, doc.RootElement.GetProperty("hostRamTotalMiB").GetInt64());
        Assert.Equal(12000, doc.RootElement.GetProperty("hostRamAvailableMiB").GetInt64());
        Assert.Equal(50000, doc.RootElement.GetProperty("hostDiskTotalMiB").GetInt64());
        Assert.Equal(20000, doc.RootElement.GetProperty("hostDiskFreeMiB").GetInt64());
        Assert.Equal(4, doc.RootElement.GetProperty("activeSessionsOnWorker").GetInt32());
        Assert.Equal(0, doc.RootElement.GetProperty("workerConcurrency").GetInt32());
    }

    private sealed class StubHttpHandler(Func<HttpRequestMessage, Task<HttpResponseMessage>> responder) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            responder(request);
    }
}
