// swift-tools-version:5.9

// The offline copy plugin the page calls (item 345), built and linked by the crate's build script for iOS
// (`tauri_plugin::Builder::ios_path`). Tauri's Swift API is the copy that build script writes to ../.tauri; the seal, the
// key and the cap are OfflineCore (../core), which has its own tests.

import PackageDescription

let package = Package(
  name: "tauri-plugin-manut-offline",
  platforms: [.iOS(.v17)],
  products: [
    .library(name: "tauri-plugin-manut-offline", type: .static, targets: ["tauri-plugin-manut-offline"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api"),
    .package(name: "OfflineCore", path: "../core"),
  ],
  targets: [
    .target(
      name: "tauri-plugin-manut-offline",
      dependencies: [
        .byName(name: "Tauri"),
        .product(name: "OfflineCore", package: "OfflineCore"),
      ],
      path: "Sources")
  ]
)
