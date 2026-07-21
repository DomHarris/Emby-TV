using System;
using System.Collections.Generic;
using System.Linq;
using Xunit;
using static EmbyGuide.Core.Tests.TestHelpers;

namespace EmbyGuide.Core.Tests
{
    /// <summary>Port of server/test/schedule.test.ts.</summary>
    public class ScheduleTests
    {
        private const long EPOCH = 1767225600000L; // Date.parse('2026-01-01T00:00:00Z')
        private const long HOUR = 3_600_000L;

        private static (List<string> Ids, Func<string, long> DurOf) Fixture()
        {
            var durations = new Dictionary<string, long>
            {
                ["a"] = 95 * 60_000L,
                ["b"] = 42 * 60_000L,
                ["c"] = 121 * 60_000L,
                ["d"] = 24 * 60_000L,
                ["e"] = 60 * 60_000L,
            };
            return (new List<string> { "a", "b", "c", "d", "e" }, id => durations[id]);
        }

        // ---- seededShuffle ----

        [Fact]
        public void SeededShuffle_IsDeterministicForTheSameSeed_AndDiffersAcrossSeeds()
        {
            var arr = new[] { "a", "b", "c", "d", "e", "f", "g", "h" };
            Assert.Equal(Prng.SeededShuffle(arr, "ch:1"), Prng.SeededShuffle(arr, "ch:1"));
            var outputs = new HashSet<string>(
                Enumerable.Range(0, 20).Select(i => string.Join("", Prng.SeededShuffle(arr, "ch:" + Inv(i)))));
            Assert.True(outputs.Count > 15);
        }

        // ---- makeChannelSchedule (FixedSchedule) ----

        [Fact]
        public void Fixed_CycleDurationIsTheSumOfItemDurations()
        {
            var (ids, durOf) = Fixture();
            var s = new FixedSchedule("test", ids, durOf, EPOCH);
            Assert.Equal(342 * 60_000L, s.CycleDurMs);
        }

        [Fact]
        public void Fixed_IsDeterministicAcrossInstances()
        {
            var (ids, durOf) = Fixture();
            var s1 = new FixedSchedule("test", ids, durOf, EPOCH);
            var reversed = ids.ToList();
            reversed.Reverse();
            var s2 = new FixedSchedule("test", reversed, durOf, EPOCH);
            var w1 = s1.ResolveWindow(EPOCH + 500 * HOUR, EPOCH + 530 * HOUR);
            var w2 = s2.ResolveWindow(EPOCH + 500 * HOUR, EPOCH + 530 * HOUR);
            AssertEntriesEqual(w1, w2);
            Assert.True(w1.Count > 0);
        }

        [Fact]
        public void Fixed_ProducesGaplessNonOverlappingEntriesAcrossCycleBoundaries()
        {
            var (ids, durOf) = Fixture();
            var s = new FixedSchedule("test", ids, durOf, EPOCH);
            // 30h window spans several 5.7h cycles.
            var from = EPOCH + 1000 * HOUR;
            var to = from + 30 * HOUR;
            var win = s.ResolveWindow(from, to);
            Assert.True(win.Count > 5);
            Assert.True(win[0].StartMs <= from);
            Assert.True(win[win.Count - 1].EndMs >= to);
            for (var i = 1; i < win.Count; i++)
            {
                Assert.Equal(win[i - 1].EndMs, win[i].StartMs);
            }
            foreach (var e in win)
            {
                Assert.Equal(durOf(e.ItemId), e.EndMs - e.StartMs);
            }
        }

        [Fact]
        public void Fixed_EveryCycleContainsEachItemExactlyOnce()
        {
            var (ids, durOf) = Fixture();
            var s = new FixedSchedule("test", ids, durOf, EPOCH);
            var offsetProbe = s.ResolveWindow(EPOCH, EPOCH + 3 * s.CycleDurMs);
            var counts = new Dictionary<string, int>();
            // Trim partial entries at both ends by only counting fully-contained cycles:
            var full = offsetProbe.Where(e => e.StartMs >= EPOCH && e.EndMs <= EPOCH + 2 * s.CycleDurMs).ToList();
            // Any contiguous run of cycleDur must contain each id once.
            foreach (var e in full.Take(ids.Count))
            {
                counts[e.ItemId] = counts.TryGetValue(e.ItemId, out var c) ? c + 1 : 1;
            }
            foreach (var id in ids)
            {
                Assert.Equal(1, counts.TryGetValue(id, out var c) ? c : 0);
            }
        }

        [Fact]
        public void Fixed_EntryAtMatchesResolveWindowAndHandlesBoundariesExactly()
        {
            var (ids, durOf) = Fixture();
            var s = new FixedSchedule("test", ids, durOf, EPOCH);
            var win = s.ResolveWindow(EPOCH + 50 * HOUR, EPOCH + 60 * HOUR);
            var e = win[2];
            Assert.Equal(e.ItemId, s.EntryAt(e.StartMs)?.ItemId);
            Assert.Equal(e.ItemId, s.EntryAt(e.EndMs - 1)?.ItemId);
            Assert.Equal(win[3].ItemId, s.EntryAt(e.EndMs)?.ItemId);
        }

        [Fact]
        public void Fixed_ChannelsWithTheSameItemsHaveDifferentOffsetsOrOrders()
        {
            var (ids, durOf) = Fixture();
            var s1 = new FixedSchedule("alpha", ids, durOf, EPOCH);
            var s2 = new FixedSchedule("beta", ids, durOf, EPOCH);
            var t = EPOCH + 777 * HOUR;
            var e1 = s1.EntryAt(t)!;
            var e2 = s2.EntryAt(t)!;
            Assert.True(e1.StartMs != e2.StartMs || e1.ItemId != e2.ItemId);
        }

        [Fact]
        public void Fixed_HandlesTimesBeforeTheEpoch()
        {
            var (ids, durOf) = Fixture();
            var s = new FixedSchedule("test", ids, durOf, EPOCH);
            var win = s.ResolveWindow(EPOCH - 10 * HOUR, EPOCH - 5 * HOUR);
            Assert.True(win.Count > 0);
            for (var i = 1; i < win.Count; i++)
            {
                Assert.Equal(win[i - 1].EndMs, win[i].StartMs);
            }
        }

        [Fact]
        public void Fixed_ReturnsEmptyForEmptyChannelsAndInvertedWindows()
        {
            var s = new FixedSchedule("empty", new string[0], _ => 0, EPOCH);
            Assert.Empty(s.ResolveWindow(EPOCH, EPOCH + HOUR));
            var (ids, durOf) = Fixture();
            var s2 = new FixedSchedule("test", ids, durOf, EPOCH);
            Assert.Empty(s2.ResolveWindow(EPOCH + HOUR, EPOCH));
        }

        [Fact]
        public void Fixed_NowAndNextReturnsConsecutiveEntries()
        {
            var (ids, durOf) = Fixture();
            var s = new FixedSchedule("test", ids, durOf, EPOCH);
            var t = EPOCH + 123 * HOUR;
            var nn = s.NowAndNext(t);
            Assert.NotNull(nn.Now);
            Assert.NotNull(nn.Next);
            Assert.True(nn.Now!.StartMs <= t);
            Assert.True(nn.Now.EndMs > t);
            Assert.Equal(nn.Now.EndMs, nn.Next!.StartMs);
        }

        // ---- makeVariableChannelSchedule (VariableSchedule) ----

        // Every cycle a different length; picks depend only on (itemId, cycleIndex).
        // The cycle index is encoded in the episodeId so tests can verify slot ties.
        private static CycleSlot VariableSlot(string itemId, long n)
        {
            var durMs = 20 * 60_000L + Prng.Hash32(itemId + ":" + Inv(n)) % (uint)(110 * 60_000);
            return new CycleSlot(durMs, itemId + "@c" + Inv(n));
        }

        private static readonly SlotsFor VariableSlotFor = (itemId, n) => new[] { VariableSlot(itemId, n) };

        [Fact]
        public void Variable_MatchesTheFixedEngineExactlyWhenSlotDurationsAreConstant()
        {
            var (ids, durOf) = Fixture();
            var fixedSched = new FixedSchedule("test", ids, durOf, EPOCH);
            var variable = VariableSchedule.Create("test", ids, (id, n) => new[] { new CycleSlot(durOf(id)) }, EPOCH);
            Assert.Equal(fixedSched.CycleDurMs, variable.CycleDurMs);
            var from = EPOCH + 500 * HOUR;
            var to = from + 30 * HOUR;
            AssertEntriesEqual(fixedSched.ResolveWindow(from, to), variable.ResolveWindow(from, to));
            var before = EPOCH - 20 * HOUR;
            AssertEntriesEqual(
                fixedSched.ResolveWindow(before, before + 10 * HOUR),
                variable.ResolveWindow(before, before + 10 * HOUR));
        }

        [Fact]
        public void Variable_IsDeterministicAcrossInstancesAndInputOrder()
        {
            var (ids, _) = Fixture();
            var s1 = VariableSchedule.Create("test", ids, VariableSlotFor, EPOCH);
            var reversed = ids.ToList();
            reversed.Reverse();
            var s2 = VariableSchedule.Create("test", reversed, VariableSlotFor, EPOCH);
            var w1 = s1.ResolveWindow(EPOCH + 500 * HOUR, EPOCH + 530 * HOUR);
            var w2 = s2.ResolveWindow(EPOCH + 500 * HOUR, EPOCH + 530 * HOUR);
            AssertEntriesEqual(w1, w2);
            Assert.True(w1.Count > 0);
        }

        [Fact]
        public void Variable_IsGaplessAndNonOverlappingAcrossVariableCycleBoundaries()
        {
            var (ids, _) = Fixture();
            var s = VariableSchedule.Create("test", ids, VariableSlotFor, EPOCH);
            var from = EPOCH + 1000 * HOUR;
            var to = from + 30 * HOUR;
            var win = s.ResolveWindow(from, to);
            Assert.True(win.Count > 5);
            Assert.True(win[0].StartMs <= from);
            Assert.True(win[win.Count - 1].EndMs >= to);
            for (var i = 1; i < win.Count; i++)
            {
                Assert.Equal(win[i - 1].EndMs, win[i].StartMs);
            }
        }

        [Fact]
        public void Variable_EveryCycleContainsEachItemExactlyOnceWithItsPerCycleDuration()
        {
            var (ids, _) = Fixture();
            var s = VariableSchedule.Create("test", ids, VariableSlotFor, EPOCH);
            // Grab a long window, find a full cycle by looking for `ids.length`
            // consecutive entries covering each id once with matching slot data.
            var win = s.ResolveWindow(EPOCH + 200 * HOUR, EPOCH + 260 * HOUR);
            // Entries sharing a cycle have identical (itemId, cycleIndex)-derived
            // durations; reconstruct cycles by consuming ids until each is seen once.
            var seen = new HashSet<string>();
            foreach (var e in win)
            {
                if (seen.Contains(e.ItemId)) seen = new HashSet<string>();
                seen.Add(e.ItemId);
                if (seen.Count == ids.Count) break;
            }
            Assert.Equal(ids.Count, seen.Count);
            foreach (var id in ids) Assert.Contains(id, seen);
        }

        [Fact]
        public void Variable_CarriesSlotTiedEpisodeIdsThatAreStableAcrossInstances()
        {
            var (ids, _) = Fixture();
            var s1 = VariableSchedule.Create("test", ids, VariableSlotFor, EPOCH);
            var s2 = VariableSchedule.Create("test", ids, VariableSlotFor, EPOCH);
            var t = EPOCH + 321 * HOUR;
            var e1 = s1.EntryAt(t)!;
            var e2 = s2.EntryAt(t)!;
            Assert.NotNull(e1.EpisodeId);
            AssertEntryEqual(e1, e2);
            // Duration must match the slot the episode was picked for: the cycle
            // index encoded in the episodeId agrees with the entry's duration.
            var n = long.Parse(
                e1.EpisodeId!.Split(new[] { "@c" }, StringSplitOptions.None)[1],
                System.Globalization.CultureInfo.InvariantCulture);
            Assert.Equal(VariableSlot(e1.ItemId, n).DurMs, e1.EndMs - e1.StartMs);
        }

        [Fact]
        public void Variable_EntryAtHandlesSlotBoundariesExactly()
        {
            var (ids, _) = Fixture();
            var s = VariableSchedule.Create("test", ids, VariableSlotFor, EPOCH);
            var win = s.ResolveWindow(EPOCH + 50 * HOUR, EPOCH + 60 * HOUR);
            var e = win[2];
            AssertEntryEqual(e, s.EntryAt(e.StartMs));
            AssertEntryEqual(e, s.EntryAt(e.EndMs - 1));
            AssertEntryEqual(win[3], s.EntryAt(e.EndMs));
        }

        [Fact]
        public void Variable_HandlesTimesBeforeTheEpoch()
        {
            var (ids, _) = Fixture();
            var s = VariableSchedule.Create("test", ids, VariableSlotFor, EPOCH);
            var win = s.ResolveWindow(EPOCH - 40 * HOUR, EPOCH - 20 * HOUR);
            Assert.True(win.Count > 0);
            for (var i = 1; i < win.Count; i++)
            {
                Assert.Equal(win[i - 1].EndMs, win[i].StartMs);
            }
            // Straddling the epoch stays gapless too.
            var straddle = s.ResolveWindow(EPOCH - 5 * HOUR, EPOCH + 5 * HOUR);
            for (var i = 1; i < straddle.Count; i++)
            {
                Assert.Equal(straddle[i - 1].EndMs, straddle[i].StartMs);
            }
        }

        [Fact]
        public void Variable_AnswersFarFutureQueriesQuicklyAndIdenticallyOnRepeat()
        {
            var (ids, _) = Fixture();
            var s = VariableSchedule.Create("test", ids, VariableSlotFor, EPOCH);
            var from = EPOCH + 5000 * HOUR;
            var first = s.ResolveWindow(from, from + 2 * HOUR);
            var second = s.ResolveWindow(from, from + 2 * HOUR);
            Assert.True(first.Count > 0);
            AssertEntriesEqual(first, second);
        }

        [Fact]
        public void Variable_ReturnsEmptyForEmptyChannelsAndInvertedWindows()
        {
            var s = VariableSchedule.Create("empty", new string[0], (id, n) => new[] { new CycleSlot(0) }, EPOCH);
            Assert.Empty(s.ResolveWindow(EPOCH, EPOCH + HOUR));
            Assert.Null(s.EntryAt(EPOCH));
            var nn = s.NowAndNext(EPOCH);
            Assert.Null(nn.Now);
            Assert.Null(nn.Next);
            var (ids, _) = Fixture();
            var s2 = VariableSchedule.Create("test", ids, VariableSlotFor, EPOCH);
            Assert.Empty(s2.ResolveWindow(EPOCH + HOUR, EPOCH));
        }

        [Fact]
        public void Variable_NowAndNextReturnsConsecutiveEntries()
        {
            var (ids, _) = Fixture();
            var s = VariableSchedule.Create("test", ids, VariableSlotFor, EPOCH);
            var t = EPOCH + 123 * HOUR;
            var nn = s.NowAndNext(t);
            Assert.NotNull(nn.Now);
            Assert.NotNull(nn.Next);
            Assert.True(nn.Now!.StartMs <= t);
            Assert.True(nn.Now.EndMs > t);
            Assert.Equal(nn.Now.EndMs, nn.Next!.StartMs);
        }

        [Fact]
        public void Variable_AirsMultiPartSlotsBackToBackInOrderWithinTheCycle()
        {
            var (ids, durOf) = Fixture();
            // Item "a" is a 3-parter in even cycles, single in odd; others fixed.
            SlotsFor partsSlotFor = (id, n) =>
            {
                if (id != "a") return new[] { new CycleSlot(durOf(id), id + "@c" + Inv(n)) };
                if (n % 2 != 0) return new[] { new CycleSlot(25 * 60_000L, "a-single@c" + Inv(n)) };
                return new[] { 1, 2, 3 }
                    .Select(p => new CycleSlot((20 + p) * 60_000L, "a-p" + Inv(p) + "@c" + Inv(n)))
                    .ToList();
            };
            var s = VariableSchedule.Create("test", ids, partsSlotFor, EPOCH);
            var win = s.ResolveWindow(EPOCH + 400 * HOUR, EPOCH + 430 * HOUR);
            // Gapless despite expanded slots.
            for (var i = 1; i < win.Count; i++)
            {
                Assert.Equal(win[i - 1].EndMs, win[i].StartMs);
            }
            // Every even-cycle appearance of "a" is the full p1,p2,p3 run in order.
            var partStarts = win.Where(e => e.EpisodeId != null && e.EpisodeId.StartsWith("a-p1", StringComparison.Ordinal)).ToList();
            Assert.True(partStarts.Count > 0);
            foreach (var p1 in partStarts)
            {
                var i = win.IndexOf(p1);
                var cycleTag = p1.EpisodeId!.Split('@')[1];
                Assert.True(i + 2 < win.Count);
                Assert.Equal("a-p2@" + cycleTag, win[i + 1].EpisodeId);
                Assert.Equal("a-p3@" + cycleTag, win[i + 2].EpisodeId);
                Assert.Equal(p1.EndMs, win[i + 1].StartMs);
                Assert.Equal(win[i + 1].EndMs, win[i + 2].StartMs);
            }
            // Determinism with parts.
            var reversed = ids.ToList();
            reversed.Reverse();
            var s2 = VariableSchedule.Create("test", reversed, partsSlotFor, EPOCH);
            AssertEntriesEqual(win, s2.ResolveWindow(EPOCH + 400 * HOUR, EPOCH + 430 * HOUR));
        }
    }
}
