import Foundation
import Testing
@testable import AretuzaKit

let every = Set(NoticeKind.allCases)

/// A planner that has made its first read, so it notifies of what changes after it.
func primed(_ sessions: [Session], summaries: Bool = false) -> NoticePlanner {
    var p = NoticePlanner()
    _ = p.plan(Board(sessions: sessions, summariesOn: summaries), now: now, enabled: every)
    return p
}

@Suite("When to notify")
struct NoticeTests {
    @Test func theFirstReadOnlyLearnsWhatIsThere() {
        var p = NoticePlanner()
        let plan = p.plan(Board(sessions: [session("a", "asks", text: "Merge?"), session("b", "yourturn", items: ["Give the key"], cache: now + minute)]), now: now, enabled: every)
        #expect(plan.post.isEmpty && plan.withdraw.isEmpty)
        // And what was there does not notify on the next read either.
        #expect(p.plan(Board(sessions: [session("a", "asks", text: "Merge?"), session("b", "yourturn", items: ["Give the key"], cache: now + minute)]), now: now + 5000, enabled: every).post.isEmpty)
    }

    @Test func aSessionThatStartsToAskNotifiesOnce() {
        var p = primed([session("a", "working")])
        let asks = session("a", "asks", since: now, text: "I ran the tests. Shall I open the pull request?")
        let plan = p.plan(Board(sessions: [asks]), now: now + 5000, enabled: every)
        #expect(plan.post.count == 1)
        #expect(plan.post[0].title == "a asks you")
        #expect(plan.post[0].body == "Shall I open the pull request?")
        #expect(plan.post[0].sessionID == "a" && plan.post[0].kinds == [.asks])
        // The next reads: nothing again.
        #expect(p.plan(Board(sessions: [asks]), now: now + 10000, enabled: every).post.isEmpty)
    }

    @Test func aSessionThatMovesBackAndForthDoesNotNotifyAgain() {
        var p = primed([session("a", "working")])
        let turn = session("a", "yourturn", since: now, text: "Done. CI is green.")
        #expect(p.plan(Board(sessions: [turn]), now: now + 5000, enabled: every).post.map(\.title) == ["a finished a turn"])
        // It waits for its own work for a moment, then for the person again, in the same turn.
        _ = p.plan(Board(sessions: [session("a", "background", since: now)]), now: now + 10000, enabled: every)
        #expect(p.plan(Board(sessions: [turn]), now: now + 15000, enabled: every).post.isEmpty)
        // A new turn notifies again.
        _ = p.plan(Board(sessions: [session("a", "working", since: now + 20000)]), now: now + 20000, enabled: every)
        let next = p.plan(Board(sessions: [session("a", "yourturn", since: now + 60000)]), now: now + 65000, enabled: every)
        #expect(next.post.map(\.title) == ["a finished a turn"])
    }

    @Test func aNewTurnWaitsForItsSummaryToNameWhatItAsks() {
        var p = primed([session("a", "working")], summaries: true)
        let lastAt = now
        let block = Int((lastAt / 300_000).rounded(.down))
        // The turn has ended, but its summary is from when it worked: the notification waits.
        let early = session("a", "yourturn", since: now, lastAt: lastAt).with(summaryKey: "working|\(block)")
        #expect(p.plan(Board(sessions: [early], summariesOn: true), now: now + 3000, enabled: every).post.isEmpty)
        // The summary names two things: one notification with both, not one for the turn and one for the asks.
        let ready = session("a", "yourturn", since: now, items: ["Give the signing key", "Pick a region"], lastAt: lastAt).with(summaryKey: "yourturn|\(block)")
        let plan = p.plan(Board(sessions: [ready], summariesOn: true), now: now + 8000, enabled: every)
        #expect(plan.post.count == 1)
        #expect(plan.post[0].kinds == [.finished, .decision])
        #expect(plan.post[0].title == "a finished a turn")
        #expect(plan.post[0].body == "Give the signing key (and 1 more)")
        #expect(p.plan(Board(sessions: [ready], summariesOn: true), now: now + 13000, enabled: every).post.isEmpty)
    }

    @Test func aTurnWhoseSummaryDoesNotComeNotifiesAfterHalfAMinute() {
        var p = primed([session("a", "working")], summaries: true)
        let stale = session("a", "asks", since: now, text: "Shall I go on?").with(summaryKey: "working|1")
        #expect(p.plan(Board(sessions: [stale], summariesOn: true), now: now + 1000, enabled: every).post.isEmpty)
        #expect(p.plan(Board(sessions: [stale], summariesOn: true), now: now + 20000, enabled: every).post.isEmpty)
        let late = p.plan(Board(sessions: [stale], summariesOn: true), now: now + 31000, enabled: every)
        #expect(late.post.map(\.title) == ["a asks you"])
    }

    @Test func aTurnThatEndsBeforeItsSummaryComesDoesNotNotify() {
        var p = primed([session("a", "working")], summaries: true)
        let stale = session("a", "yourturn", since: now).with(summaryKey: "working|1")
        #expect(p.plan(Board(sessions: [stale], summariesOn: true), now: now + 1000, enabled: every).post.isEmpty)
        // The person answered in the terminal: it works again.
        _ = p.plan(Board(sessions: [session("a", "working", since: now + 5000)], summariesOn: true), now: now + 5000, enabled: every)
        #expect(p.plan(Board(sessions: [session("a", "working", since: now + 5000)], summariesOn: true), now: now + 40000, enabled: every).post.isEmpty)
    }

    @Test func aNewDecisionOnAWaitingSessionNotifies() {
        var p = primed([session("a", "yourturn", items: ["Give the key"])])
        let more = session("a", "yourturn", items: ["Give the key", "Pick a region"])
        let plan = p.plan(Board(sessions: [more]), now: now + 5000, enabled: every)
        #expect(plan.post.map(\.title) == ["a needs a decision from you"])
        #expect(plan.post[0].body == "Pick a region")
        #expect(p.plan(Board(sessions: [more]), now: now + 10000, enabled: every).post.isEmpty)
    }

    @Test func theSameAsksWordedAnewWhileIdleDoNotNotify() {
        var p = primed([session("a", "yourturn", items: ["Give the key"])])
        // After hours the session is idle, and its summary is written again with other words.
        let idle = session("a", "parked", items: ["Provide the key"])
        #expect(p.plan(Board(sessions: [idle]), now: now + 5000, enabled: every).post.isEmpty)
    }

    @Test func aCacheThatEndsWithinFiveMinutesNotifiesOnce() {
        var p = primed([session("a", "yourturn", cache: now + 20 * minute)])
        #expect(p.plan(Board(sessions: [session("a", "yourturn", cache: now + 20 * minute)]), now: now + 10 * minute, enabled: every).post.isEmpty)
        let soon = session("a", "yourturn", cache: now + 20 * minute)
        let plan = p.plan(Board(sessions: [soon]), now: now + 16 * minute, enabled: every)
        #expect(plan.post.map(\.title) == ["a: its cache ends in 4 min"])
        #expect(plan.post[0].kinds == [.cache])
        #expect(p.plan(Board(sessions: [soon]), now: now + 17 * minute, enabled: every).post.isEmpty)
        // A working session's cache does not notify.
        var q = primed([session("b", "working", cache: now + 2 * minute)])
        #expect(q.plan(Board(sessions: [session("b", "working", cache: now + 2 * minute)]), now: now + 1000, enabled: every).post.isEmpty)
    }

    @Test func everythingNewForOneSessionIsOneNotification() {
        var p = primed([session("a", "working"), session("b", "working")])
        let a = session("a", "asks", since: now, cache: now + 3 * minute, text: "Merge it?")
        let b = session("b", "yourturn", since: now, text: "Done.")
        let plan = p.plan(Board(sessions: [a, b]), now: now + 1000, enabled: every)
        #expect(plan.post.count == 2)
        #expect(plan.post[0].kinds == [.asks, .cache])
        #expect(plan.post[0].body == "Merge it? Its cache ends in 3 min.")
        #expect(Set(plan.post.map(\.id)).count == 2, "each notification has its own id")
    }

    @Test func aHubSessionThatAsksNotifiesOnce() {
        var p = primed([session("hub:x", "working", hub: true, name: "builder")])
        let asks = session("hub:x", "asks", since: now, items: ["Sign in to Claude in this Factory session"], hub: true, name: "builder")
        let plan = p.plan(Board(sessions: [asks]), now: now + 1000, enabled: every)
        #expect(plan.post.map(\.title) == ["builder asks you, on Widal.Factory"])
        #expect(plan.post[0].kinds == [.hub])
        #expect(plan.post[0].body == "Sign in to Claude in this Factory session")
        #expect(p.plan(Board(sessions: [asks]), now: now + 5000, enabled: every).post.isEmpty)
    }

    @Test func aKindThatIsOffNeverNotifiesNotEvenWhenItIsTurnedOnLater() {
        var p = primed([session("a", "working")])
        let turn = session("a", "yourturn", since: now)
        #expect(p.plan(Board(sessions: [turn]), now: now + 1000, enabled: [.asks]).post.isEmpty)
        #expect(p.plan(Board(sessions: [turn]), now: now + 5000, enabled: every).post.isEmpty)
        // With the turn off, a new decision still notifies when that kind is on.
        let item = session("a", "yourturn", since: now, items: ["Pick a region"])
        #expect(p.plan(Board(sessions: [item]), now: now + 9000, enabled: [.decision]).post.map(\.kinds) == [[.decision]])
    }

    @Test func aSessionThatNoLongerNeedsThePersonTakesBackItsNotifications() {
        var p = primed([session("a", "asks", text: "Merge?"), session("b", "yourturn"), session("c", "working")])
        let plan = p.plan(Board(sessions: [session("a", "working"), session("c", "working")]), now: now + 1000, enabled: every)
        #expect(Set(plan.withdraw) == ["a", "b"], "a works again, and b left the board")
        #expect(p.plan(Board(sessions: [session("a", "working"), session("c", "working")]), now: now + 5000, enabled: every).withdraw.isEmpty)
    }

    @Test func aNewSessionThatAlreadyWaitsNotifies() {
        var p = primed([])
        let plan = p.plan(Board(sessions: [session("new", "yourturn", since: now, text: "Ready.")]), now: now + 1000, enabled: every)
        #expect(plan.post.map(\.title) == ["new finished a turn"])
    }
}
