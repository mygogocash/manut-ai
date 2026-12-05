import Foundation
import PrefsCore
import Tauri

struct WriteArgs: Decodable {
  let document: String
}

struct ReadAnswer: Encodable {
  let document: String?
}

/// Non-secret UI preferences for the iPhone and iPad app (item 335c, apps/phone/src/prefs.ts): read, strictly validated
/// write, and remove backed by iOS UserDefaults through `PrefsDocument`. This plugin never touches Keychain or
/// LocalAuthentication so display preferences load before first paint without prompting for Face ID, while staying
/// persistent across launches despite `incognito: true` on the WebView.
class PrefsPlugin: Plugin {
  private let document = PrefsDocument()

  @objc public func read(_ invoke: Invoke) {
    invoke.resolve(ReadAnswer(document: document.read()))
  }

  @objc public func write(_ invoke: Invoke) {
    let args: WriteArgs
    do {
      args = try invoke.parseArgs(WriteArgs.self)
    } catch {
      refuse(invoke, PrefsError.invalid)
      return
    }
    do {
      try document.write(args.document)
      invoke.resolve()
    } catch {
      refuse(invoke, error)
    }
  }

  @objc public func remove(_ invoke: Invoke) {
    document.remove()
    invoke.resolve()
  }

  /// Only the small fixed error code (`invalid` or `failed`) returns to the page, never raw input or storage detail.
  private func refuse(_ invoke: Invoke, _ error: Error) {
    let code = (error as? PrefsError ?? .failed).rawValue
    invoke.reject(code, code: code)
  }
}

@_cdecl("init_plugin_prefs")
public func initPlugin() -> Plugin {
  return PrefsPlugin()
}
