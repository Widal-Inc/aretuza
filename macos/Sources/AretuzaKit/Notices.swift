import Foundation

/// The kinds of notification, each of which the person can turn off in the menu.
public enum NoticeKind: String, CaseIterable, Sendable {
    /// A session asks a question.
    case asks
    /// A session finished its turn.
    case finished
    /// A session names something new for the person to decide or do.
    case decision
    /// The prompt cache of a session that waits for the person ends within 5 minutes.
    case cache
    /// A session on a Widal.Factory hub asks something.
    case hub

    /// The words of the setting in the menu.
    public var setting: String {
        switch self {
        case .asks: return "When a session asks you something"
        case .finished: return "When a session finishes a turn"
        case .decision: return "When a session has a new decision for you"
        case .cache: return "When a cache ends within 5 minutes"
        case .hub: return "When a Widal.Factory session asks you something"
        }
    }

    /// The order in which kinds name a notification that holds more than one.
    static let priority: [NoticeKind] = [.hub, .asks, .finished, .decision, .cache]
}

/// One notification to show.
public struct Notice: Sendable, Equatable {
    /// Unique for this notification: it is never shown twice.
    public var id: String
    /// The notifications of one session are grouped, and a click opens the board at that session.
    public var sessionID: String
    public var kinds: [NoticeKind]
    public var title: String
    public var body: String
}

/// What to do after one read of the board: the notifications to show, and the sessions whose notifications
/// are out of date because they no longer need the person.
public struct NoticePlan: Sendable, Equatable {
    public var post: [Notice] = []
    public var withdraw: [String] = []
}

/// Decides which notifications to show, from one read of the board after another.
///
/// - The first read only learns what is there: what already waited when the app started is in the menu.
/// - A session notifies when it newly starts to need the person (it asks, or finished a turn), when it
///   names a new thing to decide while it waits, when its prompt cache ends within 5 minutes while it waits,
///   and when a session on a Widal.Factory hub asks something.
/// - Each of these has a key, and a key is used once: the same notice never comes twice, even when a
///   session moves back and forth between states.
/// - Everything new for one session in one read is one notification. A finished turn waits up to
///   `summaryWait` seconds for the session's summary, so that the notification can name what it asks.
public struct NoticePlanner: Sendable {
    /// A cache that ends within this many minutes, on a session that waits for the person, notifies.
    public static let cacheMinutes: Double = 5
    /// How long a new turn waits for its summary before it notifies without it, in seconds.
    public static let summaryWait: Double = 30
    /// How long a key is kept, in seconds.
    static let keepKeys: Double = 2 * 24 * 3600

    struct Event: Sendable, Equatable {
        var kind: NoticeKind
        var key: String
        var item: Action?
        /// Only marks its key as seen: it is old news and never notifies.
        var silent = false
    }

    struct Held: Sendable {
        var events: [Event]
        var since: Double
    }

    /// Whether each session needed the person at the last read.
    private var needed: [String: Bool] = [:]
    /// The keys of notices already planned (shown, turned off, or there at the first read), with when.
    private var seen: [String: Double] = [:]
    /// New turns that wait for their summary, by session.
    private var held: [String: Held] = [:]
    private var primed = false

    public init() {}

    /// The plan for one read of the board at `now` (milliseconds since 1970), with the kinds the person keeps on.
    public mutating func plan(_ board: Board, now: Double, enabled: Set<NoticeKind>) -> NoticePlan {
        var out = NoticePlan()
        var onBoard = Set<String>()
        for s in board.sessions {
            onBoard.insert(s.id)
            let needsNow = Attention.needsYou(s)
            let before = needed[s.id]
            needed[s.id] = needsNow
            let unseen = events(s, before: before, now: now).filter { seen[$0.key] == nil }
            for e in unseen { seen[e.key] = now }
            let fresh = unseen.filter { !$0.silent }
            guard primed else { continue }

            // A session that no longer needs the person: what it held is dropped, and what was shown is out of date.
            if !needsNow {
                held[s.id] = nil
                if before == true { out.withdraw.append(s.id) }
                continue
            }
            var h = held[s.id] ?? Held(events: [], since: now)
            h.events += fresh
            if h.events.isEmpty { continue }
            let turn = h.events.contains { $0.kind == .asks || $0.kind == .finished }
            if turn && board.summariesOn && !Attention.summaryFresh(s) && now - h.since < Self.summaryWait * 1000 {
                held[s.id] = h
                continue
            }
            held[s.id] = nil
            let kinds = NoticeKind.priority.filter { k in enabled.contains(k) && h.events.contains { $0.kind == k } }
            if kinds.isEmpty { continue }
            out.post.append(notice(s, events: h.events, kinds: kinds, now: now))
        }
        // Sessions that left the board.
        for (id, was) in needed where !onBoard.contains(id) {
            if was && primed { out.withdraw.append(id) }
            needed[id] = nil
            held[id] = nil
        }
        seen = seen.filter { now - $0.value < Self.keepKeys * 1000 }
        primed = true
        return out
    }

    /// The events of one session in this read, with their keys, before the ones already seen are taken out.
    func events(_ s: Session, before: Bool?, now: Double) -> [Event] {
        let stamp = { (v: Double?) in v.map { String(Int64($0)) } ?? "none" }
        let items = { (silent: Bool) in
            Attention.openItems(s).map { Event(kind: .decision, key: "item|\(s.id)|\($0.key)", item: $0, silent: silent) }
        }
        if s.hub {
            // A hub session notifies only by its state: it asks when it waits for the person to sign in.
            guard s.state == "asks" else { return items(true) }
            return [Event(kind: .hub, key: "hub|\(s.id)|\(stamp(s.since))", silent: before == true)] + items(true)
        }
        // An idle or ended session gets its summary written again for its new state, which can word the same
        // asks anew. They are old asks: they are only marked as seen.
        guard Attention.waitStates.contains(s.state) else { return items(true) }
        // A turn notifies only when the session did not need the person at the last read. Its key is marked as
        // seen either way, so that a session that moves to another state and back does not notify again.
        var list = [Event(kind: s.state == "asks" ? .asks : .finished, key: "turn|\(s.id)|\(stamp(s.since))", silent: before == true)]
        list += items(false)
        if let until = s.cacheUntil, until > now, until - now <= Self.cacheMinutes * 60_000 {
            list.append(Event(kind: .cache, key: "cache|\(s.id)|\(stamp(until))"))
        }
        return list
    }

    func notice(_ s: Session, events: [Event], kinds: [NoticeKind], now: Double) -> Notice {
        let name = Attention.label(s)
        let first = kinds[0]
        let items = events.compactMap(\.item)
        let minutes = Attention.cacheEnds(s, now: now) ?? Int(Self.cacheMinutes)
        let title: String
        var body: String
        switch first {
        case .hub:
            title = "\(name) asks you, on Widal.Factory"
            body = Attention.what(s)
        case .asks:
            title = "\(name) asks you"
            body = items.isEmpty ? Attention.what(s) : listed(items)
        case .finished:
            title = "\(name) finished a turn"
            body = items.isEmpty ? Attention.what(s) : listed(items)
        case .decision:
            title = "\(name) needs a decision from you"
            body = listed(items)
        case .cache:
            title = "\(name): its cache ends in \(minutes) min"
            body = "Answer it before then, so that its next turn does not read everything again at the full price."
        }
        if first != .cache && kinds.contains(.cache) { body += " Its cache ends in \(minutes) min." }
        let key = events.first { $0.kind == first }?.key ?? events[0].key
        return Notice(id: key, sessionID: s.id, kinds: kinds, title: title, body: Attention.cut(body, 240))
    }

    private func listed(_ items: [Action]) -> String {
        guard let first = items.first else { return "" }
        return first.text + (items.count > 1 ? " (and \(items.count - 1) more)" : "")
    }
}
