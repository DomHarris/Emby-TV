using System.Collections.Generic;
using System.Linq;

namespace EmbyGuide.Core
{
    /// <summary>
    /// Port of the pure follower state machine from server/src/playback/follower.ts.
    /// One device session "tuned" to a channel: when the programme we queued
    /// finishes, the next schedule entry is queued automatically, like linear TV.
    /// </summary>
    public static class FollowerRules
    {
        private const long TicksPerMillisecond = 10_000;

        /// <summary>A queued programme must appear as the session's now-playing within this window.</summary>
        public const long StartTimeoutMs = 60_000;
        /// <summary>Stopping with this little left counts as finishing the programme.</summary>
        public const long EndSlopTicks = 60_000 * TicksPerMillisecond;
        /// <summary>Consecutive polls a session may be absent before the channel is dropped.</summary>
        public const int MaxMissedPolls = 3;

        /// <summary>Decide what to do with one follower given the session's current state.</summary>
        public static FollowerAction Assess(FollowerState follower, SessionView? session, long nowMs)
        {
            if (session == null)
            {
                return follower.MissedPolls + 1 >= MaxMissedPolls
                    ? FollowerAction.Drop("device session went away")
                    : FollowerAction.Missing();
            }
            if (session.UserId != follower.UserId)
            {
                return FollowerAction.Drop("another profile took over the device");
            }

            var nowPlayingId = session.NowPlayingItemId;
            if (nowPlayingId == follower.MediaId) return FollowerAction.Track();

            if (follower.Phase == FollowerPhase.Starting)
            {
                // The previous programme may linger in the session for a poll or two.
                return nowMs - follower.CommandedAtMs >= StartTimeoutMs
                    ? FollowerAction.Drop("queued programme never started")
                    : FollowerAction.Wait();
            }

            if (nowPlayingId != null) return FollowerAction.Drop("viewer started something else");

            // Playback stopped: finished if the last seen position was at (or
            // within a minute of) the end, otherwise the viewer pressed stop.
            var slotTicks = (follower.EntryEndMs - follower.EntryStartMs) * TicksPerMillisecond;
            var runtimeTicks = follower.RuntimeTicks > 0 ? follower.RuntimeTicks : slotTicks;
            return follower.LastPositionTicks >= System.Math.Max(0, runtimeTicks - EndSlopTicks)
                ? FollowerAction.Advance()
                : FollowerAction.Drop("viewer stopped mid-programme");
        }

        /// <summary>Record the observed playback state while the queued media is playing.</summary>
        public static void ApplyTrack(FollowerState follower, SessionView session)
        {
            follower.Phase = FollowerPhase.Playing;
            follower.MissedPolls = 0;
            follower.LastPositionTicks = session.PositionTicks ?? follower.LastPositionTicks;
            follower.RuntimeTicks = session.NowPlayingRunTimeTicks ?? follower.RuntimeTicks;
        }
    }

    /// <summary>Minimal view of an Emby device session — Core stays Emby-free.</summary>
    public sealed class SessionView
    {
        public string? UserId { get; set; }
        public string? NowPlayingItemId { get; set; }
        public long? NowPlayingRunTimeTicks { get; set; }
        public long? PositionTicks { get; set; }
    }

    public enum FollowerPhase { Starting, Playing }

    public sealed class FollowerState
    {
        public string SessionId = "";
        public string ChannelId = "";
        public string UserId = "";
        public string EmbyToken = "";
        /// <summary>Concrete media id last commanded (movie, video, or episode).</summary>
        public string MediaId = "";
        public long EntryStartMs;
        public long EntryEndMs;
        /// <summary>Starting until the queued media shows up as the session's now-playing.</summary>
        public FollowerPhase Phase = FollowerPhase.Starting;
        public long CommandedAtMs;
        public long LastPositionTicks;
        /// <summary>Runtime reported by the session; 0 until known (slot length then stands in).</summary>
        public long RuntimeTicks;
        public int MissedPolls;
    }

    public enum FollowerActionKind { Missing, Wait, Track, Advance, Drop }

    public readonly struct FollowerAction
    {
        public FollowerActionKind Kind { get; }
        public string? Reason { get; }
        private FollowerAction(FollowerActionKind kind, string? reason) { Kind = kind; Reason = reason; }
        public static FollowerAction Missing() => new FollowerAction(FollowerActionKind.Missing, null);
        public static FollowerAction Wait() => new FollowerAction(FollowerActionKind.Wait, null);
        public static FollowerAction Track() => new FollowerAction(FollowerActionKind.Track, null);
        public static FollowerAction Advance() => new FollowerAction(FollowerActionKind.Advance, null);
        public static FollowerAction Drop(string reason) => new FollowerAction(FollowerActionKind.Drop, reason);
    }

    /// <summary>In-memory follower registry (port of the Map in follower.ts). Caller supplies timestamps.</summary>
    public sealed class FollowerRegistry
    {
        private readonly Dictionary<string, FollowerState> _followers = new Dictionary<string, FollowerState>();
        private readonly object _lock = new object();

        /// <summary>Tune a session to a channel, replacing any previous follow for it.</summary>
        public void Follow(string sessionId, string channelId, string userId, string userToken, string mediaId, long entryStartMs, long entryEndMs, long nowMs)
        {
            lock (_lock)
            {
                _followers[sessionId] = new FollowerState
                {
                    SessionId = sessionId,
                    ChannelId = channelId,
                    UserId = userId,
                    EmbyToken = userToken,
                    MediaId = mediaId,
                    EntryStartMs = entryStartMs,
                    EntryEndMs = entryEndMs,
                    Phase = FollowerPhase.Starting,
                    CommandedAtMs = nowMs,
                    LastPositionTicks = 0,
                    RuntimeTicks = 0,
                    MissedPolls = 0,
                };
            }
        }

        public void Unfollow(string sessionId)
        {
            lock (_lock) _followers.Remove(sessionId);
        }

        public List<FollowerState> List()
        {
            lock (_lock) return _followers.Values.ToList();
        }

        public FollowerState? Get(string sessionId)
        {
            lock (_lock) return _followers.TryGetValue(sessionId, out var f) ? f : null;
        }
    }
}
