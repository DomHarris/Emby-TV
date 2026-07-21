using System;
using System.Collections.Generic;
using System.Linq;
using EmbyGuide.Plugin.Snapshot;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Drawing;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Services;

namespace EmbyGuide.Plugin.Api
{
    /// <summary>
    /// Pre-auth endpoints the web client's login flow needs — ports of the Node
    /// server's GET /api/config and GET /api/users. Deliberately NOT
    /// [Authenticated]: the household user picker is shown before login.
    /// </summary>
    [Route("/EmbyGuide/Config", "GET", Summary = "App config for the login screen")]
    [MediaBrowser.Controller.Net.Authenticated(AllowLocal = true)]
    public class GetPublicConfig : IReturn<PublicConfigDto>
    {
    }

    [Route("/EmbyGuide/Users", "GET", Summary = "Household user picker list")]
    [MediaBrowser.Controller.Net.Authenticated(AllowLocal = true)]
    public class GetPublicUsers : IReturn<List<PublicUserDto>>
    {
    }

    public class PublicConfigDto
    {
        public string ServerName { get; set; } = "";
        public bool ConnectLoginAvailable { get; set; }
        public int SavedMax { get; set; }
        public long EpochMs { get; set; }
    }

    public class PublicUserDto
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public bool HasPassword { get; set; }
        public string? ImageUrl { get; set; }
    }

    public class PublicApiService : IService
    {
        private readonly IUserManager _userManager;
        private readonly IServerApplicationHost _appHost;
        private readonly IImageProcessor _imageProcessor;

        public PublicApiService(
            IUserManager userManager,
            IServerApplicationHost appHost,
            IImageProcessor imageProcessor)
        {
            _userManager = userManager;
            _appHost = appHost;
            _imageProcessor = imageProcessor;
        }

        public object Get(GetPublicConfig request)
        {
            var config = Plugin.Instance!.Configuration;
            return new PublicConfigDto
            {
                ServerName = _appHost.FriendlyName ?? "Emby Server",
                ConnectLoginAvailable = false,
                SavedMax = config.SavedMaxPerUser,
                EpochMs = config.ScheduleEpochMs,
            };
        }

        public object Get(GetPublicUsers request)
        {
            // IsHidden only governs Emby's own login screen; the guide's whole
            // premise is picking your user from the household list — so only
            // IsDisabled filters (same rule as the Node server).
            return _userManager.Users
                .Where(u => u.Policy?.IsDisabled != true)
                .Select(u => new PublicUserDto
                {
                    Id = u.Id.ToString("N"),
                    Name = u.Name ?? "",
                    HasPassword = !string.IsNullOrEmpty(u.Password),
                    ImageUrl = UserImageUrl(u),
                })
                .ToList();
        }

        private string? UserImageUrl(User user)
        {
            try
            {
                if (!user.HasImage(ImageType.Primary, 0)) return null;
                var info = user.GetImageInfo(ImageType.Primary, 0);
                if (info == null) return null;
                var tag = _imageProcessor.GetImageCacheTag(user, info);
                return "/emby/Users/" + user.Id.ToString("N") + "/Images/Primary?tag=" + tag;
            }
            catch
            {
                return null;
            }
        }
    }
}
