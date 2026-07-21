using System.Collections.Generic;
using System.Globalization;
using Xunit;

namespace EmbyGuide.Core.Tests
{
    /// <summary>
    /// Structural equality helpers for ScheduleEntry (reference equality only in
    /// Core) — stands in for Vitest's deep toEqual on entry objects/arrays.
    /// </summary>
    internal static class TestHelpers
    {
        public static string Inv(long n) => n.ToString(CultureInfo.InvariantCulture);

        public static void AssertEntryEqual(ScheduleEntry? expected, ScheduleEntry? actual)
        {
            if (expected == null)
            {
                Assert.Null(actual);
                return;
            }
            Assert.NotNull(actual);
            Assert.Equal(expected.ItemId, actual!.ItemId);
            Assert.Equal(expected.EpisodeId, actual.EpisodeId);
            Assert.Equal(expected.StartMs, actual.StartMs);
            Assert.Equal(expected.EndMs, actual.EndMs);
        }

        public static void AssertEntriesEqual(IReadOnlyList<ScheduleEntry> expected, IReadOnlyList<ScheduleEntry> actual)
        {
            Assert.Equal(expected.Count, actual.Count);
            for (var i = 0; i < expected.Count; i++)
            {
                AssertEntryEqual(expected[i], actual[i]);
            }
        }
    }
}
