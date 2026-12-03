import Foundation

/// The command that starts the sessions board, and how the app finds it.
public struct BoardCommand: Sendable, Equatable {
    public var executable: String
    public var arguments: [String]

    public init(executable: String, arguments: [String]) {
        self.executable = executable
        self.arguments = arguments
    }

    /// The command as a person would type it.
    public var line: String {
        ([executable] + arguments).map { $0.contains(" ") ? "\"\($0)\"" : $0 }.joined(separator: " ")
    }

    /// The words after the command that start the board without opening a browser: `ui --no-open`, and
    /// `--port <port>` when the board is not on 4777.
    public static func uiArguments(port: Int) -> [String] {
        port == 4777 ? ["ui", "--no-open"] : ["ui", "--no-open", "--port", String(port)]
    }

    /// Where the command is, in this order: the tool's own link ~/.aretuza/bin/aretuza; the link under the
    /// old name ~/.widal/bin/widal; else the checkout's cli/aretuza.mjs, run with node. `checkouts` are the
    /// folders where a checkout may be (the one the app was built from first), `path` the folders to look for
    /// node in. Nil when none is there.
    public static func find(home: String, checkouts: [String], path: [String], port: Int,
                            isExecutable: (String) -> Bool, exists: (String) -> Bool) -> BoardCommand? {
        let args = uiArguments(port: port)
        for link in ["\(home)/.aretuza/bin/aretuza", "\(home)/.widal/bin/widal"] where isExecutable(link) {
            return BoardCommand(executable: link, arguments: args)
        }
        guard let node = findNode(path: path, isExecutable: isExecutable) else { return nil }
        for dir in checkouts {
            let script = "\(dir)/cli/aretuza.mjs"
            if exists(script) { return BoardCommand(executable: node, arguments: [script] + args) }
        }
        return nil
    }

    /// The node program, from the folders of the PATH and the places where installers put it.
    public static func findNode(path: [String], isExecutable: (String) -> Bool) -> String? {
        (path + ["/opt/homebrew/bin", "/usr/local/bin"]).map { "\($0)/node" }.first(where: isExecutable)
    }

    // ---- The PATH. An app started from the Dock or at login gets a short PATH (/usr/bin:/bin:/usr/sbin:/sbin),
    // without node, claude or gh, which the board needs. So the app asks the person's login shell for its
    // PATH once, and adds the places where installers put programs.

    /// The marks around the PATH in the shell's output, which may hold other lines from the shell's start files.
    public static let pathStart = "__ARETUZA_PATH_START__"
    public static let pathEnd = "__ARETUZA_PATH_END__"

    /// The shell command that prints the PATH between the marks.
    public static var printPath: String { "printf '%s%s%s' '\(pathStart)' \"$PATH\" '\(pathEnd)'" }

    /// The PATH between the marks in the shell's output, or nil when the marks are not there.
    public static func pathFromShell(_ output: String) -> String? {
        guard let a = output.range(of: pathStart, options: .backwards),
              let b = output.range(of: pathEnd, range: a.upperBound..<output.endIndex) else { return nil }
        let path = String(output[a.upperBound..<b.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
        return path.isEmpty ? nil : path
    }

    /// The folders of the PATH for the board: the login shell's first, then the ones the app was given, then
    /// the places where installers put programs. Each folder once, in that order.
    public static func searchPath(shell: String?, inherited: String?, home: String) -> [String] {
        let common = ["\(home)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        var seen = Set<String>()
        var out: [String] = []
        let dirs = (shell ?? "").split(separator: ":").map(String.init) + (inherited ?? "").split(separator: ":").map(String.init) + common
        for d in dirs where !d.isEmpty && seen.insert(d).inserted { out.append(d) }
        return out
    }
}
