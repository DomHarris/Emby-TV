using System.Collections.Generic;

namespace EmbyGuide.Core
{
    /// <summary>Port of ScheduleEntry from server/src/schedule/schedule.ts. Times are UTC ms.</summary>
    public sealed class ScheduleEntry
    {
        public string ItemId { get; }
        /// <summary>Concrete episode airing in this slot (random-episode channels only).</summary>
        public string? EpisodeId { get; }
        public long StartMs { get; }
        public long EndMs { get; }

        public ScheduleEntry(string itemId, long startMs, long endMs, string? episodeId = null)
        {
            ItemId = itemId;
            StartMs = startMs;
            EndMs = endMs;
            EpisodeId = episodeId;
        }
    }

    public readonly struct NowNext
    {
        public ScheduleEntry? Now { get; }
        public ScheduleEntry? Next { get; }
        public NowNext(ScheduleEntry? now, ScheduleEntry? next) { Now = now; Next = next; }
    }

    /// <summary>Port of ChannelSchedule from server/src/schedule/schedule.ts.</summary>
    public interface IChannelSchedule
    {
        long CycleDurMs { get; }
        List<ScheduleEntry> ResolveWindow(long fromMs, long toMs);
        ScheduleEntry? EntryAt(long tMs);
        NowNext NowAndNext(long tMs);
    }

    /// <summary>What an item occupies within one cycle; multipart stories return several parts back-to-back.</summary>
    public readonly struct CycleSlot
    {
        /// <summary>Episode airing in this slot, when the item is a series with a per-cycle pick.</summary>
        public string? EpisodeId { get; }
        public long DurMs { get; }
        public CycleSlot(long durMs, string? episodeId = null) { DurMs = durMs; EpisodeId = episodeId; }
    }

    /// <summary>Pure function of (itemId, cycleIndex) returning one or more slots with positive durations.</summary>
    public delegate IReadOnlyList<CycleSlot> SlotsFor(string itemId, long cycleIndex);

    internal static class ScheduleMath
    {
        /// <summary>JS Math.floor(a / b) for integer ms values (b &gt; 0).</summary>
        public static long FloorDiv(long a, long b)
        {
            var q = a / b;
            return (a % b != 0 && (a < 0) != (b < 0)) ? q - 1 : q;
        }
    }

    internal sealed class EmptySchedule : IChannelSchedule
    {
        public static readonly EmptySchedule Instance = new EmptySchedule();
        public long CycleDurMs => 0;
        public List<ScheduleEntry> ResolveWindow(long fromMs, long toMs) => new List<ScheduleEntry>();
        public ScheduleEntry? EntryAt(long tMs) => null;
        public NowNext NowAndNext(long tMs) => new NowNext(null, null);
    }

    /// <summary>
    /// LRU-ish per-cycle shuffle cache shared by the schedule engines — mirrors
    /// the SHUFFLE_CACHE_MAX Map eviction in the TS code (evicts oldest insert).
    /// </summary>
    internal sealed class ShuffleCache
    {
        private const int Max = 64;
        private readonly Dictionary<long, List<string>> _cache = new Dictionary<long, List<string>>();
        private readonly Queue<long> _insertOrder = new Queue<long>();
        private readonly IReadOnlyList<string> _base;
        private readonly string _channelId;

        public ShuffleCache(IReadOnlyList<string> baseIds, string channelId)
        {
            _base = baseIds;
            _channelId = channelId;
        }

        public List<string> CycleOrder(long n)
        {
            if (_cache.TryGetValue(n, out var hit)) return hit;
            var order = Prng.SeededShuffle(_base, _channelId + ":" + n.ToString(System.Globalization.CultureInfo.InvariantCulture));
            if (_cache.Count >= Max)
            {
                while (_insertOrder.Count > 0)
                {
                    var oldest = _insertOrder.Dequeue();
                    if (_cache.Remove(oldest)) break;
                }
            }
            _cache[n] = order;
            _insertOrder.Enqueue(n);
            return order;
        }
    }
}
