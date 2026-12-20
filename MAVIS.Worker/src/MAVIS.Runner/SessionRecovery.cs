namespace MAVIS.Runner;

public static class SessionRecovery
{
    /// <summary>Validates the exact generated project scope and opens the per-project recovery lease. A held
    /// lease means an active Runner or another recovery owns the project: callers must defer.</summary>
    public static FileStream AcquireProjectLease(string stateRoot, string project)
    {
        ValidateScope(stateRoot, project);
        var leasePath = Path.Combine(Path.GetFullPath(stateRoot), "runner-" + project + ".lock");
        RuntimeAllocation.RejectLinks(leasePath);
        try
        {
            return new FileStream(leasePath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        }
        catch (IOException ex)
        {
            throw new IOException("Project recovery lease is held by an active Runner or another recovery.", ex);
        }
    }

    public static bool TryAcquireProjectLease(string stateRoot, string project, out FileStream? lease)
    {
        try { lease = AcquireProjectLease(stateRoot, project); return true; }
        catch (IOException) { lease = null; return false; }
        catch (UnauthorizedAccessException) { lease = null; return false; }
        catch (ArgumentException) { lease = null; return false; }
    }

    private static void ValidateScope(string stateRoot, string project)
    {
        if (!Path.IsPathFullyQualified(stateRoot) || project.Length != 41 || !project.StartsWith("mavisrun-", StringComparison.Ordinal) || !project[9..].All(Uri.IsHexDigit))
            throw new ArgumentException("Recovery requires an exact generated session project and an absolute operator state root.");
        var directory = Path.Combine(Path.GetFullPath(stateRoot), project);
        for (DirectoryInfo? current = new(directory); current is not null; current = current.Parent)
            if (current.Exists && (current.Attributes & FileAttributes.ReparsePoint) != 0) throw new ArgumentException("Linked recovery paths are not supported.");
    }

    public static async Task<bool> RecoverAsync(string stateRoot, string project, IDockerCommands docker, CancellationToken ct = default,
        Action? persistConfirmedCleanup = null, FileStream? heldLease = null, Func<CancellationToken, Task<bool>>? preTeardownAuthorization = null,
        bool managedAuthorizationVerified = false)
    {
        ValidateScope(stateRoot, project);
        if (!managedAuthorizationVerified && RuntimeAllocation.ReadAllocationManifest(stateRoot, project).Exists)
            throw new InvalidOperationException("Managed runtime project recovery requires managed-recover with backend cleanup authorization.");
        var directory = Path.Combine(Path.GetFullPath(stateRoot), project);
        if (!File.Exists(Path.Combine(directory, "compose.yaml")) || !File.Exists(Path.Combine(directory, "override.json")))
            throw new ArgumentException("No recoverable session files exist at this location.");
        // A caller that already owns runner-<project>.lock passes it here to avoid re-opening (and deadlocking on)
        // the same exclusive lease. Direct/legacy callers still acquire it inside this method.
        FileStream? ownedLease = heldLease is null ? AcquireProjectLease(stateRoot, project) : null;
        try
        {
            RuntimeAllocation.RetainRecoveryReservation(Path.GetFullPath(stateRoot), project);
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
            deadline.CancelAfter(TimeSpan.FromSeconds(30));
            if (preTeardownAuthorization is not null && !await preTeardownAuthorization(deadline.Token))
                return false;
            var helpersRemoved = await ScenarioContainerCleanup.RemoveAsync(docker, directory, project, deadline.Token);
            var down = await docker.RunAsync(["compose", "--project-name", project, "--file", Path.Combine(directory, "compose.yaml"),
                "--file", Path.Combine(directory, "override.json"), "down", "--volumes", "--remove-orphans", "--timeout", "5"], directory, 15, deadline.Token);
            if (down.ExitCode != 0) return false;
            foreach (var args in new string[][] { ["ps", "-aq"], ["volume", "ls", "-q"], ["network", "ls", "-q"] })
            {
                var result = await docker.RunAsync(args.Concat(new[] { "--filter", "label=com.docker.compose.project=" + project }).ToArray(), directory, 10, deadline.Token);
                if (result.ExitCode != 0 || !string.IsNullOrWhiteSpace(result.StandardOutput)) return false;
            }
            if (!helpersRemoved) return false;
            persistConfirmedCleanup?.Invoke();
            // Only this validated generated directory is deleted, after all three resource checks pass.
            Directory.Delete(directory, recursive: true);
            return true;
        }
        finally { ownedLease?.Dispose(); }
    }
}
