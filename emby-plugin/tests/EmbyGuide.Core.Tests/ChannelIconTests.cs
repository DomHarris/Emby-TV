using System;
using Xunit;

namespace EmbyGuide.Core.Tests
{
    /// <summary>
    /// Port of server/test/channelIcon.test.ts. The TS "distinguishes preserving
    /// and removing an icon" test (undefined vs null tri-state) is not ported:
    /// per the Core doc comment, that tri-state is handled explicitly by C#
    /// callers, not by WebpIcon.DecodeChannelIcon.
    /// </summary>
    public class ChannelIconTests
    {
        private static byte[] Vp8x(int width, int height)
        {
            var data = new byte[30];
            WriteAscii(data, 0, "RIFF");
            WriteUInt32Le(data, 4, 22);
            WriteAscii(data, 8, "WEBP");
            WriteAscii(data, 12, "VP8X");
            WriteUInt32Le(data, 16, 10);
            WriteUInt24Le(data, 24, width - 1);
            WriteUInt24Le(data, 27, height - 1);
            return data;
        }

        private static void WriteAscii(byte[] data, int offset, string value)
        {
            for (var i = 0; i < value.Length; i++)
            {
                data[offset + i] = (byte)value[i];
            }
        }

        private static void WriteUInt32Le(byte[] data, int offset, uint value)
        {
            data[offset] = (byte)(value & 0xff);
            data[offset + 1] = (byte)((value >> 8) & 0xff);
            data[offset + 2] = (byte)((value >> 16) & 0xff);
            data[offset + 3] = (byte)((value >> 24) & 0xff);
        }

        private static void WriteUInt24Le(byte[] data, int offset, int value)
        {
            data[offset] = (byte)(value & 0xff);
            data[offset + 1] = (byte)((value >> 8) & 0xff);
            data[offset + 2] = (byte)((value >> 16) & 0xff);
        }

        [Fact]
        public void AcceptsA256x256WebpDataUrl()
        {
            var image = Vp8x(256, 256);
            var dimensions = WebpIcon.WebpDimensions(image);
            Assert.NotNull(dimensions);
            Assert.Equal(256, dimensions!.Value.Width);
            Assert.Equal(256, dimensions.Value.Height);
            var decoded = WebpIcon.DecodeChannelIcon("data:image/webp;base64," + Convert.ToBase64String(image));
            Assert.Equal(image, decoded);
        }

        [Fact]
        public void RejectsIncorrectDimensionsAndNonWebpData()
        {
            var wrongSize = Vp8x(128, 256);
            var sizeEx = Assert.Throws<ArgumentException>(
                () => WebpIcon.DecodeChannelIcon("data:image/webp;base64," + Convert.ToBase64String(wrongSize)));
            Assert.Contains("256x256", sizeEx.Message);
            var formatEx = Assert.Throws<ArgumentException>(
                () => WebpIcon.DecodeChannelIcon("data:image/png;base64,AAAA"));
            Assert.Contains("WebP", formatEx.Message);
        }
    }
}
