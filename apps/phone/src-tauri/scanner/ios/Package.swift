// swift-tools-version:5.9

// The scanner plugin the page calls (item 347), built and linked by the crate's build script for iOS
// (`tauri_plugin::Builder::ios_path`). Tauri's Swift API is the copy that build script writes to ../.tauri; the rules
// are ScannerCore (../core), which has its own tests.

import PackageDescription

let package = Package(
  name: "tauri-plugin-manut-scanner",
  platforms: [.iOS(.v17)],
  products: [
    .library(name: "tauri-plugin-manut-scanner", type: .static, targets: ["tauri-plugin-manut-scanner"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api"),
    .package(name: "ScannerCore", path: "../core"),
  ],
  targets: [
    .target(
      name: "tauri-plugin-manut-scanner",
      dependencies: [
        .byName(name: "Tauri"),
        .product(name: "ScannerCore", package: "ScannerCore"),
      ],
      path: "Sources")
  ]
)
