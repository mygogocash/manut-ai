// swift-tools-version:5.9

// The non-secret UI preferences plugin the page calls (item 335c), built and linked by the crate's build script for iOS
// (`tauri_plugin::Builder::ios_path`). Tauri's Swift API is the copy that build script writes to ../.tauri; the
// allowlist validator and UserDefaults store are PrefsCore (../core), which has its own tests.

import PackageDescription

let package = Package(
  name: "tauri-plugin-manut-prefs",
  platforms: [.iOS(.v17)],
  products: [
    .library(name: "tauri-plugin-manut-prefs", type: .static, targets: ["tauri-plugin-manut-prefs"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api"),
    .package(name: "PrefsCore", path: "../core"),
  ],
  targets: [
    .target(
      name: "tauri-plugin-manut-prefs",
      dependencies: [
        .byName(name: "Tauri"),
        .product(name: "PrefsCore", package: "PrefsCore"),
      ],
      path: "Sources")
  ]
)
