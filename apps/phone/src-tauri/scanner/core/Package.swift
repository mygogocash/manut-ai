// swift-tools-version:5.9

// The scanner plugin's rules (item 347), apart from UIKit and AVFoundation so `swift test` runs them on the Mac.

import PackageDescription

let package = Package(
  name: "ScannerCore",
  platforms: [.iOS(.v17), .macOS(.v13)],
  products: [
    .library(name: "ScannerCore", targets: ["ScannerCore"])
  ],
  targets: [
    .target(name: "ScannerCore", path: "Sources/ScannerCore"),
    .testTarget(name: "ScannerCoreTests", dependencies: ["ScannerCore"], path: "Tests/ScannerCoreTests"),
  ]
)
