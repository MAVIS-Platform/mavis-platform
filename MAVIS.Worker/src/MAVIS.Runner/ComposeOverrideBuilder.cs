using System.Text.Json;

namespace MAVIS.Runner;

public sealed record RuntimeEnvironmentBinding(string Name, string Reference);
public sealed record RuntimeServiceProfile(string Runtime, int ContainerPort, string ReadinessPath = "/health", bool AllowClientErrorReadiness = false);
public sealed record StudioBlock(string Service, string Label, bool CanScale = false, bool InitiallyStopped = false);
public sealed record StudioConnection(string From, string To, string ControllerService, string Protocol, bool InitiallyStopped = false);
public sealed record SeedHookProfile(string Service, string Method = "POST", string Path = "/seed", int ExpectedStatus = 200);
public sealed record StudioTopology(int Version, IReadOnlyList<StudioBlock> Blocks, IReadOnlyList<StudioConnection> Connections);
public sealed record RunnerExecutionProfile(string CollectorImage, string InstrumentationVolume,
    IReadOnlyDictionary<string, RuntimeServiceProfile> Applications, int MemoryMiB = 256, double Cpus = 1,
    int TimeoutSeconds = 120, bool ApprovedForLocalPoc = false, string? ScenarioRunnerImage = null,
    string DotnetInstrumentationVersion = "1.17.0", string JavaInstrumentationVersion = "2.32.0", IReadOnlyDictionary<string, IReadOnlyList<RuntimeEnvironmentBinding>>? EnvironmentBindings = null,
    StudioTopology? StudioTopology = null, int ProbeRps = 1, SeedHookProfile? SeedHook = null,
    IReadOnlyDictionary<string, IReadOnlyList<string>>? AllowedEnvKeys = null,
    IReadOnlyDictionary<string, string>? AlternateImages = null,
    IReadOnlyDictionary<string, int>? InitialCpuLimits = null,
    int? MemoryReservationMiB = null,
    int? CpuShares = null,
    int CollectorMemoryMiB = 256,
    double CollectorCpus = 1);

/// <summary>Generates only an override; it does not claim compatibility or launch workloads.</summary>
public static class ComposeOverrideBuilder
{
    private static readonly HashSet<string> KernelSandboxedRuntimes = new(StringComparer.Ordinal) { "runsc", "kata", "kata-runtime" };

    public static bool IsKernelSandboxedRuntime(string? ociRuntime) =>
        !string.IsNullOrWhiteSpace(ociRuntime) && KernelSandboxedRuntimes.Contains(ociRuntime.Trim());

    public static string NormalizeOciRuntime(string? ociRuntime)
    {
        if (string.IsNullOrWhiteSpace(ociRuntime)) return "runc";
        var normalized = ociRuntime.Trim();
        if (normalized is "runc" or "auto" || KernelSandboxedRuntimes.Contains(normalized)) return normalized;
        throw new ArgumentException("Unsupported OCI runtime.");
    }

    public static string Build(ComposePreflightResult preflight, RunnerExecutionProfile profile, string collectorConfigPath,
        IReadOnlyDictionary<string,string>? protectedValues = null, string? ociRuntime = null, bool writableRootfsUnderKernelSandbox = false,
        string? tracesDirectory = null)
    {
        var normalizedRuntime = string.IsNullOrWhiteSpace(ociRuntime) ? "runc" : ociRuntime.Trim();
        if (normalizedRuntime != "runc" && !IsKernelSandboxedRuntime(normalizedRuntime))
            throw new ArgumentException("Unsupported OCI runtime.");
        bool useKernelSandbox = IsKernelSandboxedRuntime(normalizedRuntime);
        if (!preflight.Compatible || !profile.ApprovedForLocalPoc || profile.MemoryMiB is < 64 or > 2048 ||
            !double.IsFinite(profile.Cpus) || profile.Cpus is <= 0 or > 4 || profile.TimeoutSeconds is < 1 or > 300 ||
            profile.Applications is null || profile.Applications.Count == 0 || profile.Applications.Count > 10 ||
            !Pinned(profile.CollectorImage) || !Name(profile.InstrumentationVolume) || !Path.IsPathFullyQualified(collectorConfigPath) ||
            preflight.Services.Contains("mavis-collector", StringComparer.Ordinal) || preflight.Services.Contains("mavis-agent", StringComparer.Ordinal))
            throw new ArgumentException("A compatible input and an approved, bounded PoC profile are required.");
        if (profile.EnvironmentBindings?.Keys.Any(service => !preflight.Services.Contains(service)) == true) throw new ArgumentException("Environment bindings target an unknown service.");
        var services = new Dictionary<string, object>();
        foreach (var service in preflight.Services)
        {
            var config = new Dictionary<string, object>
            {
                ["cap_drop"] = new[] { "ALL" }, ["security_opt"] = new[] { "no-new-privileges:true" },
                ["pids_limit"] = 256, ["mem_limit"] = profile.MemoryMiB + "m", ["cpus"] = profile.Cpus,
                ["logging"] = new { driver = "json-file", options = new Dictionary<string, string> { ["max-size"] = "10m", ["max-file"] = "2" } },
                // Under gVisor/Kata user-space kernel isolation, workloads may safely write to ephemeral container rootfs.
                ["read_only"] = !(useKernelSandbox && writableRootfsUnderKernelSandbox),
                ["tmpfs"] = new[] { "/tmp:rw,noexec,nosuid,size=64m" }, ["restart"] = "no",
                ["networks"] = new[] { "default" }
            };
            if (profile.MemoryReservationMiB is int reservation && reservation >= 16 && reservation <= profile.MemoryMiB)
                config["mem_reservation"] = reservation + "m";
            if (profile.CpuShares is int shares && shares >= 16 && shares <= 1024)
                config["cpu_shares"] = shares;
            if (useKernelSandbox) config["runtime"] = normalizedRuntime;
            // Only extend an explicitly declared probe; a partial healthcheck without a test is invalid.
            if (preflight.HealthcheckServices?.Contains(service) == true)
                config["healthcheck"] = new { start_period = Math.Clamp(profile.TimeoutSeconds, 1, 300) + "s" };
            var protectedEnvironment = new Dictionary<string,string>();
            foreach (var binding in profile.EnvironmentBindings?.GetValueOrDefault(service) ?? [])
            {
                if (protectedEnvironment.Count >= 64 || binding is null || !System.Text.RegularExpressions.Regex.IsMatch(binding.Name,"^[A-Za-z][A-Za-z0-9_]{0,63}$") ||
                    new[]{"OTEL_","JAVA_","JDK_","DOTNET_","CORECLR_","LD_","MAVIS_"}.Any(prefix=>binding.Name.StartsWith(prefix,StringComparison.OrdinalIgnoreCase)) || string.Equals(binding.Name,"PATH",StringComparison.OrdinalIgnoreCase) ||
                    protectedValues is null || !protectedValues.TryGetValue(binding.Reference,out var value)) throw new ArgumentException("Application environment binding unavailable or reserved.");
                // Compose interpolation must not expand user inputs against the runner host environment.
                protectedEnvironment[binding.Name]=value.Replace("$", "$$", StringComparison.Ordinal);
            }
            if(protectedEnvironment.Count>0)config["environment"]=protectedEnvironment;
            if (profile.Applications.TryGetValue(service, out var app))
            {
                if (app is null || app.Runtime is not ("dotnet8-linux-x64-glibc" or "dotnet8-linux-x64-musl" or "java" or "passthrough") || app.ContainerPort is < 1 or > 65535 ||
                    app.ReadinessPath is null || !app.ReadinessPath.StartsWith('/') || app.ReadinessPath.StartsWith("//", StringComparison.Ordinal) || app.ReadinessPath.Contains('\\'))
                    throw new ArgumentException("Unsupported application profile.");
                var environment = new Dictionary<string, string>
                {
                    ["OTEL_SERVICE_NAME"] = service, ["OTEL_EXPORTER_OTLP_ENDPOINT"] = "http://mavis-collector:4318",
                    ["OTEL_EXPORTER_OTLP_PROTOCOL"] = "http/protobuf", ["OTEL_TRACES_EXPORTER"] = "otlp",
                    ["OTEL_METRICS_EXPORTER"] = "none", ["OTEL_LOGS_EXPORTER"] = "none", ["OTEL_PROPAGATORS"] = "tracecontext,baggage",
                    ["OTEL_TRACES_SAMPLER"] = "always_on",
                    ["OTEL_BSP_SCHEDULE_DELAY"] = "500"
                };
                if (app.Runtime == "java")
                {
                    environment["JAVA_TOOL_OPTIONS"] = "-javaagent:/mavis-otel/java/opentelemetry-javaagent.jar -XX:+UseContainerSupport -XX:MaxRAMPercentage=70.0";
                    // Ensure OTel Java agent stays active for JEP-330 single-file `java Server.java` launchers.
                    environment["OTEL_JAVAAGENT_ENABLED"] = "true";
                    // Exclude optional mail and host-disk checks in the read-only, isolated sandbox.
                    environment["MANAGEMENT_HEALTH_MAIL_ENABLED"] = "false";
                    environment["MANAGEMENT_HEALTH_DISKSPACE_ENABLED"] = "false";
                    config["volumes"] = new[] { new { type = "volume", source = "mavis-instrumentation", target = "/mavis-otel", read_only = true } };
                }
                else if (app.Runtime is "dotnet8-linux-x64-glibc" or "dotnet8-linux-x64-musl")
                {
                    // .NET AddOtlpExporter(o => o.Endpoint = new Uri(ep)) drops /v1/traces on HTTP; gRPC on 4317 works for both native OTel SDK and AutoInstrumentation.
                    environment["OTEL_EXPORTER_OTLP_ENDPOINT"] = "http://mavis-collector:4317";
                    environment["OTEL_EXPORTER_OTLP_PROTOCOL"] = "grpc";
                    bool musl = app.Runtime == "dotnet8-linux-x64-musl";
                    string agentHome = musl ? "/mavis-otel/dotnet-musl" : "/mavis-otel/dotnet";
                    string nativeDirectory = musl ? "linux-musl-x64" : "linux-x64";
                    // .NET 8 supports startup-hook instrumentation without the optional native CLR profiler.
                    // Keep musl on this supported mode; native profiling can crash before managed diagnostics exist.
                    environment["CORECLR_ENABLE_PROFILING"] = musl ? "0" : "1";
                    if (!musl)
                    {
                        // Override image-level DOTNET_EnableDiagnostics=0 so the CLR attaches the native OTel profiler (/tmp tmpfs is writable).
                        environment["DOTNET_EnableDiagnostics"] = "1";
                        environment["CORECLR_PROFILER"] = "{918728DD-259F-4A6A-AC2B-B85E1B658318}";
                        environment["CORECLR_PROFILER_PATH"] = $"{agentHome}/{nativeDirectory}/OpenTelemetry.AutoInstrumentation.Native.so";
                    }
                    environment["DOTNET_STARTUP_HOOKS"] = $"{agentHome}/net/OpenTelemetry.AutoInstrumentation.StartupHook.dll";
                    environment["DOTNET_ADDITIONAL_DEPS"] = $"{agentHome}/AdditionalDeps";
                    environment["DOTNET_SHARED_STORE"] = $"{agentHome}/store";
                    environment["OTEL_DOTNET_AUTO_HOME"] = agentHome;
                    environment["OTEL_DOTNET_AUTO_LOG_DIRECTORY"] = "/tmp/otel";
                    environment["OTEL_DOTNET_AUTO_LOGGER"] = "console";
                    config["volumes"] = new[] { new { type = "volume", source = "mavis-instrumentation", target = "/mavis-otel", read_only = true } };
                }
                foreach (var pair in protectedEnvironment) environment[pair.Key]=pair.Value;
                config["environment"] = environment;
            }
            if (!profile.Applications.ContainsKey(service))
            {
                // Infrastructure services (backend-generated sandbox-* and lecturer-declared db/broker/cache)
                // must write their data/config dirs and typically declare no volumes: a read-only rootfs makes
                // them exit during first boot under runc (e.g. kafka-native: "/opt/kafka/config/ file not writable",
                // surfaced on the VPS as DOCKER_UP_CONTAINER_EXITED). They already ran with a writable ephemeral
                // layer under gVisor; make that explicit and uniform, and let Docker restart them on transient
                // first-boot exits instead of failing the whole session startup.
                config["read_only"] = false;
                config["restart"] = "on-failure:3";
                // Entrypoints of postgres/redis-family images step down from root via setpriv/gosu and chown
                // their data dirs during init; cap_drop=ALL without these makes them exit immediately under
                // runc ("failed switching to 'postgres': operation not permitted"). They only worked before
                // because gVisor tolerated the user switch. Infra containers stay capped/pids/mem limited.
                config["cap_add"] = new[] { "SETUID", "SETGID", "CHOWN", "FOWNER", "DAC_OVERRIDE" };
            }
            services[service] = config;
        }
        if (profile.Applications.Keys.Any(k => !preflight.Services.Contains(k, StringComparer.Ordinal))) throw new ArgumentException("Application mapping is not present in Compose.");
        var collectorMem = Math.Clamp(profile.CollectorMemoryMiB, 64, 512);
        var collectorCpus = Math.Clamp(double.IsFinite(profile.CollectorCpus) ? profile.CollectorCpus : 1.0, 0.1, 2.0);
        var useTracesBind = !string.IsNullOrWhiteSpace(tracesDirectory);
        services["mavis-collector"] = new
        {
            image = profile.CollectorImage, command = new[] { "--config=/etc/mavis-collector.yaml" },
            cap_drop = new[] { "ALL" }, security_opt = new[] { "no-new-privileges:true" }, read_only = true,
            mem_limit = collectorMem + "m", cpus = collectorCpus, pids_limit = 64, networks = new[] { "default" },
            logging = new { driver = "json-file", options = new Dictionary<string, string> { ["max-size"] = "10m", ["max-file"] = "2" } },
            user = "10001:10001",
            volumes = new object[] {
                new { type = "bind", source = collectorConfigPath, target = "/etc/mavis-collector.yaml", read_only = true },
                useTracesBind
                    ? new { type = "bind", source = tracesDirectory!, target = "/traces", read_only = false }
                    : new { type = "volume", source = "mavis-traces", target = "/traces", read_only = false }
            }
        };
        var volumes = new Dictionary<string, object>();
        if (!useTracesBind) volumes["mavis-traces"] = new { };
        if (profile.Applications.Values.Any(a => a.Runtime != "passthrough"))
            volumes["mavis-instrumentation"] = new { external = true, name = profile.InstrumentationVolume };
        var result = new
        {
            services,
            networks = new { @default = new { @internal = true } },
            volumes
        };
        return JsonSerializer.Serialize(result, new JsonSerializerOptions { WriteIndented = true });
    }

    private static bool Name(string? s) => s is { Length: > 0 and <= 128 } && s.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-' or '.');
    private static bool Pinned(string? s)
    {
        if (s is null) return false;
        var parts = s.Split("@sha256:", StringSplitOptions.None);
        return parts.Length == 2 && parts[0].Length > 0 && parts[1].Length == 64 && parts[1].All(Uri.IsHexDigit);
    }
}
