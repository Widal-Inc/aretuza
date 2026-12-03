import AretuzaKit
import Foundation

/// The app's settings, kept in the macOS defaults of com.aretuza.code. A setting can be given for one run as
/// launch arguments, such as `open Aretuza.Code.app --args -startBoard NO -notify NO`, without changing
/// what is kept.
enum Settings {
    /// The board's address, http://127.0.0.1:4777 unless set with `defaults write com.aretuza.code boardAddress <address>`.
    static let boardAddress = "boardAddress"
    /// Whether the app starts the board when it does not answer.
    static let startBoard = "startBoard"
    /// Whether the app shows notifications at all.
    static let notify = "notify"

    static func kindKey(_ kind: NoticeKind) -> String { "notify.\(kind.rawValue)" }

    static func register() {
        var defaults: [String: Any] = [boardAddress: BoardLink.defaultBase.absoluteString, startBoard: true, notify: true]
        for kind in NoticeKind.allCases { defaults[kindKey(kind)] = true }
        UserDefaults.standard.register(defaults: defaults)
    }

    static var base: URL {
        BoardLink.base(UserDefaults.standard.string(forKey: boardAddress) ?? "") ?? BoardLink.defaultBase
    }

    static var startsBoard: Bool {
        get { UserDefaults.standard.bool(forKey: startBoard) }
        set { UserDefaults.standard.set(newValue, forKey: startBoard) }
    }

    static var notifies: Bool {
        get { UserDefaults.standard.bool(forKey: notify) }
        set { UserDefaults.standard.set(newValue, forKey: notify) }
    }

    static func kindOn(_ kind: NoticeKind) -> Bool { UserDefaults.standard.bool(forKey: kindKey(kind)) }
    static func setKind(_ kind: NoticeKind, on: Bool) { UserDefaults.standard.set(on, forKey: kindKey(kind)) }

    /// The kinds of notification to show now: none while notifications are off.
    static var enabledKinds: Set<NoticeKind> {
        notifies ? Set(NoticeKind.allCases.filter(kindOn)) : []
    }

    static var version: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "(not built as an app)"
    }
}

/// Now, in milliseconds since 1970, as the board gives its times.
func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }
