// swift-tools-version:5.9

// The haptics plugin the page calls (item 347), built and linked by the crate's build script for iOS
// (`tauri_plugin::Builder::ios_path`). Tauri's Swift API is the copy that build script writes to ../.tauri; the rules
// are HapticsCore (../core), which has its own tests.

import PackageDescription

let package = Package(
  name: "tauri-plugin-manut-haptics",
  platforms: [.iOS(.v17)],
  products: [
    .library(name: "tauri-plugin-manut-haptics", type: .static, targets: ["tauri-plugin-manut-haptics"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api"),
    .package(name: "HapticsCore", path: "../core"),
  ],
  targets: [
    .target(
      name: "tauri-plugin-manut-haptics",
      dependencies: [
        .byName(name: "Tauri"),
        .product(name: "HapticsCore", package: "HapticsCore"),
      ],
      path: "Sources")
  ]
)
