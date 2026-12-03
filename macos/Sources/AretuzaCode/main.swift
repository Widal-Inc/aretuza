// Aretuza.Code in the macOS menu bar: the sessions that need you, and a notification when one starts to.
// A click opens the sessions board (`aretuza ui`) at that session. See docs/macos-app.md.
import AppKit

if CommandLine.arguments.contains("--check") {
    exit(Check.run())
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
// In the menu bar only: no Dock icon and no main window (Info.plist says the same with LSUIElement).
app.setActivationPolicy(.accessory)
app.run()
