import Tauri
import UIKit
import VaultCore
import WebKit

struct ReadArgs: Decodable {
  let reason: String
}

struct WriteArgs: Decodable {
  let document: String
}

struct ReadAnswer: Encodable {
  let document: String?
}

/// The page's vault (apps/phone/src/keychain.ts): the paired Macs' Keychain item, read, written whole and removed
/// through `KeychainDocument`. Tauri calls each command on its own queue, never the main one, so a read that waits on
/// Face ID holds up nothing on the screen.
///
/// It also covers the screen whenever the app stops being the one in front (docs/ios-design.md, question 7: nothing of a
/// chat is kept on the phone). iOS keeps a picture of an app's last screen for the app switcher, and without the cover
/// that picture could be a chat's words; with it, the picture is a plain page.
class VaultPlugin: Plugin {
  private let document = KeychainDocument()
  private weak var webview: WKWebView?
  private var cover: UIView?

  override func load(webview: WKWebView) {
    self.webview = webview
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(coverScreen), name: UIApplication.willResignActiveNotification, object: nil)
    center.addObserver(self, selector: #selector(uncoverScreen), name: UIApplication.didBecomeActiveNotification, object: nil)
  }

  @objc public func read(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(ReadArgs.self)
      invoke.resolve(ReadAnswer(document: try document.read(reason: args.reason)))
    } catch {
      refuse(invoke, error)
    }
  }

  @objc public func write(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(WriteArgs.self)
      try document.write(args.document)
      invoke.resolve()
    } catch {
      refuse(invoke, error)
    }
  }

  @objc public func remove(_ invoke: Invoke) {
    do {
      try document.remove()
      invoke.resolve()
    } catch {
      refuse(invoke, error)
    }
  }

  /// The page reads the code alone (`cancelled`, `locked` or `failed`); no Keychain status or item detail reaches it.
  private func refuse(_ invoke: Invoke, _ error: Error) {
    let code = (error as? VaultError ?? .failed).rawValue
    invoke.reject(code, code: code)
  }

  // UIKit posts both notifications on the main thread, where views may change.
  @objc private func coverScreen() {
    guard cover == nil, let window = webview?.window else { return }
    let view = UIView(frame: window.bounds)
    view.backgroundColor = .systemBackground
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    window.addSubview(view)
    cover = view
  }

  @objc private func uncoverScreen() {
    cover?.removeFromSuperview()
    cover = nil
  }
}

@_cdecl("init_plugin_vault")
public func initPlugin() -> Plugin {
  return VaultPlugin()
}
