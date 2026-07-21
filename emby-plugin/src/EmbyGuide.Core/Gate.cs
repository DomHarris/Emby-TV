using System.Collections.Generic;
using System.Linq;

namespace EmbyGuide.Core
{
    /// <summary>Port of GateResult from server/src/playback/gate.ts.</summary>
    public sealed class GateResult
    {
        public bool Ok { get; }
        /// <summary>Live entry when playing from an explicit channel context (drives resume offset).</summary>
        public ScheduleEntry? LiveEntry { get; }
        /// <summary>Episode advertised for the slot being played (random-episode channels).</summary>
        public string? ScheduledEpisodeId { get; }

        public GateResult(bool ok, ScheduleEntry? liveEntry, string? scheduledEpisodeId)
        {
            Ok = ok;
            LiveEntry = liveEntry;
            ScheduledEpisodeId = scheduledEpisodeId;
        }

        public static readonly GateResult Denied = new GateResult(false, null, null);
    }

    /// <summary>Snapshot surface the gate needs — implemented by the plugin's library snapshot.</summary>
    public interface IGateSnapshot
    {
        IChannelSchedule? ScheduleOf(string channelId);
        /// <summary>Channels in guide order, each with its channel id and member item ids.</summary>
        IEnumerable<(string Id, IReadOnlyCollection<string> ItemIds)> Channels { get; }
    }

    /// <summary>An available saved item (catch-up recording) as the gate sees it.</summary>
    public sealed class SavedGateRow
    {
        public string ItemId = "";
        public string? EpisodeId;
    }

    /// <summary>
    /// Port of playGate from server/src/playback/gate.ts. Whether the item may
    /// be played right now by this user, plus slot context. The saved-items
    /// lookup must return a row only when it belongs to the user, matches the
    /// window, and its status is "available" (statusOf semantics live with the
    /// store implementation, exactly as in the Node server).
    /// </summary>
    public static class Gate
    {
        public delegate SavedGateRow? SavedLookup(string userId, long savedId, long nowMs);

        public static GateResult PlayGate(
            IGateSnapshot snapshot,
            string userId,
            string itemId,
            string? channelId,
            long? savedId,
            long nowMs,
            SavedLookup savedLookup)
        {
            if (savedId != null)
            {
                var row = savedLookup(userId, savedId.Value, nowMs);
                if (row == null || row.ItemId != itemId) return GateResult.Denied;
                return new GateResult(true, null, row.EpisodeId);
            }
            if (!string.IsNullOrEmpty(channelId))
            {
                var entry = snapshot.ScheduleOf(channelId!)?.EntryAt(nowMs);
                if (entry?.ItemId != itemId) return GateResult.Denied;
                return new GateResult(true, entry, entry!.EpisodeId);
            }
            // No channel context: playable if airing on any channel right now.
            // The entry is not used for the resume offset here (matches prior
            // behavior), but its episode pick still applies.
            foreach (var ch in snapshot.Channels)
            {
                if (!ch.ItemIds.Contains(itemId)) continue;
                var entry = snapshot.ScheduleOf(ch.Id)?.EntryAt(nowMs);
                if (entry != null && entry.ItemId == itemId)
                {
                    return new GateResult(true, null, entry.EpisodeId);
                }
            }
            return GateResult.Denied;
        }
    }

    /// <summary>Port of guideStartPositionTicks from server/src/playback/startPosition.ts.</summary>
    public static class StartPosition
    {
        private const long TicksPerMillisecond = 10_000;

        /// <summary>
        /// Convert the elapsed time in a live guide slot to Emby's 100ns
        /// playback ticks. The server derives this from its schedule so clients
        /// cannot choose an arbitrary playback offset. Null means "from the
        /// beginning" (JS undefined).
        /// </summary>
        public static long? GuideStartPositionTicks(ScheduleEntry? entry, long nowMs, bool playFromBeginning)
        {
            if (playFromBeginning || entry == null) return null;

            var durationMs = System.Math.Max(0, entry.EndMs - entry.StartMs);
            var elapsedMs = System.Math.Max(0, System.Math.Min(nowMs - entry.StartMs, durationMs));
            return elapsedMs * TicksPerMillisecond;
        }
    }
}
