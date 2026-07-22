using System;
using System.Collections.Generic;
using System.IO;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Drawing;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace EmbyGuide.Plugin
{
    public class PluginConfiguration : BasePluginConfiguration
    {
        /// <summary>IANA zone id for the schedule day grid; null/empty = server local zone.</summary>
        public string? ScheduleTimeZone { get; set; }

        /// <summary>Auto-queue the next programme when a tuned session finishes (linear-TV emulation).</summary>
        public bool FollowerEnabled { get; set; } = true;

        /// <summary>Max catch-up "recordings" per user (Node server default: 5).</summary>
        public int SavedMaxPerUser { get; set; } = 5;

        /// <summary>Schedule epoch, UTC ms. Frozen — changing it reflows every channel.</summary>
        public long ScheduleEpochMs { get; set; } = 1767225600000; // 2026-01-01T00:00:00Z

        /// <summary>Expose the guide channels + EPG in Emby's own Live TV guide.</summary>
        public bool LiveTvEnabled { get; set; } = true;

        /// <summary>HTTP port for loopback programme-artwork URLs fed to the guide importer.</summary>
        public int LiveTvImagePort { get; set; } = 8096;

        // Library folder names feeding the five category channels (Node config:
        // LIB_*). Each is a comma-separated list — a category can merge several
        // libraries (e.g. "Movies, Animation Movies"). A missing folder logs a
        // warning and is skipped; a category with no resolvable folder is empty.
        public string LibraryMovies { get; set; } = "Movies";
        public string LibraryTv { get; set; } = "TV Shows";
        public string LibraryAnime { get; set; } = "Anime";
        public string LibraryStandup { get; set; } = "Stand Up";
        public string LibraryTheatre { get; set; } = "Theatre";
    }

    public class Plugin : BasePlugin<PluginConfiguration>, IHasWebPages, IHasThumbImage
    {
        public static Plugin? Instance { get; private set; }

        private readonly IApplicationPaths _appPaths;

        public Plugin(IApplicationPaths appPaths, IXmlSerializer xmlSerializer)
            : base(appPaths, xmlSerializer)
        {
            _appPaths = appPaths;
            Instance = this;
        }

        public override string Name => "Emby Guide";

        public override string Description =>
            "Turns your library into an always-on live TV guide with deterministic channels.";

        public override Guid Id => new Guid("b7c0f9a4-2f6e-4d8a-9b1e-6f3a8c2d5e71");

        /// <summary>Plugin-private data directory (JSON stores + channel icons).</summary>
        public new string DataFolderPath
        {
            get
            {
                var path = Path.Combine(_appPaths.DataPath, "emby-guide");
                Directory.CreateDirectory(path);
                return path;
            }
        }

        public override void UpdateConfiguration(BasePluginConfiguration configuration)
        {
            base.UpdateConfiguration(configuration);
            // Library / time-zone changes only show up after a snapshot rebuild.
            Snapshot.SnapshotService.Instance?.RequestRebuild();
        }

        public IEnumerable<PluginPageInfo> GetPages()
        {
            return new[]
            {
                new PluginPageInfo
                {
                    Name = "embyguide",
                    EmbeddedResourcePath = GetType().Namespace + ".Configuration.configPage.html",
                },
                new PluginPageInfo
                {
                    // AMD controller for the page above (data-controller="__plugin/embyguidejs").
                    Name = "embyguidejs",
                    EmbeddedResourcePath = GetType().Namespace + ".Configuration.configPage.js",
                },
            };
        }

        public System.IO.Stream GetThumbImage()
        {
            return GetType().Assembly.GetManifestResourceStream(GetType().Namespace + ".Configuration.configPage.html")!;
        }

        public ImageFormat ThumbImageFormat => ImageFormat.Png;
    }
}
