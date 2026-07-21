using Xunit;

namespace EmbyGuide.Core.Tests
{
    /// <summary>Port of server/test/startPosition.test.ts. JS undefined maps to null.</summary>
    public class StartPositionTests
    {
        private static readonly ScheduleEntry Entry = new ScheduleEntry("programme-1", 1_000_000, 2_800_000);

        [Fact]
        public void PreservesBeginningPlaybackWhenTheOptionIsChecked()
        {
            Assert.Null(StartPosition.GuideStartPositionTicks(Entry, 1_900_000, true));
        }

        [Fact]
        public void ConvertsElapsedGuideTimeToEmbyTicksWhenUnchecked()
        {
            Assert.Equal(9_000_000_000L, StartPosition.GuideStartPositionTicks(Entry, 1_900_000, false));
        }

        [Fact]
        public void DoesNotCreateAnOffsetWithoutALiveGuideEntry()
        {
            Assert.Null(StartPosition.GuideStartPositionTicks(null, 1_900_000, false));
        }

        [Fact]
        public void ClampsOffsetsToTheGuideSlot()
        {
            Assert.Equal(0L, StartPosition.GuideStartPositionTicks(Entry, 900_000, false));
            Assert.Equal(18_000_000_000L, StartPosition.GuideStartPositionTicks(Entry, 3_000_000, false));
        }
    }
}
