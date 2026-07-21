using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using EmbyGuide.Core;
using EmbyGuide.Plugin.Snapshot;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Plugins;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Logging;
using MediaBrowser.Model.Session;

namespace EmbyGuide.Plugin.Playback
{
    /// <summary>
    /// Port of server/src/playback/followerLoop.ts (linear-TV emulation).
    /// The Node server polls /Sessions every 5s; in-process the fast path is
    /// event-driven (PlaybackStart/Progress/Stopped) with a 60s watchdog
    /// sweep standing in for the poll to drop stale followers.
    /// </summary>
    public class FollowerService : IServerEntryPoint
    {
        private const int WatchdogMs = 60_000;
        private const long TicksPerMillisecond = 10_000;

        public static FollowerService? Instance { get; private set; }

        private readonly ISessionManager _sessionManager;
        private readonly ILibraryManager _libraryManager;
        private readonly IUserManager _userManager;
        private readonly ILogger _logger;
        private readonly FollowerRegistry _registry = new FollowerRegistry();

        private Timer? _watchdog;
        private bool _enabled;

        public FollowerService(
            ISessionManager sessionManager,
            ILibraryManager libraryManager,
            IUserManager userManager,
            ILogManager logManager)
        {
            _sessionManager = sessionManager;
            _libraryManager = libraryManager;
            _userManager = userManager;
            _logger = logManager.GetLogger("EmbyGuide");
            Instance = this;
        }

        public void Run()
        {
            _enabled = Plugin.Instance?.Configuration.FollowerEnabled ?? true;
            if (!_enabled) return;
            _sessionManager.PlaybackStart += OnPlaybackStartOrProgress;
            _sessionManager.PlaybackProgress += OnPlaybackStartOrProgress;
            _sessionManager.PlaybackStopped += OnPlaybackStopped;
            _watchdog = new Timer(_ => WatchdogTick(), null, WatchdogMs, WatchdogMs);
        }

        private static long NowMs() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        /// <summary>Tune a session to a channel (called from the Play endpoint).</summary>
        public void Follow(
            string sessionId,
            string channelId,
            string userId,
            string mediaId,
            long entryStartMs,
            long entryEndMs)
        {
            if (!_enabled) return;
            // EmbyToken is a Node-server concern (per-user HTTP auth); commands
            // here are in-process, so the registry stores an empty token.
            _registry.Follow(sessionId, channelId, userId, "", mediaId, entryStartMs, entryEndMs, NowMs());
        }

        public void Unfollow(string sessionId)
        {
            _registry.Unfollow(sessionId);
        }

        private void Drop(FollowerState follower, string reason)
        {
            // Never remove a follow that replaced this one while we were mid-await.
            if (!ReferenceEquals(_registry.Get(follower.SessionId), follower)) return;
            _registry.Unfollow(follower.SessionId);
            _logger.Info("EmbyGuide follow {0} on session {1}: {2}", follower.ChannelId, follower.SessionId, reason);
        }

        // ---------------- session events ----------------

        private void OnPlaybackStartOrProgress(object sender, PlaybackProgressEventArgs e)
        {
            try
            {
                var session = e.Session;
                if (session == null) return;
                var follower = _registry.Get(session.Id);
                if (follower == null) return;
                var nowPlayingId = e.Item?.InternalId.ToString(System.Globalization.CultureInfo.InvariantCulture);
                if (nowPlayingId == null || nowPlayingId != follower.MediaId) return;
                FollowerRules.ApplyTrack(follower, new SessionView
                {
                    UserId = PlayResolver.NormalizeId(session.UserId),
                    NowPlayingItemId = nowPlayingId,
                    NowPlayingRunTimeTicks = e.Item?.RunTimeTicks,
                    PositionTicks = e.PlaybackPositionTicks ?? session.PlayState?.PositionTicks,
                });
            }
            catch (Exception ex)
            {
                _logger.ErrorException("EmbyGuide follower progress handler failed", ex);
            }
        }

        private void OnPlaybackStopped(object sender, PlaybackStopEventArgs e)
        {
            try
            {
                var session = e.Session;
                if (session == null) return;
                var follower = _registry.Get(session.Id);
                if (follower == null) return;
                var stoppedId = e.Item?.InternalId.ToString(System.Globalization.CultureInfo.InvariantCulture);
                if (stoppedId == null || stoppedId != follower.MediaId) return;

                if (e.PlaybackPositionTicks.HasValue) follower.LastPositionTicks = e.PlaybackPositionTicks.Value;
                var itemTicks = e.Item?.RunTimeTicks ?? 0;
                if (itemTicks > 0) follower.RuntimeTicks = itemTicks;

                // Finished if the reported position was at (or within a minute
                // of) the end, otherwise the viewer pressed stop deliberately —
                // same rule as FollowerRules.Assess.
                var slotTicks = (follower.EntryEndMs - follower.EntryStartMs) * TicksPerMillisecond;
                var runtimeTicks = follower.RuntimeTicks > 0 ? follower.RuntimeTicks : slotTicks;
                var finished = e.PlayedToCompletion ||
                    follower.LastPositionTicks >= Math.Max(0, runtimeTicks - FollowerRules.EndSlopTicks);
                if (finished)
                {
                    Task.Run(() => AdvanceAsync(follower, NowMs()));
                }
                else
                {
                    Drop(follower, "viewer stopped mid-programme");
                }
            }
            catch (Exception ex)
            {
                _logger.ErrorException("EmbyGuide follower stop handler failed", ex);
            }
        }

        // ---------------- advance (port of advanceFollower) ----------------

        private async Task AdvanceAsync(FollowerState follower, long nowMs)
        {
            try
            {
                if (!ReferenceEquals(_registry.Get(follower.SessionId), follower)) return;
                var snapshot = SnapshotService.Instance?.GetSnapshot();
                if (snapshot == null) return; // cache rebuilding — watchdog retries
                var schedule = snapshot.ScheduleOf(follower.ChannelId);
                if (schedule == null)
                {
                    Drop(follower, "channel no longer exists");
                    return;
                }

                // entryEndMs doubles as a schedule cursor: a live viewer tracks
                // the schedule; a lagging viewer starts each show from 0.
                var cursorMs = follower.EntryEndMs;
                var entry = schedule.EntryAt(cursorMs);
                if (entry == null)
                {
                    Drop(follower, "channel schedule is empty");
                    return;
                }

                User? user = null;
                try
                {
                    user = _userManager.GetUserById(follower.UserId);
                }
                catch
                {
                    // next-up simply falls back to episode 1
                }

                var mediaId = PlayResolver.ResolvePlayableId(
                    snapshot, _libraryManager, user, entry.ItemId, entry.EpisodeId);
                long internalId = 0;
                if (mediaId != null)
                {
                    try
                    {
                        internalId = PlayResolver.ToInternalId(_libraryManager, mediaId);
                    }
                    catch
                    {
                        internalId = 0;
                    }
                }
                if (mediaId == null || internalId <= 0)
                {
                    Drop(follower, "next programme has no playable media");
                    return;
                }

                try
                {
                    await _sessionManager.SendPlayCommand(
                        null,
                        follower.SessionId,
                        new PlayRequest
                        {
                            ItemIds = new[] { internalId },
                            PlayCommand = PlayCommand.PlayNow,
                            StartPositionTicks = StartPosition.GuideStartPositionTicks(entry, cursorMs, false),
                            ControllingUserId = follower.UserId,
                        },
                        CancellationToken.None).ConfigureAwait(false);
                }
                catch (Exception ex)
                {
                    Drop(follower, "play command failed: " + ex.Message);
                    return;
                }

                if (!ReferenceEquals(_registry.Get(follower.SessionId), follower)) return;
                follower.MediaId = mediaId;
                follower.EntryStartMs = entry.StartMs;
                follower.EntryEndMs = entry.EndMs;
                follower.Phase = FollowerPhase.Starting;
                follower.CommandedAtMs = nowMs;
                follower.LastPositionTicks = 0;
                follower.RuntimeTicks = 0;
                follower.MissedPolls = 0;
            }
            catch (Exception ex)
            {
                _logger.ErrorException("EmbyGuide follower advance failed", ex);
            }
        }

        // ---------------- watchdog (port of the poll loop's bookkeeping) ----------------

        private static SessionView ToSessionView(SessionInfo session)
        {
            string? nowPlayingId = null;
            try
            {
                var full = session.FullNowPlayingItem;
                if (full != null) nowPlayingId = full.InternalId.ToString(System.Globalization.CultureInfo.InvariantCulture);
            }
            catch
            {
                // fall through to the DTO id
            }
            if (nowPlayingId == null)
            {
                var dtoId = session.NowPlayingItem?.Id;
                if (!string.IsNullOrEmpty(dtoId)) nowPlayingId = PlayResolver.NormalizeId(dtoId);
            }
            return new SessionView
            {
                UserId = PlayResolver.NormalizeId(session.UserId),
                NowPlayingItemId = nowPlayingId,
                NowPlayingRunTimeTicks = session.NowPlayingItem?.RunTimeTicks,
                PositionTicks = session.PlayState?.PositionTicks,
            };
        }

        private void WatchdogTick()
        {
            try
            {
                var followers = _registry.List();
                if (followers.Count == 0) return;
                Dictionary<string, SessionInfo> byId;
                try
                {
                    byId = new Dictionary<string, SessionInfo>();
                    foreach (var session in _sessionManager.Sessions)
                    {
                        byId[session.Id] = session;
                    }
                }
                catch
                {
                    return; // transient — keep followers and try again next sweep
                }

                var now = NowMs();
                foreach (var follower in followers)
                {
                    // A play request may have re-tuned the session mid-sweep.
                    if (!ReferenceEquals(_registry.Get(follower.SessionId), follower)) continue;
                    byId.TryGetValue(follower.SessionId, out var session);
                    var view = session == null ? null : ToSessionView(session);
                    var action = FollowerRules.Assess(follower, view, now);
                    switch (action.Kind)
                    {
                        case FollowerActionKind.Missing:
                            follower.MissedPolls += 1;
                            break;
                        case FollowerActionKind.Wait:
                            follower.MissedPolls = 0;
                            break;
                        case FollowerActionKind.Track:
                            FollowerRules.ApplyTrack(follower, view!);
                            break;
                        case FollowerActionKind.Advance:
                            Task.Run(() => AdvanceAsync(follower, now));
                            break;
                        default:
                            Drop(follower, action.Reason ?? "dropped");
                            break;
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.ErrorException("EmbyGuide follower watchdog failed", ex);
            }
        }

        public void Dispose()
        {
            if (_enabled)
            {
                _sessionManager.PlaybackStart -= OnPlaybackStartOrProgress;
                _sessionManager.PlaybackProgress -= OnPlaybackStartOrProgress;
                _sessionManager.PlaybackStopped -= OnPlaybackStopped;
            }
            _watchdog?.Dispose();
        }
    }
}
