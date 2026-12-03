import Foundation

/// Which sessions need the person, in which order, and in which words. The same rules as the board's page
/// (src/ui/decisions.js and src/ui/words.js), so that the menu and the board agree.
public enum Attention {
    /// The states in which a session waits for its person: it asks a question, or it finished its turn.
    public static let waitStates: Set<String> = ["asks", "yourturn"]
    /// A prompt cache that ends within this many minutes moves its session up, and shows on its line.
    public static let cacheSoonMinutes = 60

    /// The things a session asks of the person that are not answered yet.
    public static func openItems(_ s: Session) -> [Action] {
        s.actions.filter { !$0.done }
    }

    /// A session needs its person when it asks a question or finished its turn, and also when it has been idle
    /// for hours with things still open for them. A session on a Widal.Factory hub counts only by its state.
    public static func needsYou(_ s: Session) -> Bool {
        if waitStates.contains(s.state) { return true }
        return !s.hub && s.state == "parked" && !openItems(s).isEmpty
    }

    /// A session that asks a question in its last message but has no item to answer yet.
    static func asksWithoutItems(_ s: Session) -> Bool {
        !s.hub && s.state == "asks" && openItems(s).isEmpty
    }

    /// How many open decisions the board counts: each open item, or one for a question with no items.
    public static func decisionCount(_ sessions: [Session]) -> Int {
        sessions.reduce(0) { n, s in
            let open = openItems(s).count
            return n + (open > 0 ? open : asksWithoutItems(s) ? 1 : 0)
        }
    }

    /// Minutes until the prompt cache of a session ends (at least 1 while it lasts), or nil when it ended or is not known.
    public static func cacheEnds(_ s: Session, now: Double) -> Int? {
        guard let until = s.cacheUntil, until > now else { return nil }
        return Int(((until - now) / 60_000).rounded(.up))
    }

    private static let rank: [String: Int] = ["asks": 0, "yourturn": 1, "parked": 2, "background": 3, "ended": 4]

    /// Whether `a` comes before `b`: a question first; then the session whose prompt cache ends soonest, when
    /// it ends within an hour; then a finished turn before a session idle for hours; then the longest wait.
    public static func comesFirst(_ a: Session, _ b: Session, now: Double) -> Bool {
        let qa = a.state == "asks" ? 0 : 1, qb = b.state == "asks" ? 0 : 1
        if qa != qb { return qa < qb }
        let wa = warmUntil(a, now: now), wb = warmUntil(b, now: now)
        if wa != wb { return wa < wb }
        let ra = rank[a.state] ?? 9, rb = rank[b.state] ?? 9
        if ra != rb { return ra < rb }
        return (a.since ?? 0) < (b.since ?? 0)
    }

    private static func warmUntil(_ s: Session, now: Double) -> Double {
        guard let m = cacheEnds(s, now: now), m <= cacheSoonMinutes, let until = s.cacheUntil else { return .infinity }
        return until
    }

    /// The sessions that need the person, the most urgent first.
    public static func needing(_ sessions: [Session], now: Double) -> [Session] {
        sessions.filter(needsYou).sorted { comesFirst($0, $1, now: now) }
    }

    /// The name of a session: the name it was given, else its folder, else the start of its id.
    public static func label(_ s: Session) -> String {
        s.name ?? s.project ?? String(s.id.prefix(8))
    }

    /// The state of a session in the board's words. An idle session with things still open says so.
    public static func stateWord(_ s: Session) -> String {
        if s.state == "parked" && !openItems(s).isEmpty && !s.hub { return "Idle, waits for you" }
        switch s.state {
        case "asks": return "Asks you"
        case "yourturn": return "Your turn"
        case "working": return "Working"
        case "background": return "Waiting on its own work"
        case "parked": return "Idle"
        case "ended": return "Ended"
        default: return s.state
        }
    }

    /// How long ago a time was, in short words: "just now", "12 min", "3 h 5 min", "2 d 4 h".
    public static func ago(_ ms: Double?, now: Double) -> String {
        guard let ms, ms > 0 else { return "" }
        let m = max(0, Int(((now - ms) / 60_000 + 0.5).rounded(.down)))  // as Math.round
        if m < 1 { return "just now" }
        if m < 60 { return "\(m) min" }
        let h = m / 60
        if h < 24 { return "\(h) h \(m % 60) min" }
        return "\(h / 24) d \(h % 24) h"
    }

    /// One line on a session that needs the person: its state, how long, and its cache when it ends within the hour.
    public static func stateLine(_ s: Session, now: Double) -> String {
        var parts = [stateWord(s)]
        let since = ago(s.since ?? s.lastAt, now: now)
        if !since.isEmpty { parts[0] += ", \(since)" }
        if needsYou(s), let m = cacheEnds(s, now: now), m <= cacheSoonMinutes { parts.append("cache ends in \(m) min") }
        return parts.joined(separator: " · ")
    }

    /// What the session needs, in a few words: its first open item, else the questions or the last sentences
    /// of its last message, as the board's speech bubble says it.
    public static func what(_ s: Session) -> String {
        let open = openItems(s)
        if let first = open.first { return first.text + (open.count > 1 ? " (and \(open.count - 1) more)" : "") }
        let text = s.lastText ?? ""
        let q = questions(text, max: 2).joined(separator: " ")
        if !q.isEmpty { return q }
        let last = lastSentences(text, limit: 160)
        if !last.isEmpty { return last }
        return s.state == "asks" ? "Asks you something" : "Finished a turn"
    }

    /// Whether the summary of a session was written for the state it is in now (the board's summaryKey).
    public static func summaryFresh(_ s: Session) -> Bool {
        guard let key = s.summaryKey else { return false }
        let block = Int(((s.lastAt ?? 0) / 300_000).rounded(.down))
        return key == "\(s.state)|\(block)"
    }

    // ---- The sentences of a message, as the board reads them.

    /// A message as plain text: no code blocks, no markdown marks, one space between words.
    public static func plainText(_ t: String) -> String {
        var s = t
        s = replace(s, "```[\\s\\S]*?```", " ")
        s = replace(s, "`([^`]*)`", "$1")
        s = replace(s, "\\*\\*([^*]*)\\*\\*", "$1")
        s = replace(s, "(?m)^\\s*([-*]|\\d+[.)])\\s+", "")
        s = replace(s, "(?m)^#+\\s*", "")
        s = replace(s, "\\[([^\\]]*)\\]\\([^)]*\\)", "$1")
        s = s.replacingOccurrences(of: "|", with: " ")
        s = replace(s, "\\s+", " ")
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The sentences of a text. A full stop inside an address or a number does not end a sentence.
    public static func sentences(_ t: String) -> [String] {
        let plain = plainText(t)
        guard let re = try? NSRegularExpression(pattern: "(?<=[.!?])\\s+(?=[^a-z])") else { return [plain] }
        let ns = plain as NSString
        var out: [String] = []
        var start = 0
        for m in re.matches(in: plain, range: NSRange(location: 0, length: ns.length)) {
            out.append(ns.substring(with: NSRange(location: start, length: m.range.location - start)))
            start = m.range.location + m.range.length
        }
        out.append(ns.substring(from: start))
        return out.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    /// The questions a message asks, each once, in order: the last `max` of them.
    public static func questions(_ t: String, max: Int = 4) -> [String] {
        var seen = Set<String>()
        var out: [String] = []
        for s in sentences(t) where s.count > 3 && s.range(of: "\\?[\"')\\]]*$", options: .regularExpression) != nil {
            if seen.insert(s).inserted { out.append(s) }
        }
        return Array(out.suffix(max))
    }

    /// The last sentences of a message, at most `limit` characters.
    public static func lastSentences(_ t: String, limit: Int = 220) -> String {
        let all = sentences(t)
        var out: [String] = []
        for s in all.reversed() {
            if !out.isEmpty && ([s] + out).joined(separator: " ").count > limit { break }
            out.insert(s, at: 0)
        }
        let line = out.joined(separator: " ")
        return line.count > limit ? cut(line, limit) : line
    }

    /// A text of at most `limit` characters, cut at a word and ended with "…".
    public static func cut(_ t: String, _ limit: Int) -> String {
        guard t.count > limit else { return t }
        var s = String(t.prefix(limit - 1))
        if let space = s.lastIndex(of: " "), s.distance(from: s.startIndex, to: space) > limit / 2 { s = String(s[..<space]) }
        return s + "…"
    }

    private static func replace(_ s: String, _ pattern: String, _ with: String) -> String {
        s.replacingOccurrences(of: pattern, with: with, options: .regularExpression)
    }
}
