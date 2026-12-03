// swift-tools-version:5.9

// The vault's Keychain logic (item 240), apart from Tauri and UIKit so its tests run on the Mac with `swift test`. The
// tests answer for the Keychain themselves (`KeychainCalls`) and never touch a real keychain, the Mac's or a
// Simulator's. The plugin package beside it (../ios) is the thin part that the page calls.

import PackageDescription

let package = Package(
  name: "VaultCore",
  platforms: [.iOS(.v17), .macOS(.v13)],
  products: [
    .library(name: "VaultCore", targets: ["VaultCore"])
  ],
  targets: [
    .target(name: "VaultCore", path: "Sources/VaultCore"),
    .testTarget(name: "VaultCoreTests", dependencies: ["VaultCore"], path: "Tests/VaultCoreTests"),
  ]
)
