using System;
using System.Collections.Generic;

namespace EmbyGuide.Core
{
    /// <summary>
    /// Bit-exact port of server/src/schedule/prng.ts. All arithmetic is 32-bit
    /// unsigned wrapping, matching JS Math.imul / &gt;&gt;&gt; semantics; the
    /// mulberry32 output divides by 2^32, which is exact in IEEE 754 doubles.
    /// Seed strings are compared/hashed as UTF-16 code units (JS charCodeAt ==
    /// C# char), so any seed built from the same characters hashes identically.
    /// </summary>
    public static class Prng
    {
        /// <summary>xmur3 string hash — returns a function producing successive 32-bit seeds.</summary>
        public static Func<uint> Xmur3(string str)
        {
            unchecked
            {
                uint h = 1779033703u ^ (uint)str.Length;
                for (var i = 0; i < str.Length; i++)
                {
                    h = (h ^ str[i]) * 3432918353u;
                    h = (h << 13) | (h >> 19);
                }
                return () =>
                {
                    h = (h ^ (h >> 16)) * 2246822507u;
                    h = (h ^ (h >> 13)) * 3266489909u;
                    h ^= h >> 16;
                    return h;
                };
            }
        }

        /// <summary>mulberry32 PRNG — deterministic doubles in [0, 1).</summary>
        public static Func<double> Mulberry32(uint seed)
        {
            var a = seed;
            return () =>
            {
                unchecked
                {
                    a += 0x6D2B79F5u;
                    var t = (a ^ (a >> 15)) * (1u | a);
                    t = (t + (t ^ (t >> 7)) * (61u | t)) ^ t;
                    return (t ^ (t >> 14)) / 4294967296.0;
                }
            };
        }

        /// <summary>Deterministic Fisher–Yates shuffle keyed by a seed string.</summary>
        public static List<T> SeededShuffle<T>(IReadOnlyList<T> arr, string seedStr)
        {
            var rng = Mulberry32(Xmur3(seedStr)());
            var copy = new List<T>(arr);
            for (var i = copy.Count - 1; i > 0; i--)
            {
                var j = (int)Math.Floor(rng() * (i + 1));
                var tmp = copy[i];
                copy[i] = copy[j];
                copy[j] = tmp;
            }
            return copy;
        }

        /// <summary>Stable 32-bit hash of a string (single value).</summary>
        public static uint Hash32(string str) => Xmur3(str)();
    }
}
