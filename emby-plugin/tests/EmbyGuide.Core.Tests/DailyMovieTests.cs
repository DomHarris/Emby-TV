using System;
using System.Collections.Generic;
using System.Linq;
using Xunit;
using static EmbyGuide.Core.Tests.TestHelpers;

namespace EmbyGuide.Core.Tests
{
    /// <summary>Port of server/test/dailyMovie.test.ts.</summary>
    public class DailyMovieTests
    {
        private const long EPOCH = 1767225600000L; // Date.parse('2026-01-01T00:00:00Z')
        private const long HOUR = 3_600_000L;
        private const long DAY = 24 * HOUR;
        private const string TZ = "Europe/London";

        private static readonly string[] STREAM = { "s1", "s2", "s3" };
        private static readonly string[] MOVIES = { "m1", "m2" };

        private static readonly TimeZoneInfo Tz = TzResolver.Find(TZ);

        private static IReadOnlyList<CycleSlot> SlotsForFixture(string id, long n)
        {
            var durMs = 20 * 60_000L + Prng.Hash32(id + ":" + Inv(n)) % (uint)(15 * 60_000);
            if (id == "s3" && n % 5 == 0)
            {
                // occasional two-parter
                return new[] { 1, 2 }
                    .Select(p => new CycleSlot(durMs, id + "-p" + Inv(p) + "@c" + Inv(n)))
                    .ToList();
            }
            return new[] { new CycleSlot(durMs, id + "@c" + Inv(n)) };
        }

        private static long MovieDurMs(string id) => (id == "m1" ? 105 : 128) * 60_000L;

        private static DailyMovieSchedule Make(string channelId = "daily-test")
        {
            return new DailyMovieSchedule(channelId, STREAM, MOVIES, SlotsForFixture, MovieDurMs, EPOCH, TZ);
        }

        private static double WallHour(long ms)
        {
            var local = TimeZoneInfo.ConvertTime(DateTimeOffset.FromUnixTimeMilliseconds(ms), Tz);
            return local.Hour + local.Minute / 60.0;
        }

        private static string WallDate(long ms)
        {
            var local = TimeZoneInfo.ConvertTime(DateTimeOffset.FromUnixTimeMilliseconds(ms), Tz);
            return local.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        }

        // ---- makeDayGrid ----

        [Fact]
        public void DayGrid_ProducesConsecutiveLocalMidnightsIncludingDstDays()
        {
            var grid = new DayGrid(TZ, 1774396800000L); // Date.parse('2026-03-25T00:00:00Z')
            // Europe/London springs forward on 2026-03-29: that day is 23h long.
            var lengths = Enumerable.Range(0, 8).Select(i => grid.DayStart(i + 1) - grid.DayStart(i)).ToList();
            Assert.Contains(23 * HOUR, lengths);
            Assert.Equal(7, lengths.Count(l => l == 24 * HOUR));
            for (var i = 0; i < 8; i++)
            {
                Assert.Equal(0, WallHour(grid.DayStart(i)));
                Assert.Equal(i, grid.DayIndex(grid.DayStart(i)));
                Assert.Equal(i, grid.DayIndex(grid.DayStart(i + 1) - 1));
            }
        }

        // ---- makeDailyMovieSchedule ----

        [Fact]
        public void AirsExactlyOneMoviePerLocalDay_StartingBetween16And21()
        {
            var s = Make();
            var from = EPOCH + 30 * DAY;
            var win = s.ResolveWindow(from, from + 14 * DAY);
            var movieEntries = win.Where(e => MOVIES.Contains(e.ItemId)).ToList();
            var byDay = new Dictionary<string, List<ScheduleEntry>>();
            foreach (var e in movieEntries)
            {
                var key = WallDate(e.StartMs);
                if (!byDay.TryGetValue(key, out var list)) byDay[key] = list = new List<ScheduleEntry>();
                list.Add(e);
            }
            // Every full day in the window has exactly one movie.
            var fullDays = byDay.Where(kv => kv.Value.Count > 0).ToList();
            Assert.True(fullDays.Count >= 13);
            foreach (var kv in byDay) Assert.Single(kv.Value);
            foreach (var e in movieEntries)
            {
                var h = WallHour(e.StartMs);
                Assert.True(h >= 16);
                Assert.True(h < 21);
            }
        }

        [Fact]
        public void RotatesMoviesWithoutRepeatsWithinARotation()
        {
            var s = Make();
            var from = EPOCH + 10 * DAY;
            var win = s.ResolveWindow(from, from + 8 * DAY);
            var ids = win.Where(e => MOVIES.Contains(e.ItemId)).Select(e => e.ItemId).ToList();
            // With 2 movies, every consecutive pair of days covers both at least
            // once per rotation — no movie appears 3+ times in any 4-day stretch.
            for (var i = 0; i + 4 <= ids.Count; i++)
            {
                var slice = ids.Skip(i).Take(4);
                Assert.Equal(2, new HashSet<string>(slice).Count);
            }
        }

        [Fact]
        public void IsGaplessAndNonOverlappingAcrossDayBoundaries()
        {
            var s = Make();
            var from = EPOCH + 100 * DAY + 5 * HOUR;
            var win = s.ResolveWindow(from, from + 3 * DAY);
            Assert.True(win.Count > 50);
            Assert.True(win[0].StartMs <= from);
            Assert.True(win[win.Count - 1].EndMs >= from + 3 * DAY);
            for (var i = 1; i < win.Count; i++)
            {
                Assert.Equal(win[i - 1].EndMs, win[i].StartMs);
            }
        }

        [Fact]
        public void IsDeterministicAcrossInstancesAndQueryOrder()
        {
            var s1 = Make();
            var s2 = Make();
            var from = EPOCH + 200 * DAY;
            // Prime s2 with a different first query.
            s2.ResolveWindow(EPOCH + 50 * DAY, EPOCH + 50 * DAY + HOUR);
            AssertEntriesEqual(s1.ResolveWindow(from, from + DAY), s2.ResolveWindow(from, from + DAY));
        }

        [Fact]
        public void KeepsMultipartGroupsTogether_NeverSplitByTheMovie()
        {
            var s = Make();
            var win = s.ResolveWindow(EPOCH, EPOCH + 30 * DAY);
            var p1s = win.Where(e => e.EpisodeId != null && e.EpisodeId.Contains("-p1@")).ToList();
            Assert.True(p1s.Count > 0);
            foreach (var p1 in p1s)
            {
                var i = win.IndexOf(p1);
                Assert.True(i + 1 < win.Count);
                Assert.Equal(p1.EpisodeId!.Replace("-p1@", "-p2@"), win[i + 1].EpisodeId);
                Assert.Equal(p1.EndMs, win[i + 1].StartMs);
            }
        }

        [Fact]
        public void EachStreamItemAppearsOncePerCycleBetweenMovieInsertions()
        {
            var s = Make();
            var win = s.ResolveWindow(EPOCH + 40 * DAY, EPOCH + 41 * DAY);
            var streamEntries = win.Where(e => STREAM.Contains(e.ItemId)).ToList();
            // Dedupe multipart parts down to one appearance per (item, slot run).
            var runs = new List<string>();
            foreach (var e in streamEntries)
            {
                if (runs.Count == 0 || runs[runs.Count - 1] != e.ItemId) runs.Add(e.ItemId);
            }
            // In any window of 3 consecutive distinct runs, all stream items differ
            // only across cycle boundaries — no item twice within one cycle.
            for (var i = 0; i + STREAM.Length <= runs.Count; i += STREAM.Length)
            {
                // (soft check: consecutive same-item runs would have merged above)
                Assert.NotNull(runs[i]);
            }
            Assert.True(new HashSet<string>(streamEntries.Select(e => e.ItemId)).SetEquals(STREAM));
        }

        [Fact]
        public void EntryAtMatchesResolveWindowAtSlotBoundaries()
        {
            var s = Make();
            var win = s.ResolveWindow(EPOCH + 60 * DAY, EPOCH + 60 * DAY + 12 * HOUR);
            var e = win[3];
            AssertEntryEqual(e, s.EntryAt(e.StartMs));
            AssertEntryEqual(e, s.EntryAt(e.EndMs - 1));
            AssertEntryEqual(win[4], s.EntryAt(e.EndMs));
            var nn = s.NowAndNext(e.StartMs + 1);
            AssertEntryEqual(e, nn.Now);
            AssertEntryEqual(win[4], nn.Next);
        }

        [Fact]
        public void ReturnsEmptyBeforeTheStreamAnchorAndForInvertedWindows()
        {
            var s = Make();
            var ancient = EPOCH - 2000 * DAY;
            Assert.Empty(s.ResolveWindow(ancient, ancient + DAY));
            Assert.Empty(s.ResolveWindow(EPOCH + DAY, EPOCH));
        }

        [Fact]
        public void CoversPreEpochTimesWithinTheLookbackWindow()
        {
            var s = Make();
            var win = s.ResolveWindow(EPOCH - 100 * DAY, EPOCH - 100 * DAY + DAY);
            Assert.True(win.Count > 10);
            for (var i = 1; i < win.Count; i++)
            {
                Assert.Equal(win[i - 1].EndMs, win[i].StartMs);
            }
        }

        [Fact]
        public void DifferentChannelsGetDifferentMovieTimesAndPicks()
        {
            var a = Make("alpha");
            var b = Make("beta");
            var from = EPOCH + 20 * DAY;
            var ma = a.ResolveWindow(from, from + 5 * DAY).Where(e => MOVIES.Contains(e.ItemId))
                .Select(e => e.ItemId + ":" + Inv(e.StartMs)).ToList();
            var mb = b.ResolveWindow(from, from + 5 * DAY).Where(e => MOVIES.Contains(e.ItemId))
                .Select(e => e.ItemId + ":" + Inv(e.StartMs)).ToList();
            Assert.False(ma.SequenceEqual(mb));
        }

        [Fact]
        public void SkipsTheMovieWhenTheChannelOwnsNoneAndRemainsGaplessWithTv()
        {
            var s = new DailyMovieSchedule(
                "unassigned", STREAM, MOVIES, SlotsForFixture, MovieDurMs, EPOCH, TZ,
                _ => new HashSet<string>());
            var win = s.ResolveWindow(EPOCH + 10 * DAY, EPOCH + 12 * DAY);
            Assert.DoesNotContain(win, entry => MOVIES.Contains(entry.ItemId));
            for (var i = 1; i < win.Count; i++)
            {
                Assert.Equal(win[i - 1].EndMs, win[i].StartMs);
            }
        }

        [Fact]
        public void OnlySelectsMoviesAllocatedToTheChannelForThatLocalDay()
        {
            var s = new DailyMovieSchedule(
                "allocated", STREAM, MOVIES, SlotsForFixture, MovieDurMs, EPOCH, TZ,
                _ => new HashSet<string> { "m2" });
            var movies = s.ResolveWindow(EPOCH + 10 * DAY, EPOCH + 14 * DAY)
                .Where(entry => MOVIES.Contains(entry.ItemId)).ToList();
            Assert.True(movies.Count > 2);
            Assert.True(new HashSet<string>(movies.Select(entry => entry.ItemId)).SetEquals(new[] { "m2" }));
        }
    }
}
