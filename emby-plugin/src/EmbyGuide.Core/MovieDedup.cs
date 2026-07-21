using System;
using System.Collections.Generic;
using System.Globalization;

namespace EmbyGuide.Core
{
    /// <summary>
    /// Port of makeDailyMovieAllocation from server/src/schedule/movieDedup.ts.
    /// Assigns each movie to one curated channel per local day. Channels with
    /// the fewest alternatives win; equal pools rotate deterministically by day.
    /// </summary>
    public sealed class DailyMovieAllocation
    {
        private const long DayMs = 24L * 3600_000;
        private const int StreamLookbackDays = 1096;

        private sealed class Pool
        {
            public string ChannelId = "";
            public int Index;
            public HashSet<string> Movies = new HashSet<string>();
            /// <summary>Insertion order with duplicates removed — JS Set iteration order.</summary>
            public List<string> MovieList = new List<string>();
        }

        private readonly List<Pool> _pools = new List<Pool>();
        private readonly List<KeyValuePair<string, List<Pool>>> _byMovie = new List<KeyValuePair<string, List<Pool>>>();
        private readonly DayGrid _grid;
        private readonly Dictionary<int, Dictionary<string, HashSet<string>>> _cache = new Dictionary<int, Dictionary<string, HashSet<string>>>();
        private static readonly HashSet<string> Empty = new HashSet<string>();
        private readonly object _sync = new object();


        public DailyMovieAllocation(IReadOnlyList<(string ChannelId, IReadOnlyList<string> MovieIds)> channels, long epochMs, string timeZone)
        {
            var byMovieIndex = new Dictionary<string, List<Pool>>();
            for (var i = 0; i < channels.Count; i++)
            {
                var pool = new Pool { ChannelId = channels[i].ChannelId, Index = i };
                foreach (var id in channels[i].MovieIds)
                {
                    if (pool.Movies.Add(id)) pool.MovieList.Add(id);
                }
                _pools.Add(pool);
            }
            // Mirror JS Map insertion order: first time a movie id is seen (pool
            // order, then movieIds order within the pool). The allocation is
            // per-movie independent, so order only matters for faithfulness.
            foreach (var pool in _pools)
            {
                foreach (var movieId in pool.MovieList)
                {
                    if (!byMovieIndex.TryGetValue(movieId, out var candidates))
                    {
                        candidates = new List<Pool>();
                        byMovieIndex[movieId] = candidates;
                        _byMovie.Add(new KeyValuePair<string, List<Pool>>(movieId, candidates));
                    }
                    candidates.Add(pool);
                }
            }
            _grid = new DayGrid(timeZone, epochMs - StreamLookbackDays * DayMs);
        }

        private Dictionary<string, HashSet<string>> Allocation(int day)
        {
            if (_cache.TryGetValue(day, out var hit)) return hit;
            var result = new Dictionary<string, HashSet<string>>();
            foreach (var pool in _pools) result[pool.ChannelId] = new HashSet<string>();
            var dayStr = day.ToString(CultureInfo.InvariantCulture);
            foreach (var kv in _byMovie)
            {
                var movieId = kv.Key;
                // argmin under (pool size, per-day hash, index) — matches the TS
                // stable sort + [0]; strict-less keeps the earliest on ties.
                Pool? owner = null;
                foreach (var candidate in kv.Value)
                {
                    if (owner == null || Compare(day: dayStr, movieId, candidate, owner) < 0) owner = candidate;
                }
                result[owner!.ChannelId].Add(movieId);
            }
            _cache[day] = result;
            return result;
        }

        private static int Compare(string day, string movieId, Pool a, Pool b)
        {
            if (a.Movies.Count != b.Movies.Count) return a.Movies.Count - b.Movies.Count;
            var ha = (long)Prng.Hash32(day + ":" + movieId + ":" + a.ChannelId);
            var hb = (long)Prng.Hash32(day + ":" + movieId + ":" + b.ChannelId);
            if (ha != hb) return ha < hb ? -1 : 1;
            return a.Index - b.Index;
        }

        /// <summary>Movies this channel owns for the local day containing startMs.</summary>
        public ISet<string> AllowedMovieIds(string channelId, long startMs)
        {
            lock (_sync)
            {
                var day = _grid.DayIndex(startMs);
                if (day < 0) return Empty;
                return Allocation(day).TryGetValue(channelId, out var set) ? set : Empty;
            }
        }
    }
}
