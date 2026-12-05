// swift-tools-version:5.9

// The phone's sealed offline copy (item 345), apart from Tauri and UIKit so its tests run on the Mac with `swift test`:
// the AES-256-GCM seal bound to the person and workspace, the key's Keychain item, the 11 MiB cap that drops the oldest
// first, and the switch that is off until the person turns it on. The tests answer for the Keychain, the switch and the
// disk's folder themselves (`KeychainCalls`, `OfflineSwitch`, a temporary folder) and never touch a real keychain or the
// Mac's own preferences. The plugin package beside it (../ios) is the thin part that the page calls.

import PackageDescription

let package = Package(
  name: "OfflineCore",
  platforms: [.iOS(.v17), .macOS(.v13)],
  products: [
    .library(name: "OfflineCore", targets: ["OfflineCore"])
  ],
  targets: [
    .target(name: "OfflineCore", path: "Sources/OfflineCore"),
    .testTarget(name: "OfflineCoreTests", dependencies: ["OfflineCore"], path: "Tests/OfflineCoreTests"),
  ]
)
