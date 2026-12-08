import Foundation

/// What the page is told when a request did not get an answer: the network was not there, the answer exceeded the
/// phone's response cap, or anything else. Never URLSession's own words, which could carry an address or a reason the
/// page has no use for.
public enum ApiRefusal: String, Error, Equatable, Sendable {
  case offline
  case failed
  case tooLarge = "too_large"
}

/// The one API this build reaches, fixed when the app was built (`VITE_API_ORIGIN`, checked again by the crate's
/// `checked_origin`). The page never names a host. The rule is the page's own (apps/phone/src/setup.ts, `apiOriginOf`)
/// and the content policy's: https, manut.xyz or a name under it, the default port, and nothing but the origin.
public struct ApiOrigin: Equatable, Sendable {
  /// `https://` and the host, with no slash after it.
  public let text: String
  public let host: String

  public init?(_ candidate: String?) {
    guard let candidate, let parts = URLComponents(string: candidate) else { return nil }
    guard parts.scheme == "https", let host = parts.host, !host.isEmpty else { return nil }
    guard host.allSatisfy({ ($0.isASCII && ($0.isLowercase || $0.isNumber)) || $0 == "." || $0 == "-" }) else { return nil }
    guard host == "manut.xyz" || host.hasSuffix(".manut.xyz"), !host.hasPrefix("."), !host.hasPrefix("-") else { return nil }
    guard parts.port == nil, parts.user == nil, parts.password == nil else { return nil }
    guard parts.path.isEmpty || parts.path == "/", parts.query == nil, parts.fragment == nil else { return nil }
    self.text = "https://\(host)"
    self.host = host
  }

  /// Whether `url` is on this origin, as an answer's address must be before its cookies are kept.
  public func holds(_ url: URL?) -> Bool {
    guard let url else { return false }
    return url.scheme == "https" && url.host == host && url.port == nil
  }
}

/// The methods the page may use. The web routes take no other (docs/pilot-api.md), and a DELETE has no path here.
public enum ApiMethod: String, Sendable {
  case get = "GET"
  case post = "POST"
  case put = "PUT"
}

/// A request the rules let through: what is sent, and whether it is one of the web routes, which carry the jar.
public struct CheckedRequest: Equatable, Sendable {
  public let method: ApiMethod
  /// The path, and on a GET its query, exactly as the page gave them.
  public let target: String
  public let body: Data?
  /// A `/v1/web/` route, which gets the header, the origin and the cookies; the others get none of them.
  public let web: Bool
  /// Whether this is a chat-send POST (`POST /v1/web/chat/messages`), whose model wait uses the chat deadline instead
  /// of the short request timeout.
  public var isChatSend: Bool { method == .post && target == "/v1/web/chat/messages" }
}

/// Which requests the page may make through the pipe, and how each is sent.
public enum ApiRules {
  /// The largest body any `/v1/web/` route reads: a chat message's (apps/api/src/web-session.ts,
  /// `CHAT_MESSAGE_BODY_BYTES`, 192 KiB and 512 bytes). Every other route there reads less, so nothing larger is sent.
  public static let maxBody = 192 * 1024 + 512
  /// The largest answer read back: the desktop's own cap (apps/desktop/src-tauri/src/api_link.rs, `MAX_ANSWER`).
  public static let maxAnswer = 16 * 1024 * 1024
  /// The longest path and query, as the desktop's (`MAX_URL`) less the origin.
  public static let maxTarget = 2048
  /// Ordinary request deadline in seconds (matching desktop `curl_args`).
  public static let requestTimeout: TimeInterval = 30
  /// Companion / chat send deadline in seconds (matching web `WEB_CHAT_DEADLINE_MS`: 11 minutes).
  public static let chatTimeout: TimeInterval = 11 * 60
  /// The routes outside `/v1/web/` that the page may call: the API's health, and the one step of the owner's sign-in
  /// that comes before any session (apps/web/src/signin/useCodeSignIn.ts asks `requestEmailCode`, which is this route;
  /// the code itself is exchanged by `POST /v1/web/sign-in`). They get no cookie, no origin and no web header.
  public static let openRoutes: Set<String> = ["GET /v1/health", "POST /v1/auth/email/code"]
  public static let webPrefix = "/v1/web/"
  /// The one header the web routes need from their own page (web-session.ts, `fromThisApp`).
  public static let webHeader = "x-manut-web"

  /// The request, or nil when the rules refuse it. Nothing refused ever leaves the phone.
  public static func check(method: String, path: String, body: String?) -> CheckedRequest? {
    guard let method = ApiMethod(rawValue: method) else { return nil }
    guard !path.isEmpty, path.utf8.count <= maxTarget else { return nil }
    let parts = path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
    let route = String(parts[0])
    let query = parts.count > 1 ? String(parts[1]) : nil
    guard routeIsPlain(route) else { return nil }
    let web = route.hasPrefix(webPrefix) && route.count > webPrefix.count
    guard web || openRoutes.contains("\(method.rawValue) \(route)") else { return nil }
    if let query {
      // A query only on a web read: no change carries one, and the open routes take none.
      guard method == .get, web, queryIsPlain(query) else { return nil }
    }
    var data: Data?
    if let body {
      guard method != .get else { return nil }
      data = Data(body.utf8)
      guard data!.count <= maxBody else { return nil }
    }
    return CheckedRequest(method: method, target: path, body: data, web: web)
  }

  /// The request as URLSession sends it, with every header the pipe adds and none from the page, which names none.
  public static func urlRequest(_ checked: CheckedRequest, origin: ApiOrigin, cookie: String?, timeoutInterval: TimeInterval? = nil) -> URLRequest? {
    guard let url = URL(string: origin.text + checked.target) else { return nil }
    let deadline = timeoutInterval ?? (checked.isChatSend ? chatTimeout : requestTimeout)
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: deadline)
    request.httpMethod = checked.method.rawValue
    request.httpShouldHandleCookies = false
    if let body = checked.body {
      request.httpBody = body
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    if checked.web {
      request.setValue("1", forHTTPHeaderField: webHeader)
      // The route refuses a change that does not name its origin, as every browser names it on a POST.
      request.setValue(origin.text, forHTTPHeaderField: "Origin")
      if let cookie, !cookie.isEmpty { request.setValue(cookie, forHTTPHeaderField: "Cookie") }
    }
    return request
  }

  /// `/v1/` and then nothing a server's parser could read as a step outside it: no `..`, no `//`, and no `%` at all.
  /// Every id a `/v1/web/` path carries is plain (letters, digits, `-`, `_`, `.`, `~`: the web app's
  /// `encodeURIComponent` leaves them as they are), so no path needs an escape, and refusing every `%` covers an encoded
  /// dot, slash or backslash (`%2e`, `%2f`, `%5c`, in either case), a double encoding (`%252f`) and a malformed escape
  /// together, without relying on how any server decodes one. A raw backslash is outside the characters allowed.
  static func routeIsPlain(_ route: String) -> Bool {
    guard route.hasPrefix("/v1/") else { return false }
    guard !route.contains(".."), !route.contains("//") else { return false }
    return route.unicodeScalars.allSatisfy { scalar in
      scalar.isASCII && (CharacterSet.alphanumerics.contains(scalar) || "/-_.~".unicodeScalars.contains(scalar))
    }
  }

  static func queryIsPlain(_ query: String) -> Bool {
    guard !query.isEmpty else { return false }
    return query.unicodeScalars.allSatisfy { scalar in
      scalar.isASCII && (CharacterSet.alphanumerics.contains(scalar) || "-_.~%=&+".unicodeScalars.contains(scalar))
    }
  }
}
