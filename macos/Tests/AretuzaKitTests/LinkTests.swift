import Foundation
import Testing
@testable import AretuzaKit

@Suite("The address of a session, and the board's command")
struct LinkTests {
    @Test func theAddressOfASessionIsTheBoards() {
        // The same text as the board's own test (test/ui.test.mjs), so that the page reads what the app makes.
        #expect(BoardLink.session("hub:a b/c", at: 5).absoluteString == "http://127.0.0.1:4777/#s=hub%3Aa%20b%2Fc&at=5")
        #expect(BoardLink.session("7f3c2a10-1b2c-4d5e-8f90-a1b2c3d4e5f6").absoluteString == "http://127.0.0.1:4777/#s=7f3c2a10-1b2c-4d5e-8f90-a1b2c3d4e5f6")
        #expect(BoardLink.encodeComponent("a&s=b é!~*'()") == "a%26s%3Db%20%C3%A9!~*'()")
        let other = BoardLink.base("http://localhost:5000/v2?x=1#s=old")!
        #expect(other.absoluteString == "http://localhost:5000/")
        #expect(BoardLink.session("x", base: other).absoluteString == "http://localhost:5000/#s=x")
        #expect(BoardLink.api(BoardLink.defaultBase).absoluteString == "http://127.0.0.1:4777/api/board")
        #expect(BoardLink.port(BoardLink.defaultBase) == 4777)
        #expect(BoardLink.base("file:///etc/passwd") == nil && BoardLink.base("not an address") == nil)
    }

    @Test func aTabOfTheBoardIsFoundUnderBothNamesOfThisComputer() {
        #expect(BoardLink.tabPrefixes(BoardLink.defaultBase) == ["http://127.0.0.1:4777/", "http://localhost:4777/"])
        #expect(BoardLink.tabPrefixes(BoardLink.base("http://localhost:4777")!) == ["http://localhost:4777/", "http://127.0.0.1:4777/"])
    }

    @Test func onlySafariAndChromiumBrowsersGetAScriptAndItTakesTheAddressAsAnArgument() {
        let safari = BrowserScript.source(for: "com.apple.Safari")!
        #expect(safari.contains("tell application id \"com.apple.Safari\"") && safari.contains("set current tab of w to t"))
        let chrome = BrowserScript.source(for: "com.google.Chrome")!
        #expect(chrome.contains("set active tab index of w to i"))
        for s in [safari, chrome] {
            #expect(s.contains("on run argv") && !s.contains("127.0.0.1"), "the address comes as an argument, never inside the script")
        }
        #expect(BrowserScript.source(for: "org.mozilla.firefox") == nil)
    }

    @Test func theCommandIsTheToolsLinkThenTheOldOneThenTheCheckoutWithNode() {
        let home = "/Users/test"
        func find(_ files: Set<String>, port: Int = 4777) -> BoardCommand? {
            BoardCommand.find(home: home, checkouts: ["/src/aretuza"], path: ["/opt/bin"], port: port,
                              isExecutable: { files.contains($0) }, exists: { files.contains($0) })
        }
        let all: Set = ["/Users/test/.aretuza/bin/aretuza", "/Users/test/.widal/bin/widal", "/opt/bin/node", "/src/aretuza/cli/aretuza.mjs"]
        #expect(find(all) == BoardCommand(executable: "/Users/test/.aretuza/bin/aretuza", arguments: ["ui", "--no-open"]))
        #expect(find(all.subtracting(["/Users/test/.aretuza/bin/aretuza"]))?.executable == "/Users/test/.widal/bin/widal")
        let checkout = find(["/opt/bin/node", "/src/aretuza/cli/aretuza.mjs"], port: 5000)
        #expect(checkout == BoardCommand(executable: "/opt/bin/node", arguments: ["/src/aretuza/cli/aretuza.mjs", "ui", "--no-open", "--port", "5000"]))
        #expect(find(["/src/aretuza/cli/aretuza.mjs"]) == nil, "a checkout without node")
        #expect(find([]) == nil)
        #expect(BoardCommand(executable: "/a b/node", arguments: ["ui"]).line == "\"/a b/node\" ui")
    }

    @Test func thePathComesFromTheLoginShellBetweenItsMarks() {
        let out = "Welcome!\nsome motd\n\(BoardCommand.pathStart)/opt/homebrew/bin:/Users/t/.local/bin:/usr/bin\(BoardCommand.pathEnd)\n"
        #expect(BoardCommand.pathFromShell(out) == "/opt/homebrew/bin:/Users/t/.local/bin:/usr/bin")
        #expect(BoardCommand.pathFromShell("no marks here") == nil)
        let path = BoardCommand.searchPath(shell: "/opt/homebrew/bin:/Users/t/n/bin", inherited: "/usr/bin:/bin", home: "/Users/t")
        #expect(path.prefix(4) == ["/opt/homebrew/bin", "/Users/t/n/bin", "/usr/bin", "/bin"])
        #expect(path.contains("/Users/t/.local/bin") && Set(path).count == path.count)
    }

    @Test func theMenuBarIconHasTheMarksRows() {
        for size in [16, 32] {
            let rows = Mark.rows(size)
            #expect(rows.count == size && rows.allSatisfy { $0.count == size })
            #expect(rows.allSatisfy { $0.allSatisfy { "TG.".contains($0) } })
            #expect(rows.joined().contains("G"), "the globe is there")
            #expect(Mark.alpha(size).count == size * size)
        }
    }
}
