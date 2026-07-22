using System;
using System.IO;
using MediaBrowser.Controller.Security;

namespace EmbyGuide.Plugin.Support
{
    /// <summary>
    /// A plugin-held userless access token (equivalent to an /Auth/Keys API
    /// key) used for loopback requests Emby makes to itself — e.g. the guide
    /// importer downloading channel logos from the plugin's icon endpoint,
    /// which Emby's auth layer would otherwise 401. Minted once and persisted
    /// in the plugin data folder; delete the file to force a re-mint.
    /// </summary>
    public static class ServiceToken
    {
        private const string FileName = "service-token";
        private static readonly object Sync = new object();
        private static string? _token;

        public static string Get(IAuthenticationRepository authRepository)
        {
            lock (Sync)
            {
                if (_token != null) return _token;
                var path = Path.Combine(Plugin.Instance!.DataFolderPath, FileName);
                if (File.Exists(path))
                {
                    var existing = File.ReadAllText(path).Trim();
                    if (existing.Length == 32)
                    {
                        _token = existing;
                        return _token;
                    }
                }
                var token = Guid.NewGuid().ToString("N");
                authRepository.Create(new AuthenticationInfo
                {
                    AccessToken = token,
                    AppName = "Emby Guide (internal)",
                    AppVersion = "2.0.0",
                    DeviceName = "Emby Guide",
                    ReportedDeviceId = "emby-guide-internal",
                    DateCreated = DateTimeOffset.UtcNow,
                    DateLastActivity = DateTimeOffset.UtcNow,
                    IsActive = true,
                });
                File.WriteAllText(path, token);
                _token = token;
                return _token;
            }
        }
    }
}
