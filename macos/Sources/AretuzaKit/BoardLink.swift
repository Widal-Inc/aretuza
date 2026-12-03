import Foundation

/// The addresses of the sessions board, the same as src/ui/link.js makes them: the board at
/// http://127.0.0.1:4777/, and one session at http://127.0.0.1:4777/#s=<id>&at=<time>. The page chooses that
/// session, opens its details and scrolls to it. `at` makes the address new each time, so that a tab that
/// already shows it chooses the session again.
public enum BoardLink {
    /// The address that `aretuza ui` serves when no other port is given.
    public static let defaultBase = URL(string: "http://127.0.0.1:4777/")!

    /// The board's address with a path of "/" and nothing after it, or nil when the text is no http address.
    public static func base(_ text: String) -> URL? {
        guard var c = URLComponents(string: text.trimmingCharacters(in: .whitespaces)),
              c.scheme == "http" || c.scheme == "https", c.host != nil else { return nil }
        c.path = "/"
        c.query = nil
        c.fragment = nil
        return c.url
    }

    /// The port of the board's address: 4777 when it names none.
    public static func port(_ base: URL) -> Int {
        base.port ?? (base.scheme == "https" ? 443 : 80)
    }

    /// The API address that the app reads.
    public static func api(_ base: URL) -> URL {
        base.appendingPathComponent("api/board")
    }

    /// The address that opens the board at one session.
    public static func session(_ id: String, base: URL = defaultBase, at: Int64? = nil) -> URL {
        var hash = "s=\(encodeComponent(id))"
        if let at { hash += "&at=\(at)" }
        return URL(string: base.absoluteString + "#" + hash)!
    }

    /// The starts of the address of a tab that shows the board: under 127.0.0.1 and under localhost, as the
    /// board answers under both.
    public static func tabPrefixes(_ base: URL) -> [String] {
        let start = base.absoluteString
        var list = [start]
        if start.contains("://127.0.0.1") { list.append(start.replacingOccurrences(of: "://127.0.0.1", with: "://localhost")) }
        else if start.contains("://localhost") { list.append(start.replacingOccurrences(of: "://localhost", with: "://127.0.0.1")) }
        return list
    }

    /// A text as JavaScript's encodeURIComponent writes it: letters, digits and - _ . ! ~ * ' ( ) stay, every
    /// other character becomes %XX of its UTF-8 bytes.
    public static func encodeComponent(_ s: String) -> String {
        let keep = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()".utf8)
        var out = ""
        for b in s.utf8 {
            if keep.contains(b) { out.append(Character(Unicode.Scalar(b))) }
            else { out += String(format: "%%%02X", b) }
        }
        return out
    }
}

/// The AppleScript that finds a tab of the board in a browser, brings it to the front and, when an address is
/// given, shows that address in it. Only for browsers that let a script read and set the address of a tab:
/// Safari and the browsers built on Chromium. The script gets the address and the starts to look for as
/// arguments (`on run argv`), never inside its text. It answers "found" or "none".
public enum BrowserScript {
    public static let safari: Set<String> = ["com.apple.Safari", "com.apple.SafariTechnologyPreview"]
    public static let chromium: Set<String> = [
        "com.google.Chrome", "com.google.Chrome.beta", "com.google.Chrome.canary", "org.chromium.Chromium",
        "com.brave.Browser", "com.microsoft.edgemac", "com.vivaldi.Vivaldi",
    ]

    /// The script for the browser with this bundle id, or nil when the browser has no such script.
    public static func source(for bundleID: String) -> String? {
        if safari.contains(bundleID) { return script(bundleID, select: "set current tab of w to t") }
        if chromium.contains(bundleID) { return script(bundleID, select: "set active tab index of w to i") }
        return nil
    }

    private static func script(_ bundleID: String, select: String) -> String {
        """
        on run argv
          set wantedAddress to item 1 of argv
          set addressStarts to rest of argv
          tell application id "\(bundleID)"
            repeat with w in windows
              set n to 0
              try
                set n to count of tabs of w
              end try
              repeat with i from 1 to n
                set u to ""
                try
                  set t to tab i of w
                  set u to (URL of t) as text
                end try
                repeat with p in addressStarts
                  if u starts with (p as text) then
                    if wantedAddress is not "" then set URL of t to wantedAddress
                    \(select)
                    set index of w to 1
                    activate
                    return "found"
                  end if
                end repeat
              end repeat
            end repeat
          end tell
          return "none"
        end run
        """
    }
}
