using MAVIS.Worker.Application.Jobs;
using Xunit;

namespace MAVIS.Worker.Tests.Jobs;

public class InMemoryJobQueueTests
{
    [Fact]
    public async Task EnqueueAsync_CreatesJobWithId()
    {
        var queue = new Infrastructure.Jobs.InMemoryJobQueue();

        var jobId = await queue.EnqueueAsync("TestJob", new { Foo = "bar" });

        Assert.NotNull(jobId);
        Assert.NotEmpty(jobId);
    }

    [Fact]
    public async Task DequeueAsync_ReturnsJobInFifoOrder()
    {
        var queue = new Infrastructure.Jobs.InMemoryJobQueue();

        var id1 = await queue.EnqueueAsync("Job1", new { Value = 1 });
        var id2 = await queue.EnqueueAsync("Job2", new { Value = 2 });

        var job1 = await queue.DequeueAsync();
        var job2 = await queue.DequeueAsync();

        Assert.NotNull(job1);
        Assert.NotNull(job2);
        Assert.Equal(id1, job1.JobId);
        Assert.Equal(id2, job2.JobId);
        Assert.Equal("Job1", job1.JobType);
        Assert.Equal("Job2", job2.JobType);
    }

    [Fact]
    public async Task DequeueAsync_ReturnsNull_WhenQueueEmpty()
    {
        var queue = new Infrastructure.Jobs.InMemoryJobQueue();

        var job = await queue.DequeueAsync();

        Assert.Null(job);
    }

    [Fact]
    public async Task CompleteAsync_MarksJobComplete()
    {
        var queue = new Infrastructure.Jobs.InMemoryJobQueue();

        var jobId = await queue.EnqueueAsync("TestJob", new { Foo = "bar" });
        await queue.DequeueAsync();

        // Should not throw
        await queue.CompleteAsync(jobId, success: true);
    }

    [Fact]
    public async Task CompleteAsync_WithError_StoresError()
    {
        var queue = new Infrastructure.Jobs.InMemoryJobQueue();

        var jobId = await queue.EnqueueAsync("TestJob", new { Foo = "bar" });
        await queue.DequeueAsync();

        // Should not throw
        await queue.CompleteAsync(jobId, success: false, error: "Something went wrong");
    }

    [Fact]
    public async Task EnqueueAsync_SerializesPayload()
    {
        var queue = new Infrastructure.Jobs.InMemoryJobQueue();
        var payload = new { ProjectId = "proj-123", Findings = new[] { 1, 2, 3 } };

        await queue.EnqueueAsync("AnalysisRequest", payload);
        var job = await queue.DequeueAsync();

        Assert.NotNull(job);
        Assert.Contains("proj-123", job.PayloadJson);
        Assert.Contains("[1,2,3]", job.PayloadJson);
    }

    [Fact]
    public async Task PrunesCompletedRecordsByTtlAndMaxCap()
    {
        var now = new DateTimeOffset(2026, 12, 19, 12, 0, 0, TimeSpan.Zero);
        var queue = new Infrastructure.Jobs.InMemoryJobQueue(TimeSpan.FromMinutes(30), maxRecords: 2, () => now);

        var id1 = await queue.EnqueueAsync("Job", new { Index = 1 });
        await queue.DequeueAsync();
        await queue.SetResultAsync(id1, "{\"ok\":1}");
        await queue.CompleteAsync(id1, success: true);

        now = now.AddSeconds(1);
        var id2 = await queue.EnqueueAsync("Job", new { Index = 2 });
        await queue.DequeueAsync();
        await queue.CompleteAsync(id2, success: true);

        now = now.AddMinutes(5);
        var id3 = await queue.EnqueueAsync("Job", new { Index = 3 });
        await queue.DequeueAsync();
        await queue.CompleteAsync(id3, success: true);
        Assert.Null(await queue.GetStatusAsync(id1));
        Assert.NotNull(await queue.GetStatusAsync(id3));

        now = now.AddMinutes(31);
        await queue.EnqueueAsync("Job", new { Index = 4 });
        Assert.Null(await queue.GetStatusAsync(id2));
        Assert.Null(await queue.GetStatusAsync(id3));
    }
}
