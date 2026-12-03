import Foundation

/// One read of the sessions board: what `GET /api/board` answers. Only the fields the menu bar app uses are
/// kept. The reading is lenient: a field that is missing or of another type is left empty, so that a newer
/// board with more fields, or an older one with fewer, still reads.
public struct Board: Sendable, Equatable {
    public var sessions: [Session]
    /// Whether the board writes summaries now. The summaries name what a session asks of the person.
    public var summariesOn: Bool
    /// Whether this computer is linked to a Widal.Factory hub, and why the hub could not be read, if so.
    public var hubConnected: Bool
    public var hubError: String?

    public init(sessions: [Session], summariesOn: Bool = false, hubConnected: Bool = false, hubError: String? = nil) {
        self.sessions = sessions
        self.summariesOn = summariesOn
        self.hubConnected = hubConnected
        self.hubError = hubError
    }

    public enum ReadError: Error, Equatable {
        case notABoard
    }

    /// Reads the JSON text of `GET /api/board`.
    public static func read(_ data: Data) throws -> Board {
        guard let top = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = top["sessions"] as? [Any] else { throw ReadError.notABoard }
        let sessions = list.compactMap { ($0 as? [String: Any]).flatMap(Session.init(json:)) }
        let summaries = top["summaries"] as? [String: Any]
        let hub = top["hub"] as? [String: Any]
        return Board(
            sessions: sessions,
            summariesOn: flag(summaries?["on"]),
            hubConnected: flag(hub?["connected"]),
            hubError: text(hub?["error"])
        )
    }
}

/// One thing a session asks of the person, from its summary or its last message.
public struct Action: Sendable, Equatable {
    public var key: String
    public var text: String
    /// Whether the person answered it on the board.
    public var done: Bool

    public init(key: String, text: String, done: Bool = false) {
        self.key = key
        self.text = text
        self.done = done
    }
}

/// One agent session on the board: on this computer, or on a Widal.Factory hub.
public struct Session: Sendable, Equatable {
    public var id: String
    public var agent: String?
    /// working, asks, yourturn, background, parked or ended.
    public var state: String
    /// When the session came into its state, in milliseconds since 1970.
    public var since: Double?
    /// When the session last did something, in milliseconds since 1970.
    public var lastAt: Double?
    public var name: String?
    public var project: String?
    public var title: String?
    /// A session on a Widal.Factory hub.
    public var hub: Bool
    public var actions: [Action]
    /// When the session's prompt cache ends, in milliseconds since 1970.
    public var cacheUntil: Double?
    /// The start of the session's last message.
    public var lastText: String?
    /// The key of the session's summary: it is up to date when it matches the session's state now.
    public var summaryKey: String?

    public init(id: String, agent: String? = nil, state: String, since: Double? = nil, lastAt: Double? = nil,
                name: String? = nil, project: String? = nil, title: String? = nil, hub: Bool = false,
                actions: [Action] = [], cacheUntil: Double? = nil, lastText: String? = nil, summaryKey: String? = nil) {
        self.id = id
        self.agent = agent
        self.state = state
        self.since = since
        self.lastAt = lastAt
        self.name = name
        self.project = project
        self.title = title
        self.hub = hub
        self.actions = actions
        self.cacheUntil = cacheUntil
        self.lastText = lastText
        self.summaryKey = summaryKey
    }

    init?(json o: [String: Any]) {
        guard let id = text(o["id"]), let state = text(o["state"]) else { return nil }
        let actions = (o["actions"] as? [Any] ?? []).compactMap { item -> Action? in
            guard let a = item as? [String: Any], let t = text(a["text"]) else { return nil }
            return Action(key: text(a["key"]) ?? t, text: t, done: flag(a["done"]))
        }
        self.init(
            id: id, agent: text(o["agent"]), state: state, since: number(o["since"]), lastAt: number(o["lastAt"]),
            name: text(o["name"]), project: text(o["project"]), title: text(o["title"]), hub: flag(o["hub"]),
            actions: actions, cacheUntil: number(o["cacheUntil"]), lastText: text(o["lastText"]),
            summaryKey: text((o["summary"] as? [String: Any])?["key"])
        )
    }
}

// A value as text, a number or a yes or no, or nothing when it is of another type.
func text(_ v: Any?) -> String? {
    guard let s = v as? String, !s.isEmpty else { return nil }
    return s
}

func number(_ v: Any?) -> Double? {
    if let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() { return n.doubleValue }
    if let s = v as? String { return Double(s) }
    return nil
}

func flag(_ v: Any?) -> Bool {
    if let n = v as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() { return n.boolValue }
    return false
}
