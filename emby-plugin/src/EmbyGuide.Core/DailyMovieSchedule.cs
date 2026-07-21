using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;

namespace EmbyGuide.Core
{
    /// <summary>
    /// Port of makeDailyMovieSchedule from server/src/schedule/dailyMovie.ts.
    ///
    /// Series/videos fill the timeline like the variable engine — per-cycle
    /// shuffled, one group pick per item per cycle — while movies are lifted
    /// into a daily overlay: each local calendar day gets exactly one movie,
    /// chosen by a seeded no-repeat rotation, inserted at the first group
    /// boundary after a seeded target time in the 16:00–20:00 window. The
    /// stream is laid gaplessly from a fixed anchor (local midnight
    /// STREAM_LOOKBACK_DAYS before the epoch); times before it are empty.
    /// </summary>
    public sealed class DailyMovieSchedule : IChannelSchedule
    {
        private const int StreamLookbackDays = 1096;
        private const int MaxDays = 100_000;
        private const long DayMs = 24L * 3600_000;
        private const int MovieWindowStartHour = 16;
        private const long MovieWindowJitterMs = 4L * 3600_000;

        private readonly string _channelId;
        private readonly List<string> _base;
        private readonly List<string> _movies;
        private readonly SlotsFor _slotsFor;
        private readonly Func<string, long> _movieDurMs;
        private readonly Func<long, ISet<string>>? _allowedMovieIds;
        private readonly DayGrid _grid;
        private readonly ShuffleCache _shuffles;

        private struct DayState
        {
            public long PosMs;
            public long Cycle;
            public int Index; // position within CycleOrder(cycle)
        }

        private readonly List<DayState> _dayStates = new List<DayState>();
        private readonly object _sync = new object();


        public long CycleDurMs => DayMs;

        public DailyMovieSchedule(
            string channelId,
            IEnumerable<string> streamIds,
            IEnumerable<string> movieIds,
            SlotsFor slotsFor,
            Func<string, long> movieDurMs,
            long epochMs,
            string timeZone,
            Func<long, ISet<string>>? allowedMovieIds = null)
        {
            _channelId = channelId;
            _base = streamIds.ToList();
            _base.Sort(StringComparer.Ordinal);
            _movies = movieIds.ToList();
            _movies.Sort(StringComparer.Ordinal);
            if (_base.Count == 0 || _movies.Count == 0)
            {
                throw new ArgumentException("daily movie schedule needs at least one stream item and one movie");
            }
            _slotsFor = slotsFor;
            _movieDurMs = movieDurMs;
            _allowedMovieIds = allowedMovieIds;
            _grid = new DayGrid(timeZone, epochMs - StreamLookbackDays * DayMs);
            _shuffles = new ShuffleCache(_base, channelId);
            _dayStates.Add(new DayState { PosMs = _grid.DayStart(0), Cycle = 0, Index = 0 });
        }

        private long MovieTarget(int day)
        {
            return _grid.WallHour(day, MovieWindowStartHour) +
                Prng.Hash32(_channelId + ":movietime:" + day.ToString(CultureInfo.InvariantCulture)) % MovieWindowJitterMs;
        }

        /// <summary>Seeded no-repeat rotation: every movie airs once per movies.Count days.</summary>
        private string? MovieOf(int day)
        {
            List<string> eligible;
            if (_allowedMovieIds != null)
            {
                var allowed = _allowedMovieIds(_grid.DayStart(day));
                eligible = _movies.Where(allowed.Contains).ToList();
            }
            else
            {
                eligible = _movies;
            }
            if (eligible.Count == 0) return null;
            var rotation = day / eligible.Count;
            var order = Prng.SeededShuffle(eligible, _channelId + ":movieorder:" + rotation.ToString(CultureInfo.InvariantCulture));
            return order[((day % eligible.Count) + eligible.Count) % eligible.Count];
        }

        /// <summary>Lay day d's slots; returns entries (some may straddle into day d+1).</summary>
        private List<ScheduleEntry> WalkDay(int d, bool collect)
        {
            EnsureState(d);
            var state = _dayStates[d];
            var dayEnd = _grid.DayStart(d + 1);
            var entries = new List<ScheduleEntry>();
            var posMs = state.PosMs;
            var cycle = state.Cycle;
            var index = state.Index;
            var target = MovieTarget(d);
            var moviePlaced = false;
            while (posMs < dayEnd)
            {
                if (!moviePlaced && posMs >= target)
                {
                    var movieId = MovieOf(d);
                    if (movieId != null)
                    {
                        var durMs = _movieDurMs(movieId);
                        if (collect) entries.Add(new ScheduleEntry(movieId, posMs, posMs + durMs));
                        posMs += durMs;
                    }
                    moviePlaced = true;
                    continue;
                }
                var itemId = _shuffles.CycleOrder(cycle)[index];
                foreach (var slot in _slotsFor(itemId, cycle))
                {
                    if (collect)
                    {
                        entries.Add(new ScheduleEntry(itemId, posMs, posMs + slot.DurMs, slot.EpisodeId));
                    }
                    posMs += slot.DurMs;
                }
                index += 1;
                if (index >= _base.Count)
                {
                    index = 0;
                    cycle += 1;
                }
            }
            if (_dayStates.Count == d + 1) _dayStates.Add(new DayState { PosMs = posMs, Cycle = cycle, Index = index });
            return entries;
        }

        private void EnsureState(int d)
        {
            if (d > MaxDays) throw new InvalidOperationException($"schedule walk exceeded {MaxDays} days");
            for (var i = _dayStates.Count - 1; i < d; i++) WalkDay(i, false);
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
            var dFrom = Math.Max(0, _grid.DayIndex(Math.Max(fromMs, first)) - 1);
            var dTo = _grid.DayIndex(toMs - 1);
            for (var d = dFrom; d <= dTo; d++)
            {
                foreach (var e in WalkDay(d, true))
                {
                    if (e.EndMs > fromMs && e.StartMs < toMs) entries.Add(e);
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
