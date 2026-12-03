// swift-tools-version:5.9

// What the push plugin (../ios) and the Live Activity's widget extension (gen/apple/ManutActivity) share (items 241 and
// 242): the activity's content and attributes, the words and counts the widget lays out, and the device token's hex and
// environment. Apart from Tauri, UIKit and ActivityKit's calls, so its tests run on the Mac with `swift test`.

import PackageDescription

let package = Package(
  name: "PushCore",
  platforms: [.iOS(.v17), .macOS(.v13)],
  products: [
    .library(name: "PushCore", targets: ["PushCore"])
  ],
  targets: [
    .target(name: "PushCore", path: "Sources/PushCore"),
    .testTarget(name: "PushCoreTests", dependencies: ["PushCore"], path: "Tests/PushCoreTests"),
  ]
)
