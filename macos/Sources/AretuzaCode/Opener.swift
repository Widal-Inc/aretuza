import AppKit
import AretuzaKit

/// Opens the board in the browser that opens web addresses, at one session or at its top. When that browser
/// is Safari or one built on Chromium, and it runs, a tab that already shows the board comes to the front
/// and shows the session, instead of a new tab. The first time, macOS asks whether Aretuza.Code may control
/// the browser; without that, or with another browser, the address opens in a new tab.
@MainActor
enum Opener {
    /// How long the script may take, in seconds: the first time it waits for the person to answer macOS's question.
    nonisolated static let scriptTimeout: TimeInterval = 30

    /// Opens `address`, or only brings a tab of the board to the front when `address` is nil.
    static func open(_ address: URL?, base: URL) {
        let target = address ?? base
        guard let app = NSWorkspace.shared.urlForApplication(toOpen: base),
              let bundleID = Bundle(url: app)?.bundleIdentifier,
              let source = BrowserScript.source(for: bundleID),
              !NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).isEmpty
        else {
            NSWorkspace.shared.open(target)
            return
        }
        let arguments = ["-e", source, address?.absoluteString ?? ""] + BoardLink.tabPrefixes(base)
        DispatchQueue.global(qos: .userInitiated).async {
            let answer = runScript(arguments)
            if answer != "found" { Task { @MainActor in NSWorkspace.shared.open(target) } }
        }
    }

    /// Runs osascript and gives what it printed, or nil when it failed or took too long.
    nonisolated private static func runScript(_ arguments: [String]) -> String? {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        p.arguments = arguments
        let out = Pipe()
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        p.standardInput = FileHandle.nullDevice
        do { try p.run() } catch { return nil }
        let timer = DispatchWorkItem { if p.isRunning { p.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + scriptTimeout, execute: timer)
        let data = out.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        timer.cancel()
        guard p.terminationStatus == 0 else { return nil }
        return String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
