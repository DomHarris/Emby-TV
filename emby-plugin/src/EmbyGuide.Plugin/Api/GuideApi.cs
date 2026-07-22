using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using EmbyGuide.Core;
using EmbyGuide.Plugin.Playback;
using EmbyGuide.Plugin.Snapshot;
using EmbyGuide.Plugin.Store;
using MediaBrowser.Common.Extensions;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Net;
using MediaBrowser.Model.Logging;
using MediaBrowser.Model.Services;

namespace EmbyGuide.Plugin.Api
{
    // ------------------------------------------------------------------
    // Response DTOs (mirror the Node server's JSON shapes; times are UTC ms)
    // ------------------------------------------------------------------

    public class ChannelDto
    {
        public string Id { get; set; } = "";
        public int Number { get; set; }
        public string Name { get; set; } = "";
        public string Category { get; set; } = "";
        public string Kind { get; set; } = "";
        public int ItemCount { get; set; }
        public bool Editable { get; set; }
        public bool Pinned { get; set; }
        public string Color { get; set; } = "";
        public string? IconUrl { get; set; }
        public string? Symbol { get; set; }
        public bool RandomEpisodes { get; set; }
    }

    /// <summary>Port of toSummary — image URLs are Emby-relative.</summary>
    public class ItemSummaryDto
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public string Type { get; set; } = "";
        public string Category { get; set; } = "";
        public int? Year { get; set; }
        public double RuntimeSeconds { get; set; }
        public string[] Genres { get; set; } = Array.Empty<string>();
        public string? ImageUrl { get; set; }
        public string? BackdropUrl { get; set; }
        public string? Performer { get; set; }
        public string? Title { get; set; }
    }

    public class EpisodeSummaryDto
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public int? Season { get; set; }
        public int? Number { get; set; }
        public int RuntimeSeconds { get; set; }
    }

    public class GuideEntryDto
    {
        public ItemSummaryDto Item { get; set; } = new ItemSummaryDto();
        public EpisodeSummaryDto? Episode { get; set; }
        public long StartMs { get; set; }
        public long EndMs { get; set; }
        public bool AiringNow { get; set; }
    }

    public class GuideChannelEntriesDto
    {
        public string ChannelId { get; set; } = "";
        public List<GuideEntryDto> Entries { get; set; } = new List<GuideEntryDto>();
    }

    public class GuideResponseDto
    {
        public long FromMs { get; set; }
        public long ToMs { get; set; }
        public long ServerNowMs { get; set; }
        public List<GuideChannelEntriesDto> Channels { get; set; } = new List<GuideChannelEntriesDto>();
    }

    public class NowNextDto
    {
        public GuideEntryDto? Now { get; set; }
        public GuideEntryDto? Next { get; set; }
    }

    public class AiringEpisodeDto
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public int? Season { get; set; }
        public int? Number { get; set; }
        public string? Overview { get; set; }
    }

    public class AiringDto
    {
        public string ChannelId { get; set; } = "";
        public long StartMs { get; set; }
        public long EndMs { get; set; }
        public AiringEpisodeDto? Episode { get; set; }
    }

    public class NextUpDto
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public int? Season { get; set; }
        public int? Episode { get; set; }
        public string? Overview { get; set; }
    }

    public class ItemDetailDto : ItemSummaryDto
    {
        public string? Overview { get; set; }
        public List<AiringDto> Airings { get; set; } = new List<AiringDto>();
        public NextUpDto? NextUp { get; set; }
        public bool PlayableNow { get; set; }
    }

    public class PlaybackAuthDto
    {
        public bool Ok { get; set; }
        public string? PlayItemId { get; set; }
        public long? StartPositionTicks { get; set; }
        public long? EntryStartMs { get; set; }
        public long? EntryEndMs { get; set; }
    }

    public class SavedDto
    {
        public long Id { get; set; }
        public ItemSummaryDto Item { get; set; } = new ItemSummaryDto();
        public string ChannelId { get; set; } = "";
        public long SlotStartMs { get; set; }
        public long SlotEndMs { get; set; }
        public string Status { get; set; } = "";
        public long AvailableUntilMs { get; set; }
    }

    public class AdminChannelDto
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public List<string> ItemIds { get; set; } = new List<string>();
        public string Color { get; set; } = "";
        public string? IconUrl { get; set; }
        public string? MaterialIcon { get; set; }
        public bool RandomEpisodes { get; set; }
    }

    public class RefreshResultDto
    {
        public bool Refreshing { get; set; }
    }

    public class PinnedChannelDto
    {
        public string? ChannelId { get; set; }
    }

    // ------------------------------------------------------------------
    // Request DTOs
    // ------------------------------------------------------------------

    [Route("/EmbyGuide/Channels", "GET", Summary = "Channels in the caller's personal order")]
    [Authenticated]
    public class GetChannels : IReturn<List<ChannelDto>>
    {
    }

    [Route("/EmbyGuide/Channels/Order", "PUT", Summary = "Save the caller's channel order")]
    [Authenticated]
    public class UpdateChannelOrder : IReturnVoid
    {
        public string[]? ChannelIds { get; set; }
    }

    [Route("/EmbyGuide/Guide", "GET", Summary = "Schedule window for all (or selected) channels")]
    [Authenticated]
    public class GetGuide : IReturn<GuideResponseDto>
    {
        public long FromMs { get; set; }
        public long ToMs { get; set; }
        /// <summary>Optional comma-separated channel id filter.</summary>
        public string? Channels { get; set; }
    }

    [Route("/EmbyGuide/Channels/{Id}/Now", "GET", Summary = "Now/next for one channel")]
    [Authenticated]
    public class GetChannelNow : IReturn<NowNextDto>
    {
        public string Id { get; set; } = "";
    }

    // Icon bytes mirror the Node server's unauthenticated /api/images/channel/:id.
    // Emby rejects tokenless service requests outright, so AllowLocal is the
    // closest equivalent: LAN/proxied requests (the web client goes through
    // nginx on the docker network) pass without a token; remote needs one.
    [Route("/EmbyGuide/Channels/{Id}/Icon", "GET", Summary = "Curated channel icon (webp)")]
    [Authenticated(AllowLocal = true)]
    public class GetChannelIcon
    {
        public string Id { get; set; } = "";
        public long? V { get; set; }
    }

    // Wide "icon + name" lockups for Emby's Live TV guide, where clients show
    // only the logo image — baking the name in keeps it visible everywhere.
    [Route("/EmbyGuide/Channels/{Id}/Logo", "GET", Summary = "Live TV channel logo lockup (png)")]
    [Authenticated(AllowLocal = true)]
    public class GetChannelLogo
    {
        public string Id { get; set; } = "";
        public long? V { get; set; }
    }

    [Route("/EmbyGuide/Items/{Id}", "GET", Summary = "Item detail with airings")]
    [Authenticated]
    public class GetItemDetail : IReturn<ItemDetailDto>
    {
        public string Id { get; set; } = "";
    }

    [Route("/EmbyGuide/PlaybackAuth", "POST", Summary = "Authorise playback and derive the live offset")]
    [Authenticated]
    public class PostPlaybackAuth : IReturn<PlaybackAuthDto>
    {
        public string? ItemId { get; set; }
        public string? ChannelId { get; set; }
        public long? SavedId { get; set; }
        public bool? PlayFromBeginning { get; set; }
    }

    [Route("/EmbyGuide/Saved", "GET", Summary = "The caller's saved catch-up items")]
    [Authenticated]
    public class GetSaved : IReturn<List<SavedDto>>
    {
    }

    [Route("/EmbyGuide/Saved", "POST", Summary = "Save an upcoming slot")]
    [Authenticated]
    public class PostSaved : IReturn<SavedDto>
    {
        public string? ItemId { get; set; }
        public string? ChannelId { get; set; }
        public long? SlotStartMs { get; set; }
    }

    [Route("/EmbyGuide/Saved/{Id}", "DELETE", Summary = "Remove a saved item")]
    [Authenticated]
    public class DeleteSaved : IReturnVoid
    {
        public long Id { get; set; }
    }

    [Route("/EmbyGuide/Admin/Channels/{Id}", "GET", Summary = "Curated channel record (admin)")]
    [Authenticated]
    public class GetAdminChannel : IReturn<AdminChannelDto>
    {
        public string Id { get; set; } = "";
    }

    [Route("/EmbyGuide/Admin/Channels", "POST", Summary = "Create a curated channel (admin)")]
    [Authenticated]
    public class PostAdminChannel : IReturn<AdminChannelDto>
    {
        public string? Name { get; set; }
        public string[]? ItemIds { get; set; }
        public string? Color { get; set; }
        /// <summary>WebP data URL; validated, never re-encoded.</summary>
        public string? IconData { get; set; }
        public string? MaterialIcon { get; set; }
        public bool? RandomEpisodes { get; set; }
    }

    [Route("/EmbyGuide/Admin/Channels/{Id}", "PUT", Summary = "Update a curated channel (admin)")]
    [Authenticated]
    public class PutAdminChannel : IReturn<AdminChannelDto>
    {
        public string Id { get; set; } = "";
        public string? Name { get; set; }
        public string[]? ItemIds { get; set; }
        public string? Color { get; set; }
        public string? IconData { get; set; }
        /// <summary>JSON can't carry the TS undefined-vs-null tri-state; set this to drop the uploaded icon.</summary>
        public bool RemoveIcon { get; set; }
        public string? MaterialIcon { get; set; }
        public bool? RandomEpisodes { get; set; }
    }

    [Route("/EmbyGuide/Admin/Channels/{Id}", "DELETE", Summary = "Delete a curated channel (admin)")]
    [Authenticated]
    public class DeleteAdminChannel : IReturnVoid
    {
        public string Id { get; set; } = "";
    }

    [Route("/EmbyGuide/Admin/PinnedChannel", "PUT", Summary = "Pin one channel to the top for everyone (admin)")]
    [Authenticated]
    public class PutAdminPinnedChannel : IReturn<PinnedChannelDto>
    {
        public string? ChannelId { get; set; }
    }

    [Route("/EmbyGuide/Admin/Library", "GET", Summary = "All guide items for the channel editor (admin)")]
    [Authenticated]
    public class GetAdminLibrary : IReturn<List<ItemSummaryDto>>
    {
    }

    [Route("/EmbyGuide/Admin/Refresh", "GET", Summary = "Rebuild the guide snapshot (admin)")]
    [Authenticated]
    public class GetAdminRefresh : IReturn<RefreshResultDto>
    {
    }

    // ------------------------------------------------------------------
    // Service
    // ------------------------------------------------------------------

    /// <summary>
    /// Port of the Node routes in guide.ts, items.ts, saved.ts, playback.ts
    /// (auth part) and health.ts (admin refresh), served in-process.
    /// </summary>
    public class GuideApiService : IService, IHasResultFactory
    {
        private const long MaxWindowMs = 48L * 60 * 60 * 1000;
        private const long AiringsLookaheadMs = 24L * 60 * 60 * 1000;
        private const long SlotToleranceMs = 2_000;

        /// <summary>Port of CHANNEL_COLOR_PALETTE from channels/appearance.ts.</summary>
        private static readonly string[] ChannelColorPalette =
        {
            "#6d3fc7", "#f0679f", "#fa6b3b", "#ffaa05", "#84bc34",
            "#0d8a69", "#2185d0", "#8b5a3c", "#5f6b7a", "#c74440",
        };

        private const string DefaultChannelColor = "#6d3fc7";

        // The Node server checks against the full Material Symbols catalogue
        // (4k+ generated names); the plugin validates the shape instead.
        private static readonly Regex MaterialIconName =
            new Regex("^[a-z0-9_]{1,64}$", RegexOptions.CultureInvariant);

        private readonly IAuthorizationContext _authContext;
        private readonly ILibraryManager _libraryManager;
        private readonly ILogger _logger;

        public IRequest Request { get; set; } = null!;
        // Emby 4.9's service host honours IRequiresRequest.Request but does NOT
        // property-inject IHasResultFactory — the factory must come via ctor DI.
        public IHttpResultFactory ResultFactory { get; set; }

        public GuideApiService(
            IAuthorizationContext authContext,
            ILibraryManager libraryManager,
            IHttpResultFactory resultFactory,
            ILogManager logManager)
        {
            _authContext = authContext;
            ResultFactory = resultFactory;
            _libraryManager = libraryManager;
            _logger = logManager.GetLogger("EmbyGuide");
        }

        // ---------------- helpers ----------------

        internal static long NowMs() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        internal static GuideSnapshot RequireSnapshot()
        {
            return SnapshotService.Instance?.GetSnapshot()
                ?? throw new ServiceUnavailableException("EMBY_UNREACHABLE");
        }

        private User RequireUser()
        {
            var auth = _authContext.GetAuthorizationInfo(Request);
            return auth.User ?? throw new SecurityException("UNAUTHORIZED");
        }

        private User RequireAdmin()
        {
            var user = RequireUser();
            if (user.Policy == null || !user.Policy.IsAdministrator)
            {
                throw new SecurityException("ADMIN_ONLY");
            }
            return user;
        }

        internal static string UserIdOf(User user) => user.Id.ToString("N");

        internal static ItemSummaryDto ToSummary(GuideItemInfo item)
        {
            return new ItemSummaryDto
            {
                Id = item.Id,
                Name = item.Name,
                Type = item.Type,
                Category = item.Category,
                Year = item.Year,
                RuntimeSeconds = item.RuntimeSeconds,
                Genres = item.Genres,
                ImageUrl = item.PrimaryImageTag != null
                    ? "/emby/Items/" + item.Id + "/Images/Primary?tag=" + item.PrimaryImageTag + "&maxWidth=800&quality=90"
                    : null,
                BackdropUrl = item.BackdropImageTag != null
                    ? "/emby/Items/" + item.Id + "/Images/Backdrop?tag=" + item.BackdropImageTag
                    : null,
                Performer = item.Performer,
                Title = item.Title,
            };
        }

        /// <summary>Episode advertised for a schedule entry (random-episode channels only).</summary>
        private static EpisodeSummaryDto? EpisodeOf(GuideSnapshot snapshot, ScheduleEntry entry)
        {
            if (entry.EpisodeId == null) return null;
            return snapshot.EpisodeById.TryGetValue(entry.EpisodeId, out var ep)
                ? new EpisodeSummaryDto
                {
                    Id = ep.Id,
                    Name = ep.Name,
                    Season = ep.Season,
                    Number = ep.Number,
                    RuntimeSeconds = ep.RuntimeSeconds,
                }
                : null;
        }

        private static GuideEntryDto WrapEntry(GuideSnapshot snapshot, ScheduleEntry entry, long now)
        {
            return new GuideEntryDto
            {
                Item = ToSummary(snapshot.Items[entry.ItemId]),
                Episode = EpisodeOf(snapshot, entry),
                StartMs = entry.StartMs,
                EndMs = entry.EndMs,
                AiringNow = entry.StartMs <= now && now < entry.EndMs,
            };
        }

        /// <summary>Port of applyChannelOrder from server/src/channels/order.ts.</summary>
        internal static List<GuideChannel> ApplyChannelOrder(
            List<GuideChannel> channels,
            List<string> savedIds,
            string? pinnedId)
        {
            var byId = channels.ToDictionary(c => c.Id);
            var ordered = new List<GuideChannel>();
            foreach (var id in savedIds)
            {
                if (byId.TryGetValue(id, out var channel))
                {
                    ordered.Add(channel);
                    byId.Remove(id);
                }
            }
            foreach (var channel in channels)
            {
                if (byId.Remove(channel.Id)) ordered.Add(channel);
            }
            if (!string.IsNullOrEmpty(pinnedId))
            {
                var pinnedIndex = ordered.FindIndex(c => c.Id == pinnedId);
                if (pinnedIndex > 0)
                {
                    var pinned = ordered[pinnedIndex];
                    ordered.RemoveAt(pinnedIndex);
                    ordered.Insert(0, pinned);
                }
            }
            return ordered;
        }

        internal static GateResult RunGate(
            GuideSnapshot snapshot,
            string userId,
            string itemId,
            string? channelId,
            long? savedId,
            long now)
        {
            return Gate.PlayGate(
                snapshot, userId, itemId, channelId, savedId, now,
                (uid, sid, n) => JsonStores.Saved.GateLookup(uid, sid, n));
        }

        // ---------------- channels ----------------

        public object Get(GetChannels request)
        {
            var user = RequireUser();
            var snapshot = RequireSnapshot();
            var pinnedChannelId = JsonStores.UserPrefs.GetPinnedChannelId();
            var order = JsonStores.UserPrefs.GetChannelOrder(UserIdOf(user));
            return ApplyChannelOrder(snapshot.ChannelList, order, pinnedChannelId)
                .Select((ch, index) => new ChannelDto
                {
                    Id = ch.Id,
                    Number = index + 1,
                    Name = ch.Name,
                    Category = ch.Category,
                    Kind = ch.Kind,
                    ItemCount = ch.ItemIds.Count,
                    Editable = ch.Editable,
                    Pinned = ch.Id == pinnedChannelId,
                    Color = ch.Color,
                    IconUrl = ch.IconUrl,
                    Symbol = ch.Symbol,
                    RandomEpisodes = ch.RandomEpisodes,
                })
                .ToList();
        }

        public void Put(UpdateChannelOrder request)
        {
            var user = RequireUser();
            var snapshot = RequireSnapshot();
            var channelIds = request.ChannelIds;
            var available = new HashSet<string>(snapshot.ChannelList.Select(c => c.Id));
            if (channelIds == null ||
                channelIds.Length != available.Count ||
                new HashSet<string>(channelIds).Count != channelIds.Length ||
                channelIds.Any(id => !available.Contains(id)))
            {
                throw new ArgumentException("INVALID_CHANNEL_ORDER");
            }
            JsonStores.UserPrefs.SetChannelOrder(UserIdOf(user), channelIds.ToList());
        }

        public object Get(GetChannelIcon request)
        {
            var icon = JsonStores.Curated.GetIconBytes(request.Id);
            var contentType = "image/webp";
            if (icon == null)
            {
                // Category channels fall back to the embedded marks (rendered
                // by tools/render-channel-icons.swift) — used as Live TV logos
                // and by any client without its own glyph rendering.
                icon = CategoryIconBytes(request.Id);
                contentType = "image/png";
            }
            if (icon == null) throw new ResourceNotFoundException("CHANNEL_NOT_FOUND");
            return ResultFactory.GetResult(
                Request,
                new ReadOnlyMemory<byte>(icon),
                contentType,
                new Dictionary<string, string>
                {
                    ["Cache-Control"] = "public, max-age=31536000, immutable",
                });
        }

        public object Get(GetChannelLogo request)
        {
            var bytes = EmbeddedPng("EmbyGuide.logo-" + request.Id + ".png");
            if (bytes == null) throw new ResourceNotFoundException("CHANNEL_NOT_FOUND");
            return ResultFactory.GetResult(
                Request,
                new ReadOnlyMemory<byte>(bytes),
                "image/png",
                new Dictionary<string, string>
                {
                    ["Cache-Control"] = "public, max-age=31536000, immutable",
                });
        }

        internal static bool HasLogo(string channelId) =>
            EmbeddedPng("EmbyGuide.logo-" + channelId + ".png") != null;

        private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, byte[]?> EmbeddedPngCache =
            new System.Collections.Concurrent.ConcurrentDictionary<string, byte[]?>();

        private static byte[]? EmbeddedPng(string resourceName)
        {
            return EmbeddedPngCache.GetOrAdd(resourceName, name =>
            {
                using (var stream = typeof(GuideApiService).Assembly.GetManifestResourceStream(name))
                {
                    if (stream == null) return null;
                    using (var ms = new System.IO.MemoryStream())
                    {
                        stream.CopyTo(ms);
                        return ms.ToArray();
                    }
                }
            });
        }

        private static readonly string[] CategoryIconIds = { "movies", "tv", "anime", "standup", "theatre" };
        internal static bool HasCategoryIcon(string channelId) =>
            Array.IndexOf(CategoryIconIds, channelId) >= 0;

        private static byte[]? CategoryIconBytes(string channelId)
        {
            return EmbeddedPng("EmbyGuide.channel-" + channelId + ".png");
        }

        // ---------------- guide ----------------

        public object Get(GetGuide request)
        {
            RequireUser();
            var snapshot = RequireSnapshot();
            var fromMs = request.FromMs;
            var toMs = request.ToMs;
            if (fromMs <= 0 || toMs <= fromMs) throw new ArgumentException("INVALID_WINDOW");
            if (toMs - fromMs > MaxWindowMs) throw new ArgumentException("WINDOW_TOO_LARGE");

            HashSet<string>? wanted = null;
            if (!string.IsNullOrEmpty(request.Channels))
            {
                wanted = new HashSet<string>(request.Channels!.Split(','));
            }
            var now = NowMs();

            var channels = ApplyChannelOrder(
                    snapshot.ChannelList, new List<string>(), JsonStores.UserPrefs.GetPinnedChannelId())
                .Where(ch => wanted == null || wanted.Contains(ch.Id))
                .Select(ch => new GuideChannelEntriesDto
                {
                    ChannelId = ch.Id,
                    Entries = snapshot.Schedules[ch.Id]
                        .ResolveWindow(fromMs, toMs)
                        .Select(e => WrapEntry(snapshot, e, now))
                        .ToList(),
                })
                .ToList();

            return new GuideResponseDto
            {
                FromMs = fromMs,
                ToMs = toMs,
                ServerNowMs = now,
                Channels = channels,
            };
        }

        public object Get(GetChannelNow request)
        {
            RequireUser();
            var snapshot = RequireSnapshot();
            var schedule = snapshot.ScheduleOf(request.Id);
            if (schedule == null) throw new ResourceNotFoundException("CHANNEL_NOT_FOUND");
            var now = NowMs();
            var nowNext = schedule.NowAndNext(now);
            return new NowNextDto
            {
                Now = nowNext.Now == null ? null : WrapEntry(snapshot, nowNext.Now, now),
                Next = nowNext.Next == null ? null : WrapEntry(snapshot, nowNext.Next, now),
            };
        }

        // ---------------- item detail ----------------

        public object Get(GetItemDetail request)
        {
            var user = RequireUser();
            var snapshot = RequireSnapshot();
            var item = snapshot.ItemOf(request.Id);
            if (item == null) throw new ResourceNotFoundException("ITEM_NOT_FOUND");

            var now = NowMs();
            var airings = new List<AiringDto>();
            // Look back far enough to catch a currently airing slot — on random
            // channels an episode can run longer than the series' median runtime.
            var maxSlotSeconds = item.RuntimeSeconds;
            if (snapshot.EpisodesBySeries.TryGetValue(item.Id, out var eps))
            {
                foreach (var ep in eps) maxSlotSeconds = Math.Max(maxSlotSeconds, ep.RuntimeSeconds);
            }
            foreach (var ch in snapshot.ChannelList)
            {
                if (!ch.ItemIds.Contains(item.Id)) continue;
                var schedule = snapshot.Schedules[ch.Id];
                foreach (var e in schedule.ResolveWindow((long)(now - maxSlotSeconds * 1000), now + AiringsLookaheadMs))
                {
                    if (e.ItemId != item.Id) continue;
                    EpisodeRef? ep = null;
                    if (e.EpisodeId != null) snapshot.EpisodeById.TryGetValue(e.EpisodeId, out ep);
                    airings.Add(new AiringDto
                    {
                        ChannelId = ch.Id,
                        StartMs = e.StartMs,
                        EndMs = e.EndMs,
                        Episode = ep == null
                            ? null
                            : new AiringEpisodeDto
                            {
                                Id = ep.Id,
                                Name = ep.Name,
                                Season = ep.Season,
                                Number = ep.Number,
                                Overview = ep.Overview,
                            },
                    });
                }
            }
            airings.Sort((a, b) => a.StartMs.CompareTo(b.StartMs));

            NextUpDto? nextUp = null;
            if (item.Type == "Series")
            {
                try
                {
                    var ep = PlayResolver.NextUpOrFirstEpisode(_libraryManager, user, item.Id);
                    if (ep != null)
                    {
                        nextUp = new NextUpDto
                        {
                            Id = ep.InternalId.ToString(System.Globalization.CultureInfo.InvariantCulture),
                            Name = ep.Name ?? "",
                            Season = ep.ParentIndexNumber,
                            Episode = ep.IndexNumber,
                            Overview = ep.Overview,
                        };
                    }
                }
                catch
                {
                    nextUp = null; // non-fatal — the detail view just omits the card
                }
            }

            var playableNow = airings.Any(a => a.StartMs <= now && now < a.EndMs);

            var detail = new ItemDetailDto
            {
                Overview = item.Overview,
                Airings = airings,
                NextUp = nextUp,
                PlayableNow = playableNow,
            };
            var summary = ToSummary(item);
            detail.Id = summary.Id;
            detail.Name = summary.Name;
            detail.Type = summary.Type;
            detail.Category = summary.Category;
            detail.Year = summary.Year;
            detail.RuntimeSeconds = summary.RuntimeSeconds;
            detail.Genres = summary.Genres;
            detail.ImageUrl = summary.ImageUrl;
            detail.BackdropUrl = summary.BackdropUrl;
            detail.Performer = summary.Performer;
            detail.Title = summary.Title;
            return detail;
        }

        // ---------------- playback auth ----------------

        public object Post(PostPlaybackAuth request)
        {
            var user = RequireUser();
            var snapshot = RequireSnapshot();
            if (string.IsNullOrEmpty(request.ItemId)) throw new ArgumentException("BAD_REQUEST");
            // Node contract (routes/playback.ts): omitted defaults to TRUE.
            // Clients pass an explicit false to join the live slot mid-programme.
            var playFromBeginning = request.PlayFromBeginning != false;

            var now = NowMs();
            var gate = RunGate(snapshot, UserIdOf(user), request.ItemId!, request.ChannelId, request.SavedId, now);
            if (!gate.Ok) return new PlaybackAuthDto { Ok = false };

            var startPositionTicks = StartPosition.GuideStartPositionTicks(gate.LiveEntry, now, playFromBeginning);

            var playId = PlayResolver.ResolvePlayableId(
                snapshot, _libraryManager, user, request.ItemId!, gate.ScheduledEpisodeId);
            if (playId == null) throw new ConflictException("NO_EPISODES");

            return new PlaybackAuthDto
            {
                Ok = true,
                PlayItemId = playId,
                StartPositionTicks = startPositionTicks,
                EntryStartMs = gate.LiveEntry?.StartMs,
                EntryEndMs = gate.LiveEntry?.EndMs,
            };
        }

        // ---------------- saved items ----------------

        private static SavedDto ToSavedDto(SavedItemRecord row, ItemSummaryDto item, long now)
        {
            return new SavedDto
            {
                Id = row.Id,
                Item = item,
                ChannelId = row.ChannelId,
                SlotStartMs = row.SlotStart,
                SlotEndMs = row.SlotEnd,
                Status = SavedItemsStore.StatusOf(row, now),
                AvailableUntilMs = row.SlotEnd + SavedItemsStore.CatchupMs,
            };
        }

        public object Get(GetSaved request)
        {
            var user = RequireUser();
            var snapshot = SnapshotService.Instance?.GetSnapshot();
            var now = NowMs();
            var result = new List<SavedDto>();
            foreach (var row in JsonStores.Saved.ListForUser(UserIdOf(user), now))
            {
                var item = snapshot?.ItemOf(row.ItemId);
                if (item == null) continue; // item left the library since it was saved
                result.Add(ToSavedDto(row, ToSummary(item), now));
            }
            return result;
        }

        public object Post(PostSaved request)
        {
            var user = RequireUser();
            var snapshot = RequireSnapshot();
            if (string.IsNullOrEmpty(request.ItemId) ||
                string.IsNullOrEmpty(request.ChannelId) ||
                request.SlotStartMs == null)
            {
                throw new ArgumentException("BAD_REQUEST");
            }
            var slotStartMs = request.SlotStartMs.Value;
            var now = NowMs();
            if (slotStartMs <= now) throw new ArgumentException("SLOT_IN_PAST");

            var schedule = snapshot.ScheduleOf(request.ChannelId!);
            var entry = schedule?.EntryAt(slotStartMs + 1);
            if (entry == null ||
                entry.ItemId != request.ItemId ||
                Math.Abs(entry.StartMs - slotStartMs) > SlotToleranceMs)
            {
                throw new ArgumentException("SLOT_NOT_FOUND");
            }

            var (row, error) = JsonStores.Saved.Save(
                UserIdOf(user),
                request.ItemId!,
                request.ChannelId!,
                entry.StartMs,
                entry.EndMs,
                now,
                entry.EpisodeId,
                Plugin.Instance!.Configuration.SavedMaxPerUser);
            if (row == null)
            {
                throw new ConflictException(error == SaveError.AlreadySaved ? "ALREADY_SAVED" : "LIMIT_REACHED");
            }

            return ToSavedDto(row, ToSummary(snapshot.Items[request.ItemId!]), now);
        }

        public void Delete(DeleteSaved request)
        {
            var user = RequireUser();
            if (!JsonStores.Saved.Remove(UserIdOf(user), request.Id))
            {
                throw new ResourceNotFoundException("SAVED_NOT_FOUND");
            }
        }

        // ---------------- admin: curated channels ----------------

        private static AdminChannelDto ToAdminDto(CuratedChannelRecord record)
        {
            return new AdminChannelDto
            {
                Id = record.Id,
                Name = record.Name,
                ItemIds = record.ItemIds,
                Color = record.Color,
                IconUrl = record.HasIcon
                    ? "/emby/EmbyGuide/Channels/" + record.Id + "/Icon?v=" + record.UpdatedAt
                    : null,
                MaterialIcon = record.MaterialIcon,
                RandomEpisodes = record.RandomEpisodes,
            };
        }

        /// <summary>Port of validChannelBody.</summary>
        private static (string Name, List<string> ItemIds) RequireChannelBody(string? name, string[]? itemIds)
        {
            var trimmed = name?.Trim();
            var ids = (itemIds ?? Array.Empty<string>()).Distinct().ToList();
            if (string.IsNullOrEmpty(trimmed) || trimmed!.Length > 80 || ids.Count == 0)
            {
                throw new ArgumentException("INVALID_CHANNEL");
            }
            return (trimmed, ids);
        }

        private static bool IsChannelColor(string value)
        {
            return ChannelColorPalette.Contains(value);
        }

        private static string? RequireMaterialIcon(string? materialIcon)
        {
            if (materialIcon != null && !MaterialIconName.IsMatch(materialIcon))
            {
                throw new ArgumentException("INVALID_MATERIAL_ICON");
            }
            return materialIcon;
        }

        private static byte[]? DecodeIcon(string? iconData)
        {
            if (iconData == null) return null;
            try
            {
                return WebpIcon.DecodeChannelIcon(iconData);
            }
            catch (Exception)
            {
                throw new ArgumentException("INVALID_CHANNEL_ICON");
            }
        }

        public object Get(GetAdminChannel request)
        {
            RequireAdmin();
            var channel = JsonStores.Curated.Get(request.Id);
            if (channel == null) throw new ResourceNotFoundException("CHANNEL_NOT_FOUND");
            return ToAdminDto(channel);
        }

        public object Post(PostAdminChannel request)
        {
            RequireAdmin();
            var snapshot = RequireSnapshot();
            var (name, itemIds) = RequireChannelBody(request.Name, request.ItemIds);
            if (itemIds.Any(id => !snapshot.Items.ContainsKey(id))) throw new ArgumentException("INVALID_ITEM");
            var color = request.Color?.ToLowerInvariant() ?? DefaultChannelColor;
            if (!IsChannelColor(color)) throw new ArgumentException("INVALID_CHANNEL_COLOR");
            var icon = DecodeIcon(request.IconData);
            var materialIcon = RequireMaterialIcon(request.MaterialIcon);
            if (icon != null && materialIcon != null) throw new ArgumentException("MULTIPLE_CHANNEL_ICONS");

            var channel = JsonStores.Curated.Create(
                name, itemIds, color, icon, materialIcon, request.RandomEpisodes ?? false);
            SnapshotService.Instance?.ReloadCuratedChannels();
            return ToAdminDto(channel);
        }

        public object Put(PutAdminChannel request)
        {
            RequireAdmin();
            var snapshot = RequireSnapshot();
            var (name, itemIds) = RequireChannelBody(request.Name, request.ItemIds);
            if (itemIds.Any(id => !snapshot.Items.ContainsKey(id))) throw new ArgumentException("INVALID_ITEM");
            var existing = JsonStores.Curated.Get(request.Id);
            if (existing == null) throw new ResourceNotFoundException("CHANNEL_NOT_FOUND");
            var color = request.Color?.ToLowerInvariant() ?? existing.Color;
            if (!IsChannelColor(color)) throw new ArgumentException("INVALID_CHANNEL_COLOR");
            var icon = DecodeIcon(request.IconData);
            // JSON has no undefined: a new upload takes MaterialIcon literally
            // (null clears it); otherwise a missing MaterialIcon keeps the old one.
            var materialIcon = RequireMaterialIcon(
                icon != null || request.RemoveIcon ? request.MaterialIcon : request.MaterialIcon ?? existing.MaterialIcon);
            if (icon != null && materialIcon != null) throw new ArgumentException("MULTIPLE_CHANNEL_ICONS");

            // A selected Material icon always replaces an uploaded image.
            var iconProvided = materialIcon != null || icon != null || request.RemoveIcon;
            var nextIcon = materialIcon != null ? null : icon;
            var channel = JsonStores.Curated.Update(
                request.Id,
                name,
                itemIds,
                color,
                iconProvided,
                nextIcon,
                materialIcon,
                request.RandomEpisodes ?? existing.RandomEpisodes);
            if (channel == null) throw new ResourceNotFoundException("CHANNEL_NOT_FOUND");
            SnapshotService.Instance?.ReloadCuratedChannels();
            return ToAdminDto(channel);
        }

        public void Delete(DeleteAdminChannel request)
        {
            RequireAdmin();
            if (!JsonStores.Curated.Delete(request.Id))
            {
                throw new ResourceNotFoundException("CHANNEL_NOT_FOUND");
            }
            if (JsonStores.UserPrefs.GetPinnedChannelId() == request.Id)
            {
                JsonStores.UserPrefs.SetPinnedChannelId(null);
            }
            SnapshotService.Instance?.ReloadCuratedChannels();
        }

        public object Put(PutAdminPinnedChannel request)
        {
            RequireAdmin();
            var snapshot = RequireSnapshot();
            var channelId = string.IsNullOrEmpty(request.ChannelId) ? null : request.ChannelId;
            if (channelId != null && snapshot.ChannelOf(channelId) == null)
            {
                throw new ResourceNotFoundException("CHANNEL_NOT_FOUND");
            }
            JsonStores.UserPrefs.SetPinnedChannelId(channelId);
            return new PinnedChannelDto { ChannelId = channelId };
        }

        public object Get(GetAdminLibrary request)
        {
            RequireAdmin();
            var snapshot = RequireSnapshot();
            // Node: [...snapshot.items.values()].map(toSummary).sort by name.
            return snapshot.Items.Values
                .Select(ToSummary)
                .OrderBy(i => i.Name, StringComparer.CurrentCulture)
                .ToList();
        }

        public object Get(GetAdminRefresh request)
        {
            RequireAdmin();
            SnapshotService.Instance?.RequestRebuild();
            return new RefreshResultDto { Refreshing = true };
        }
    }
}
