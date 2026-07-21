using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using EmbyGuide.Core;
using MediaBrowser.Model.Serialization;

namespace EmbyGuide.Plugin.Store
{
    /// <summary>
    /// Plugin-data-folder JSON persistence replacing the Node server's SQLite
    /// stores. Every store serialises writes under a lock and lands files
    /// atomically (temp + rename) so a crash never leaves a torn file.
    /// </summary>
    public static class JsonStores
    {
        private static readonly object InitLock = new object();
        private static CuratedChannelStore? _curated;
        private static UserPrefsStore? _userPrefs;
        private static SavedItemsStore? _saved;

        public static void Initialize(IJsonSerializer json)
        {
            lock (InitLock)
            {
                if (_curated != null) return;
                var dataPath = Plugin.Instance!.DataFolderPath;
                _curated = new CuratedChannelStore(json, dataPath);
                _userPrefs = new UserPrefsStore(json, dataPath);
                _saved = new SavedItemsStore(json, dataPath);
            }
        }

        public static CuratedChannelStore Curated =>
            _curated ?? throw new InvalidOperationException("JsonStores not initialised");

        public static UserPrefsStore UserPrefs =>
            _userPrefs ?? throw new InvalidOperationException("JsonStores not initialised");

        public static SavedItemsStore Saved =>
            _saved ?? throw new InvalidOperationException("JsonStores not initialised");
    }

    /// <summary>Shared load/save plumbing for one JSON document.</summary>
    public abstract class JsonStoreBase<TData> where TData : class, new()
    {
        private readonly IJsonSerializer _json;
        private readonly string _filePath;
        private TData? _data;

        protected readonly object Sync = new object();

        protected JsonStoreBase(IJsonSerializer json, string dataFolder, string fileName)
        {
            _json = json;
            _filePath = Path.Combine(dataFolder, fileName);
        }

        protected TData Data
        {
            get
            {
                if (_data != null) return _data;
                try
                {
                    _data = File.Exists(_filePath) ? _json.DeserializeFromFile<TData>(_filePath) : null;
                }
                catch
                {
                    _data = null; // corrupt file — start fresh rather than brick the plugin
                }
                return _data ?? (_data = new TData());
            }
        }

        /// <summary>Atomic write: serialise to a temp file, then swap it in.</summary>
        protected void Save()
        {
            var tmp = _filePath + ".tmp";
            _json.SerializeToFile(Data, tmp);
            if (File.Exists(_filePath)) File.Delete(_filePath);
            File.Move(tmp, _filePath);
        }
    }

    // ------------------------------------------------------------------
    // Curated channels (port of server/src/store/curatedChannels.ts)
    // ------------------------------------------------------------------

    public sealed class CuratedChannelRecord
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public List<string> ItemIds { get; set; } = new List<string>();
        public string Color { get; set; } = "#6d3fc7";
        public string? MaterialIcon { get; set; }
        public bool RandomEpisodes { get; set; }
        public bool HasIcon { get; set; }
        public long CreatedAt { get; set; }
        public long UpdatedAt { get; set; }
    }

    public sealed class CuratedChannelsData
    {
        public List<CuratedChannelRecord> Channels { get; set; } = new List<CuratedChannelRecord>();
    }

    public sealed class CuratedChannelStore : JsonStoreBase<CuratedChannelsData>
    {
        private readonly string _dataFolder;

        public CuratedChannelStore(IJsonSerializer json, string dataFolder)
            : base(json, dataFolder, "channels.json")
        {
            _dataFolder = dataFolder;
        }

        private string IconPath(string id) => Path.Combine(_dataFolder, id + ".webp");

        private static CuratedChannelRecord Clone(CuratedChannelRecord r)
        {
            return new CuratedChannelRecord
            {
                Id = r.Id,
                Name = r.Name,
                ItemIds = new List<string>(r.ItemIds),
                Color = r.Color,
                MaterialIcon = r.MaterialIcon,
                RandomEpisodes = r.RandomEpisodes,
                HasIcon = r.HasIcon,
                CreatedAt = r.CreatedAt,
                UpdatedAt = r.UpdatedAt,
            };
        }

        /// <summary>All curated channels in creation order (matches ORDER BY created_at).</summary>
        public List<CuratedChannelRecord> List()
        {
            lock (Sync)
            {
                return Data.Channels.OrderBy(c => c.CreatedAt).Select(Clone).ToList();
            }
        }

        public CuratedChannelRecord? Get(string id)
        {
            lock (Sync)
            {
                var row = Data.Channels.FirstOrDefault(c => c.Id == id);
                return row == null ? null : Clone(row);
            }
        }

        public byte[]? GetIconBytes(string id)
        {
            lock (Sync)
            {
                var row = Data.Channels.FirstOrDefault(c => c.Id == id);
                if (row == null || !row.HasIcon) return null;
                var path = IconPath(id);
                return File.Exists(path) ? File.ReadAllBytes(path) : null;
            }
        }

        public CuratedChannelRecord Create(
            string name,
            List<string> itemIds,
            string color,
            byte[]? icon,
            string? materialIcon,
            bool randomEpisodes)
        {
            lock (Sync)
            {
                var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                var record = new CuratedChannelRecord
                {
                    Id = "curated-" + Guid.NewGuid().ToString(),
                    Name = name,
                    ItemIds = new List<string>(itemIds),
                    Color = color,
                    MaterialIcon = materialIcon,
                    RandomEpisodes = randomEpisodes,
                    HasIcon = icon != null,
                    CreatedAt = now,
                    UpdatedAt = now,
                };
                if (icon != null) File.WriteAllBytes(IconPath(record.Id), icon);
                Data.Channels.Add(record);
                Save();
                return Clone(record);
            }
        }

        /// <summary>
        /// Update a channel. <paramref name="iconProvided"/> false keeps the
        /// current icon (the TS undefined), true with a null <paramref name="icon"/>
        /// removes it (the TS explicit null).
        /// </summary>
        public CuratedChannelRecord? Update(
            string id,
            string name,
            List<string> itemIds,
            string color,
            bool iconProvided,
            byte[]? icon,
            string? materialIcon,
            bool randomEpisodes)
        {
            lock (Sync)
            {
                var row = Data.Channels.FirstOrDefault(c => c.Id == id);
                if (row == null) return null;
                row.Name = name;
                row.ItemIds = new List<string>(itemIds);
                row.Color = color;
                row.MaterialIcon = materialIcon;
                row.RandomEpisodes = randomEpisodes;
                row.UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                if (iconProvided)
                {
                    if (icon != null)
                    {
                        File.WriteAllBytes(IconPath(id), icon);
                        row.HasIcon = true;
                    }
                    else
                    {
                        if (File.Exists(IconPath(id))) File.Delete(IconPath(id));
                        row.HasIcon = false;
                    }
                }
                Save();
                return Clone(row);
            }
        }

        public bool Delete(string id)
        {
            lock (Sync)
            {
                var removed = Data.Channels.RemoveAll(c => c.Id == id) > 0;
                if (removed)
                {
                    if (File.Exists(IconPath(id))) File.Delete(IconPath(id));
                    Save();
                }
                return removed;
            }
        }
    }

    // ------------------------------------------------------------------
    // Per-user channel order + shared pinned channel
    // (port of server/src/store/channelOrder.ts + pinnedChannel.ts)
    // ------------------------------------------------------------------

    public sealed class UserPrefsData
    {
        public Dictionary<string, List<string>> ChannelOrders { get; set; } =
            new Dictionary<string, List<string>>();

        public string? PinnedChannelId { get; set; }
    }

    public sealed class UserPrefsStore : JsonStoreBase<UserPrefsData>
    {
        public UserPrefsStore(IJsonSerializer json, string dataFolder)
            : base(json, dataFolder, "userprefs.json")
        {
        }

        public List<string> GetChannelOrder(string userId)
        {
            lock (Sync)
            {
                if (!Data.ChannelOrders.TryGetValue(userId, out var ids) || ids == null)
                {
                    return new List<string>();
                }
                // Mirror the Node store: dedupe, drop anything that isn't a string.
                return ids.Where(id => id != null).Distinct().ToList();
            }
        }

        public void SetChannelOrder(string userId, List<string> channelIds)
        {
            lock (Sync)
            {
                Data.ChannelOrders[userId] = new List<string>(channelIds);
                Save();
            }
        }

        public string? GetPinnedChannelId()
        {
            lock (Sync)
            {
                return string.IsNullOrEmpty(Data.PinnedChannelId) ? null : Data.PinnedChannelId;
            }
        }

        /// <summary>A single shared setting means every new pin atomically replaces the old one.</summary>
        public void SetPinnedChannelId(string? channelId)
        {
            lock (Sync)
            {
                Data.PinnedChannelId = channelId ?? "";
                Save();
            }
        }
    }

    // ------------------------------------------------------------------
    // Saved items / catch-up recordings (port of server/src/store/savedItems.ts)
    // ------------------------------------------------------------------

    public sealed class SavedItemRecord
    {
        public long Id { get; set; }
        public string UserId { get; set; } = "";
        public string ItemId { get; set; } = "";
        public string ChannelId { get; set; } = "";
        public long SlotStart { get; set; }
        public long SlotEnd { get; set; }
        /// <summary>Episode advertised for the slot (random-episode channels only).</summary>
        public string? EpisodeId { get; set; }
        public long CreatedAt { get; set; }
    }

    public sealed class SavedItemsData
    {
        public long NextId { get; set; } = 1;
        public List<SavedItemRecord> Rows { get; set; } = new List<SavedItemRecord>();
    }

    public enum SaveError { LimitReached, AlreadySaved }

    public sealed class SavedItemsStore : JsonStoreBase<SavedItemsData>
    {
        public const long CatchupMs = 24L * 60 * 60 * 1000;

        public SavedItemsStore(IJsonSerializer json, string dataFolder)
            : base(json, dataFolder, "saved.json")
        {
        }

        public static string StatusOf(SavedItemRecord row, long now)
        {
            return now < row.SlotEnd ? "upcoming" : "available";
        }

        private static SavedItemRecord Clone(SavedItemRecord r)
        {
            return new SavedItemRecord
            {
                Id = r.Id,
                UserId = r.UserId,
                ItemId = r.ItemId,
                ChannelId = r.ChannelId,
                SlotStart = r.SlotStart,
                SlotEnd = r.SlotEnd,
                EpisodeId = r.EpisodeId,
                CreatedAt = r.CreatedAt,
            };
        }

        /// <summary>Assumes the store lock is held.</summary>
        private void CleanupExpiredLocked(long now)
        {
            if (Data.Rows.RemoveAll(r => r.SlotEnd + CatchupMs <= now) > 0) Save();
        }

        public List<SavedItemRecord> ListForUser(string userId, long now)
        {
            lock (Sync)
            {
                CleanupExpiredLocked(now);
                return Data.Rows
                    .Where(r => r.UserId == userId)
                    .OrderBy(r => r.SlotStart)
                    .Select(Clone)
                    .ToList();
            }
        }

        public SavedItemRecord? GetForUser(string userId, long savedId, long now)
        {
            lock (Sync)
            {
                CleanupExpiredLocked(now);
                var row = Data.Rows.FirstOrDefault(r => r.Id == savedId && r.UserId == userId);
                return row == null ? null : Clone(row);
            }
        }

        public (SavedItemRecord? Row, SaveError? Error) Save(
            string userId,
            string itemId,
            string channelId,
            long slotStart,
            long slotEnd,
            long now,
            string? episodeId,
            int maxPerUser)
        {
            lock (Sync)
            {
                CleanupExpiredLocked(now);
                if (Data.Rows.Any(r => r.UserId == userId && r.ItemId == itemId && r.SlotStart == slotStart))
                {
                    return (null, SaveError.AlreadySaved);
                }
                if (Data.Rows.Count(r => r.UserId == userId) >= maxPerUser)
                {
                    return (null, SaveError.LimitReached);
                }
                var row = new SavedItemRecord
                {
                    Id = Data.NextId++,
                    UserId = userId,
                    ItemId = itemId,
                    ChannelId = channelId,
                    SlotStart = slotStart,
                    SlotEnd = slotEnd,
                    EpisodeId = episodeId,
                    CreatedAt = now,
                };
                Data.Rows.Add(row);
                Save();
                return (Clone(row), null);
            }
        }

        public bool Remove(string userId, long savedId)
        {
            lock (Sync)
            {
                var removed = Data.Rows.RemoveAll(r => r.Id == savedId && r.UserId == userId) > 0;
                if (removed) Save();
                return removed;
            }
        }

        /// <summary>
        /// Gate lookup (playGate's savedId branch): the row must belong to the
        /// user and be within the 24h catch-up window with status "available".
        /// </summary>
        public SavedGateRow? GateLookup(string userId, long savedId, long nowMs)
        {
            var row = GetForUser(userId, savedId, nowMs);
            if (row == null || StatusOf(row, nowMs) != "available") return null;
            return new SavedGateRow { ItemId = row.ItemId, EpisodeId = row.EpisodeId };
        }
    }
}
