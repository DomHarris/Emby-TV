using System;
using System.Collections.Generic;
using System.Linq;

namespace EmbyGuide.Core
{
    /// <summary>
    /// Port of makeChannelSchedule from server/src/schedule/schedule.ts.
    ///
    /// The channel's items (sorted by id — canonical order, ordinal/UTF-16 like
    /// JS default sort) are shuffled per cycle with a seed of
    /// "{channelId}:{cycleIndex}"; cycles run back-to-back from a fixed epoch.
    /// Every cycle is the same length, so locating the cycle covering a
    /// timestamp is plain division. A per-channel hash offset desynchronises
    /// channels from each other.
    /// </summary>
    public sealed class FixedSchedule : IChannelSchedule
    {
        private readonly List<string> _base;
        private readonly Func<string, long> _durMsOf;
        private readonly long _epochMs;
        private readonly long _offsetMs;
        private readonly ShuffleCache _shuffles;
        private readonly object _sync = new object();


        public long CycleDurMs { get; }

        public FixedSchedule(string channelId, IEnumerable<string> itemIds, Func<string, long> durMsOf, long epochMs)
        {
            _base = itemIds.ToList();
            _base.Sort(StringComparer.Ordinal);
            _durMsOf = durMsOf;
            _epochMs = epochMs;
            CycleDurMs = _base.Sum(durMsOf);
            _offsetMs = CycleDurMs > 0 ? Prng.Hash32(channelId + ":offset") % CycleDurMs : 0;
            _shuffles = new ShuffleCache(_base, channelId);
        }

        public List<ScheduleEntry> ResolveWindow(long fromMs, long toMs)
        {
            lock (_sync) return ResolveWindowCore(fromMs, toMs);
        }

        private List<ScheduleEntry> ResolveWindowCore(long fromMs, long toMs)
        {
            var entries = new List<ScheduleEntry>();
            if (toMs <= fromMs || CycleDurMs == 0) return entries;
            // Channel-local timeline: 0 is where cycle 0 starts.
            var local = fromMs - _epochMs + _offsetMs;
            var n = ScheduleMath.FloorDiv(local, CycleDurMs);
            for (; ; )
            {
                var cycleStartAbs = _epochMs - _offsetMs + n * CycleDurMs;
                if (cycleStartAbs >= toMs) break;
                var pos = cycleStartAbs;
                foreach (var itemId in _shuffles.CycleOrder(n))
                {
                    var d = _durMsOf(itemId);
                    if (pos + d > fromMs && pos < toMs)
                    {
                        entries.Add(new ScheduleEntry(itemId, pos, pos + d));
                    }
                    pos += d;
                    if (pos >= toMs) break;
                }
                n += 1;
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
            var win = ResolveWindow(tMs, tMs + CycleDurMs);
            return new NowNext(win.Count > 0 ? win[0] : null, win.Count > 1 ? win[1] : null);
        }
    }
}
