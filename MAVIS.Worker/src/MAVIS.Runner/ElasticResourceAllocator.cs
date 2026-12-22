using System.Globalization;

namespace MAVIS.Runner;

/// <summary>Live host hardware readings probed on the Runner machine (zero hardcoded server tiers).</summary>
public sealed record HostHardwareSnapshot(
    int CpuCores,
    long RamTotalMiB,
    long RamAvailableMiB,
    long DiskTotalMiB,
    long DiskFreeMiB);

/// <summary>Per-container elastic Docker limits derived from real host capacity and active session count.</summary>
public sealed record ElasticSlice(
    int MemoryMiB,
    int MemoryReservationMiB,
    double Cpus,
    int CpuShares,
    int CollectorMemoryMiB,
    double CollectorCpus);

/// <summary>Dynamically slices host CPU and RAM across N concurrent Studio sessions without artificial user caps.</summary>
public static class ElasticResourceAllocator
{
    private const double MinContainerCpus = 0.05;
    private const double MaxContainerCpus = 4.0;
    private const int MinContainerMemoryMiB = 256;
    private const int MinReservationMiB = 128;
    private const int MaxContainerMemoryMiB = 2048;
    private const int HelperOverheadMiB = 256;
    private const long SliceReserveFloorMiB = 512L;
    public const long MinAvailableHeadroomMiB = 1024L;

    public static bool HasSufficientHeadroom(HostHardwareSnapshot host, long minAvailableMiB = MinAvailableHeadroomMiB) =>
        host.RamAvailableMiB < 0 || host.RamAvailableMiB >= minAvailableMiB;

    public static HostHardwareSnapshot ProbeHost(string? stateRoot)
    {
        var cpuCores = Math.Max(1, ReadEffectiveCpuCores());
        var (ramTotalMiB, ramAvailableMiB) = ReadHostMemoryMiB();
        var (diskTotalMiB, diskFreeMiB) = ReadHostDiskMiB(stateRoot);
        return new HostHardwareSnapshot(cpuCores, ramTotalMiB, ramAvailableMiB, diskTotalMiB, diskFreeMiB);
    }

    public static ElasticSlice ComputeSlice(
        HostHardwareSnapshot host,
        RunnerExecutionProfile baseProfile,
        int appContainerCount,
        int infraContainerCount,
        int activeSessions)
    {
        var n = Math.Max(1, activeSessions);
        var hostCores = Math.Max(1, host.CpuCores);
        var hostRamMiB = host.RamTotalMiB > 0 ? host.RamTotalMiB : 4096L;

        // Reserve OS/Docker headroom and honor real MemAvailable so sandboxes cannot OOM-kill the control plane.
        var usableCpu = Math.Max(0.5, hostCores * 0.90);
        var osReserveMiB = Math.Clamp((long)(hostRamMiB * 0.12), SliceReserveFloorMiB, 2048L);
        var totalBudgetMiB = Math.Max(256L, hostRamMiB - osReserveMiB);
        var usableRamMiB = host.RamAvailableMiB > 0
            ? Math.Min(totalBudgetMiB, Math.Max(256L, host.RamAvailableMiB - osReserveMiB))
            : totalBudgetMiB;

        // Infra sidecars (DB/Redis/Broker) consume far less RAM/CPU than instrumented JVM/.NET apps.
        var apps = Math.Max(1, appContainerCount);
        var infra = Math.Max(0, infraContainerCount);
        var effectiveUnits = Math.Max(1.0, apps + 0.35 * infra);

        var sessionCpu = usableCpu / n;
        var sessionRamMiB = usableRamMiB / (double)n;

        // Microservices rarely peak together: one hot service (e.g. pricing during a live load spike) must be
        // able to use idle CPU from its session slice instead of being artificially capped at an equal share.
        // Allow up to 4x fair-share burst per container, bounded by 40% of the session CPU slice (and the
        // absolute container cap). A configured base profile above that floor is still honored.
        var maxProfileCpu = Math.Clamp(double.IsFinite(baseProfile.Cpus) ? baseProfile.Cpus : 1.0, MinContainerCpus, MaxContainerCpus);
        var elasticBurstCeiling = Math.Min(MaxContainerCpus, sessionCpu * 0.40);
        var burstCpuCeiling = Math.Max(maxProfileCpu, elasticBurstCeiling);
        var burstContainerCpu = (sessionCpu / effectiveUnits) * 4.0;
        var rawCpu = Math.Min(burstCpuCeiling, Math.Min(sessionCpu, burstContainerCpu));
        var cpus = Math.Clamp(Math.Round(rawCpu, 2, MidpointRounding.AwayFromZero), MinContainerCpus, MaxContainerCpus);

        // Proportional CFS shares keep scheduling fair even under heavy oversubscription (10..35+ users).
        var cpuShares = Math.Clamp((int)Math.Round(1024.0 / n, MidpointRounding.AwayFromZero), 16, 1024);

        var collectorMemoryMiB = n <= 2 ? 256 : 128;
        var collectorCpus = n <= 2 ? 1.0 : Math.Clamp(Math.Round(Math.Min(0.5, sessionCpu), 2, MidpointRounding.AwayFromZero), 0.10, 1.0);

        // Reserve helper overhead (mavis-collector + live-probe + stdin-scenario) before dividing workload RAM.
        // Give a single active session a modest 1.25x JVM startup burst so 10 Spring Boot + OTel containers avoid GC thrash on 6 GiB workers; keep concurrent sessions strictly bounded at 1.0x.
        var workloadRamMiB = Math.Max(MinContainerMemoryMiB, sessionRamMiB - HelperOverheadMiB);
        var fairPerUnitMiB = workloadRamMiB / effectiveUnits;
        var memoryBurstFactor = n == 1 ? 1.25 : 1.0;

        var maxProfileMem = Math.Clamp(baseProfile.MemoryMiB, MinContainerMemoryMiB, MaxContainerMemoryMiB);
        var memLimit = Math.Clamp((int)Math.Floor(fairPerUnitMiB * memoryBurstFactor), MinContainerMemoryMiB, maxProfileMem);
        var memReservation = Math.Clamp((int)Math.Floor(fairPerUnitMiB * 0.75), MinReservationMiB, memLimit);

        return new ElasticSlice(memLimit, memReservation, cpus, cpuShares, collectorMemoryMiB, collectorCpus);
    }

    public static RunnerExecutionProfile ApplySlice(RunnerExecutionProfile profile, ElasticSlice slice) =>
        profile with
        {
            MemoryMiB = slice.MemoryMiB,
            MemoryReservationMiB = slice.MemoryReservationMiB,
            Cpus = slice.Cpus,
            CpuShares = slice.CpuShares,
            CollectorMemoryMiB = slice.CollectorMemoryMiB,
            CollectorCpus = slice.CollectorCpus
        };

    private static int ReadEffectiveCpuCores()
    {
        var logical = Math.Max(1, Environment.ProcessorCount);
        // Respect container cgroup v2 CPU quota only if explicitly constrained below host core count.
        try
        {
            const string cgroupV2 = "/sys/fs/cgroup/cpu.max";
            if (File.Exists(cgroupV2))
            {
                var parts = File.ReadAllText(cgroupV2).Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length >= 2 &&
                    !string.Equals(parts[0], "max", StringComparison.OrdinalIgnoreCase) &&
                    double.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out var quota) &&
                    double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var period) &&
                    quota > 0 && period > 0)
                {
                    var cgroupCores = (int)Math.Max(1, Math.Round(quota / period));
                    return Math.Min(logical, cgroupCores);
                }
            }
        }
        catch { }
        return logical;
    }

    public static (long TotalMiB, long AvailableMiB) ParseProcMeminfo(string content)
    {
        long totalKiB = -1;
        long availableKiB = -1;
        long freeKiB = -1;
        foreach (var rawLine in content.Split('\n'))
        {
            var line = rawLine.Trim();
            if (line.StartsWith("MemTotal:", StringComparison.Ordinal))
                totalKiB = ParseLeadingKiB(line["MemTotal:".Length..]);
            else if (line.StartsWith("MemAvailable:", StringComparison.Ordinal))
                availableKiB = ParseLeadingKiB(line["MemAvailable:".Length..]);
            else if (line.StartsWith("MemFree:", StringComparison.Ordinal))
                freeKiB = ParseLeadingKiB(line["MemFree:".Length..]);
        }
        var totalMiB = totalKiB > 0 ? totalKiB / 1024L : -1L;
        var availKiB = availableKiB >= 0 ? availableKiB : freeKiB;
        var availMiB = availKiB >= 0 ? availKiB / 1024L : -1L;
        return (totalMiB, availMiB);
    }

    private static long ParseLeadingKiB(string tail)
    {
        var parts = tail.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length > 0 && long.TryParse(parts[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out var kb) ? kb : -1L;
    }

    private static (long TotalMiB, long AvailableMiB) ReadHostMemoryMiB()
    {
        try
        {
            if (File.Exists("/proc/meminfo"))
            {
                var parsed = ParseProcMeminfo(File.ReadAllText("/proc/meminfo"));
                if (parsed.TotalMiB > 0) return parsed;
            }
        }
        catch { }
        try
        {
            var info = GC.GetGCMemoryInfo();
            var totalMiB = info.TotalAvailableMemoryBytes > 0 ? info.TotalAvailableMemoryBytes / (1024L * 1024L) : -1L;
            var usedMiB = info.MemoryLoadBytes > 0 ? info.MemoryLoadBytes / (1024L * 1024L) : 0L;
            var availMiB = totalMiB > 0 ? Math.Max(0L, totalMiB - usedMiB) : -1L;
            return (totalMiB, availMiB);
        }
        catch
        {
            return (-1L, -1L);
        }
    }

    private static (long TotalMiB, long FreeMiB) ReadHostDiskMiB(string? stateRoot)
    {
        try
        {
            var target = string.IsNullOrWhiteSpace(stateRoot) ? AppContext.BaseDirectory : stateRoot;
            var root = Path.GetPathRoot(Path.GetFullPath(target));
            if (string.IsNullOrWhiteSpace(root)) return (-1L, -1L);
            var info = new DriveInfo(root);
            return (info.TotalSize / (1024L * 1024L), info.AvailableFreeSpace / (1024L * 1024L));
        }
        catch
        {
            return (-1L, -1L);
        }
    }
}
