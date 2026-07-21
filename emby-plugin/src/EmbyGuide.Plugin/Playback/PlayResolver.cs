using System;
using System.Linq;
using EmbyGuide.Plugin.Snapshot;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Querying;

namespace EmbyGuide.Plugin.Playback
{
    /// <summary>
    /// Port of server/src/playback/resolve.ts. Movies/videos play themselves;
    /// series play the slot's advertised episode when one is scheduled,
    /// otherwise the user's next episode (falling back to episode 1).
    /// </summary>
    public static class PlayResolver
    {
        public static string? ResolvePlayableId(
            GuideSnapshot snapshot,
            ILibraryManager libraryManager,
            User? user,
            string itemId,
            string? scheduledEpisodeId)
        {
            var item = snapshot.ItemOf(itemId);
            if (item == null) return null;
            if (item.Type != "Series") return item.Id;
            if (!string.IsNullOrEmpty(scheduledEpisodeId)) return scheduledEpisodeId;
            return NextUpOrFirstEpisode(libraryManager, user, itemId)?.InternalId
                .ToString(System.Globalization.CultureInfo.InvariantCulture);
        }

        /// <summary>
        /// The Node server called /Shows/NextUp then /Items (first episode).
        /// In-process the next-up pick uses IsNextUpQuery; any failure falls
        /// back to the first numbered episode, exactly like resolve.ts.
        /// </summary>
        public static BaseItem? NextUpOrFirstEpisode(ILibraryManager libraryManager, User? user, string seriesId)
        {
            long seriesInternalId;
            try
            {
                seriesInternalId = ToInternalId(libraryManager, seriesId);
            }
            catch
            {
                return null;
            }
            if (seriesInternalId <= 0) return null;

            if (user != null)
            {
                try
                {
                    var nextUp = libraryManager.GetItemList(new InternalItemsQuery(user)
                    {
                        Recursive = true,
                        ParentIds = new[] { seriesInternalId },
                        IncludeItemTypes = new[] { "Episode" },
                        IsVirtualItem = false,
                        IsNextUpQuery = true,
                        Limit = 1,
                        EnableTotalRecordCount = false,
                    });
                    if (nextUp.Length > 0) return nextUp[0];
                }
                catch
                {
                    // fall through to first episode
                }
            }

            try
            {
                // Mirror emby.firstEpisode: sorted by season/episode, prefer a
                // numbered episode over stray unnumbered files.
                var episodes = libraryManager.GetItemList(new InternalItemsQuery
                {
                    Recursive = true,
                    ParentIds = new[] { seriesInternalId },
                    IncludeItemTypes = new[] { "Episode" },
                    Limit = 8,
                    EnableTotalRecordCount = false,
                    OrderBy = new[]
                    {
                        (ItemSortBy.ParentIndexNumber, SortOrder.Ascending),
                        (ItemSortBy.IndexNumber, SortOrder.Ascending),
                    },
                });
                return episodes.FirstOrDefault(e => e.IndexNumber.HasValue) ?? episodes.FirstOrDefault();
            }
            catch
            {
                return null;
            }
        }

        /// <summary>
        /// Public item ids are numeric InternalId strings in Emby 4.x — parse
        /// directly; fall back to GetInternalId for Guid-shaped ids.
        /// </summary>
        public static long ToInternalId(ILibraryManager libraryManager, string id)
        {
            if (long.TryParse(id, System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture, out var n))
            {
                return n;
            }
            return libraryManager.GetInternalId(id);
        }

        /// <summary>Emby id strings vary in dash usage; compare in "N" form.</summary>
        public static string NormalizeId(string? id)
        {
            if (string.IsNullOrEmpty(id)) return "";
            return Guid.TryParse(id, out var guid) ? guid.ToString("N") : id!;
        }
    }
}
