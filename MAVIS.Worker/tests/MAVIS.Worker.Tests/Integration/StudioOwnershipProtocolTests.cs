using System.Net;
using System.Text;
using System.Text.Json;
using MAVIS.Runner;

namespace MAVIS.Worker.Tests.Integration;

/// <summary>B05 — scoped ownership headers, fence token and lease renewal protocol (client side).</summary>
public sealed class StudioOwnershipProtocolTests
{
    private const string SessionId = "s1";
    private const string Project = "mavisrun-0123456789abcdef0123456789abcdef";

    [Fact]
    public async Task B05_ClientSendsOwnerLeaseFenceHeaders_AndRenewsLease()
    {
        var handler = new Handler();
        handler.OnRequest = request =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/studio/runner-lease/renew", StringComparison.Ordinal))
                return Handler.Json(new { sessionId = SessionId, resourceProject = Project, leaseExpiresAt = "2030-01-01T00:00:00Z", runnerFenceToken = 7 });
            if (path.EndsWith("/studio/action-heartbeat", StringComparison.Ordinal))
                return Handler.Json(new { sessionId = SessionId, resourceProject = Project, actionId = "a1", accepted = true, actionStatus = "RUNNING", cancelRequested = false });
            return Handler.Json(new { sessionId = SessionId, resourceProject = Project });
        };
        using var client = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler, (_, _) => Task.CompletedTask,
            ownerId: "worker-1", leaseToken: "lease-1", fenceToken: "7");

        var renewed = await client.TryRenewRunnerLeaseAsync(SessionId, Project, CancellationToken.None);
        var heartbeat = await client.TrySendActionHeartbeatAsync(SessionId, Project, "a1", "EXECUTING", CancellationToken.None);

        Assert.True(renewed.Renewed);
        Assert.False(renewed.Unsupported);
        Assert.Equal(DateTimeOffset.Parse("2030-01-01T00:00:00Z"), renewed.LeaseExpiresAt);
        Assert.True(heartbeat!.Accepted);
        var requests = handler.Requests;
        Assert.Equal(2, requests.Count);
        Assert.Equal(HttpMethod.Post, requests[0].Method);
        Assert.EndsWith("/studio/runner-lease/renew", requests[0].Path);
        Assert.All(requests, r =>
        {
            Assert.Equal("worker-1", r.Headers["X-Mavis-Runner-Owner"]);
            Assert.Equal("lease-1", r.Headers["X-Mavis-Runner-Lease"]);
            Assert.Equal("7", r.Headers["X-Mavis-Runner-Fence"]);
            Assert.Equal("fixture-key", r.Headers["X-Mavis-Runner-Key"]);
        });
    }

    [Fact]
    public async Task B05_StaleOrExpiredLeaseRenewal_ThrowsExplicitOwnershipLoss()
    {
        var handler = new Handler
        {
            OnRequest = _ => new HttpResponseMessage(HttpStatusCode.Conflict)
            {
                Content = new StringContent(JsonSerializer.Serialize(new { code = 409, errorCode = "RUNNER_OWNERSHIP_LOST", message = "expired" }),
                    Encoding.UTF8, "application/json")
            }
        };
        using var client = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler, (_, _) => Task.CompletedTask,
            ownerId: "worker-1", leaseToken: "stale", fenceToken: "6");

        var failure = await Assert.ThrowsAsync<RunnerOwnershipLostException>(
            () => client.TryRenewRunnerLeaseAsync(SessionId, Project, CancellationToken.None));

        Assert.Equal(409, failure.HttpStatus);
    }

    [Fact]
    public async Task B05_OldBackendWithoutRenewalEndpoint_IsUnsupportedNotOwnershipLoss()
    {
        var handler = new Handler { OnRequest = _ => new HttpResponseMessage(HttpStatusCode.NotFound) };
        using var client = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler, (_, _) => Task.CompletedTask,
            ownerId: "worker-1", leaseToken: "lease-1", fenceToken: "1");

        var result = await client.TryRenewRunnerLeaseAsync(SessionId, Project, CancellationToken.None);

        Assert.False(result.Renewed);
        Assert.True(result.Unsupported);
    }

    [Fact]
    public async Task B05_TransientRenewalFailure_IsNotClassifiedAsOwnershipLoss()
    {
        var handler = new Handler { OnRequest = _ => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable) };
        using var client = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler, (_, _) => Task.CompletedTask,
            ownerId: "worker-1", leaseToken: "lease-1", fenceToken: "1");

        var result = await client.TryRenewRunnerLeaseAsync(SessionId, Project, CancellationToken.None);

        Assert.False(result.Renewed);
        Assert.False(result.Unsupported);
        Assert.StartsWith("http-5", result.Failure);
    }

    [Fact]
    public async Task FinalPatch_OwnershipProbe401FallsBackToLegacyRunDefinitionLike403()
    {
        var handler = new Handler
        {
            OnRequest = request =>
            {
                var path = request.RequestUri!.AbsolutePath;
                if (path.EndsWith("/studio/runner-ownership", StringComparison.Ordinal))
                    return new HttpResponseMessage(HttpStatusCode.Unauthorized);
                if (path.EndsWith("/run-definition", StringComparison.Ordinal))
                    return Handler.Json(new { sessionId = SessionId, resourceProject = Project });
                return new HttpResponseMessage(HttpStatusCode.NotFound);
            }
        };
        using var client = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler, (_, _) => Task.CompletedTask,
            ownerId: "worker-1", leaseToken: "lease-1", fenceToken: "7");

        var owned = await client.TryVerifyRunnerOwnershipAsync(SessionId, Project, CancellationToken.None);

        Assert.True(owned);
        Assert.Equal(2, handler.Requests.Count);
        Assert.EndsWith("/studio/runner-ownership", handler.Requests[0].Path);
        Assert.EndsWith("/run-definition", handler.Requests[1].Path);
        Assert.All(handler.Requests, r =>
        {
            Assert.Equal("lease-1", r.Headers["X-Mavis-Runner-Lease"]);
            Assert.Equal("worker-1", r.Headers["X-Mavis-Runner-Owner"]);
            Assert.Equal("7", r.Headers["X-Mavis-Runner-Fence"]);
        });
    }

    [Fact]
    public async Task FinalPatch_LegacyFallback401Or403IsUnknownNotOwned()
    {
        foreach (var status in new[] { HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden })
        {
            var handler = new Handler
            {
                OnRequest = _ => new HttpResponseMessage(status)
            };
            using var client = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler, (_, _) => Task.CompletedTask,
                ownerId: "worker-1", leaseToken: "lease-1", fenceToken: "7");

            var owned = await client.TryVerifyRunnerOwnershipAsync(SessionId, Project, CancellationToken.None);

            Assert.Null(owned); // caller must defer; never treated as ownership proof
            Assert.Equal(2, handler.Requests.Count);
        }
    }

    [Fact]
    public async Task B05_OwnershipProbeFallsBackToLegacyRunDefinitionOnOldBackend()
    {
        var handler = new Handler
        {
            OnRequest = request =>
            {
                var path = request.RequestUri!.AbsolutePath;
                if (path.EndsWith("/studio/runner-ownership", StringComparison.Ordinal))
                    return new HttpResponseMessage(HttpStatusCode.Forbidden); // old backend security has no probe route
                if (path.EndsWith("/run-definition", StringComparison.Ordinal))
                    return Handler.Json(new { sessionId = SessionId, resourceProject = Project });
                return new HttpResponseMessage(HttpStatusCode.NotFound);
            }
        };
        using var client = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler, (_, _) => Task.CompletedTask,
            ownerId: "worker-1", leaseToken: "lease-1", fenceToken: "7");

        var owned = await client.TryVerifyRunnerOwnershipAsync(SessionId, Project, CancellationToken.None);

        Assert.True(owned);
        Assert.Equal(2, handler.Requests.Count);
        Assert.EndsWith("/studio/runner-ownership", handler.Requests[0].Path);
        Assert.EndsWith("/run-definition", handler.Requests[1].Path);
        Assert.All(handler.Requests, r =>
        {
            Assert.Equal("lease-1", r.Headers["X-Mavis-Runner-Lease"]);
            Assert.Equal("worker-1", r.Headers["X-Mavis-Runner-Owner"]);
            Assert.Equal("7", r.Headers["X-Mavis-Runner-Fence"]);
        });
    }

    [Fact]
    public async Task B05_LegacyOwnershipProbeStillRejectsStaleLease()
    {
        var handler = new Handler
        {
            OnRequest = request =>
            {
                var path = request.RequestUri!.AbsolutePath;
                if (path.EndsWith("/studio/runner-ownership", StringComparison.Ordinal))
                    return new HttpResponseMessage(HttpStatusCode.NotFound);
                return new HttpResponseMessage(HttpStatusCode.Conflict)
                {
                    Content = new StringContent(JsonSerializer.Serialize(new { code = 409, errorCode = "RUNNER_OWNERSHIP_LOST", message = "stale" }),
                        Encoding.UTF8, "application/json")
                };
            }
        };
        using var client = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-key", handler, (_, _) => Task.CompletedTask,
            ownerId: "worker-1", leaseToken: "stale", fenceToken: "6");

        await Assert.ThrowsAsync<RunnerOwnershipLostException>(
            () => client.TryVerifyRunnerOwnershipAsync(SessionId, Project, CancellationToken.None));
    }

    private sealed class Handler : HttpMessageHandler
    {
        public List<(HttpMethod Method, string Path, Dictionary<string, string> Headers)> Requests { get; } = [];
        public Func<HttpRequestMessage, HttpResponseMessage> OnRequest { get; set; } = _ => new HttpResponseMessage(HttpStatusCode.OK);

        public static HttpResponseMessage Json(object data) =>
            new(HttpStatusCode.OK)
            {
                Content = new StringContent(JsonSerializer.Serialize(new { status = 200, data }), Encoding.UTF8, "application/json")
            };

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var headers = request.Headers.ToDictionary(h => h.Key, h => string.Join(",", h.Value), StringComparer.Ordinal);
            Requests.Add((request.Method, request.RequestUri!.AbsolutePath, headers));
            return Task.FromResult(OnRequest(request));
        }
    }
}
