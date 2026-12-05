// swift-tools-version:5.9

// The voice plugin's rules (item 346a), apart from Tauri, Speech and AVFoundation so its tests run on the Mac with
// `swift test`: the languages offered, the permissions as the page reads them, where a recognition may run, which
// recognition's words still reach the page, and the reading aloud's turns. No test here touches a microphone, a
// recognizer or a voice. The plugin package beside it (../ios) is the thin part that does.

import PackageDescription

let package = Package(
  name: "VoiceCore",
  platforms: [.iOS(.v17), .macOS(.v13)],
  products: [
    .library(name: "VoiceCore", targets: ["VoiceCore"])
  ],
  targets: [
    .target(name: "VoiceCore", path: "Sources/VoiceCore"),
    .testTarget(name: "VoiceCoreTests", dependencies: ["VoiceCore"], path: "Tests/VoiceCoreTests"),
  ]
)
