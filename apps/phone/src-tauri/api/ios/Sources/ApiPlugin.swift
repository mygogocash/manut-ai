import ApiCore
import Foundation
import Tauri
import WebKit

struct RequestArgs: Decodable {
  let method: String
  let path: String
  let body: String?
}

struct RequestFailure: Encodable {
  let error: String
}

struct SignedInAnswer: Encodable {
  let signedIn: Bool
}

/// The API this build reaches, handed over once by the crate (src/lib.rs) before it registers the plugin: the origin is
/// fixed when the app is built, and no command can name another. A second call changes nothing.
private let originLock = NSLock()
nonisolated(unsafe) private var builtOrigin: ApiOrigin?
nonisolated(unsafe) private var originGiven = false

@_cdecl("manut_api_set_origin")
public func setBuiltOrigin(_ text: UnsafePointer<CChar>?) {
  originLock.lock()
  defer { originLock.unlock() }
  guard !originGiven else { return }
  originGiven = true
  builtOrigin = text.flatMap { ApiOrigin(String(cString: $0)) }
}

private func givenOrigin() -> ApiOrigin? {
  originLock.lock()
  defer { originLock.unlock() }
  return builtOrigin
}

/// The page's pipe to the API (apps/phone/src/api.ts, item 341a): `request`, `clear` and `signed_in` (which Tauri
/// calls `signedIn` here), over `ApiClient` and the jar in its Keychain item. The page sends a method, a path and a body,
/// and reads a status and a body, or `offline` or `failed`; it never sees a cookie, a header or URLSession's words.
class ApiPlugin: Plugin {
  private let jar: CookieJar
  private let client: ApiClient

  init(origin: ApiOrigin?) {
    jar = CookieJar(store: KeychainJarStore(), origin: origin)
    client = ApiClient(origin: origin, jar: jar)
    super.init()
  }

  @objc public func request(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(RequestArgs.self) else {
      return invoke.resolve(RequestFailure(error: ApiRefusal.failed.rawValue))
    }
    let client = self.client
    Task {
      switch await client.send(method: args.method, path: args.path, body: args.body) {
      case .success(let answer): invoke.resolve(answer)
      case .failure(let refusal): invoke.resolve(RequestFailure(error: refusal.rawValue))
      }
    }
  }

  /// Empties the jar: after the server's sign-out answered, or when the page finds the session in a state it cannot use.
  @objc public func clear(_ invoke: Invoke) {
    let jar = self.jar
    Task {
      do {
        try await jar.clear()
        invoke.resolve()
      } catch {
        invoke.reject("failed", code: "failed")
      }
    }
  }

  /// Whether the jar holds a live sign-in, and nothing of the cookie itself.
  @objc public func signedIn(_ invoke: Invoke) {
    let jar = self.jar
    Task { invoke.resolve(SignedInAnswer(signedIn: await jar.signedIn())) }
  }
}

@_cdecl("init_plugin_api")
public func initPlugin() -> Plugin {
  return ApiPlugin(origin: givenOrigin())
}
