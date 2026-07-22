using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using EmbyGuide.Plugin.Snapshot;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.LiveTv;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.LiveTv;
using MediaBrowser.Model.Logging;

namespace EmbyGuide.Plugin.LiveTv
{
    /// <summary>
    /// Surfaces the guide's deterministic channels inside Emby's own Live TV
    /// guide, so every Emby app shows the lineup without the guide web app.
    /// Read-only by design: channels + programme data, plus tuning (which
    /// plays the item airing right now). No DVR, no channel management.
    /// </summary>
    public class GuideTunerHost : BaseTunerHost
    {
        public const string TunerType = "embyguide";

        private readonly ILibraryManager _libraryManager;
        private readonly IMediaSourceManager _mediaSourceManager;
        private readonly MediaBrowser.Controller.Security.IAuthenticationRepository _authRepository;
        private readonly ILogger _logger;

        public GuideTunerHost(
            IServerApplicationHost applicationHost,
            ILibraryManager libraryManager,
            IMediaSourceManager mediaSourceManager,
            MediaBrowser.Controller.Security.IAuthenticationRepository authRepository,
            ILogManager logManager)
            : base(applicationHost)
        {
            _libraryManager = libraryManager;
            _mediaSourceManager = mediaSourceManager;
            _authRepository = authRepository;
            _logger = logManager.GetLogger("EmbyGuide");
        }

        public override string Name => "Emby Guide";

        public override string Type => TunerType;

        public override bool SupportsGuideData(TunerHostInfo tuner) => true;

        public override TunerHostInfo GetDefaultConfiguration()
        {
            var config = base.GetDefaultConfiguration();
            config.Url = "embyguide://channels";
            config.FriendlyName = "Emby Guide";
            config.ImportGuideData = true;
            return config;
        }

        protected override Task<List<ChannelInfo>> GetChannelsInternal(TunerHostInfo tuner, CancellationToken cancellationToken)
        {
            var snapshot = SnapshotService.Instance?.GetSnapshot();
            var channels = new List<ChannelInfo>();
            if (snapshot == null) return Task.FromResult(channels);

            string? serviceToken = null;
            try
            {
                serviceToken = Support.ServiceToken.Get(_authRepository);
            }
            catch (Exception ex)
            {
                _logger.ErrorException("EmbyGuide tuner: service token unavailable, channels get no logos", ex);
            }

            var index = 0;
            foreach (var ch in snapshot.ChannelList)
            {
                index += 1;
                channels.Add(new ChannelInfo
                {
                    // The stream-open path resolves the owning tuner from the
                    // channel id prefix — ids must go through CreateEmbyChannelId.
                    Id = CreateEmbyChannelId(tuner, ch.Id),
                    TunerChannelId = ch.Id,
                    Name = ch.Name,
                    // No display Number: our lineup positions are meaningless and
                    // Emby clients bake numbers into titles ("Movies 1") and guide
                    // rails. SortIndexNumber keeps the ordering without the noise.
                    SortIndexNumber = index,
                    ChannelType = ChannelType.TV,
                    ImageUrl = ChannelLogoUrl(ch, serviceToken),
                });
            }
            return Task.FromResult(channels);
        }

        protected override Task<List<ProgramInfo>> GetProgramsInternal(
            TunerHostInfo tuner,
            string tunerChannelId,
            DateTimeOffset startDateUtc,
            DateTimeOffset endDateUtc,
            CancellationToken cancellationToken)
        {
            var programs = new List<ProgramInfo>();
            var snapshot = SnapshotService.Instance?.GetSnapshot();
            var channelId = GuideChannelId(tuner, tunerChannelId);
            var schedule = snapshot?.ScheduleOf(channelId);
            if (snapshot == null || schedule == null) return Task.FromResult(programs);

            var fromMs = startDateUtc.ToUnixTimeMilliseconds();
            var toMs = endDateUtc.ToUnixTimeMilliseconds();
            foreach (var entry in schedule.ResolveWindow(fromMs, toMs))
            {
                if (!snapshot.Items.TryGetValue(entry.ItemId, out var item)) continue;
                var program = new ProgramInfo
                {
                    Id = GetProgramEntryId(entry.EpisodeId ?? entry.ItemId, DateTimeOffset.FromUnixTimeMilliseconds(entry.StartMs), tunerChannelId),
                    ChannelId = tunerChannelId,
                    Name = item.Name,
                    Overview = item.Overview,
                    StartDate = DateTimeOffset.FromUnixTimeMilliseconds(entry.StartMs),
                    EndDate = DateTimeOffset.FromUnixTimeMilliseconds(entry.EndMs),
                    Genres = (item.Genres ?? Array.Empty<string>()).ToList(),
                    ProductionYear = item.Year,
                    IsMovie = item.Type == "Movie",
                    IsSeries = item.Type == "Series",
                    ImageUrl = ProgramImageUrl(item.Id, item.PrimaryImageTag),
                };
                if (entry.EpisodeId != null && snapshot.EpisodeById.TryGetValue(entry.EpisodeId, out var episode))
                {
                    program.EpisodeTitle = episode.Name;
                    program.SeasonNumber = episode.Season;
                    program.EpisodeNumber = episode.Number;
                    program.SeriesId = item.Id;
                }
                programs.Add(program);
            }
            return Task.FromResult(programs);
        }

        /// <summary>
        /// Channel logo via the plugin's icon endpoint: uploaded curated icons,
        /// or the embedded category marks. The endpoint needs auth even for
        /// loopback fetches, so the plugin's service token rides in the query.
        /// </summary>
        private string? ChannelLogoUrl(Snapshot.GuideChannel ch, string? serviceToken)
        {
            if (serviceToken == null) return null;
            string version;
            if (ch.IconUrl != null)
            {
                var v = ch.IconUrl.Split(new[] { "?v=" }, StringSplitOptions.None);
                version = v.Length > 1 ? v[1] : "0";
            }
            else if (Api.GuideApiService.HasCategoryIcon(ch.Id))
            {
                version = "1"; // static — bump when the embedded marks change
            }
            else
            {
                return null;
            }
            return $"http://127.0.0.1:{ServerPort()}/emby/EmbyGuide/Channels/{ch.Id}/Icon?v={version}&X-Emby-Token={serviceToken}";
        }

        /// <summary>
        /// Emby's guide importer fetches artwork itself — item images are
        /// served anonymously, so a loopback URL works without a token.
        /// </summary>
        private string? ProgramImageUrl(string itemId, string? tag)
        {
            if (tag == null) return null;
            return $"http://127.0.0.1:{ServerPort()}/emby/Items/{itemId}/Images/Primary?tag={tag}&maxWidth=600";
        }

        /// <summary>Accepts either the raw guide channel id or the prefixed Emby form.</summary>
        private string GuideChannelId(TunerHostInfo tuner, string channelId)
        {
            var snapshot = SnapshotService.Instance?.GetSnapshot();
            if (snapshot?.ScheduleOf(channelId) != null) return channelId;
            try
            {
                var stripped = GetTunerChannelIdFromEmbyChannelId(tuner, channelId);
                if (!string.IsNullOrEmpty(stripped)) return stripped;
            }
            catch
            {
                // fall through to the raw id
            }
            return channelId;
        }

        private static int ServerPort()
        {
            var port = Plugin.Instance?.Configuration.LiveTvImagePort ?? 0;
            return port > 0 ? port : 8096;
        }

        /// <summary>Tuning a channel plays whatever the schedule says is on right now.</summary>
        protected override Task<List<MediaSourceInfo>> GetChannelStreamMediaSources(
            TunerHostInfo tuner,
            MediaBrowser.Controller.Entities.BaseItem dbChannnel,
            ChannelInfo tunerChannel,
            CancellationToken cancellationToken)
        {
            var sources = new List<MediaSourceInfo>();
            var snapshot = SnapshotService.Instance?.GetSnapshot();
            var channelId = GuideChannelId(tuner, tunerChannel.TunerChannelId ?? tunerChannel.Id);
            var schedule = snapshot?.ScheduleOf(channelId);
            if (snapshot == null || schedule == null) return Task.FromResult(sources);

            var entry = schedule.EntryAt(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            if (entry == null) return Task.FromResult(sources);

            // Series slots play the advertised episode; fixed series slots fall
            // back to the first episode (no user context on a tuner).
            var playId = entry.EpisodeId ?? entry.ItemId;
            if (entry.EpisodeId == null &&
                snapshot.Items.TryGetValue(entry.ItemId, out var item) && item.Type == "Series")
            {
                playId = Playback.PlayResolver.NextUpOrFirstEpisode(_libraryManager, null, entry.ItemId)
                    ?.InternalId.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? entry.ItemId;
            }

            try
            {
                var internalId = Playback.PlayResolver.ToInternalId(_libraryManager, playId);
                var media = _libraryManager.GetItemById(internalId);
                if (media == null) return Task.FromResult(sources);
                sources = _mediaSourceManager.GetStaticMediaSources(media, false, false, null, null);
            }
            catch (Exception ex)
            {
                _logger.ErrorException("EmbyGuide tuner: failed to build channel stream", ex);
            }
            return Task.FromResult(sources);
        }
    }

    /// <summary>
    /// Zero-config registration: adds (or removes) the guide tuner in Emby's
    /// Live TV settings according to plugin configuration, so users never have
    /// to visit the "Add tuner" flow.
    /// </summary>
    public class TunerRegistration : MediaBrowser.Controller.Plugins.IServerEntryPoint
    {
        private readonly ILiveTvManager _liveTvManager;
        private readonly ILogger _logger;

        public TunerRegistration(ILiveTvManager liveTvManager, ILogManager logManager)
        {
            _liveTvManager = liveTvManager;
            _logger = logManager.GetLogger("EmbyGuide");
        }

        public void Run()
        {
            ThreadPool.QueueUserWorkItem(async _ =>
            {
                try
                {
                    var enabled = Plugin.Instance?.Configuration.LiveTvEnabled ?? true;
                    var existing = _liveTvManager.GetTunerHostInfos(GuideTunerHost.TunerType);
                    if (enabled && existing.Count == 0)
                    {
                        await _liveTvManager.SaveTunerHost(new TunerHostInfo
                        {
                            Type = GuideTunerHost.TunerType,
                            Url = "embyguide://channels",
                            FriendlyName = "Emby Guide",
                            ImportGuideData = true,
                        }, CancellationToken.None).ConfigureAwait(false);
                        _logger.Info("EmbyGuide: registered Live TV tuner");
                    }
                    else if (!enabled)
                    {
                        foreach (var host in existing)
                        {
                            await _liveTvManager.DeleteTunerHost(host.Id).ConfigureAwait(false);
                        }
                    }
                }
                catch (Exception ex)
                {
                    _logger.ErrorException("EmbyGuide: Live TV tuner registration failed", ex);
                }
            });
        }

        public void Dispose()
        {
        }
    }
}
