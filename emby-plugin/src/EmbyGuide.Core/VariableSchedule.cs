using System;
using System.Collections.Generic;
using System.Linq;

namespace EmbyGuide.Core
{
    /// <summary>
    /// Port of makeVariableChannelSchedule from server/src/schedule/schedule.ts.
    ///
    /// Variable-length variant of <see cref="FixedSchedule"/> for channels whose
    /// slot durations differ per cycle (random-episode channels). Same canonical
    /// order, per-cycle shuffle seed, and offset desync — with a constant
    /// slotFor the two produce identical timelines. Cycle starts are walked
    /// cumulatively from the epoch, lazily memoized in both directions.
    /// </summary>
    public static class VariableSchedule
    {
        /// <summary>Walk guard: no sane query spans this many cycles from the epoch.</summary>
        private const long MaxCycles = 500_000;

        public static IChannelSchedule Create(string channelId, IEnumerable<string> itemIds, SlotsFor slotFor, long epochMs)
        {
            var baseIds = itemIds.ToList();
            baseIds.Sort(StringComparer.Ordinal);

            var durCache = new Dictionary<long, long>();
            long CycleDur(long n)
            {
                if (durCache.TryGetValue(n, out var hit)) return hit;
                long dur = 0;
                foreach (var id in baseIds)
                {
                    foreach (var p in slotFor(id, n)) dur += p.DurMs;
                }
                durCache[n] = dur;
                return dur;
            }

            if (baseIds.Count == 0 || CycleDur(0) <= 0) return EmptySchedule.Instance;
            return new Impl(channelId, baseIds, slotFor, epochMs, CycleDur);
        }

        private sealed class Impl : IChannelSchedule
        {
            private readonly SlotsFor _slotFor;
            private readonly Func<long, long> _cycleDur;
            private readonly ShuffleCache _shuffles;
            private readonly object _sync = new object();


            // Cumulative cycle starts: _startsFwd[i] = start of cycle i,
            // _startsBack[k] = start of cycle -(k+1). Grown on demand, never evicted.
            private readonly List<long> _startsFwd = new List<long>();
            private readonly List<long> _startsBack = new List<long>();

            public long CycleDurMs { get; }

            public Impl(string channelId, List<string> baseIds, SlotsFor slotFor, long epochMs, Func<long, long> cycleDur)
            {
                _slotFor = slotFor;
                _cycleDur = cycleDur;
                _shuffles = new ShuffleCache(baseIds, channelId);
                var offsetMs = Prng.Hash32(channelId + ":offset") % cycleDur(0);
                _startsFwd.Add(epochMs - offsetMs);
                CycleDurMs = cycleDur(0);
            }

            private long StartOf(long n) => n >= 0 ? _startsFwd[(int)n] : _startsBack[(int)(-n - 1)];

            /// <summary>Cycle index n such that StartOf(n) &lt;= t &lt; StartOf(n) + CycleDur(n).</summary>
            private long CycleAt(long t)
            {
                if (t >= _startsFwd[0])
                {
                    long guard = 0;
                    while (_startsFwd[_startsFwd.Count - 1] + _cycleDur(_startsFwd.Count - 1) <= t)
                    {
                        var last = _startsFwd.Count - 1;
                        _startsFwd.Add(_startsFwd[last] + _cycleDur(last));
                        if (++guard > MaxCycles) throw new InvalidOperationException($"schedule walk exceeded {MaxCycles} cycles");
                    }
                    // Greatest i with _startsFwd[i] <= t (increasing).
                    var lo = 0;
                    var hi = _startsFwd.Count - 1;
                    while (lo < hi)
                    {
                        var mid = (lo + hi + 1) >> 1;
                        if (_startsFwd[mid] <= t) lo = mid;
                        else hi = mid - 1;
                    }
                    return lo;
                }
                {
                    long guard = 0;
                    while (_startsBack.Count == 0 || _startsBack[_startsBack.Count - 1] > t)
                    {
                        var k = _startsBack.Count + 1; // computing start of cycle -k
                        var nextStart = k == 1 ? _startsFwd[0] : _startsBack[k - 2];
                        _startsBack.Add(nextStart - _cycleDur(-k));
                        if (++guard > MaxCycles) throw new InvalidOperationException($"schedule walk exceeded {MaxCycles} cycles");
                    }
                    // Smallest k with _startsBack[k-1] <= t (decreasing).
                    var lo = 0;
                    var hi = _startsBack.Count - 1;
                    while (lo < hi)
                    {
                        var mid = (lo + hi) >> 1;
                        if (_startsBack[mid] <= t) hi = mid;
                        else lo = mid + 1;
                    }
                    return -(lo + 1);
                }
            }

            public List<ScheduleEntry> ResolveWindow(long fromMs, long toMs)
            {
                lock (_sync) return ResolveWindowCore(fromMs, toMs);
            }

            private List<ScheduleEntry> ResolveWindowCore(long fromMs, long toMs)
            {
                var entries = new List<ScheduleEntry>();
                if (toMs <= fromMs) return entries;
                var n = CycleAt(fromMs);
                var cycleStart = StartOf(n);
                long guard = 0;
                while (cycleStart < toMs)
                {
                    var pos = cycleStart;
                    foreach (var itemId in _shuffles.CycleOrder(n))
                    {
                        var brokeOut = false;
                        foreach (var slot in _slotFor(itemId, n))
                        {
                            if (pos + slot.DurMs > fromMs && pos < toMs)
                            {
                                entries.Add(new ScheduleEntry(itemId, pos, pos + slot.DurMs, slot.EpisodeId));
                            }
                            pos += slot.DurMs;
                            if (pos >= toMs) { brokeOut = true; break; }
                        }
                        if (brokeOut) break;
                    }
                    cycleStart += _cycleDur(n);
                    n += 1;
                    if (++guard > MaxCycles) throw new InvalidOperationException($"schedule walk exceeded {MaxCycles} cycles");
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
