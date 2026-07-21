using Xunit;

namespace EmbyGuide.Core.Tests
{
    /// <summary>
    /// Port of server/test/follower.test.ts. The TS EmbySession fixture's
    /// DeviceId/DeviceName/Client fields have no SessionView equivalent and are
    /// irrelevant to the assertions, so they are dropped.
    /// </summary>
    public class FollowerTests
    {
        private const long TICKS_PER_MS = 10_000;
        private const long SLOT_START = 1_000_000;
        private const long SLOT_END = 2_800_000; // 30-minute slot
        private const long SLOT_TICKS = (SLOT_END - SLOT_START) * TICKS_PER_MS;

        private static FollowerState MakeFollower(
            FollowerPhase phase = FollowerPhase.Playing,
            long commandedAtMs = SLOT_START,
            long runtimeTicks = SLOT_TICKS,
            int missedPolls = 0)
        {
            return new FollowerState
            {
                SessionId = "session-1",
                ChannelId = "movies",
                UserId = "cat",
                EmbyToken = "token",
                MediaId = "episode-1",
                EntryStartMs = SLOT_START,
                EntryEndMs = SLOT_END,
                Phase = phase,
                CommandedAtMs = commandedAtMs,
                LastPositionTicks = 0,
                RuntimeTicks = runtimeTicks,
                MissedPolls = missedPolls,
            };
        }

        private static SessionView MakeSession(string userId = "cat")
        {
            return new SessionView { UserId = userId };
        }

        private static SessionView PlayingSession(string id, long positionTicks)
        {
            return new SessionView
            {
                UserId = "cat",
                NowPlayingItemId = id,
                NowPlayingRunTimeTicks = SLOT_TICKS,
                PositionTicks = positionTicks,
            };
        }

        [Fact]
        public void WaitsWhileAQueuedProgrammeSpinsUp_ThenTracksIt()
        {
            var f = MakeFollower(phase: FollowerPhase.Starting, commandedAtMs: 0);
            Assert.Equal(FollowerActionKind.Wait, FollowerRules.Assess(f, MakeSession(), 5_000).Kind);
            Assert.Equal(FollowerActionKind.Track, FollowerRules.Assess(f, PlayingSession("episode-1", 0), 10_000).Kind);
        }

        [Fact]
        public void ToleratesThePreviousProgrammeLingeringWhileStarting()
        {
            var f = MakeFollower(phase: FollowerPhase.Starting, commandedAtMs: 0);
            Assert.Equal(FollowerActionKind.Wait, FollowerRules.Assess(f, PlayingSession("previous-item", 0), 5_000).Kind);
        }

        [Fact]
        public void DropsWhenTheQueuedProgrammeNeverStarts()
        {
            var f = MakeFollower(phase: FollowerPhase.Starting, commandedAtMs: 0);
            var action = FollowerRules.Assess(f, MakeSession(), FollowerRules.StartTimeoutMs);
            Assert.Equal(FollowerActionKind.Drop, action.Kind);
            Assert.Equal("queued programme never started", action.Reason);
        }

        [Fact]
        public void AdvancesWhenPlaybackStoppedAtTheEndOfTheProgramme()
        {
            var f = MakeFollower();
            FollowerRules.ApplyTrack(f, PlayingSession("episode-1", f.RuntimeTicks - FollowerRules.EndSlopTicks / 2));
            Assert.Equal(FollowerActionKind.Advance, FollowerRules.Assess(f, MakeSession(), SLOT_END).Kind);
        }

        [Fact]
        public void StopsFollowingWhenTheViewerStopsMidProgramme()
        {
            var f = MakeFollower();
            FollowerRules.ApplyTrack(f, PlayingSession("episode-1", f.RuntimeTicks / 2));
            var action = FollowerRules.Assess(f, MakeSession(), SLOT_END);
            Assert.Equal(FollowerActionKind.Drop, action.Kind);
            Assert.Equal("viewer stopped mid-programme", action.Reason);
        }

        [Fact]
        public void FallsBackToTheSlotLengthWhenTheSessionNeverReportedARuntime()
        {
            var f = MakeFollower(runtimeTicks: 0);
            f.LastPositionTicks = (SLOT_END - SLOT_START) * TICKS_PER_MS - FollowerRules.EndSlopTicks / 2;
            Assert.Equal(FollowerActionKind.Advance, FollowerRules.Assess(f, MakeSession(), SLOT_END).Kind);
        }

        [Fact]
        public void StopsFollowingWhenTheViewerStartsSomethingElse()
        {
            var f = MakeFollower();
            var action = FollowerRules.Assess(f, PlayingSession("some-movie", 0), SLOT_END);
            Assert.Equal(FollowerActionKind.Drop, action.Kind);
            Assert.Equal("viewer started something else", action.Reason);
        }

        [Fact]
        public void StopsFollowingWhenAnotherProfileTakesOverTheDevice()
        {
            var f = MakeFollower();
            var action = FollowerRules.Assess(f, MakeSession(userId: "dom"), SLOT_END);
            Assert.Equal(FollowerActionKind.Drop, action.Kind);
            Assert.Equal("another profile took over the device", action.Reason);
        }

        [Fact]
        public void ToleratesABrieflyAbsentSessionButDropsAVanishedOne()
        {
            var f = MakeFollower();
            Assert.Equal(FollowerActionKind.Missing, FollowerRules.Assess(f, null, SLOT_END).Kind);
            f.MissedPolls = FollowerRules.MaxMissedPolls - 1;
            Assert.Equal(FollowerActionKind.Drop, FollowerRules.Assess(f, null, SLOT_END).Kind);
        }

        [Fact]
        public void RecordsPositionAndRuntimeWhileTracking()
        {
            var f = MakeFollower(phase: FollowerPhase.Starting, runtimeTicks: 0, missedPolls: 2);
            FollowerRules.ApplyTrack(f, PlayingSession("episode-1", 123));
            Assert.Equal(FollowerPhase.Playing, f.Phase);
            Assert.Equal(0, f.MissedPolls);
            Assert.Equal(123, f.LastPositionTicks);
            Assert.Equal((SLOT_END - SLOT_START) * TICKS_PER_MS, f.RuntimeTicks);
        }
    }
}
