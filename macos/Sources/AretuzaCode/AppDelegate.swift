import AppKit
import AretuzaKit
import ServiceManagement

/// The app: an icon in the menu bar with the number of open decisions, a menu with the sessions that need the
/// person, and notifications. It reads the board every few seconds, and starts it when it does not answer.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    /// How often the app reads the board, in seconds. The board's own page reads it every 3 seconds.
    static let interval: TimeInterval = 5
    /// The most sessions the menu lists; the rest are on the board.
    static let menuSessions = 10

    private var statusItem: NSStatusItem?
    private let menu = NSMenu()
    private var notifier: Notifier = QuietNotifier()
    private let runner = BoardRunner()
    private var planner = NoticePlanner()
    private var board: Board?
    /// Why the last reads failed, and how many failed in a row.
    private var problem: String?
    private var misses = 0
    /// Whether the board seemed to run but answered too slowly, rather than not at all.
    private var slow = false
    private var reading = false
    private var timer: Timer?

    func applicationWillFinishLaunching(_ notification: Notification) {
        Settings.register()
        // The notification centre's delegate is set before launch ends, so a click that starts the app is not lost.
        if SystemNotifier.available { notifier = SystemNotifier() }
        notifier.onOpen = { [weak self] id in self?.openBoard(at: id) }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.image = MenuIcon.image()
        item.button?.imagePosition = .imageLeading
        item.button?.toolTip = "Aretuza.Code"
        menu.delegate = self
        item.menu = menu
        statusItem = item
        if Settings.notifies { notifier.askPermission() }
        Task {
            await runner.prepare(port: BoardLink.port(Settings.base))
            read()
        }
        read()
        let t = Timer(timeInterval: Self.interval, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.read() }
        }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    func applicationWillTerminate(_ notification: Notification) {
        runner.stop()
    }

    // ---- Reading the board

    private func read() {
        guard !reading else { return }
        reading = true
        let url = BoardLink.api(Settings.base)
        Task {
            defer { reading = false }
            do {
                got(try await Self.fetch(url))
            } catch {
                lost(error)
            }
        }
    }

    nonisolated static func fetch(_ url: URL) async throws -> Board {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await URLSession.shared.data(for: request)
        if let http = response as? HTTPURLResponse, http.statusCode != 200 {
            throw NSError(domain: "Aretuza.Code", code: http.statusCode, userInfo: [NSLocalizedDescriptionKey: "The board answered \(http.statusCode)."])
        }
        return try Board.read(data)
    }

    private func got(_ b: Board) {
        board = b
        problem = nil
        misses = 0
        slow = false
        runner.boardAnswers()
        let plan = planner.plan(b, now: nowMs(), enabled: Settings.enabledKinds)
        for notice in plan.post { notifier.post(notice) }
        if !plan.withdraw.isEmpty { notifier.withdraw(sessions: plan.withdraw) }
        if Settings.notifies { notifier.checkPermission() }
        showCount()
    }

    private func lost(_ error: Error) {
        misses += 1
        let code = (error as? URLError)?.code
        // A board that runs but answers slowly is not started again: it would only find its port taken.
        slow = code == .timedOut
        problem = code == .cannotConnectToHost || code == .cannotFindHost ? nil : error.localizedDescription
        // One failed read can be a moment of a busy board: the menu keeps the last board until the second.
        if misses >= 2 { board = nil }
        if !slow && Settings.startsBoard { runner.startIfNeeded() }
        showCount()
    }

    /// The icon with the number of open decisions next to it, when there are any. Dimmed while the board does not answer.
    private func showCount() {
        guard let button = statusItem?.button else { return }
        let decisions = board.map { Attention.decisionCount($0.sessions) } ?? 0
        let waiting = board.map { Attention.needing($0.sessions, now: nowMs()).count } ?? 0
        button.title = decisions > 0 ? "\(decisions)" : ""
        button.appearsDisabled = board == nil
        if board == nil {
            button.toolTip = "Aretuza.Code: the sessions board does not answer"
        } else {
            let d = decisions == 1 ? "1 open decision" : "\(decisions) open decisions"
            let w = waiting == 1 ? "1 session needs you" : "\(waiting) sessions need you"
            button.toolTip = "Aretuza.Code: \(d), \(w)"
        }
    }

    // ---- The menu, made each time it opens

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let now = nowMs()
        if let b = board {
            let list = Attention.needing(b.sessions, now: now)
            menu.addItem(NSMenuItem.sectionHeader(title: list.isEmpty ? "Nothing waits for you" : "Needs you, the most urgent first"))
            for s in list.prefix(Self.menuSessions) { menu.addItem(sessionItem(s, now: now)) }
            if list.count > Self.menuSessions {
                menu.addItem(action("\(list.count - Self.menuSessions) more on the board", #selector(openBoardItem)))
            }
            if b.hubConnected, let error = b.hubError { menu.addItem(note("Widal.Factory was not read: \(error)")) }
        } else {
            for line in downLines() { menu.addItem(note(line)) }
            if runner.command != nil && !runner.ownsBoard && !slow { menu.addItem(action("Start the board", #selector(startBoard))) }
            if runner.phase == .missing { menu.addItem(action("Copy the command: aretuza ui", #selector(copyCommand))) }
        }
        menu.addItem(.separator())
        menu.addItem(action("Open board", #selector(openBoardItem), key: "o"))
        menu.addItem(.separator())
        menu.addItem(notificationsItem())
        let start = action("Start the board when it is not running", #selector(toggleStartBoard))
        start.state = Settings.startsBoard ? .on : .off
        menu.addItem(start)
        menu.addItem(loginItem())
        menu.addItem(.separator())
        menu.addItem(action("Quit Aretuza.Code", #selector(quit), key: "q"))
    }

    /// What the menu says while the board does not answer.
    private func downLines() -> [String] {
        if slow { return ["The board runs but does not answer in time.", "The menu shows it again when it answers."] }
        var lines: [String]
        switch runner.phase {
        case .looking:
            lines = ["The board does not answer.", "Looking for the aretuza command."]
        case .running:
            lines = ["Starting the board."]
        case .failed(let why):
            lines = [why]
            if runner.gaveUp { lines.append("The log is in ~/Library/Logs/Aretuza.Code/board.log.") }
        case .missing:
            lines = ["The board is not running, and no aretuza command was found.",
                     "Install Aretuza.Code, or start the board in a terminal: aretuza ui"]
        case .idle:
            lines = Settings.startsBoard ? ["The board does not answer.", "The app starts it in a moment."]
                : ["The board is not running.", "Start it here, or in a terminal: aretuza ui"]
        }
        if let problem { lines.append(problem) }
        return lines
    }

    private func sessionItem(_ s: Session, now: Double) -> NSMenuItem {
        let name = Attention.label(s) + (s.hub ? " (Widal.Factory)" : "")
        let line = Attention.stateLine(s, now: now)
        let what = Attention.cut(Attention.what(s), 90)
        let item = NSMenuItem(title: "\(name) · \(line)", action: #selector(openSession(_:)), keyEquivalent: "")
        item.target = self
        item.representedObject = s.id
        if #available(macOS 14.4, *) {
            item.subtitle = what
        } else {
            let text = NSMutableAttributedString(string: "\(name) · \(line)\n", attributes: [.font: NSFont.menuFont(ofSize: 0)])
            text.append(NSAttributedString(string: what, attributes: [.font: NSFont.menuFont(ofSize: NSFont.smallSystemFontSize), .foregroundColor: NSColor.secondaryLabelColor]))
            item.attributedTitle = text
        }
        item.toolTip = Attention.what(s)
        return item
    }

    private func notificationsItem() -> NSMenuItem {
        let item = NSMenuItem(title: "Notifications", action: nil, keyEquivalent: "")
        let sub = NSMenu()
        let all = action("Show notifications", #selector(toggleNotify))
        all.state = Settings.notifies ? .on : .off
        sub.addItem(all)
        sub.addItem(.separator())
        for kind in NoticeKind.allCases {
            let k = action(kind.setting, Settings.notifies ? #selector(toggleKind(_:)) : nil)
            k.representedObject = kind.rawValue
            k.state = Settings.kindOn(kind) ? .on : .off
            k.isEnabled = Settings.notifies
            sub.addItem(k)
        }
        if Settings.notifies && notifier.allowed == false {
            sub.addItem(.separator())
            sub.addItem(note("macOS does not let Aretuza.Code show notifications."))
            sub.addItem(action("Open the notification settings", #selector(openNotificationSettings)))
        }
        item.submenu = sub
        return item
    }

    private func loginItem() -> NSMenuItem {
        let item = action("Start at login", #selector(toggleLogin))
        switch SMAppService.mainApp.status {
        case .enabled: item.state = .on
        case .requiresApproval: item.state = .mixed
        default: item.state = .off
        }
        return item
    }

    private func action(_ title: String, _ selector: Selector?, key: String = "") -> NSMenuItem {
        let item = NSMenuItem(title: title, action: selector, keyEquivalent: key)
        item.target = self
        return item
    }

    private func note(_ text: String) -> NSMenuItem {
        let item = NSMenuItem(title: text, action: nil, keyEquivalent: "")
        item.isEnabled = false
        return item
    }

    // ---- What the menu does

    @objc private func openSession(_ sender: NSMenuItem) {
        openBoard(at: sender.representedObject as? String)
    }

    @objc private func openBoardItem() {
        openBoard(at: nil)
    }

    /// Opens the board at one session, or brings the board to the front when `id` is nil.
    func openBoard(at id: String?) {
        let base = Settings.base
        Opener.open(id.map { BoardLink.session($0, base: base, at: Int64(nowMs())) }, base: base)
    }

    @objc private func startBoard() {
        runner.start()
    }

    @objc private func copyCommand() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString("aretuza ui", forType: .string)
    }

    @objc private func toggleStartBoard() {
        Settings.startsBoard.toggle()
        if Settings.startsBoard && board == nil { runner.startIfNeeded() }
    }

    @objc private func toggleNotify() {
        Settings.notifies.toggle()
        if Settings.notifies { notifier.askPermission() }
    }

    @objc private func toggleKind(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String, let kind = NoticeKind(rawValue: raw) else { return }
        Settings.setKind(kind, on: !Settings.kindOn(kind))
    }

    @objc private func openNotificationSettings() {
        let id = Bundle.main.bundleIdentifier ?? "com.aretuza.code"
        if let url = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=\(id)") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func toggleLogin() {
        let service = SMAppService.mainApp
        do {
            if service.status == .enabled { try service.unregister() } else { try service.register() }
        } catch {
            let alert = NSAlert()
            alert.messageText = "Start at login could not be changed"
            alert.informativeText = "\(error.localizedDescription)\n\nMove Aretuza.Code to the Applications folder, and try again."
            NSApp.activate()
            alert.runModal()
        }
        if service.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
    }

    @objc private func quit() {
        NSApp.terminate(nil)
    }
}
