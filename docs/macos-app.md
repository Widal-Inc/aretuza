# Aretuza.Code in the macOS menu bar

The menu bar app shows, in the menu bar of your Mac, how many decisions your agent sessions wait for, and lists the sessions that need you, the most urgent first. It sends a notification when a session starts to need you, and a click on the notification or on a session in the menu opens the sessions board (`aretuza ui`) at that session. The board's own notifications come only while its tab is open, so the app is the way to get them when the board is in the background or closed.

The app reads the board at http://127.0.0.1:4777 on this Mac and nothing else. It sends nothing to any other place. It needs macOS 14 or newer.

## Build it and open it

For now you build the app yourself from this repository. You need Xcode or its command line tools (Swift 6) and Node 22.

```
scripts/build-macos-app.sh
open dist/Aretuza.Code.app
```

The script builds `dist/Aretuza.Code.app` and signs it ad hoc, which is enough to run it on the Mac that built it. Move it to the Applications folder if you want Start at login, since macOS remembers a login item by the app's place on the disk. `dist/` is not in git.

A signed and notarized download, which opens on any Mac without a warning, comes once Widal, Inc. has a Developer ID from Apple (see "Signed for other Macs" below).

## What it shows

The icon is the Aretuza mark, drawn from the same pixels as the board's logo, and it takes the colour of the menu bar in light and dark mode. Next to it is the number of open decisions, counted as the board's top bar counts them; with none open, the icon stands alone. While the board does not answer, the icon is dimmed.

The menu has these parts:

- **Needs you:** the sessions that ask you something, finished a turn, or have been idle for hours with things still open for you, in the board's order: questions first, then the session whose cache ends soonest, then finished turns, then idle ones. Each line has the session's name, its state, how long it has waited and, within the hour, when its cache ends, with what it needs from you below. A click opens the board at that session. The menu lists 10; the rest are on the board.
- **Open board** brings the board's tab to the front, or opens the board.
- **Notifications:** Show notifications turns all of them on or off, and each kind below can be turned off on its own.
- **Start the board when it is not running** (on at first).
- **Start at login.**
- **Quit Aretuza.Code**, which also stops the board if the app started it.

The app reads the board every 5 seconds. While it runs, the board writes its summaries and reads CI as it does while its page is open, because the summaries are what name the decisions.

## Notifications

The first time the app starts, macOS asks whether Aretuza.Code may show notifications. If you said no, the Notifications menu says so and opens the right page of System Settings.

The app notifies when:

- a session asks you a question;
- a session finishes a turn;
- a session that waits for you names a new thing to decide or do;
- the prompt cache of a session that waits for you ends within 5 minutes, so that you can answer before its next turn reads everything again at the full price;
- a session on a Widal.Factory hub asks something, such as a sign-in.

What already waited when the app started is in the menu, not in a notification. The app never shows the same notification twice: each one has a key (the session and the turn, the ask, or the end of the cache), and a session that moves to another state and back in the same turn does not notify again. Everything new for one session at one read is one notification, and a new turn (a question or a finished turn) waits up to 30 seconds for the board's summary, so that the notification can name what the session asks instead of coming twice. Notifications are grouped by session in Notification Center, and when a session no longer needs you, its notifications there are taken away.

If you also use `aretuza nudge` for the end of a cache, both send a notification; `aretuza nudge off` leaves it to the app.

## How a click opens the board at a session

The board opens at one session with the address http://127.0.0.1:4777/#s=<the session's id>: the page chooses that session, opens its details and scrolls to it, both when a tab loads with that address and when it changes in a tab that is already open (`src/ui/link.js`). The app adds `&at=<time>`, so that the same session can be opened again from a tab that still shows it.

When your default browser is Safari or one built on Chromium (Chrome, Brave, Edge, Vivaldi) and it runs, the app looks for a tab that shows the board, brings it to the front and shows the session in it. The first time, macOS asks whether Aretuza.Code may control that browser. With another browser, such as Firefox, or when you said no, the session opens in a new tab.

## When the board is not running

When the board does not answer, the app starts it with `aretuza ui --no-open`, as a child process that it stops when you quit the app. It looks for the command in this order: `~/.aretuza/bin/aretuza`, then `~/.widal/bin/widal` (the link under the old name), then `cli/aretuza.mjs` in the checkout the app was built from, run with node. It runs the command with the PATH of your login shell, so that the board finds node, `claude` and `gh` as it does in a terminal. What the board prints goes to `~/Library/Logs/Aretuza.Code/board.log`.

If the board stops three times in a row, the app stops trying, and its menu shows the board's last line and a Start the board item. If no command is found, the menu says so and offers to copy `aretuza ui`, to run in a terminal. With Start the board when it is not running turned off, the app only reads the board and never starts it.

## Settings

The app keeps its settings in the macOS defaults of `com.aretuza.code`. The board's address can be changed there, for a board on another port:

```
defaults write com.aretuza.code boardAddress http://127.0.0.1:5000
```

A setting can also be given for one run only, without changing what is kept. This run neither starts the board nor shows notifications:

```
open dist/Aretuza.Code.app --args -startBoard NO -notify NO
```

## Check what the app sees

```
dist/Aretuza.Code.app/Contents/MacOS/AretuzaCode --check
```

This reads the board once and prints what the menu would list, with the address of each session, and the command the app would start the board with. It starts nothing, shows no notification and changes no setting. It ends with 0 when the board answered and 1 when it did not.

## Signed for other Macs

An app signed ad hoc opens only on the Mac that built it. To hand it out, it has to be signed with a "Developer ID Application" certificate and notarized by Apple. The script does both when it is given the certificate's name and the credentials for Apple's notary service:

```
ARETUZA_SIGN_IDENTITY="Developer ID Application: Widal, Inc. (TEAMID)" \
ARETUZA_NOTARY_PROFILE=aretuza-notary \
ARETUZA_UNIVERSAL=1 \
scripts/build-macos-app.sh
```

- `ARETUZA_SIGN_IDENTITY` is the name of the certificate in the keychain. With it, the script signs with the hardened runtime and `macos/AretuzaCode.entitlements`, which lets the app ask the browser to show the board's tab.
- `ARETUZA_NOTARY_PROFILE` is a keychain profile made once with `xcrun notarytool store-credentials aretuza-notary`. For a build machine, an App Store Connect API key works instead: `ARETUZA_NOTARY_KEY` (the `.p8` file), `ARETUZA_NOTARY_KEY_ID` and `ARETUZA_NOTARY_ISSUER`.
- `ARETUZA_UNIVERSAL=1` builds one app for Apple silicon and Intel Macs.

The script then sends the app to Apple, waits for the result, staples the ticket to the app so that it opens without a connection, checks it with `spctl`, and writes `dist/Aretuza.Code.zip` to hand out. A build to hand out does not carry the folder of the checkout it was built from.

What is not done yet: Widal, Inc. has no Developer ID yet, so this path has not run. There is no download on GitHub's releases, no release workflow builds the app, and the app does not update itself.

## Files

| File | What it does |
|---|---|
| `macos/Package.swift` | The Swift package: the library `AretuzaKit`, the app `AretuzaCode`, and the tests |
| `macos/Sources/AretuzaKit/` | The logic: reading the board, which sessions need you and in which order, when to notify, the address of a session, the browser scripts, and finding the board's command |
| `macos/Sources/AretuzaKit/Mark.swift` | The mark's pixel rows, made from `src/ui/logo.js` by `node scripts/macos-assets.mjs` |
| `macos/Sources/AretuzaCode/` | The app: the menu bar icon and menu, the notifications, opening the browser, starting the board, and `--check` |
| `macos/Info.plist`, `macos/AretuzaCode.entitlements` | The bundle's settings (bundle id `com.aretuza.code`, menu bar only), and the entitlement for a signed build |
| `scripts/build-macos-app.sh` | Builds, signs and, with a Developer ID, notarizes the app |
| `scripts/macos-assets.mjs` | Makes `Mark.swift` and the app icon from the board's pixel mark |

The tests: `swift test` in `macos/` for the logic, and `node --test test/macos.test.mjs` for the mark, the bundle's settings and the build script.
