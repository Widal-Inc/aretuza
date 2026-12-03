import AppKit
import AretuzaKit

/// Starts the sessions board when it does not answer, as a child of the app that stops when the app quits.
/// It runs `aretuza ui --no-open` (see BoardCommand.find), with the PATH of the person's login shell, so the
/// board finds node, claude and gh as it does in a terminal. What the board prints goes to
/// ~/Library/Logs/Aretuza.Code/board.log.
@MainActor
final class BoardRunner {
    enum Phase: Equatable {
        /// The app has not looked for the command yet.
        case looking
        /// Nothing started.
        case idle
        /// The app started the board, and it runs.
        case running
        /// The board the app started stopped, with the last line it printed.
        case failed(String)
        /// No command to start the board was found.
        case missing
    }

    private(set) var phase: Phase = .looking
    private(set) var command: BoardCommand?
    /// The PATH for the board: the login shell's, and the places where installers put programs.
    private var path: [String] = []
    private var process: Process?
    private var lastStart: Date?
    private var failures = 0
    private var stopping = false

    /// After this many failed starts in a row, the app starts the board again only when asked in the menu.
    static let maxFailures = 3
    /// The shortest time between two starts, in seconds.
    static let pause: TimeInterval = 20

    static var logFile: URL {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Aretuza.Code/board.log")
    }

    /// Whether the board that runs now is the app's own child.
    var ownsBoard: Bool { process?.isRunning == true }
    /// Whether the app gave up starting the board on its own.
    var gaveUp: Bool { failures >= Self.maxFailures }

    /// Finds the command, with the login shell's PATH. The shell is asked away from the main thread.
    func prepare(port: Int) async {
        let found = await Task.detached { Self.findCommand(port: port) }.value
        command = found.command
        path = found.path
        if phase == .looking { phase = found.command == nil ? .missing : .idle }
    }

    /// The board answered: whatever failed before is over.
    func boardAnswers() {
        failures = 0
        if case .failed = phase { phase = ownsBoard ? .running : .idle }
    }

    /// Starts the board, unless it was started a moment ago, it runs already, or the app gave up.
    func startIfNeeded() {
        guard !ownsBoard, !gaveUp else { return }
        if let last = lastStart, Date().timeIntervalSince(last) < Self.pause { return }
        start()
    }

    /// Starts the board now (the menu's Start the board).
    func start() {
        guard let command, !ownsBoard else { return }
        failures = min(failures, Self.maxFailures - 1)
        lastStart = Date()
        stopping = false
        let p = Process()
        p.executableURL = URL(fileURLWithPath: command.executable)
        p.arguments = command.arguments
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = path.joined(separator: ":")
        p.environment = env
        p.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        p.standardInput = FileHandle.nullDevice
        if let log = Self.openLog() {
            p.standardOutput = log
            p.standardError = log
        } else {
            p.standardOutput = FileHandle.nullDevice
            p.standardError = FileHandle.nullDevice
        }
        p.terminationHandler = { ended in
            let code = ended.terminationStatus
            Task { @MainActor in self.ended(code) }
        }
        do {
            try p.run()
            process = p
            phase = .running
        } catch {
            failures += 1
            phase = .failed("The board could not start: \(error.localizedDescription)")
        }
    }

    /// Stops the board the app started, and waits up to two seconds for it to end.
    func stop() {
        guard let p = process, p.isRunning else { return }
        stopping = true
        p.terminate()
        let deadline = Date().addingTimeInterval(2)
        while p.isRunning && Date() < deadline { usleep(50_000) }
        if p.isRunning { kill(p.processIdentifier, SIGKILL) }
        process = nil
        phase = .idle
    }

    private func ended(_ code: Int32) {
        process = nil
        if stopping { phase = .idle; return }
        failures += 1
        let last = Self.lastLogLine() ?? "it printed nothing"
        phase = .failed("The board stopped (exit code \(code)): \(last)")
    }

    // ---- The command and its PATH.

    /// The command that starts the board, and the PATH to run it with.
    nonisolated static func findCommand(port: Int) -> (command: BoardCommand?, path: [String], fromShell: Bool) {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let shell = loginShellPath()
        let search = BoardCommand.searchPath(shell: shell, inherited: ProcessInfo.processInfo.environment["PATH"], home: home)
        let fm = FileManager.default
        let command = BoardCommand.find(home: home, checkouts: checkouts(), path: search, port: port,
                                        isExecutable: { fm.isExecutableFile(atPath: $0) }, exists: { fm.fileExists(atPath: $0) })
        return (command, search, shell != nil)
    }

    /// The folders where a checkout of the tool may be, for a board started from it: the one the app was built
    /// from (a local build writes it into Info.plist), and the folder above dist/ when the app is in a checkout.
    nonisolated static func checkouts() -> [String] {
        var list: [String] = []
        if let built = Bundle.main.object(forInfoDictionaryKey: "AretuzaCheckout") as? String, !built.isEmpty { list.append(built) }
        let above = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent().path
        if !list.contains(above) { list.append(above) }
        return list
    }

    /// The PATH of the person's login shell, as a terminal has it. The shell gets 5 seconds; what its start
    /// files print besides is ignored.
    nonisolated static func loginShellPath() -> String? {
        let shell = ProcessInfo.processInfo.environment["SHELL"].flatMap { $0.isEmpty ? nil : $0 } ?? "/bin/zsh"
        let p = Process()
        p.executableURL = URL(fileURLWithPath: shell)
        p.arguments = ["-ilc", BoardCommand.printPath]
        let out = Pipe()
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        p.standardInput = FileHandle.nullDevice
        let collected = Collected()
        out.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            // An empty read is the end of the output.
            if chunk.isEmpty { handle.readabilityHandler = nil } else { collected.add(chunk) }
        }
        let done = DispatchSemaphore(value: 0)
        p.terminationHandler = { _ in done.signal() }
        do { try p.run() } catch { return nil }
        if done.wait(timeout: .now() + 5) == .timedOut { p.terminate() }
        // A program that the start files left running may keep the pipe open: read what came, and stop there.
        usleep(100_000)
        out.fileHandleForReading.readabilityHandler = nil
        return BoardCommand.pathFromShell(String(decoding: collected.data, as: UTF8.self))
    }

    private static func openLog() -> FileHandle? {
        let file = logFile
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard FileManager.default.createFile(atPath: file.path, contents: nil) else { return nil }
        return try? FileHandle(forWritingTo: file)
    }

    private static func lastLogLine() -> String? {
        guard let text = try? String(contentsOf: logFile, encoding: .utf8) else { return nil }
        return text.split(whereSeparator: \.isNewline).last.map { Attention.cut(String($0), 160) }
    }
}

/// Bytes that come in on another thread, kept under a lock.
final class Collected: @unchecked Sendable {
    private let lock = NSLock()
    private var bytes = Data()

    func add(_ d: Data) {
        lock.lock()
        bytes.append(d)
        lock.unlock()
    }

    var data: Data {
        lock.lock()
        defer { lock.unlock() }
        return bytes
    }
}
