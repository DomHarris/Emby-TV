using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using EmbyGuide.Plugin.Snapshot;
using MediaBrowser.Model.Tasks;

namespace EmbyGuide.Plugin.Tasks
{
    /// <summary>
    /// Dashboard task mirroring the Node server's cache TTL refresh
    /// (CACHE_TTL_MINUTES default 360 → a 6h interval trigger).
    /// </summary>
    public class RebuildSnapshotTask : IScheduledTask
    {
        public string Name => "Rebuild guide snapshot";

        public string Key => "EmbyGuideRebuildSnapshot";

        public string Description =>
            "Rebuilds the Emby Guide channel line-up and schedules from the current library.";

        public string Category => "Emby Guide";

        public Task Execute(CancellationToken cancellationToken, IProgress<double> progress)
        {
            var service = SnapshotService.Instance;
            if (service == null) return Task.CompletedTask;
            return Task.Run(() =>
            {
                service.RebuildNow();
                progress.Report(100);
            }, cancellationToken);
        }

        public IEnumerable<TaskTriggerInfo> GetDefaultTriggers()
        {
            return new[]
            {
                new TaskTriggerInfo
                {
                    Type = TaskTriggerInfo.TriggerInterval,
                    IntervalTicks = TimeSpan.FromHours(6).Ticks,
                },
            };
        }
    }
}
