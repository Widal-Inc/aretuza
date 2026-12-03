import AppKit
import AretuzaKit
import UserNotifications

/// Shows the notifications that the planner decides on, and says when one is clicked.
@MainActor
protocol Notifier: AnyObject {
    /// Called with the session's id when the person clicks a notification.
    var onOpen: ((String?) -> Void)? { get set }
    /// Whether macOS lets the app show notifications: nil until it is known.
    var allowed: Bool? { get }
    func askPermission()
    func checkPermission()
    func post(_ notice: Notice)
    func withdraw(sessions: [String])
}

/// The notifications of macOS. They need the app to run from its bundle, with its bundle id.
@MainActor
final class SystemNotifier: NSObject, Notifier, UNUserNotificationCenterDelegate {
    var onOpen: ((String?) -> Void)?
    private(set) var allowed: Bool?

    /// Whether this process is an app with a bundle id, which the notification centre needs.
    static var available: Bool {
        Bundle.main.bundleIdentifier != nil && Bundle.main.bundleURL.pathExtension == "app"
    }

    override init() {
        super.init()
        UNUserNotificationCenter.current().delegate = self
    }

    /// Asks once: macOS shows its question only the first time, and answers with the person's choice after that.
    func askPermission() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in
            Task { @MainActor in self.allowed = granted }
        }
    }

    func checkPermission() {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let status = settings.authorizationStatus
            let ok = status == .authorized || status == .provisional
            let known = status != .notDetermined
            Task { @MainActor in self.allowed = known ? ok : nil }
        }
    }

    func post(_ notice: Notice) {
        let content = UNMutableNotificationContent()
        content.title = notice.title
        content.body = notice.body
        // The notifications of one session are grouped, and a click opens the board at that session.
        content.threadIdentifier = notice.sessionID
        content.userInfo = ["session": notice.sessionID]
        content.sound = .default
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: notice.id, content: content, trigger: nil)) { error in
            if let error { NSLog("Aretuza.Code: the notification was not shown: %@", error.localizedDescription) }
        }
    }

    /// Takes away the notifications of sessions that no longer need the person: they are out of date.
    func withdraw(sessions: [String]) {
        let ids = Set(sessions)
        UNUserNotificationCenter.current().getDeliveredNotifications { list in
            let old = list.filter { ids.contains($0.request.content.threadIdentifier) }.map(\.request.identifier)
            if !old.isEmpty { UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: old) }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping () -> Void) {
        let id = response.notification.request.content.userInfo["session"] as? String
        Task { @MainActor in self.onOpen?(id) }
        completionHandler()
    }

    /// The app has no window to be in front of, so a notification shows as a banner at any time.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }
}

/// No notifications: for a run outside an app bundle, such as `swift run`. It writes what it would show.
@MainActor
final class QuietNotifier: Notifier {
    var onOpen: ((String?) -> Void)?
    let allowed: Bool? = false
    func askPermission() {}
    func checkPermission() {}
    func post(_ notice: Notice) { print("Would notify: \(notice.title): \(notice.body)") }
    func withdraw(sessions: [String]) {}
}
