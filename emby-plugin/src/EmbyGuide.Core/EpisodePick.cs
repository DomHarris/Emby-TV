using System.Globalization;

namespace EmbyGuide.Core
{
    /// <summary>Port of server/src/schedule/episodePick.ts.</summary>
    public static class EpisodePick
    {
        /// <summary>
        /// Deterministic per-cycle episode index for a series slot on a
        /// random-episode channel. Episodes must be canonically sorted (by id,
        /// ordinal) before indexing so the pick is stable across processes and
        /// snapshot rebuilds.
        /// </summary>
        public static int PickEpisodeIndex(string channelId, string seriesId, long cycleIndex, int episodeCount)
        {
            var seed = channelId + ":" + seriesId + ":" + cycleIndex.ToString(CultureInfo.InvariantCulture);
            return (int)(Prng.Hash32(seed) % (uint)episodeCount);
        }
    }
}
