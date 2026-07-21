using System.Collections.Generic;
using System.Linq;
using Xunit;

namespace EmbyGuide.Core.Tests
{
    /// <summary>Port of server/test/multipart.test.ts.</summary>
    public class MultipartTests
    {
        private sealed class Ep : IMultipartEpisode
        {
            public string Id { get; set; } = "";
            public string Name { get; set; } = "";
            public int? Season { get; set; }
            public int? Number { get; set; }
        }

        private int _seq;

        private Ep MakeEp(string name, int? season, int? number, string? id = null)
        {
            return new Ep
            {
                Id = id ?? "ep" + (++_seq).ToString("000", System.Globalization.CultureInfo.InvariantCulture),
                Name = name,
                Season = season,
                Number = number,
            };
        }

        // ---- parsePartName ----

        [Fact]
        public void ParsesTrailingParenN()
        {
            var parsed = Multipart.ParsePartName("20 Hours in America (1)");
            Assert.NotNull(parsed);
            Assert.Equal("20 hours in america", parsed!.Base);
            Assert.Null(parsed.Prefix);
            Assert.Equal(1, parsed.Part);
        }

        [Fact]
        public void ParsesColonPrefixedSerialNames()
        {
            var parsed = Multipart.ParsePartName("An Unearthly Child: The Cave of Skulls (2)");
            Assert.Equal(2, parsed?.Part);
            Assert.Equal("an unearthly child", parsed?.Prefix);
        }

        [Fact]
        public void ParsesPartN_WordAndRomanVariants()
        {
            Assert.Equal(1, Multipart.ParsePartName("The End of Time, Part One")?.Part);
            Assert.Equal(2, Multipart.ParsePartName("The End of Time, Part 2")?.Part);
            Assert.Equal(3, Multipart.ParsePartName("Agents in America, Part III")?.Part);
            Assert.Equal(1, Multipart.ParsePartName("Genesis Pt. 1")?.Part);
            Assert.Equal(1, Multipart.ParsePartName("Chimera Part 1 of 2")?.Part);
        }

        [Fact]
        public void ReturnsNullForOrdinaryTitles()
        {
            Assert.Null(Multipart.ParsePartName("The Head and the Hair"));
            Assert.Null(Multipart.ParsePartName("Murphy Brown Lied to Us"));
            Assert.Null(Multipart.ParsePartName("Rosemary’s Baby"));
        }

        // ---- groupMultipart ----

        [Fact]
        public void GroupsSameBaseTwoPartersInBroadcastOrder()
        {
            var eps = new[]
            {
                MakeEp("A Girl from Arizona (2)", 4, 2, "b"),
                MakeEp("A Girl from Arizona (1)", 4, 1, "a"),
                MakeEp("Employee of the Bearimy", 4, 3, "c"),
            };
            var groups = Multipart.GroupMultipart(eps);
            Assert.Equal(
                new[] { new[] { "a", "b" }, new[] { "c" } },
                groups.Select(g => g.Select(e => e.Id).ToArray()).ToArray());
        }

        [Fact]
        public void GroupsColonPrefixedSerialsWithDistinctSubtitles()
        {
            var eps = new[]
            {
                MakeEp("An Unearthly Child: An Unearthly Child (1)", 1, 1),
                MakeEp("An Unearthly Child: The Cave of Skulls (2)", 1, 2),
                MakeEp("An Unearthly Child: The Forest of Fear (3)", 1, 3),
                MakeEp("An Unearthly Child: The Firemaker (4)", 1, 4),
                MakeEp("The Daleks: The Dead Planet (1)", 1, 5),
                MakeEp("The Daleks: The Survivors (2)", 1, 6),
            };
            var groups = Multipart.GroupMultipart(eps);
            Assert.Equal(new[] { 2, 4 }, groups.Select(g => g.Count).OrderBy(n => n).ToArray());
            var serial = groups.First(g => g.Count == 4);
            Assert.Equal(
                new[] { '1', '2', '3', '4' },
                serial.Select(e => e.Name[e.Name.Length - 2]).ToArray());
        }

        [Fact]
        public void LeavesALonePartIiiGagTitleSingle()
        {
            var eps = new[]
            {
                MakeEp("The Candidate", 2, 21),
                MakeEp("Agents in America, Part III", 2, 22),
                MakeEp("Dark Victory", 2, 23),
            };
            Assert.True(Multipart.GroupMultipart(eps).All(g => g.Count == 1));
        }

        [Fact]
        public void DoesNotChainAcrossSeasonsOrNonConsecutiveEpisodeNumbers()
        {
            var eps = new[]
            {
                MakeEp("Graduation Day (1)", 3, 21),
                MakeEp("Graduation Day (2)", 4, 1),
                MakeEp("What If (1)", 5, 3),
                MakeEp("What If (2)", 5, 5),
            };
            Assert.True(Multipart.GroupMultipart(eps).All(g => g.Count == 1));
        }

        [Fact]
        public void RequiresTheChainToStartAtPart1()
        {
            var eps = new[] { MakeEp("Redemption (2)", 5, 1), MakeEp("Redemption (3)", 5, 2) };
            Assert.True(Multipart.GroupMultipart(eps).All(g => g.Count == 1));
        }

        [Fact]
        public void KeepsCombinedDoubleEpisodeFilesSingle()
        {
            var eps = new[]
            {
                MakeEp("The Beginning", 5, 19),
                MakeEp("100 (1),  100 (2)", 5, 20),
                MakeEp("Respawn", 5, 21),
            };
            Assert.True(Multipart.GroupMultipart(eps).All(g => g.Count == 1));
        }

        [Fact]
        public void IgnoresDuplicateLibraryCopiesWithTheSameNumbering()
        {
            var eps = new[]
            {
                MakeEp("A Close Shave (3)", 2, 14, "x"),
                MakeEp("A Close Shave (3)", 2, 14, "y"),
            };
            Assert.True(Multipart.GroupMultipart(eps).All(g => g.Count == 1));
        }

        [Fact]
        public void YieldsTheIdSortedSingletonListForSeriesWithoutMultiparts()
        {
            var eps = new[]
            {
                MakeEp("Alpha", 1, 2, "c"),
                MakeEp("Beta", 1, 1, "a"),
                MakeEp("Gamma", 2, 1, "b"),
            };
            Assert.Equal(
                new[] { "a", "b", "c" },
                Multipart.GroupMultipart(eps).Select(g => g[0].Id).ToArray());
        }

        [Fact]
        public void IsOrderInsensitiveOnInput()
        {
            var eps = new[]
            {
                MakeEp("Two Part Story (1)", 3, 4, "p1"),
                MakeEp("Two Part Story (2)", 3, 5, "p2"),
                MakeEp("Filler", 3, 6, "q"),
            };
            var a = Multipart.GroupMultipart(eps);
            var reversed = eps.Reverse().ToList();
            var b = Multipart.GroupMultipart(reversed);
            Assert.Equal(
                a.Select(g => g.Select(e => e.Id).ToArray()).ToArray(),
                b.Select(g => g.Select(e => e.Id).ToArray()).ToArray());
        }
    }
}
