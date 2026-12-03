import AretuzaKit
import Foundation

/// `AretuzaCode --check`: reads the board once and prints what the menu would show, with the address of each
/// session, and the command the app would start the board with. It starts nothing, shows no notification,
/// and changes no setting. It ends with 0 when the board answered, and 1 when it did not.
enum Check {
    static func run() -> Int32 {
        Settings.register()
        let base = Settings.base
        print("Aretuza.Code \(Settings.version), board at \(base.absoluteString)")
        let answer = Locked<Result<Board, Error>?>(nil)
        let done = DispatchSemaphore(value: 0)
        Task.detached {
            do { answer.set(.success(try await AppDelegate.fetch(BoardLink.api(base)))) } catch { answer.set(.failure(error)) }
            done.signal()
        }
        _ = done.wait(timeout: .now() + 20)
        var ok = false
        switch answer.value {
        case .success(let b):
            ok = true
            let now = nowMs()
            let list = Attention.needing(b.sessions, now: now)
            print("\(b.sessions.count) sessions, \(list.count) need you, \(Attention.decisionCount(b.sessions)) open decisions.")
            for s in list {
                print("- \(Attention.label(s)) · \(Attention.stateLine(s, now: now))")
                print("  \(Attention.cut(Attention.what(s), 120))")
                print("  \(BoardLink.session(s.id, base: base).absoluteString)")
            }
        case .failure(let error):
            print("The board does not answer: \(error.localizedDescription)")
        case nil:
            print("The board did not answer in 20 seconds.")
        }
        let found = BoardRunner.findCommand(port: BoardLink.port(base))
        if let command = found.command {
            print("When the board does not answer, the app starts it with: \(command.line)")
        } else {
            print("No aretuza command was found: the app cannot start the board, and its menu says so.")
        }
        let node = BoardCommand.findNode(path: found.path) { FileManager.default.isExecutableFile(atPath: $0) }
        print("The board's PATH \(found.fromShell ? "comes from your login shell" : "could not be read from your login shell, so it is the common folders only"), and node is \(node ?? "not on it").")
        return ok ? 0 : 1
    }
}

/// A value set on one thread and read on another, under a lock.
final class Locked<T: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: T

    init(_ value: T) { stored = value }

    func set(_ value: T) {
        lock.lock()
        stored = value
        lock.unlock()
    }

    var value: T {
        lock.lock()
        defer { lock.unlock() }
        return stored
    }
}
