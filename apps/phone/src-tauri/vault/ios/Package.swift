// swift-tools-version:5.9

// The vault plugin the page calls (item 240), built and linked by the crate's build script for iOS
// (`tauri_plugin::Builder::ios_path`). Tauri's Swift API is the copy that build script writes to ../.tauri; the
// Keychain logic is VaultCore (../core), which has its own tests.

import PackageDescription

let package = Package(
  name: "tauri-plugin-manut-vault",
  platforms: [.iOS(.v17)],
  products: [
    .library(name: "tauri-plugin-manut-vault", type: .static, targets: ["tauri-plugin-manut-vault"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api"),
    .package(name: "VaultCore", path: "../core"),
  ],
  targets: [
    .target(
      name: "tauri-plugin-manut-vault",
      dependencies: [
        .byName(name: "Tauri"),
        .product(name: "VaultCore", package: "VaultCore"),
      ],
      path: "Sources")
  ]
)
