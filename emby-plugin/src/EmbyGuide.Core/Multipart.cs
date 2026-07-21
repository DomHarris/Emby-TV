using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace EmbyGuide.Core
{
    /// <summary>Minimal episode shape needed for multipart grouping.</summary>
    public interface IMultipartEpisode
    {
        string Id { get; }
        string Name { get; }
        int? Season { get; }
        int? Number { get; }
    }

    /// <summary>
    /// Port of server/src/schedule/multipart.ts.
    ///
    /// Two-parters and classic serials should air back-to-back rather than as
    /// independent random picks. Emby has no multipart metadata, so groups are
    /// inferred from episode names: consecutive episodes in the same season
    /// whose names parse to part numbers running 1, 2, 3… and that share either
    /// the same base title or the same colon prefix (classic Doctor Who
    /// serials). Requiring the chain to start at part 1 with consecutive
    /// episode numbers keeps gag titles like "Agents in America, Part III" as
    /// ordinary single slots.
    /// </summary>
    public static class Multipart
    {
        /// <summary>Longest real serials run to 12 parts (Doctor Who's "The Daleks' Master Plan").</summary>
        private const int MaxParts = 14;

        private static readonly Dictionary<string, int> WordNumbers = new Dictionary<string, int>
        {
            ["one"] = 1, ["two"] = 2, ["three"] = 3, ["four"] = 4, ["five"] = 5, ["six"] = 6,
            ["seven"] = 7, ["eight"] = 8, ["nine"] = 9, ["ten"] = 10, ["eleven"] = 11, ["twelve"] = 12,
        };

        private static readonly Dictionary<string, int> RomanNumbers = new Dictionary<string, int>
        {
            ["i"] = 1, ["ii"] = 2, ["iii"] = 3, ["iv"] = 4, ["v"] = 5, ["vi"] = 6,
            ["vii"] = 7, ["viii"] = 8, ["ix"] = 9, ["x"] = 10, ["xi"] = 11, ["xii"] = 12,
        };

        private static readonly Regex Paren = new Regex(@"^(.*?)[\s,:–—-]*\((\d{1,2})\)$", RegexOptions.CultureInvariant);
        private static readonly Regex PartWord = new Regex(@"^(.*?)[\s,:–—-]*\bpart\b[\s.]*(\d{1,2}|[a-z]+)(?:\s+of\s+\d+)?$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex Pt = new Regex(@"^(.*?)[\s,:–—-]*\bpt\.?\s*(\d{1,2})$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex Whitespace = new Regex(@"\s+", RegexOptions.CultureInvariant);
        private static readonly Regex TrailingPunct = new Regex(@"[\s,:;.–—-]+$", RegexOptions.CultureInvariant);
        private static readonly Regex AllDigits = new Regex(@"^\d+$", RegexOptions.CultureInvariant);

        public sealed class ParsedName
        {
            public string Base = "";
            public string? Prefix;
            public int Part;
        }

        private static string Norm(string s)
        {
            var lowered = Whitespace.Replace(s.ToLowerInvariant(), " ");
            return TrailingPunct.Replace(lowered, "").Trim();
        }

        /// <summary>Extract a trailing part marker from an episode name, if any.</summary>
        public static ParsedName? ParsePartName(string name)
        {
            var trimmed = name.Trim();
            string? basePart = null;
            var part = 0;

            var m = Paren.Match(trimmed);
            if (m.Success)
            {
                basePart = m.Groups[1].Value;
                part = int.Parse(m.Groups[2].Value, System.Globalization.CultureInfo.InvariantCulture);
            }
            else if ((m = PartWord.Match(trimmed)).Success)
            {
                basePart = m.Groups[1].Value;
                var raw = m.Groups[2].Value.ToLowerInvariant();
                if (AllDigits.IsMatch(raw)) part = int.Parse(raw, System.Globalization.CultureInfo.InvariantCulture);
                else if (WordNumbers.TryGetValue(raw, out var w)) part = w;
                else if (RomanNumbers.TryGetValue(raw, out var r)) part = r;
                else part = 0;
            }
            else if ((m = Pt.Match(trimmed)).Success)
            {
                basePart = m.Groups[1].Value;
                part = int.Parse(m.Groups[2].Value, System.Globalization.CultureInfo.InvariantCulture);
            }

            if (string.IsNullOrEmpty(basePart) || basePart!.Trim().Length == 0 || part < 1 || part > MaxParts) return null;
            var colon = trimmed.IndexOf(':');
            var prefix = colon > 0 ? Norm(trimmed.Substring(0, colon)) : null;
            return new ParsedName { Base = Norm(basePart), Prefix = prefix, Part = part };
        }

        private static bool Chains(IMultipartEpisode prev, ParsedName prevParsed, IMultipartEpisode cur, ParsedName curParsed)
        {
            return curParsed.Part == prevParsed.Part + 1 &&
                prev.Season != null &&
                prev.Season == cur.Season &&
                prev.Number != null &&
                cur.Number == prev.Number + 1 &&
                (curParsed.Base == prevParsed.Base ||
                    (curParsed.Prefix != null && curParsed.Prefix == prevParsed.Prefix));
        }

        /// <summary>
        /// Group episodes into airing units: multipart chains stay together in
        /// broadcast order; everything else is a singleton. Groups are returned
        /// sorted by their first episode's id (the canonical pick order).
        /// </summary>
        public static List<List<T>> GroupMultipart<T>(IReadOnlyList<T> episodes) where T : IMultipartEpisode
        {
            var bySeason = episodes.ToList();
            bySeason.Sort((a, b) =>
            {
                var sa = a.Season ?? long.MaxValue;
                var sb = b.Season ?? long.MaxValue;
                if (sa != sb) return sa < sb ? -1 : 1;
                var na = a.Number ?? long.MaxValue;
                var nb = b.Number ?? long.MaxValue;
                if (na != nb) return na < nb ? -1 : 1;
                return string.CompareOrdinal(a.Id, b.Id);
            });

            var groups = new List<List<T>>();
            var group = new List<T>();
            ParsedName? lastParsed = null;

            void Flush()
            {
                if (group.Count > 0) groups.Add(group);
                group = new List<T>();
                lastParsed = null;
            }

            foreach (var ep in bySeason)
            {
                var parsed = ParsePartName(ep.Name);
                var prev = group.Count > 0 ? group[group.Count - 1] : default;
                if (parsed != null &&
                    group.Count > 0 &&
                    lastParsed != null &&
                    group.Count < MaxParts &&
                    Chains(prev!, lastParsed, ep, parsed))
                {
                    group.Add(ep);
                    lastParsed = parsed;
                    continue;
                }
                Flush();
                group = new List<T> { ep };
                // Only a "part 1" opens a chainable group; anything else stays single.
                lastParsed = parsed != null && parsed.Part == 1 ? parsed : null;
            }
            Flush();

            groups.Sort((a, b) => string.CompareOrdinal(a[0].Id, b[0].Id));
            return groups;
        }
    }
}
