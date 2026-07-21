using System;
using System.Text.RegularExpressions;

namespace EmbyGuide.Core
{
    /// <summary>
    /// Port of server/src/channels/icon.ts — validated-not-processed channel
    /// icons. Clients upload pre-encoded 256×256 WebP data URLs; the server
    /// only sniffs the RIFF header for dimensions. No image library needed.
    /// </summary>
    public static class WebpIcon
    {
        private const string WebpDataUrlPrefix = "data:image/webp;base64,";
        private const int MaxChannelIconBytes = 300 * 1024;
        private static readonly Regex Base64Chars = new Regex(@"^[A-Za-z0-9+/]+={0,2}$", RegexOptions.CultureInvariant);

        private static int Uint24Le(byte[] data, int offset)
        {
            return data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16);
        }

        private static bool AsciiEquals(byte[] data, int start, string expected)
        {
            for (var i = 0; i < expected.Length; i++)
            {
                if (data[start + i] != (byte)expected[i]) return false;
            }
            return true;
        }

        public static (int Width, int Height)? WebpDimensions(byte[] data)
        {
            if (data.Length < 30 || !AsciiEquals(data, 0, "RIFF") || !AsciiEquals(data, 8, "WEBP"))
            {
                return null;
            }

            if (AsciiEquals(data, 12, "VP8X"))
            {
                return (Uint24Le(data, 24) + 1, Uint24Le(data, 27) + 1);
            }
            if (AsciiEquals(data, 12, "VP8L") && data[20] == 0x2f)
            {
                return (
                    1 + data[21] + ((data[22] & 0x3f) << 8),
                    1 + (data[22] >> 6) + (data[23] << 2) + ((data[24] & 0x0f) << 10)
                );
            }
            if (AsciiEquals(data, 12, "VP8 ") &&
                data[23] == 0x9d && data[24] == 0x01 && data[25] == 0x2a)
            {
                var w = data[26] | (data[27] << 8);
                var h = data[28] | (data[29] << 8);
                return (w & 0x3fff, h & 0x3fff);
            }
            return null;
        }

        /// <summary>
        /// Validates a WebP data URL and returns the decoded bytes. Throws
        /// ArgumentException with the same messages as the Node server. The
        /// undefined/null tri-state of the TS version is handled by callers
        /// (omit = keep current icon, explicit null = remove).
        /// </summary>
        public static byte[] DecodeChannelIcon(string value)
        {
            if (value == null || !value.StartsWith(WebpDataUrlPrefix, StringComparison.Ordinal))
            {
                throw new ArgumentException("Channel icon must be a WebP data URL");
            }
            var encoded = value.Substring(WebpDataUrlPrefix.Length);
            if (encoded.Length == 0 || encoded.Length % 4 != 0 || !Base64Chars.IsMatch(encoded))
            {
                throw new ArgumentException("Channel icon has invalid base64 data");
            }
            var data = Convert.FromBase64String(encoded);
            if (data.Length > MaxChannelIconBytes) throw new ArgumentException("Channel icon is too large");
            var dimensions = WebpDimensions(data);
            if (dimensions == null || dimensions.Value.Width != 256 || dimensions.Value.Height != 256)
            {
                throw new ArgumentException("Channel icon must be a 256x256 WebP");
            }
            return data;
        }
    }
}
