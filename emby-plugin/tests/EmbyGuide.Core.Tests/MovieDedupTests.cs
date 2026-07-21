using System.Collections.Generic;
using System.Linq;
using Xunit;

namespace EmbyGuide.Core.Tests
{
    /// <summary>Port of server/test/movieDedup.test.ts.</summary>
    public class MovieDedupTests
    {
        private const long EPOCH = 1767225600000L; // Date.parse('2026-01-01T00:00:00Z')
        private const long DAY = 24 * 3_600_000L;

        private static (string ChannelId, IReadOnlyList<string> MovieIds) Pool(string channelId, params string[] movieIds)
            => (channelId, movieIds);

        [Fact]
        public void AssignsSharedItemsOnceAndLeavesUniqueItemsWithTheirChannel()
        {
            var allocation = new DailyMovieAllocation(new[]
            {
                Pool("narrow", "shared", "shared"),
                Pool("broad", "shared", "unique"),
            }, EPOCH, "Europe/London");
            var narrow = allocation.AllowedMovieIds("narrow", EPOCH + DAY);
            var broad = allocation.AllowedMovieIds("broad", EPOCH + DAY);
            Assert.True(narrow.SetEquals(new[] { "shared" }));
            Assert.True(broad.SetEquals(new[] { "unique" }));
        }

        [Fact]
        public void GivesAConflictToTheChannelWithFewerAlternatives()
        {
            var allocation = new DailyMovieAllocation(new[]
            {
                Pool("broad", "shared", "b", "c"),
                Pool("narrow", "shared"),
            }, EPOCH, "UTC");
            Assert.True(allocation.AllowedMovieIds("narrow", EPOCH).Contains("shared"));
            Assert.False(allocation.AllowedMovieIds("broad", EPOCH).Contains("shared"));
        }

        [Fact]
        public void IsStableAcrossInstancesAndQueryOrder_WhileEqualTiesCanRotateByDate()
        {
            var channels = new[]
            {
                Pool("first", "shared"),
                Pool("second", "shared"),
            };
            var a = new DailyMovieAllocation(channels, EPOCH, "UTC");
            var b = new DailyMovieAllocation(channels, EPOCH, "UTC");
            b.AllowedMovieIds("second", EPOCH + 20 * DAY);
            for (var day = 0; day < 20; day++)
            {
                Assert.True(a.AllowedMovieIds("first", EPOCH + day * DAY)
                    .SetEquals(b.AllowedMovieIds("first", EPOCH + day * DAY)));
            }
            var owners = new HashSet<string>(Enumerable.Range(0, 20).Select(day =>
                a.AllowedMovieIds("first", EPOCH + day * DAY).Contains("shared") ? "first" : "second"));
            Assert.True(owners.SetEquals(new[] { "first", "second" }));
        }

        [Fact]
        public void UsesTheLocalStartDateIncludingAcrossADstTransition()
        {
            var allocation = new DailyMovieAllocation(new[]
            {
                Pool("a", "shared"),
                Pool("b", "shared"),
            }, EPOCH, "Europe/London");
            var beforeMidnight = 1774825140000L; // Date.parse('2026-03-29T22:59:00Z') — 23:59 BST
            var afterMidnight = 1774825260000L; // Date.parse('2026-03-29T23:01:00Z') — 00:01 BST next day
            var beforeOwners = new[] { "a", "b" }
                .Where(id => allocation.AllowedMovieIds(id, beforeMidnight).Contains("shared")).ToList();
            var afterOwners = new[] { "a", "b" }
                .Where(id => allocation.AllowedMovieIds(id, afterMidnight).Contains("shared")).ToList();
            Assert.Single(beforeOwners);
            Assert.Single(afterOwners);
        }

        [Fact]
        public void IgnoresChannelsAndNonMovieIdsThatAreNotSuppliedToTheAllocator()
        {
            var allocation = new DailyMovieAllocation(new[]
            {
                Pool("curated", "movie"),
            }, EPOCH, "UTC");
            Assert.True(allocation.AllowedMovieIds("curated", EPOCH).SetEquals(new[] { "movie" }));
            Assert.Empty(allocation.AllowedMovieIds("built-in", EPOCH));
        }

        [Fact]
        public void PreventsCoordinatedMixedChannelsFromAiringOneMovieOnTheSameDay()
        {
            var pools = new[]
            {
                Pool("a", "shared", "a-only"),
                Pool("b", "shared", "b-only"),
            };
            var allocation = new DailyMovieAllocation(pools, EPOCH, "UTC");
            var schedules = pools.Select(pool => new DailyMovieSchedule(
                pool.ChannelId,
                new[] { "tv-" + pool.ChannelId },
                pool.MovieIds,
                (id, n) => new[] { new CycleSlot(30 * 60_000L) },
                _ => 90 * 60_000L,
                EPOCH,
                "UTC",
                startMs => allocation.AllowedMovieIds(pool.ChannelId, startMs))).ToList();
            for (var day = 5; day < 15; day++)
            {
                var movieChannels = new Dictionary<string, HashSet<int>>();
                for (var channelIndex = 0; channelIndex < schedules.Count; channelIndex++)
                {
                    foreach (var entry in schedules[channelIndex].ResolveWindow(EPOCH + day * DAY, EPOCH + (day + 1) * DAY))
                    {
                        if (!entry.ItemId.StartsWith("tv-", System.StringComparison.Ordinal))
                        {
                            if (!movieChannels.TryGetValue(entry.ItemId, out var owners))
                            {
                                movieChannels[entry.ItemId] = owners = new HashSet<int>();
                            }
                            owners.Add(channelIndex);
                        }
                    }
                }
                foreach (var owners in movieChannels.Values) Assert.Single(owners);
            }
        }
    }
}
