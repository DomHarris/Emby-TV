using System;
using System.Collections.Generic;

namespace EmbyGuide.Core
{
    /// <summary>
    /// Port of makeDayGrid from server/src/schedule/localDay.ts — a lazily
    /// extended, DST-safe grid of local calendar days from an anchor.
    ///
    /// The TS version reads wall-clock parts via Intl.DateTimeFormat; here
    /// TimeZoneInfo.ConvertTimeFromUtc provides the same instant→wall mapping.
    /// The fixed-point wallToUtc iteration (2 rounds) is ported verbatim, so
    /// DST-skipped and DST-ambiguous local midnights resolve identically as
    /// long as both runtimes agree on the zone's UTC offsets (same tzdata).
    /// </summary>
    public sealed class DayGrid
    {
        private const int MaxDays = 100_000;
        private const long DayMs = 24L * 3600_000;
        private static readonly DateTime UnixEpoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);

        private readonly struct WallParts
        {
            public readonly int Y, Mo, D, H, Mi, S;
            public WallParts(int y, int mo, int d, int h, int mi, int s) { Y = y; Mo = mo; D = d; H = h; Mi = mi; S = s; }
        }

        // The grid memoizes into plain lists exactly like the Node code — which
    // ran single-threaded. Emby serves requests concurrently, so every
    // public entry point locks (reentrant; outputs are unchanged).
    private readonly object _sync = new object();
    private readonly TimeZoneInfo _tz;
        private readonly List<long> _starts = new List<long>();
        private readonly List<WallParts> _dates = new List<WallParts>();

        public DayGrid(string timeZone, long anchorMs) : this(TzResolver.Find(timeZone), anchorMs) { }

        public DayGrid(TimeZoneInfo tz, long anchorMs)
        {
            _tz = tz;
            var a = WallPartsAt(anchorMs);
            _starts.Add(WallToUtc(a.Y, a.Mo, a.D, 0));
            _dates.Add(a);
        }

        /// <summary>JS Date.UTC(y, mo-1, d, h, mi, s) with the same out-of-range rollover.</summary>
        private static long UtcMs(int y, int mo, int d, int h, int mi = 0, int s = 0)
        {
            var t = new DateTime(y, mo, 1, 0, 0, 0, DateTimeKind.Utc)
                .AddDays(d - 1).AddHours(h).AddMinutes(mi).AddSeconds(s);
            return (long)(t - UnixEpoch).TotalMilliseconds;
        }

        private WallParts WallPartsAt(long ms)
        {
            var local = TimeZoneInfo.ConvertTimeFromUtc(UnixEpoch.AddMilliseconds(ms), _tz);
            return new WallParts(local.Year, local.Month, local.Day, local.Hour, local.Minute, local.Second);
        }

        /// <summary>UTC ms at which the wall clock in this zone reads y-mo-d h:00:00.</summary>
        private long WallToUtc(int y, int mo, int d, int h)
        {
            var target = UtcMs(y, mo, d, h);
            var ms = target;
            for (var i = 0; i < 2; i++)
            {
                var w = WallPartsAt(ms);
                var asUtc = UtcMs(w.Y, w.Mo, w.D, w.H, w.Mi, w.S);
                ms -= asUtc - target;
            }
            return ms;
        }

        private void Ensure(int index)
        {
            if (index > MaxDays) throw new InvalidOperationException($"day grid walk exceeded {MaxDays} days");
            while (_starts.Count <= index)
            {
                var prev = _dates[_starts.Count - 1];
                // JS: new Date(Date.UTC(prev.y, prev.mo - 1, prev.d + 1, 12)) then read UTC parts.
                var nextDate = UnixEpoch.AddMilliseconds(UtcMs(prev.Y, prev.Mo, prev.D + 1, 12));
                var next = new WallParts(nextDate.Year, nextDate.Month, nextDate.Day, 0, 0, 0);
                _dates.Add(next);
                _starts.Add(WallToUtc(next.Y, next.Mo, next.D, 0));
            }
        }

        public int DayIndex(long ms)
        {
            lock (_sync) return DayIndexCore(ms);
        }

        private int DayIndexCore(long ms)
        {
            if (ms < _starts[0]) return -1;
            var i = (int)Math.Max(0, ScheduleMath.FloorDiv(ms - _starts[0], DayMs) - 2);
            Ensure(i + 1);
            for (; ; )
            {
                Ensure(i + 1);
                if (ms < _starts[i]) i -= 1;
                else if (ms >= _starts[i + 1]) i += 1;
                else return i;
                if (i < 0) return -1;
            }
        }

        public long DayStart(int index)
        {
            lock (_sync)
            {
                Ensure(index);
                return _starts[index];
            }
        }

        public long WallHour(int index, int hour)
        {
            lock (_sync)
            {
            Ensure(index);
            var d = _dates[index];
            return WallToUtc(d.Y, d.Mo, d.D, hour);
            }
        }
    }

    /// <summary>
    /// Resolves IANA zone ids. .NET 6+ (Emby 4.8+'s runtime) accepts IANA ids
    /// natively on every platform via ICU, so no converter package is needed —
    /// keeping the plugin a single self-contained assembly (Emby byte-loads
    /// plugin DLLs, so sibling DLLs never resolve as dependencies).
    /// </summary>
    public static class TzResolver
    {
        public static TimeZoneInfo Find(string id)
        {
            if (string.Equals(id, "UTC", StringComparison.OrdinalIgnoreCase)) return TimeZoneInfo.Utc;
            return TimeZoneInfo.FindSystemTimeZoneById(id);
        }
    }
}
