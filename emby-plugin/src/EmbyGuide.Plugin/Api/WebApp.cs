using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using MediaBrowser.Controller.Net;
using MediaBrowser.Model.Services;

namespace EmbyGuide.Plugin.Api
{
    /// <summary>
    /// Serves the embedded Svelte web client (Resources/web.zip, built by
    /// tools/build-web.sh with base=/emby/EmbyGuide/web/). Files are extracted
    /// once into memory — the whole bundle is a few hundred KB.
    ///
    /// Emby hard-requires a token on every plugin service route (only its own
    /// built-in paths are anonymous), so public deployments must inject a
    /// server-held token upstream — e.g. a Cloudflare request-header transform
    /// rule or a reverse proxy — exactly as for /EmbyGuide/Users and /Config.
    /// AllowLocal lets LAN devices through without one where Emby's LAN
    /// detection applies.
    /// </summary>
    [Route("/EmbyGuide/web", "GET", Summary = "Embedded guide web app (index)")]
    [Route("/EmbyGuide/web/{Path*}", "GET", Summary = "Embedded guide web app assets")]
    [Authenticated(AllowLocal = true)]
    public class GetWebAsset
    {
        public string? Path { get; set; }
    }

    public class WebAppService : IService, IRequiresRequest
    {
        private static readonly object LoadLock = new object();
        private static Dictionary<string, byte[]>? _files;

        private readonly IHttpResultFactory _resultFactory;

        public IRequest Request { get; set; } = null!;

        public WebAppService(IHttpResultFactory resultFactory)
        {
            _resultFactory = resultFactory;
        }

        private static Dictionary<string, byte[]> Files()
        {
            if (_files != null) return _files;
            lock (LoadLock)
            {
                if (_files != null) return _files;
                var files = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
                using (var stream = typeof(WebAppService).Assembly.GetManifestResourceStream("EmbyGuide.web.zip"))
                {
                    if (stream != null)
                    {
                        using (var zip = new ZipArchive(stream, ZipArchiveMode.Read))
                        {
                            foreach (var entry in zip.Entries)
                            {
                                if (entry.Length == 0) continue;
                                using (var es = entry.Open())
                                using (var ms = new MemoryStream())
                                {
                                    es.CopyTo(ms);
                                    files[entry.FullName.Replace('\\', '/')] = ms.ToArray();
                                }
                            }
                        }
                    }
                }
                _files = files;
                return files;
            }
        }

        private static string ContentType(string path)
        {
            var ext = Path.GetExtension(path).ToLowerInvariant();
            switch (ext)
            {
                case ".html": return "text/html; charset=utf-8";
                case ".js": return "application/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".webp": return "image/webp";
                case ".ico": return "image/x-icon";
                case ".json": return "application/json";
                case ".woff2": return "font/woff2";
                case ".woff": return "font/woff";
                case ".txt": return "text/plain; charset=utf-8";
                default: return "application/octet-stream";
            }
        }

        public object Get(GetWebAsset request)
        {
            var files = Files();
            var path = (request.Path ?? "").TrimStart('/');
            if (path.Length == 0) path = "index.html";

            // Unknown non-asset paths fall back to the SPA shell, like nginx try_files.
            if (!files.TryGetValue(path, out var bytes))
            {
                if (Path.HasExtension(path) || !files.TryGetValue("index.html", out bytes))
                {
                    throw new MediaBrowser.Common.Extensions.ResourceNotFoundException("NOT_FOUND");
                }
                path = "index.html";
            }

            // Vite fingerprints everything under assets/ — cache those hard;
            // never cache the shell so deploys take effect immediately.
            var cache = path.StartsWith("assets/", StringComparison.OrdinalIgnoreCase)
                ? "public, max-age=31536000, immutable"
                : "no-cache";

            return _resultFactory.GetResult(
                Request,
                new ReadOnlyMemory<byte>(bytes),
                ContentType(path),
                new Dictionary<string, string> { ["Cache-Control"] = cache });
        }
    }
}
