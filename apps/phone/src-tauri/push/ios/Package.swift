// swift-tools-version:5.9

// The push plugin the page calls (items 241 and 242), built and linked by the crate's build script for iOS
// (`tauri_plugin::Builder::ios_path`). Tauri's Swift API is the copy that build script writes to ../.tauri; the
// activity's content, words and the tokens' form are PushCore (../core), which has its own tests and which the widget
// extension (gen/apple/ManutActivity) links too.

import PackageDescription

let package = Package(
  name: "tauri-plugin-manut-push",
  platforms: [.iOS(.v17)],
  products: [
    .library(name: "tauri-plugin-manut-push", type: .static, targets: ["tauri-plugin-manut-push"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api"),
    .package(name: "PushCore", path: "../core"),
  ],
  targets: [
    .target(
      name: "tauri-plugin-manut-push",
      dependencies: [
        .byName(name: "Tauri"),
        .product(name: "PushCore", package: "PushCore"),
      ],
      path: "Sources")
  ]
)
