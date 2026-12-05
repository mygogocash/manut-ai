// swift-tools-version:5.9

// The API plugin the page calls (item 341a), built and linked by the crate's build script for iOS
// (`tauri_plugin::Builder::ios_path`). Tauri's Swift API is the copy that build script writes to ../.tauri; the rules,
// the jar and the URLSession are ApiCore (../core), which has its own tests.

import PackageDescription

let package = Package(
  name: "tauri-plugin-manut-api",
  platforms: [.iOS(.v17)],
  products: [
    .library(name: "tauri-plugin-manut-api", type: .static, targets: ["tauri-plugin-manut-api"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api"),
    .package(name: "ApiCore", path: "../core"),
  ],
  targets: [
    .target(
      name: "tauri-plugin-manut-api",
      dependencies: [
        .byName(name: "Tauri"),
        .product(name: "ApiCore", package: "ApiCore"),
      ],
      path: "Sources")
  ]
)
