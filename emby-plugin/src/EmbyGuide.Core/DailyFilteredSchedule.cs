using System;
using System.Collections.Generic;
using System.Linq;

namespace EmbyGuide.Core
{
    /// <summary>
    /// Port of makeDailyFilteredChannelSchedule from
    /// server/src/schedule/dailyFiltered.ts — a gapless fixed-duration schedule
    /// whose eligible items can change by local start date. Skipped items
    /// consume no timeline time, but still advance the deterministic cycle
    /// cursor.
    /// </summary>
    public static class DailyFilteredSchedule
    {
        private const long DayMs = 24L * 3600_000;
        private const int StreamLookbackDays = 1096;
        private const int MaxDays = 100_000;
        private const int MaxSkips = 500_000;

        public static IChannelSchedule Create(
            string channelId,
            IEnumerable<string> itemIds,
            Func<string, long> durMsOf,
            long epochMs,
            string timeZone,
            Func<string, long, bool> isAllowed)
        {
            var baseIds = itemIds.ToList();
            baseIds.Sort(StringComparer.Ordinal);
            if (baseIds.Count == 0) return EmptySchedule.Instance;
            return new Impl(channelId, baseIds, durMsOf, epochMs, timeZone, isAllowed);
        }

        private sealed class Impl : IChannelSchedule
        {
            private readonly List<string> _base;
            private readonly Func<string, long> _durMsOf;
            private readonly Func<string, long, bool> _isAllowed;
            private readonly DayGrid _grid;
            private readonly ShuffleCache _shuffles;

            private struct State
            {
                public long PosMs;
                public long Cycle;
                public int Index;
            }

            private readonly List<State> _states = new List<State>();
            private readonly object _sync = new object();


            public long CycleDurMs { get; }

            public Impl(string channelId, List<string> baseIds, Func<string, long> durMsOf, long epochMs, string timeZone, Func<string, long, bool> isAllowed)
            {
                _base = baseIds;
                _durMsOf = durMsOf;
                _isAllowed = isAllowed;
                CycleDurMs = baseIds.Sum(durMsOf);
                _grid = new DayGrid(timeZone, epochMs - StreamLookbackDays * DayMs);
                _shuffles = new ShuffleCache(baseIds, channelId);
                _states.Add(new State
                {
                    PosMs = _grid.DayStart(0),
                    Cycle = 0,
                    Index = (int)(Prng.Hash32(channelId + ":offset") % (uint)baseIds.Count),
                });
            }

            private List<ScheduleEntry> WalkDay(int day, bool collect)
            {
                EnsureState(day);
                var posMs = _states[day].PosMs;
                var cycle = _states[day].Cycle;
                var index = _states[day].Index;
                var end = _grid.DayStart(day + 1);
                var entries = new List<ScheduleEntry>();
                var skips = 0;
                while (posMs < end)
                {
                    var itemId = _shuffles.CycleOrder(cycle)[index];
                    index += 1;
                    if (index >= _base.Count)
                    {
                        index = 0;
                        cycle += 1;
                    }
                    if (!_isAllowed(itemId, posMs))
                    {
                        if (++skips > MaxSkips) throw new InvalidOperationException("daily filtered schedule has no eligible items");
                        continue;
                    }
                    skips = 0;
                    var durMs = _durMsOf(itemId);
                    if (collect) entries.Add(new ScheduleEntry(itemId, posMs, posMs + durMs));
                    posMs += durMs;
                }
                if (_states.Count == day + 1) _states.Add(new State { PosMs = posMs, Cycle = cycle, Index = index });
                return entries;
            }

            private void EnsureState(int day)
            {
                if (day > MaxDays) throw new InvalidOperationException($"schedule walk exceeded {MaxDays} days");
                for (var i = _states.Count - 1; i < day; i++) WalkDay(i, false);
            }

            public List<ScheduleEntry> ResolveWindow(long fromMs, long toMs)
            {
                lock (_sync) return ResolveWindowCore(fromMs, toMs);
            }

            private List<ScheduleEntry> ResolveWindowCore(long fromMs, long toMs)
            {
                var entries = new List<ScheduleEntry>();
                if (toMs <= fromMs) return entries;
                var first = _grid.DayStart(0);
                if (toMs <= first) return entries;
                var fromDay = Math.Max(0, _grid.DayIndex(Math.Max(fromMs, first)) - 1);
                var toDay = _grid.DayIndex(toMs - 1);
                for (var day = fromDay; day <= toDay; day++)
                {
                    foreach (var entry in WalkDay(day, true))
                    {
                        if (entry.EndMs > fromMs && entry.StartMs < toMs) entries.Add(entry);
                    }
                }
                return entries;
            }

            public ScheduleEntry? EntryAt(long tMs)
            {
                var win = ResolveWindow(tMs, tMs + 1);
                return win.Count > 0 ? win[0] : null;
            }

            public NowNext NowAndNext(long tMs)
            {
                var now = EntryAt(tMs);
                return new NowNext(now, now != null ? EntryAt(now.EndMs) : null);
            }
        }
    }
}
