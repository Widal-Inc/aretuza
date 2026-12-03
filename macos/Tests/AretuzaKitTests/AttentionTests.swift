import Foundation
import Testing
@testable import AretuzaKit

// Made-up sessions only. A time is in milliseconds since 1970, as the board gives it.
let now: Double = 1_796_000_000_000
let minute: Double = 60_000

func session(_ id: String, _ state: String, since: Double = now - 5 * minute, items: [String] = [], done: [String] = [],
             cache: Double? = nil, text: String? = nil, hub: Bool = false, name: String? = nil, summaryKey: String? = nil,
             lastAt: Double? = nil) -> Session {
    Session(id: id, state: state, since: since, lastAt: lastAt ?? since, name: name ?? id, project: "proj",
            hub: hub, actions: items.map { Action(key: "k-\($0)", text: $0) } + done.map { Action(key: "k-\($0)", text: $0, done: true) },
            cacheUntil: cache, lastText: text, summaryKey: summaryKey)
}

@Suite("Which sessions need the person")
struct AttentionTests {
    @Test func needsYouFollowsTheBoard() {
        #expect(Attention.needsYou(session("a", "asks")))
        #expect(Attention.needsYou(session("b", "yourturn")))
        #expect(!Attention.needsYou(session("c", "working")))
        #expect(!Attention.needsYou(session("d", "background")))
        #expect(!Attention.needsYou(session("e", "ended", items: ["Give the key"])))
        // Idle for hours still needs the person while something is open for them, but not a hub session.
        #expect(Attention.needsYou(session("f", "parked", items: ["Give the key"])))
        #expect(!Attention.needsYou(session("g", "parked", done: ["Give the key"])))
        #expect(!Attention.needsYou(session("h", "parked", items: ["Sign in"], hub: true)))
        #expect(Attention.needsYou(session("i", "asks", hub: true)))
    }

    @Test func theMostUrgentComesFirst() {
        let list = [
            session("parked", "parked", since: now - 300 * minute, items: ["x"]),
            session("turn-old", "yourturn", since: now - 50 * minute),
            session("turn-new", "yourturn", since: now - 2 * minute),
            session("turn-cache", "yourturn", since: now - 1 * minute, cache: now + 8 * minute),
            session("asks", "asks", since: now - 1 * minute),
            session("working", "working"),
        ]
        let ids = Attention.needing(list, now: now).map(\.id)
        // A question first; then the cache that ends within the hour; then a finished turn before one idle
        // for hours; the longest wait first among equals. A working session is not there.
        #expect(ids == ["asks", "turn-cache", "turn-old", "turn-new", "parked"])
    }

    @Test func theDecisionCountIsTheBoards() {
        let list = [
            session("a", "yourturn", items: ["one", "two"], done: ["three"]),
            session("b", "asks", text: "Shall I merge it?"),  // a question with no item counts once
            session("c", "asks", text: "Waits for you to sign in.", hub: true),  // a hub session without items: none
            session("d", "working"),
        ]
        #expect(Attention.decisionCount(list) == 3)
        #expect(Attention.decisionCount([]) == 0)
    }

    @Test func whatASessionNeedsInAFewWords() {
        #expect(Attention.what(session("a", "yourturn", items: ["Give the signing key", "Pick a region"])) == "Give the signing key (and 1 more)")
        let ask = session("b", "asks", text: "I ran the tests. All pass on main. Shall I open the pull request now?")
        #expect(Attention.what(ask) == "Shall I open the pull request now?")
        let done = session("c", "yourturn", text: "Merged it. **CI is green** on `main`.")
        #expect(Attention.what(done) == "Merged it. CI is green on main.")
        #expect(Attention.what(session("d", "asks")) == "Asks you something")
        #expect(Attention.what(session("e", "yourturn")) == "Finished a turn")
    }

    @Test func aFullStopInAnAddressEndsNoSentence() {
        #expect(Attention.sentences("See code.widal.com for it. Then go on.") == ["See code.widal.com for it.", "Then go on."])
        #expect(Attention.questions("Is it A? Or B? Or C?", max: 2) == ["Or B?", "Or C?"])
    }

    @Test func theStateLineSaysHowLongAndTheCache() {
        let s = session("a", "yourturn", since: now - 12 * minute, cache: now + 4 * minute + 1)
        #expect(Attention.stateLine(s, now: now) == "Your turn, 12 min · cache ends in 5 min")
        #expect(Attention.stateLine(session("b", "parked", since: now - 185 * minute, items: ["x"]), now: now) == "Idle, waits for you, 3 h 5 min")
        #expect(Attention.ago(now - 20_000, now: now) == "just now" && Attention.ago(now - 30_000, now: now) == "1 min")
        #expect(Attention.ago(now - 3 * 24 * 60 * minute, now: now) == "3 d 0 h")
    }

    @Test func aSummaryIsFreshForTheStateItWasWrittenFor() {
        let lastAt = now - 2 * minute
        let block = Int((lastAt / 300_000).rounded(.down))
        #expect(Attention.summaryFresh(session("a", "yourturn", lastAt: lastAt).with(summaryKey: "yourturn|\(block)")))
        #expect(!Attention.summaryFresh(session("a", "yourturn", lastAt: lastAt).with(summaryKey: "working|\(block)")))
        #expect(!Attention.summaryFresh(session("a", "yourturn", lastAt: lastAt)))
    }

    @Test func theLabelIsTheNameElseTheFolderElseTheId() {
        #expect(Attention.label(Session(id: "1234567890", state: "asks", name: "shop-api", project: "shop")) == "shop-api")
        #expect(Attention.label(Session(id: "1234567890", state: "asks", project: "shop")) == "shop")
        #expect(Attention.label(Session(id: "1234567890", state: "asks")) == "12345678")
    }
}

extension Session {
    func with(summaryKey: String) -> Session {
        var s = self
        s.summaryKey = summaryKey
        return s
    }
}

@Suite("Reading the board")
struct BoardReadTests {
    @Test func readsWhatTheBoardAnswersAndSkipsWhatItDoesNotKnow() throws {
        let json = """
        {"at": 1796000000000, "summaries": {"on": true}, "hub": {"connected": true, "error": null},
         "limits": {}, "sessions": [
          {"id": "s1", "agent": "Claude Code", "state": "asks", "since": 1795999700000, "lastAt": "1795999700000",
           "name": null, "project": "shop-api", "cacheUntil": 1796000240000, "lastText": "Shall I merge?",
           "actions": [{"key": "abc", "text": "Say whether to merge", "done": false}, {"text": "Old", "done": true}],
           "summary": {"key": "asks|5986665", "now": "waits"}, "extra": [1, 2]},
          {"id": "hub:x", "agent": "Widal.Factory", "hub": true, "state": "asks", "since": null},
          {"state": "working"},
          "not a session"
         ]}
        """
        let b = try Board.read(Data(json.utf8))
        #expect(b.summariesOn && b.hubConnected && b.hubError == nil)
        #expect(b.sessions.map(\.id) == ["s1", "hub:x"])
        let s = b.sessions[0]
        #expect(s.name == nil && s.project == "shop-api" && s.since == 1_795_999_700_000 && s.lastAt == 1_795_999_700_000)
        #expect(s.actions == [Action(key: "abc", text: "Say whether to merge"), Action(key: "Old", text: "Old", done: true)])
        #expect(s.summaryKey == "asks|5986665" && s.cacheUntil == 1_796_000_240_000)
        #expect(b.sessions[1].hub && b.sessions[1].since == nil)
        #expect(throws: Board.ReadError.notABoard) { try Board.read(Data("{\"error\": \"not found\"}".utf8)) }
    }
}
