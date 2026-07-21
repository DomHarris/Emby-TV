using System.Collections.Generic;
using EmbyGuide.Core;

namespace EmbyGuide.Plugin.Snapshot
{
    /// <summary>
    /// Port of GuideItem from server/src/emby/types.ts + toSummary metadata.
    /// Ids are Emby item Guids in "N" format — schedule determinism depends on
    /// that exact string form.
    /// </summary>
    public sealed class GuideItemInfo
    {
        public string Id = "";
        public string Name = "";
        /// <summary>"Movie" | "Series" | "Video" (everything else collapses to Video).</summary>
        public string Type = "Video";
        /// <summary>"movies" | "tv" | "anime" | "standup" | "theatre".</summary>
        public string Category = "movies";
        public string? Overview;
        public int? Year;
        public string[] Genres = System.Array.Empty<string>();
        /// <summary>Positive after the build clamps (min 300s).</summary>
        public double RuntimeSeconds;
        public string? PrimaryImageTag;
        public string? BackdropImageTag;
        /// <summary>Stand-up items named "Performer - Title" split for display.</summary>
        public string? Performer;
        public string? Title;
    }

    /// <summary>Port of EpisodeRef from server/src/cache/libraryCache.ts.</summary>
    public sealed class EpisodeRef : IMultipartEpisode
    {
        public string Id { get; set; } = "";
        public string SeriesId { get; set; } = "";
        public string Name { get; set; } = "";
        /// <summary>ParentIndexNumber.</summary>
        public int? Season { get; set; }
        /// <summary>IndexNumber.</summary>
        public int? Number { get; set; }
        public string? Overview { get; set; }
        public int RuntimeSeconds { get; set; }
    }

    /// <summary>Port of ChannelDef from server/src/channels/channels.ts.</summary>
    public sealed class GuideChannel
    {
        public string Id = "";
        public int Number;
        public string Name = "";
        /// <summary>Category id or "curated".</summary>
        public string Category = "";
        /// <summary>"all" | "curated".</summary>
        public string Kind = "all";
        public List<string> ItemIds = new List<string>();
        public bool Editable;
        public string Color = "";
        public string? IconUrl;
        public string? Symbol;
        public bool RandomEpisodes;
    }

    /// <summary>
    /// Immutable library snapshot (port of Snapshot from
    /// server/src/cache/libraryCache.ts). Readers get a fully built instance
    /// via an atomic reference swap and never see partial state.
    /// </summary>
    public sealed class GuideSnapshot : IGateSnapshot
    {
        public long FetchedAtMs;
        public Dictionary<string, GuideItemInfo> Items = new Dictionary<string, GuideItemInfo>();
        public List<GuideChannel> ChannelList = new List<GuideChannel>();
        public Dictionary<string, IChannelSchedule> Schedules = new Dictionary<string, IChannelSchedule>();
        /// <summary>Full episode lists (sorted by id) for series on random-episode channels.</summary>
        public Dictionary<string, List<EpisodeRef>> EpisodesBySeries = new Dictionary<string, List<EpisodeRef>>();
        public Dictionary<string, EpisodeRef> EpisodeById = new Dictionary<string, EpisodeRef>();

        public GuideItemInfo? ItemOf(string id)
        {
            return Items.TryGetValue(id, out var item) ? item : null;
        }

        public GuideChannel? ChannelOf(string id)
        {
            foreach (var ch in ChannelList)
            {
                if (ch.Id == id) return ch;
            }
            return null;
        }

        public IChannelSchedule? ScheduleOf(string channelId)
        {
            return Schedules.TryGetValue(channelId, out var schedule) ? schedule : null;
        }

        IEnumerable<(string Id, IReadOnlyCollection<string> ItemIds)> IGateSnapshot.Channels
        {
            get
            {
                foreach (var ch in ChannelList)
                {
                    yield return (ch.Id, ch.ItemIds);
                }
            }
        }
    }
}
