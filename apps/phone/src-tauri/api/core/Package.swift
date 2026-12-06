// swift-tools-version:5.9

// The phone's pipe to the API (item 341a), apart from Tauri and UIKit so its tests run on the Mac with `swift test`:
// which requests the page may make, the cookie jar the page never sees, the Keychain item that keeps it, and the
// URLSession that carries them. The tests answer for the Keychain and the network themselves (`KeychainCalls`, a
// `URLProtocol` stand-in) and never touch a real keychain or a real server. The plugin package beside it (../ios) is the
// thin part that the page calls.

import PackageDescription

let package = Package(
  name: "ApiCore",
  platforms: [.iOS(.v17), .macOS(.v13)],
  products: [
    .library(name: "ApiCore", targets: ["ApiCore"])
  ],
  targets: [
    .target(name: "ApiCore", path: "Sources/ApiCore"),
    .testTarget(name: "ApiCoreTests", dependencies: ["ApiCore"], path: "Tests/ApiCoreTests"),
  ]
)
