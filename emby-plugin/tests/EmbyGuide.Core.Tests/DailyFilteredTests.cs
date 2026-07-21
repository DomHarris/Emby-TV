using System.Collections.Generic;
using System.Linq;
using Xunit;
using static EmbyGuide.Core.Tests.TestHelpers;

namespace EmbyGuide.Core.Tests
{
    /// <summary>Port of server/test/dailyFiltered.test.ts.</summary>
    public class DailyFilteredTests
    {
        private const long EPOCH = 1767225600000L; // Date.parse('2026-01-01T00:00:00Z')
        private const long HOUR = 3_600_000L;
        private const long DAY = 24 * HOUR;

        [Fact]
        public void SkipsUnavailableMoviesAndKeepsMixedChannelsGaplessWithTv()
        {
            var schedule = DailyFilteredSchedule.Create(
                "mixed", new[] { "movie", "tv" }, _ => HOUR, EPOCH, "UTC", (id, _) => id == "tv");
            var entries = schedule.ResolveWindow(EPOCH, EPOCH + 6 * HOUR);
            Assert.Equal(Enumerable.Repeat("tv", 6), entries.Select(entry => entry.ItemId));
            for (var i = 1; i < entries.Count; i++)
            {
                Assert.Equal(entries[i - 1].EndMs, entries[i].StartMs);
            }
        }

        [Fact]
        public void SupportsTheMovieOnlyFallbackWithoutGoingOffAir()
        {
            var allowed = new HashSet<string>();
            var schedule = DailyFilteredSchedule.Create(
                "movies", new[] { "m1", "m2" }, _ => HOUR, EPOCH, "UTC",
                (id, _) => allowed.Contains(id) || allowed.Count == 0);
            var entries = schedule.ResolveWindow(EPOCH, EPOCH + 4 * HOUR);
            Assert.Equal(4, entries.Count);
            Assert.True(new HashSet<string>(entries.Select(entry => entry.ItemId)).SetEquals(new[] { "m1", "m2" }));
        }

        [Fact]
        public void OwnsAMovieByItsLocalStartDateWhenItCrossesMidnight()
        {
            var schedule = DailyFilteredSchedule.Create(
                "crossing", new[] { "movie" }, _ => 25 * HOUR, EPOCH, "UTC", (_, __) => true);
            var entries = schedule.ResolveWindow(EPOCH, EPOCH + 3 * DAY);
            var crossing = entries.FirstOrDefault(entry => entry.StartMs < EPOCH + DAY && entry.EndMs > EPOCH + DAY);
            Assert.NotNull(crossing);
            AssertEntryEqual(crossing, schedule.EntryAt(EPOCH + DAY));
        }

        [Fact]
        public void IsDeterministicAcrossInstancesAndQueryOrder()
        {
            IChannelSchedule Make() => DailyFilteredSchedule.Create(
                "stable", new[] { "m1", "m2", "tv" }, _ => HOUR, EPOCH, "Europe/London",
                (id, startMs) => id == "tv" || ScheduleMathProxy.FloorDiv(startMs, DAY) % 2 == 0);
            var a = Make();
            var b = Make();
            b.ResolveWindow(EPOCH + 2 * DAY, EPOCH + 3 * DAY);
            AssertEntriesEqual(
                a.ResolveWindow(EPOCH + 10 * DAY, EPOCH + 11 * DAY),
                b.ResolveWindow(EPOCH + 10 * DAY, EPOCH + 11 * DAY));
        }
    }
}
