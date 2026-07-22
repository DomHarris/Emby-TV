using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using EmbyGuide.Core;
using EmbyGuide.Plugin.Store;
using MediaBrowser.Controller.Drawing;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Plugins;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Logging;
using MediaBrowser.Model.Serialization;

namespace EmbyGuide.Plugin.Snapshot
{
    /// <summary>
    /// In-process port of server/src/cache/libraryCache.ts: builds the guide
    /// snapshot from ILibraryManager queries, derives category + curated
    /// channels, and constructs every channel schedule. The finished snapshot
    /// is swapped in atomically; library change events debounce a rebuild.
    /// </summary>
    public class SnapshotService : IServerEntryPoint
    {
        private const int RebuildDebounceMs = 60_000;
        private const int RetryMs = 60_000;

        public static SnapshotService? Instance { get; private set; }

        private static readonly Regex StandupNameSplit =
            new Regex(@"^(.+?)\s+-\s+(.+)$", RegexOptions.CultureInvariant);

        /// <summary>Port of FALLBACK_RUNTIME (seconds).</summary>
        private static readonly Dictionary<string, double> FallbackRuntimeSeconds = new Dictionary<string, double>
        {
            ["movies"] = 105 * 60,
            ["tv"] = 40 * 60,
            ["anime"] = 24 * 60,
            ["standup"] = 60 * 60,
            ["theatre"] = 120 * 60,
        };

        /// <summary>Port of deriveChannels + CATEGORY_CHANNEL_COLORS.</summary>
        private static readonly (string Id, string Name, string Symbol, string Color)[] CategoryChannels =
        {
            ("movies", "Movies", "movie", "#ffaa05"),
            ("tv", "TV", "tv", "#fa6b3b"),
            ("anime", "Anime", "comic_bubble", "#f0679f"),
            ("standup", "Stand Up", "comedy_mask", "#84bc34"),
            ("theatre", "Theatre", "theater_comedy", "#0d8a69"),
        };

        private readonly ILibraryManager _libraryManager;
        private readonly IImageProcessor _imageProcessor;
        private readonly IJsonSerializer _json;
        private readonly ILogger _logger;

        private volatile GuideSnapshot? _snapshot;
        private readonly object _rebuildLock = new object();
        private Timer? _debounceTimer;
        private Timer? _retryTimer;
        private bool _disposed;

        public SnapshotService(
            ILibraryManager libraryManager,
            IImageProcessor imageProcessor,
            IJsonSerializer jsonSerializer,
            ILogManager logManager)
        {
            _libraryManager = libraryManager;
            _imageProcessor = imageProcessor;
            _json = jsonSerializer;
            _logger = logManager.GetLogger("EmbyGuide");
            Instance = this;
        }

        public GuideSnapshot? GetSnapshot()
        {
            return _snapshot;
        }

        public void Run()
        {
            JsonStores.Initialize(_json);
            _debounceTimer = new Timer(_ => RebuildSafe(), null, Timeout.Infinite, Timeout.Infinite);
            _retryTimer = new Timer(_ => RebuildSafe(), null, Timeout.Infinite, Timeout.Infinite);
            _libraryManager.ItemAdded += OnItemChanged;
            _libraryManager.ItemUpdated += OnItemChanged;
            _libraryManager.ItemRemoved += OnItemChanged;
            ThreadPool.QueueUserWorkItem(_ => RebuildSafe());
        }

        private void OnItemChanged(object sender, ItemChangeEventArgs e)
        {
            // Only guide-relevant media should trigger the (expensive) rebuild.
            var item = e.Item;
            if (item is Movie || item is Series || item is Episode || item is Video)
            {
                _debounceTimer?.Change(RebuildDebounceMs, Timeout.Infinite);
            }
        }

        /// <summary>Immediate rebuild request (admin refresh / dashboard task).</summary>
        public void RequestRebuild()
        {
            ThreadPool.QueueUserWorkItem(_ => RebuildSafe());
        }

        private void RebuildSafe()
        {
            if (_disposed) return;
            try
            {
                RebuildNow();
            }
            catch (Exception ex)
            {
                _logger.ErrorException("EmbyGuide snapshot rebuild failed, retrying in 60s", ex);
                _retryTimer?.Change(RetryMs, Timeout.Infinite);
            }
        }

        /// <summary>Port of refreshSnapshot: serialized build + atomic swap.</summary>
        public void RebuildNow()
        {
            lock (_rebuildLock)
            {
                var next = BuildSnapshot();
                _snapshot = next;
                _logger.Info(
                    "EmbyGuide snapshot: {0} items, {1}",
                    next.Items.Count,
                    string.Join(" ", next.ChannelList.Select(c => c.Id + "(" + c.ItemIds.Count + ")")));
            }
        }

        // ------------------------------------------------------------------
        // Snapshot build (port of buildSnapshot)
        // ------------------------------------------------------------------

        /// <summary>Comma-separated library config value → trimmed names.</summary>
        internal static string[] SplitLibraryNames(string? value)
        {
            if (string.IsNullOrWhiteSpace(value)) return Array.Empty<string>();
            return value!
                .Split(',')
                .Select(s => s.Trim())
                .Where(s => s.Length > 0)
                .ToArray();
        }

        private static string SchedulesTimeZone()
        {
            var configured = Plugin.Instance?.Configuration.ScheduleTimeZone;
            return string.IsNullOrWhiteSpace(configured) ? TimeZoneInfo.Local.Id : configured!;
        }

        private BaseItem[] QueryLibrary(long parentId, string[]? includeItemTypes, bool? isFolder)
        {
            var query = new InternalItemsQuery
            {
                Recursive = true,
                ParentIds = new[] { parentId },
                EnableTotalRecordCount = false,
            };
            if (includeItemTypes != null) query.IncludeItemTypes = includeItemTypes;
            if (isFolder != null) query.IsFolder = isFolder;
            return _libraryManager.GetItemList(query);
        }

        private string? ImageTag(BaseItem item, ImageType type)
        {
            try
            {
                if (!item.HasImage(type, 0)) return null;
                var info = item.GetImageInfo(type, 0);
                return info == null ? null : _imageProcessor.GetImageCacheTag(item, info);
            }
            catch
            {
                return null;
            }
        }

        /// <summary>Port of toGuideItem.</summary>
        private GuideItemInfo ToGuideItem(BaseItem raw, string category)
        {
            var runtimeSeconds = raw.RunTimeTicks.HasValue && raw.RunTimeTicks.Value > 0
                ? raw.RunTimeTicks.Value / 10_000_000.0
                : 0.0;
            var item = new GuideItemInfo
            {
                // Emby 4.x public item ids are numeric InternalId strings (the HTTP
                // form the Node server stored and seeded schedules with) — NOT Guids.
                Id = raw.InternalId.ToString(System.Globalization.CultureInfo.InvariantCulture),
                Name = raw.Name ?? "",
                Type = raw is Series ? "Series" : raw is Movie ? "Movie" : "Video",
                Category = category,
                Overview = raw.Overview,
                Year = raw.ProductionYear,
                Genres = raw.Genres ?? Array.Empty<string>(),
                RuntimeSeconds = runtimeSeconds,
                PrimaryImageTag = ImageTag(raw, ImageType.Primary),
                BackdropImageTag = ImageTag(raw, ImageType.Backdrop),
            };
            if (category == "standup")
            {
                var m = StandupNameSplit.Match(item.Name);
                if (m.Success)
                {
                    item.Performer = m.Groups[1].Value;
                    item.Title = m.Groups[2].Value;
                }
            }
            return item;
        }

        private static double? Median(List<long> values)
        {
            if (values.Count == 0) return null;
            var sorted = values.OrderBy(v => v).ToList();
            return sorted[sorted.Count / 2];
        }

        private GuideSnapshot BuildSnapshot()
        {
            var config = Plugin.Instance!.Configuration;
            var epochMs = config.ScheduleEpochMs;
            var timeZone = SchedulesTimeZone();

            var folders = _libraryManager.GetVirtualFolders();
            var folderByName = new Dictionary<string, VirtualFolderInfo>(StringComparer.OrdinalIgnoreCase);
            foreach (var folder in folders)
            {
                if (!string.IsNullOrEmpty(folder.Name)) folderByName[folder.Name] = folder;
            }

            long? LibId(string name)
            {
                if (folderByName.TryGetValue(name, out var folder) && !string.IsNullOrEmpty(folder.ItemId))
                {
                    return _libraryManager.GetInternalId(folder.ItemId);
                }
                // A missing folder degrades per-category instead of killing the
                // whole guide (mirrors the Node server's warn-and-skip).
                _logger.Warn(
                    "EmbyGuide: library \"{0}\" not found. Available: {1}",
                    name,
                    string.Join(", ", folders.Select(f => f.Name)));
                return null;
            }

            // Each category may span several comma-separated libraries; merge in
            // configured order and dedup by id (Emby surfaces one item under
            // every library sharing a folder).
            BaseItem[] Fetch(string libraryNames, string[]? includeItemTypes, bool? isFolder)
            {
                var merged = new List<BaseItem>();
                var seen = new HashSet<long>();
                foreach (var name in SplitLibraryNames(libraryNames))
                {
                    var id = LibId(name);
                    if (id == null) continue;
                    foreach (var item in QueryLibrary(id.Value, includeItemTypes, isFolder))
                    {
                        if (seen.Add(item.InternalId)) merged.Add(item);
                    }
                }
                return merged.ToArray();
            }

            var movies = Fetch(config.LibraryMovies, new[] { "Movie" }, null);
            var tv = Fetch(config.LibraryTv, new[] { "Series" }, null);
            var anime = Fetch(config.LibraryAnime, new[] { "Series" }, null);
            var standup = Fetch(config.LibraryStandup, null, false);
            var theatre = Fetch(config.LibraryTheatre, null, false);

            // Port of flatVideos: MediaType 'Video' or item type Movie/Video.
            BaseItem[] FlatVideos(BaseItem[] raw)
            {
                return raw
                    .Where(i => string.Equals(i.MediaType, "Video", StringComparison.OrdinalIgnoreCase)
                        || i is Movie
                        || i.GetType() == typeof(Video))
                    .ToArray();
            }

            var items = new Dictionary<string, GuideItemInfo>();
            var categories = new Dictionary<string, List<string>>
            {
                ["movies"] = new List<string>(),
                ["tv"] = new List<string>(),
                ["anime"] = new List<string>(),
                ["standup"] = new List<string>(),
                ["theatre"] = new List<string>(),
            };
            // Internal ids for follow-up episode queries (series runtimes, random channels).
            var internalIdByItemId = new Dictionary<string, long>();

            void Add(BaseItem[] raw, string category)
            {
                foreach (var r in raw)
                {
                    var gi = ToGuideItem(r, category);
                    items[gi.Id] = gi;
                    categories[category].Add(gi.Id);
                    internalIdByItemId[gi.Id] = r.InternalId;
                }
            }

            Add(movies, "movies");
            Add(tv, "tv");
            Add(anime, "anime");
            Add(FlatVideos(standup), "standup");
            Add(FlatVideos(theatre), "theatre");

            // Series without their own runtime: use the median of a few episodes.
            foreach (var series in items.Values.Where(i => i.Type == "Series" && i.RuntimeSeconds <= 0))
            {
                try
                {
                    var episodes = _libraryManager.GetItemList(new InternalItemsQuery
                    {
                        Recursive = true,
                        ParentIds = new[] { internalIdByItemId[series.Id] },
                        IncludeItemTypes = new[] { "Episode" },
                        Limit = 10,
                        EnableTotalRecordCount = false,
                    });
                    var ticks = episodes
                        .Select(e => e.RunTimeTicks ?? 0)
                        .Where(t => t > 0)
                        .ToList();
                    var med = Median(ticks);
                    if (med.HasValue) series.RuntimeSeconds = med.Value / 10_000_000.0;
                }
                catch
                {
                    // fall through to category default
                }
            }

            // Never leave a runtime unset — schedule math requires positive durations.
            foreach (var item in items.Values)
            {
                if (!(item.RuntimeSeconds > 0)) item.RuntimeSeconds = FallbackRuntimeSeconds[item.Category];
                item.RuntimeSeconds = Math.Max(300, Math.Round(item.RuntimeSeconds, MidpointRounding.AwayFromZero));
            }

            var channels = DeriveChannels(categories);
            foreach (var custom in JsonStores.Curated.List())
            {
                var validIds = custom.ItemIds.Where(items.ContainsKey).ToList();
                if (validIds.Count == 0) continue;
                channels.Add(ToCuratedChannel(custom, validIds, channels.Count + 1));
            }

            var episodesBySeries = new Dictionary<string, List<EpisodeRef>>();
            foreach (var seriesId in RandomSeriesIds(channels, items))
            {
                var eps = FetchSeriesEpisodes(items[seriesId], internalIdByItemId[seriesId]);
                if (eps.Count > 0) episodesBySeries[seriesId] = eps;
            }
            var episodeById = BuildEpisodeById(episodesBySeries);

            var groupsBySeries = BuildGroups(episodesBySeries);
            var schedules = BuildSchedules(channels, items, groupsBySeries, epochMs, timeZone);

            return new GuideSnapshot
            {
                FetchedAtMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                Items = items,
                ChannelList = channels,
                Schedules = schedules,
                EpisodesBySeries = episodesBySeries,
                EpisodeById = episodeById,
            };
        }

        private static List<GuideChannel> DeriveChannels(Dictionary<string, List<string>> categories)
        {
            var channels = new List<GuideChannel>();
            for (var i = 0; i < CategoryChannels.Length; i++)
            {
                var def = CategoryChannels[i];
                channels.Add(new GuideChannel
                {
                    Id = def.Id,
                    Number = i + 1,
                    Name = def.Name,
                    Category = def.Id,
                    Kind = "all",
                    ItemIds = new List<string>(categories[def.Id]),
                    Editable = false,
                    Color = def.Color,
                    IconUrl = null,
                    Symbol = def.Symbol,
                    RandomEpisodes = false,
                });
            }
            return channels;
        }

        private static GuideChannel ToCuratedChannel(CuratedChannelRecord custom, List<string> validIds, int number)
        {
            return new GuideChannel
            {
                Id = custom.Id,
                Number = number,
                Name = custom.Name,
                Category = "curated",
                Kind = "curated",
                ItemIds = validIds,
                Editable = true,
                Color = custom.Color,
                IconUrl = custom.HasIcon
                    ? "/emby/EmbyGuide/Channels/" + custom.Id + "/Icon?v=" + custom.UpdatedAt
                    : null,
                Symbol = custom.MaterialIcon,
                RandomEpisodes = custom.RandomEpisodes,
            };
        }

        /// <summary>Series on random-episode channels whose episode lists we need.</summary>
        private static HashSet<string> RandomSeriesIds(
            List<GuideChannel> channels,
            Dictionary<string, GuideItemInfo> items)
        {
            var ids = new HashSet<string>();
            foreach (var ch in channels)
            {
                if (!ch.RandomEpisodes) continue;
                foreach (var id in ch.ItemIds)
                {
                    if (items.TryGetValue(id, out var item) && item.Type == "Series") ids.Add(id);
                }
            }
            return ids;
        }

        /// <summary>
        /// Port of fetchSeriesEpisodes: canonical (id-sorted) episode list,
        /// preferring numbered episodes; [] on failure so the series airs
        /// sequentially instead.
        /// </summary>
        private List<EpisodeRef> FetchSeriesEpisodes(GuideItemInfo series, long seriesInternalId)
        {
            try
            {
                var raw = _libraryManager.GetItemList(new InternalItemsQuery
                {
                    Recursive = true,
                    ParentIds = new[] { seriesInternalId },
                    IncludeItemTypes = new[] { "Episode" },
                    IsVirtualItem = false, // Node: IsMissing=false
                    EnableTotalRecordCount = false,
                });
                var numbered = raw.Where(e => e.IndexNumber.HasValue).ToArray();
                var source = numbered.Length > 0 ? numbered : raw;
                var episodes = source.Select(e =>
                {
                    var runtime = e.RunTimeTicks.HasValue && e.RunTimeTicks.Value > 0
                        ? e.RunTimeTicks.Value / 10_000_000.0
                        : series.RuntimeSeconds;
                    return new EpisodeRef
                    {
                        Id = e.InternalId.ToString(System.Globalization.CultureInfo.InvariantCulture),
                        SeriesId = series.Id,
                        Name = e.Name ?? "",
                        Season = e.ParentIndexNumber,
                        Number = e.IndexNumber,
                        Overview = e.Overview,
                        RuntimeSeconds = (int)Math.Max(300, Math.Round(runtime, MidpointRounding.AwayFromZero)),
                    };
                }).ToList();
                episodes.Sort((a, b) => string.CompareOrdinal(a.Id, b.Id));
                return episodes;
            }
            catch (Exception ex)
            {
                _logger.Warn("EmbyGuide: episode fetch failed for series {0}: {1}", series.Id, ex.Message);
                return new List<EpisodeRef>();
            }
        }

        private static Dictionary<string, EpisodeRef> BuildEpisodeById(
            Dictionary<string, List<EpisodeRef>> episodesBySeries)
        {
            var byId = new Dictionary<string, EpisodeRef>();
            foreach (var eps in episodesBySeries.Values)
            {
                foreach (var ep in eps) byId[ep.Id] = ep;
            }
            return byId;
        }

        /// <summary>Airing units per series: multipart chains grouped, sorted canonically.</summary>
        private static Dictionary<string, List<List<EpisodeRef>>> BuildGroups(
            Dictionary<string, List<EpisodeRef>> episodesBySeries)
        {
            var groups = new Dictionary<string, List<List<EpisodeRef>>>();
            foreach (var kv in episodesBySeries)
            {
                groups[kv.Key] = Multipart.GroupMultipart<EpisodeRef>(kv.Value);
            }
            return groups;
        }

        // ------------------------------------------------------------------
        // Schedule construction (port of buildSchedule / buildSchedules)
        // ------------------------------------------------------------------

        private static IChannelSchedule BuildSchedule(
            GuideChannel ch,
            Dictionary<string, GuideItemInfo> items,
            Dictionary<string, List<List<EpisodeRef>>> groupsBySeries,
            long epochMs,
            string timeZone,
            DailyMovieAllocation? movieAllocation)
        {
            long DurMsOf(string id) => (long)(items[id].RuntimeSeconds * 1000);
            bool IsMovie(string id) => items.TryGetValue(id, out var i) && i.Type == "Movie";

            var movieIds = ch.ItemIds.Where(IsMovie).ToList();
            var streamIds = ch.ItemIds.Where(id => !IsMovie(id)).ToList();

            if (!ch.RandomEpisodes)
            {
                if (movieAllocation == null || movieIds.Count == 0)
                {
                    return new FixedSchedule(ch.Id, ch.ItemIds, DurMsOf, epochMs);
                }
                var movieOnly = streamIds.Count == 0;
                return DailyFilteredSchedule.Create(
                    ch.Id,
                    ch.ItemIds,
                    DurMsOf,
                    epochMs,
                    timeZone,
                    (itemId, startMs) =>
                    {
                        if (!IsMovie(itemId)) return true;
                        var allowed = movieAllocation.AllowedMovieIds(ch.Id, startMs);
                        return allowed.Contains(itemId) || (movieOnly && allowed.Count == 0);
                    });
            }

            // The random-episode toggle has no effect on movie-only channels, but
            // they still participate in daily ownership and use the availability
            // fallback.
            if (movieAllocation != null && movieIds.Count > 0 && streamIds.Count == 0)
            {
                return DailyFilteredSchedule.Create(
                    ch.Id,
                    ch.ItemIds,
                    DurMsOf,
                    epochMs,
                    timeZone,
                    (itemId, startMs) =>
                    {
                        var allowed = movieAllocation.AllowedMovieIds(ch.Id, startMs);
                        return allowed.Contains(itemId) || allowed.Count == 0;
                    });
            }

            // The pick unit is a multipart group (usually a single episode); a
            // two-parter or serial airs all its parts back-to-back in order.
            IReadOnlyList<CycleSlot> SlotsFor(string itemId, long cycle)
            {
                List<List<EpisodeRef>>? groups = null;
                if (items.TryGetValue(itemId, out var item) && item.Type == "Series")
                {
                    groupsBySeries.TryGetValue(itemId, out groups);
                }
                if (groups == null || groups.Count == 0)
                {
                    return new[] { new CycleSlot(DurMsOf(itemId)) };
                }
                var group = groups[EpisodePick.PickEpisodeIndex(ch.Id, itemId, cycle, groups.Count)];
                return group.Select(ep => new CycleSlot(ep.RuntimeSeconds * 1000L, ep.Id)).ToList();
            }

            // Random channels mixing movies with series/videos air one movie per
            // local day in the 4–9pm window instead of one per cycle.
            if (movieIds.Count > 0 && streamIds.Count > 0)
            {
                Func<long, ISet<string>>? allowedMovieIds = movieAllocation != null
                    ? dayStartMs => movieAllocation.AllowedMovieIds(ch.Id, dayStartMs)
                    : (Func<long, ISet<string>>?)null;
                return new DailyMovieSchedule(
                    ch.Id, streamIds, movieIds, SlotsFor, DurMsOf, epochMs, timeZone, allowedMovieIds);
            }
            return VariableSchedule.Create(ch.Id, ch.ItemIds, SlotsFor, epochMs);
        }

        private static Dictionary<string, IChannelSchedule> BuildSchedules(
            List<GuideChannel> channels,
            Dictionary<string, GuideItemInfo> items,
            Dictionary<string, List<List<EpisodeRef>>> groupsBySeries,
            long epochMs,
            string timeZone)
        {
            var curated = channels.Where(c => c.Kind == "curated").ToList();
            var movieAllocation = new DailyMovieAllocation(
                curated
                    .Select(c => (
                        c.Id,
                        (IReadOnlyList<string>)c.ItemIds
                            .Where(id => items.TryGetValue(id, out var i) && i.Type == "Movie")
                            .ToList()))
                    .ToList(),
                epochMs,
                timeZone);

            var schedules = new Dictionary<string, IChannelSchedule>();
            foreach (var channel in channels)
            {
                schedules[channel.Id] = BuildSchedule(
                    channel,
                    items,
                    groupsBySeries,
                    epochMs,
                    timeZone,
                    channel.Kind == "curated" ? movieAllocation : null);
            }
            return schedules;
        }

        // ------------------------------------------------------------------
        // Curated channel reload (port of reloadCuratedChannels)
        // ------------------------------------------------------------------

        /// <summary>
        /// Rebuild the channel list + schedules against the existing item set
        /// after curated channel CRUD (no full library refetch). Episode lists
        /// are fetched only for newly random series.
        /// </summary>
        public void ReloadCuratedChannels()
        {
            lock (_rebuildLock)
            {
                var snapshot = _snapshot;
                if (snapshot == null) return;

                var epochMs = Plugin.Instance!.Configuration.ScheduleEpochMs;
                var timeZone = SchedulesTimeZone();

                var fixedChannels = snapshot.ChannelList.Where(c => c.Kind != "curated").ToList();
                var channels = new List<GuideChannel>(fixedChannels);
                foreach (var custom in JsonStores.Curated.List())
                {
                    var validIds = custom.ItemIds.Where(snapshot.Items.ContainsKey).ToList();
                    if (validIds.Count == 0) continue;
                    channels.Add(ToCuratedChannel(custom, validIds, channels.Count + 1));
                }

                var episodesBySeries = new Dictionary<string, List<EpisodeRef>>(snapshot.EpisodesBySeries);
                foreach (var seriesId in RandomSeriesIds(channels, snapshot.Items))
                {
                    if (episodesBySeries.ContainsKey(seriesId)) continue;
                    List<EpisodeRef> eps;
                    try
                    {
                        var internalId = Playback.PlayResolver.ToInternalId(_libraryManager, seriesId);
                        eps = FetchSeriesEpisodes(snapshot.Items[seriesId], internalId);
                    }
                    catch
                    {
                        eps = new List<EpisodeRef>();
                    }
                    if (eps.Count > 0) episodesBySeries[seriesId] = eps;
                }

                var groupsBySeries = BuildGroups(episodesBySeries);
                _snapshot = new GuideSnapshot
                {
                    FetchedAtMs = snapshot.FetchedAtMs,
                    Items = snapshot.Items,
                    ChannelList = channels,
                    Schedules = BuildSchedules(channels, snapshot.Items, groupsBySeries, epochMs, timeZone),
                    EpisodesBySeries = episodesBySeries,
                    EpisodeById = BuildEpisodeById(episodesBySeries),
                };
            }
        }

        public void Dispose()
        {
            _disposed = true;
            _libraryManager.ItemAdded -= OnItemChanged;
            _libraryManager.ItemUpdated -= OnItemChanged;
            _libraryManager.ItemRemoved -= OnItemChanged;
            _debounceTimer?.Dispose();
            _retryTimer?.Dispose();
        }
    }
}
