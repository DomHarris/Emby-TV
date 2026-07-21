using System;
using System.Collections.Concurrent;
using System.Linq;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.Security;
using MediaBrowser.Model.Logging;
using MediaBrowser.Model.Services;

namespace EmbyGuide.Plugin.Api
{
    /// <summary>
    /// Device-link flow for remote-unfriendly clients (the Apple TV app):
    ///
    ///   1. The TV POSTs Link/Start (pre-auth, via the injected server key) and
    ///      receives a short code + a private secret, then shows a QR of
    ///      {server}/emby/EmbyGuide/web/?link=CODE.
    ///   2. The user scans it, signs into the guide web app on their phone, and
    ///      approves — Link/Approve runs as that user and mints a real Emby
    ///      access token bound to the TV's device id.
    ///   3. The TV polls Link/Poll with code+secret and receives the token.
    ///
    /// The QR only ever exposes the code, which can approve but never read the
    /// token; the secret needed to collect it never leaves the TV.
    /// </summary>
    [Route("/EmbyGuide/Link/Start", "POST", Summary = "Begin a device-link attempt")]
    [Authenticated(AllowLocal = true)]
    public class PostLinkStart : IReturn<LinkStartDto>
    {
        public string? DeviceId { get; set; }
        public string? DeviceName { get; set; }
        public string? AppName { get; set; }
    }

    [Route("/EmbyGuide/Link/Poll", "GET", Summary = "Poll a device-link attempt")]
    [Authenticated(AllowLocal = true)]
    public class GetLinkPoll : IReturn<LinkPollDto>
    {
        public string Code { get; set; } = "";
        public string Secret { get; set; } = "";
    }

    [Route("/EmbyGuide/Link/Approve", "POST", Summary = "Approve a device link as the signed-in user")]
    [Authenticated]
    public class PostLinkApprove : IReturn<LinkApproveDto>
    {
        public string? Code { get; set; }
    }

    public class LinkStartDto
    {
        public string Code { get; set; } = "";
        public string Secret { get; set; } = "";
        public long ExpiresAtMs { get; set; }
    }

    public class LinkPollDto
    {
        /// <summary>Pending | Approved | Expired</summary>
        public string Status { get; set; } = "Pending";
        public string? Token { get; set; }
        public string? UserId { get; set; }
        public string? UserName { get; set; }
        public bool? UserIsAdmin { get; set; }
    }

    public class LinkApproveDto
    {
        public bool Ok { get; set; }
        public string? DeviceName { get; set; }
    }

    public class LinkApiService : IService, IRequiresRequest
    {
        private const long TtlMs = 5 * 60_000;
        private const int MaxAttempts = 32;

        // No ambiguous characters (0/O, 1/I) — the code doubles as a typeable fallback.
        private const string CodeAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

        private sealed class Attempt
        {
            public string Secret = "";
            public string DeviceId = "";
            public string DeviceName = "";
            public string AppName = "";
            public long CreatedAtMs;
            public string? Token;
            public string? UserId;
            public string? UserName;
            public bool UserIsAdmin;
        }

        private static readonly ConcurrentDictionary<string, Attempt> Attempts =
            new ConcurrentDictionary<string, Attempt>(StringComparer.OrdinalIgnoreCase);

        private readonly IAuthorizationContext _authContext;
        private readonly IAuthenticationRepository _authRepository;
        private readonly IUserManager _userManager;
        private readonly ILogger _logger;

        public IRequest Request { get; set; } = null!;

        public LinkApiService(
            IAuthorizationContext authContext,
            IAuthenticationRepository authRepository,
            IUserManager userManager,
            ILogManager logManager)
        {
            _authContext = authContext;
            _authRepository = authRepository;
            _userManager = userManager;
            _logger = logManager.GetLogger("EmbyGuide");
        }

        private static long NowMs() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        private static string RandomToken() => Guid.NewGuid().ToString("N");

        private static string RandomCode()
        {
            var bytes = new byte[8];
            using (var rng = System.Security.Cryptography.RandomNumberGenerator.Create())
            {
                rng.GetBytes(bytes);
            }
            return new string(bytes.Select(b => CodeAlphabet[b % CodeAlphabet.Length]).ToArray());
        }

        private static void Prune(long now)
        {
            foreach (var kv in Attempts)
            {
                if (now - kv.Value.CreatedAtMs > TtlMs) Attempts.TryRemove(kv.Key, out _);
            }
            while (Attempts.Count >= MaxAttempts)
            {
                var oldest = Attempts.OrderBy(kv => kv.Value.CreatedAtMs).FirstOrDefault();
                if (oldest.Key == null || !Attempts.TryRemove(oldest.Key, out _)) break;
            }
        }

        public object Post(PostLinkStart request)
        {
            var now = NowMs();
            Prune(now);
            var code = RandomCode();
            Attempts[code] = new Attempt
            {
                Secret = RandomToken(),
                DeviceId = string.IsNullOrEmpty(request.DeviceId) ? RandomToken() : request.DeviceId!,
                DeviceName = string.IsNullOrEmpty(request.DeviceName) ? "Apple TV" : request.DeviceName!,
                AppName = string.IsNullOrEmpty(request.AppName) ? "Emby Guide tvOS" : request.AppName!,
                CreatedAtMs = now,
            };
            return new LinkStartDto
            {
                Code = code,
                Secret = Attempts[code].Secret,
                ExpiresAtMs = now + TtlMs,
            };
        }

        public object Post(PostLinkApprove request)
        {
            var user = _authContext.GetAuthorizationInfo(Request).User
                ?? throw new SecurityException("UNAUTHORIZED");
            var code = (request.Code ?? "").Trim();
            if (code.Length == 0 || !Attempts.TryGetValue(code, out var attempt) ||
                NowMs() - attempt.CreatedAtMs > TtlMs || attempt.Token != null)
            {
                throw new MediaBrowser.Common.Extensions.ResourceNotFoundException("LINK_CODE_INVALID");
            }

            // Mint a real Emby access token for the TV, owned by the approving
            // user and bound to the TV's device identity — the same shape
            // AuthenticateByName produces, so logout/session views behave.
            var token = RandomToken();
            _authRepository.Create(new AuthenticationInfo
            {
                AccessToken = token,
                UserId = user.InternalId,
                ReportedDeviceId = attempt.DeviceId,
                AppName = attempt.AppName,
                AppVersion = "2.0.0",
                DeviceName = attempt.DeviceName,
                DateCreated = DateTimeOffset.UtcNow,
                DateLastActivity = DateTimeOffset.UtcNow,
                IsActive = true,
            });

            attempt.Token = token;
            attempt.UserId = user.Id.ToString("N");
            attempt.UserName = user.Name;
            attempt.UserIsAdmin = user.Policy?.IsAdministrator ?? false;
            _logger.Info("EmbyGuide: linked device \"{0}\" to user {1}", attempt.DeviceName, user.Name);
            return new LinkApproveDto { Ok = true, DeviceName = attempt.DeviceName };
        }

        public object Get(GetLinkPoll request)
        {
            var code = (request.Code ?? "").Trim();
            if (!Attempts.TryGetValue(code, out var attempt) ||
                !string.Equals(attempt.Secret, request.Secret, StringComparison.Ordinal))
            {
                return new LinkPollDto { Status = "Expired" };
            }
            if (NowMs() - attempt.CreatedAtMs > TtlMs)
            {
                Attempts.TryRemove(code, out _);
                return new LinkPollDto { Status = "Expired" };
            }
            if (attempt.Token == null) return new LinkPollDto { Status = "Pending" };

            // One-shot: hand the token over exactly once.
            Attempts.TryRemove(code, out _);
            return new LinkPollDto
            {
                Status = "Approved",
                Token = attempt.Token,
                UserId = attempt.UserId,
                UserName = attempt.UserName,
                UserIsAdmin = attempt.UserIsAdmin,
            };
        }
    }
}
