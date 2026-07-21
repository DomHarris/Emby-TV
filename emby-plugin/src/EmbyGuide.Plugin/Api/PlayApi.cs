using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using EmbyGuide.Core;
using EmbyGuide.Plugin.Playback;
using MediaBrowser.Common.Extensions;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Logging;
using MediaBrowser.Model.Services;
using MediaBrowser.Model.Session;

namespace EmbyGuide.Plugin.Api
{
    public class PlayTargetDto
    {
        public string SessionId { get; set; } = "";
        public string? DeviceName { get; set; }
        public string? Client { get; set; }
        public string? UserName { get; set; }
    }

    public class PlayTargetsDto
    {
        public List<PlayTargetDto> Targets { get; set; } = new List<PlayTargetDto>();
    }

    public class PlayResultDto
    {
        public bool Ok { get; set; }
    }

    [Route("/EmbyGuide/PlayTargets", "GET", Summary = "Controllable sessions for casting")]
    [Authenticated]
    public class GetPlayTargets : IReturn<PlayTargetsDto>
    {
        public string? ItemId { get; set; }
        public string? ChannelId { get; set; }
        public long? SavedId { get; set; }
    }

    [Route("/EmbyGuide/Play", "POST", Summary = "Play an airing item on another session")]
    [Authenticated]
    public class PostPlay : IReturn<PlayResultDto>
    {
        public string? ItemId { get; set; }
        public string? ChannelId { get; set; }
        public long? SavedId { get; set; }
        public string? SessionId { get; set; }
        public bool? PlayFromBeginning { get; set; }
        public bool? Follow { get; set; }
    }

    /// <summary>
    /// Port of server/src/routes/play.ts (remote-control targets + play). The
    /// Node "web" target variant is a client-side URL and is not exposed here;
    /// native clients use /EmbyGuide/PlaybackAuth instead.
    /// </summary>
    public class PlayApiService : IService, IRequiresRequest
    {
        private readonly IAuthorizationContext _authContext;
        private readonly ISessionManager _sessionManager;
        private readonly ILibraryManager _libraryManager;
        private readonly ILogger _logger;

        public IRequest Request { get; set; } = null!;

        public PlayApiService(
            IAuthorizationContext authContext,
            ISessionManager sessionManager,
            ILibraryManager libraryManager,
            ILogManager logManager)
        {
            _authContext = authContext;
            _sessionManager = sessionManager;
            _libraryManager = libraryManager;
            _logger = logManager.GetLogger("EmbyGuide");
        }

        private AuthorizationInfo RequireAuth()
        {
            var auth = _authContext.GetAuthorizationInfo(Request);
            if (auth.User == null) throw new SecurityException("UNAUTHORIZED");
            return auth;
        }

        /// <summary>
        /// Port of isUserPlayTarget: the session must belong to the signed-in
        /// profile and support remote control. The Node server also excluded
        /// its own API device; in-process the analogue is the caller's device.
        /// </summary>
        private List<SessionInfo> UserPlayTargets(User user, AuthorizationInfo auth)
        {
            var userId = user.Id.ToString("N");
            return _sessionManager.Sessions
                .Where(s =>
                    PlayResolver.NormalizeId(s.UserId) == userId &&
                    s.SupportsRemoteControl &&
                    (string.IsNullOrEmpty(auth.ReportedDeviceId) || s.DeviceId != auth.ReportedDeviceId))
                .ToList();
        }

        public object Get(GetPlayTargets request)
        {
            var auth = RequireAuth();
            var user = auth.User;
            var snapshot = GuideApiService.RequireSnapshot();
            if (string.IsNullOrEmpty(request.ItemId)) throw new ArgumentException("BAD_REQUEST");
            var gate = GuideApiService.RunGate(
                snapshot,
                GuideApiService.UserIdOf(user),
                request.ItemId!,
                request.ChannelId,
                request.SavedId,
                GuideApiService.NowMs());
            if (!gate.Ok) throw new SecurityException("NOT_AIRING");

            return new PlayTargetsDto
            {
                Targets = UserPlayTargets(user, auth)
                    .Select(s => new PlayTargetDto
                    {
                        SessionId = s.Id,
                        DeviceName = s.DeviceName,
                        Client = s.Client,
                        UserName = s.UserName,
                    })
                    .ToList(),
            };
        }

        public async Task<object> Post(PostPlay request)
        {
            var auth = RequireAuth();
            var user = auth.User;
            var snapshot = GuideApiService.RequireSnapshot();
            if (string.IsNullOrEmpty(request.ItemId) || string.IsNullOrEmpty(request.SessionId))
            {
                throw new ArgumentException("BAD_REQUEST");
            }
            var playFromBeginning = request.PlayFromBeginning != false;

            var now = GuideApiService.NowMs();
            var gate = GuideApiService.RunGate(
                snapshot, GuideApiService.UserIdOf(user), request.ItemId!, request.ChannelId, request.SavedId, now);
            if (!gate.Ok) throw new SecurityException("NOT_AIRING");

            var startPositionTicks = StartPosition.GuideStartPositionTicks(gate.LiveEntry, now, playFromBeginning);

            var allowed = UserPlayTargets(user, auth).Any(s => s.Id == request.SessionId);
            if (!allowed) throw new SecurityException("TARGET_NOT_OWNED");

            var playId = PlayResolver.ResolvePlayableId(
                snapshot, _libraryManager, user, request.ItemId!, gate.ScheduledEpisodeId);
            if (playId == null) throw new ConflictException("NO_EPISODES");
            long internalId;
            try
            {
                internalId = PlayResolver.ToInternalId(_libraryManager, playId);
            }
            catch
            {
                internalId = 0;
            }
            if (internalId <= 0) throw new ConflictException("NO_EPISODES");

            try
            {
                await _sessionManager.SendPlayCommand(
                    null,
                    request.SessionId,
                    new PlayRequest
                    {
                        ItemIds = new[] { internalId },
                        PlayCommand = PlayCommand.PlayNow,
                        StartPositionTicks = startPositionTicks,
                        ControllingUserId = GuideApiService.UserIdOf(user),
                    },
                    CancellationToken.None).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                // Node mapped a 404 to SESSION_GONE and other failures to
                // PLAY_FAILED; in-process a failed command means the session is
                // unusable either way.
                _logger.Warn("EmbyGuide play command failed for session {0}: {1}", request.SessionId, ex.Message);
                throw new ResourceNotFoundException("SESSION_GONE");
            }

            // A fresh play command re-tunes or un-tunes the device: keeping a
            // stale channel follow alive would hijack the session once the new
            // item ends.
            if (request.Follow == true && !string.IsNullOrEmpty(request.ChannelId) && gate.LiveEntry != null)
            {
                FollowerService.Instance?.Follow(
                    request.SessionId!,
                    request.ChannelId!,
                    GuideApiService.UserIdOf(user),
                    playId,
                    gate.LiveEntry.StartMs,
                    gate.LiveEntry.EndMs);
            }
            else
            {
                FollowerService.Instance?.Unfollow(request.SessionId!);
            }

            return new PlayResultDto { Ok = true };
        }
    }
}
