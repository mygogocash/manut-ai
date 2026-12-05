// swift-tools-version:5.9

// The haptics plugin's rules (item 347), apart from UIKit and AVFoundation so `swift test` runs them on the Mac.

import PackageDescription

let package = Package(
  name: "HapticsCore",
  platforms: [.iOS(.v17), .macOS(.v13)],
  products: [
    .library(name: "HapticsCore", targets: ["HapticsCore"])
  ],
  targets: [
    .target(name: "HapticsCore", path: "Sources/HapticsCore"),
    .testTarget(name: "HapticsCoreTests", dependencies: ["HapticsCore"], path: "Tests/HapticsCoreTests"),
  ]
)
