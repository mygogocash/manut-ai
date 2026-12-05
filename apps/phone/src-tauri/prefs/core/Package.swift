// swift-tools-version:5.9

// Pure Swift validation, allowlist enforcement, and UserDefaults document persistence for non-secret mobile UI
// preferences (item 335c). Separated from Tauri and UIKit so `swift test` runs on any Mac against an in-memory backing
// store without touching the host's real UserDefaults plist or Keychain.

import PackageDescription

let package = Package(
  name: "PrefsCore",
  platforms: [.iOS(.v17), .macOS(.v13)],
  products: [
    .library(name: "PrefsCore", targets: ["PrefsCore"])
  ],
  targets: [
    .target(name: "PrefsCore", path: "Sources/PrefsCore"),
    .testTarget(name: "PrefsCoreTests", dependencies: ["PrefsCore"], path: "Tests/PrefsCoreTests"),
  ]
)
