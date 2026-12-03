// swift-tools-version: 6.0
// The menu bar app Aretuza.Code for macOS. AretuzaKit holds the parts that are logic (what the board says,
// which sessions need the person, when to notify, the address of a session) and is tested with `swift test`.
// AretuzaCode is the app itself. scripts/build-macos-app.sh builds it into dist/Aretuza.Code.app.
import PackageDescription

let package = Package(
    name: "AretuzaCode",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "AretuzaCode", targets: ["AretuzaCode"]),
    ],
    targets: [
        .target(name: "AretuzaKit"),
        .executableTarget(name: "AretuzaCode", dependencies: ["AretuzaKit"]),
        .testTarget(name: "AretuzaKitTests", dependencies: ["AretuzaKit"]),
    ]
)
