using System.Collections.Generic;
using System.Linq;
using Xunit;
using static EmbyGuide.Core.Tests.TestHelpers;

namespace EmbyGuide.Core.Tests
{
    /// <summary>Port of server/test/episodePick.test.ts.</summary>
    public class EpisodePickTests
    {
        [Fact]
        public void IsStableForTheSameInputs()
        {
            Assert.Equal(
                EpisodePick.PickEpisodeIndex("ch1", "series1", 42, 100),
                EpisodePick.PickEpisodeIndex("ch1", "series1", 42, 100));
        }

        [Fact]
        public void AlwaysReturnsAnIndexWithinBounds()
        {
            foreach (var count in new[] { 1, 2, 7, 100, 731 })
            {
                for (var n = -20L; n < 20; n++)
                {
                    var idx = EpisodePick.PickEpisodeIndex("ch", "series", n, count);
                    Assert.True(idx >= 0);
                    Assert.True(idx < count);
                }
            }
        }

        [Fact]
        public void VariesAcrossCyclesAndChannels()
        {
            var acrossCycles = new HashSet<int>(
                Enumerable.Range(0, 50).Select(n => EpisodePick.PickEpisodeIndex("ch1", "series1", n, 500)));
            Assert.True(acrossCycles.Count > 30);
            var acrossChannels = new HashSet<int>(
                Enumerable.Range(0, 50).Select(i => EpisodePick.PickEpisodeIndex("ch" + Inv(i), "series1", 0, 500)));
            Assert.True(acrossChannels.Count > 30);
        }
    }
}
