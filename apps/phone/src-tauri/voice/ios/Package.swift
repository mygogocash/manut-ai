// swift-tools-version:5.9

// The voice plugin the page calls (item 346a), built and linked by the crate's build script for iOS
// (`tauri_plugin::Builder::ios_path`). Tauri's Swift API is the copy that build script writes to ../.tauri; the
// rules are VoiceCore (../core), which has its own tests.

import PackageDescription

let package = Package(
  name: "tauri-plugin-manut-voice",
  platforms: [.iOS(.v17)],
  products: [
    .library(name: "tauri-plugin-manut-voice", type: .static, targets: ["tauri-plugin-manut-voice"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api"),
    .package(name: "VoiceCore", path: "../core"),
  ],
  targets: [
    .target(
      name: "tauri-plugin-manut-voice",
      dependencies: [
        .byName(name: "Tauri"),
        .product(name: "VoiceCore", package: "VoiceCore"),
      ],
      path: "Sources")
  ]
)
