import Foundation

/// One answer from the API, whatever its status: the page reads a 401 or a 503 as it reads a 200. Only these two reach
/// the page; no header does, `Set-Cookie` least of all.
public struct ApiAnswer: Codable, Equatable, Sendable {
  public let status: Int
  public let body: String
}

/// The phone's pipe to the API (item 341a). The page asks for a method, a path and a body; the rules decide whether it
/// may (`ApiRules`); this sends it over a URLSession that keeps nothing of its own and follows no redirect, with the jar's
/// cookies on a web route, and keeps the cookies the answer sets. It is the desktop's `api_link.rs` for the phone, where
/// no app may run `curl`, and the web app's browser for the cookies, so the session's rules stay in one place, the API's
/// `web-session.ts`.
public final class ApiClient: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private let origin: ApiOrigin?
  private let jar: CookieJar
  private let maxAnswer: Int
  private var session: URLSession!
  private var chatSession: URLSession!
  private let chatTimeout: TimeInterval
  /// Each running request's state, keyed by `ObjectIdentifier(task)` so `session` and `chatSession` never collide.
  private var running: [ObjectIdentifier: Pending] = [:]
  private let lock = NSLock()

  private final class Pending {
    var data = Data()
    var redirected = false
    var tooLarge = false
    /// Taken when the headers arrive, the moment a dropped connection can no longer take it back.
    var setCookie: String?
    let done: (Result<(HTTPURLResponse, Data), ApiRefusal>, String?) -> Void
    init(done: @escaping (Result<(HTTPURLResponse, Data), ApiRefusal>, String?) -> Void) { self.done = done }
  }

  /// The session's settings: ephemeral, with no cache, no cookie storage (the jar is this file's own), no stored
  /// credentials and no extra headers, and the desktop's timeouts (`api_link.rs`, `curl_args`: ten seconds to connect,
  /// thirty in all).
  public static func configuration() -> URLSessionConfiguration {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    configuration.urlCredentialStorage = nil
    configuration.httpAdditionalHeaders = nil
    configuration.timeoutIntervalForRequest = 10
    configuration.timeoutIntervalForResource = 30
    configuration.waitsForConnectivity = false
    return configuration
  }

  /// Session settings for `POST /v1/web/chat/messages`, preserving every isolation/no-cache/no-cookie setting while
  /// matching the server's 11-minute chat reply budget (`ApiRules.chatTimeout`).
  public static func chatConfiguration(
    from base: URLSessionConfiguration = ApiClient.configuration(),
    timeout: TimeInterval = ApiRules.chatTimeout
  ) -> URLSessionConfiguration {
    let configuration = (base.copy() as? URLSessionConfiguration) ?? ApiClient.configuration()
    configuration.timeoutIntervalForRequest = timeout
    configuration.timeoutIntervalForResource = timeout
    return configuration
  }

  /// `origin` is nil in a build with no API, which answers every request `failed`.
  public init(
    origin: ApiOrigin?, jar: CookieJar, configuration: URLSessionConfiguration = ApiClient.configuration(),
    chatTimeout: TimeInterval = ApiRules.chatTimeout,
    maxAnswer: Int = ApiRules.maxAnswer
  ) {
    self.origin = origin
    self.jar = jar
    self.chatTimeout = chatTimeout
    self.maxAnswer = maxAnswer
    super.init()
    // The sessions hold their delegate until invalidated; the app keeps one client for its life.
    self.session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    self.chatSession = URLSession(configuration: Self.chatConfiguration(from: configuration, timeout: chatTimeout),
                                  delegate: self, delegateQueue: nil)
  }

  /// Ends the session, for the tests, which make one client each.
  public func invalidate() {
    session.invalidateAndCancel()
    chatSession.invalidateAndCancel()
  }

  /// The page's `request`: an answer for any status, or why there is none.
  public func send(method: String, path: String, body: String?) async -> Result<ApiAnswer, ApiRefusal> {
    guard let origin, let checked = ApiRules.check(method: method, path: path, body: body) else { return .failure(.failed) }
    // Read together: a clear after this point makes the answer's cookies stale (see `CookieJar.generation`).
    let (cookie, generation) = await jar.snapshot(web: checked.web)
    let timeout = checked.isChatSend ? chatTimeout : nil
    guard let request = ApiRules.urlRequest(checked, origin: origin, cookie: cookie, timeoutInterval: timeout) else { return .failure(.failed) }
    let targetSession = checked.isChatSend ? chatSession! : session!
    let (outcome, setCookie) = await withCheckedContinuation { continuation in
      start(request, on: targetSession) { continuation.resume(returning: ($0, $1)) }
    }
    // Kept whatever became of the body: the headers were the API's, and the cookie in them is already its answer.
    if let setCookie { await jar.absorb(setCookie, generation: generation) }
    switch outcome {
    case .failure(let refusal):
      return .failure(refusal)
    case .success(let (response, data)):
      guard origin.holds(response.url) else { return .failure(.failed) }
      guard let text = String(data: data, encoding: .utf8) else { return .failure(.failed) }
      return .success(ApiAnswer(status: response.statusCode, body: text))
    }
  }

  private func start(
    _ request: URLRequest, on targetSession: URLSession,
    done: @escaping (Result<(HTTPURLResponse, Data), ApiRefusal>, String?) -> Void
  ) {
    let task = targetSession.dataTask(with: request)
    lock.lock()
    running[ObjectIdentifier(task)] = Pending(done: done)
    lock.unlock()
    task.resume()
  }

  private func pending(_ task: URLSessionTask) -> Pending? {
    lock.lock()
    defer { lock.unlock() }
    return running[ObjectIdentifier(task)]
  }

  // MARK: URLSession's delegate

  /// No redirect is followed: the API never sends one, and following it could carry a request to another place. The
  /// request ends with the redirect itself, which is answered `failed`.
  public func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    pending(task)?.redirected = true
    completionHandler(nil)
  }

  /// Only the server's own certificate is checked, by the system; no other challenge is answered, so no password is
  /// ever sent.
  public func urlSession(
    _ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    if challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust {
      completionHandler(.performDefaultHandling, nil)
    } else {
      completionHandler(.cancelAuthenticationChallenge, nil)
    }
  }

  public func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    let state = pending(dataTask)
    state?.setCookie = setCookie(of: response, redirected: state?.redirected ?? false)
    if response.expectedContentLength > Int64(maxAnswer) {
      pending(dataTask)?.tooLarge = true
      completionHandler(.cancel)
    } else {
      completionHandler(.allow)
    }
  }

  public func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard let state = pending(dataTask), !state.tooLarge else { return }
    if state.data.count + data.count > maxAnswer {
      // Never held whole: the request stops at the cap, and the page is told it failed.
      state.tooLarge = true
      state.data = Data()
      dataTask.cancel()
      return
    }
    state.data.append(data)
  }

  public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    lock.lock()
    let state = running.removeValue(forKey: ObjectIdentifier(task))
    lock.unlock()
    guard let state else { return }
    state.done(Self.outcome(response: task.response, error: error, redirected: state.redirected,
                            tooLarge: state.tooLarge, data: state.data), state.setCookie ?? setCookie(of: task.response, redirected: state.redirected))
  }

  /// The `Set-Cookie` value the task's headers carried, whatever became of its body, so a connection that drops after the
  /// headers does not lose a refreshed session (the API rotates the refresh cookie as it answers). Only the API's own
  /// address may set a cookie, and a redirect or any 3xx answer is refused whole, its cookies with it.
  private func setCookie(of response: URLResponse?, redirected: Bool) -> String? {
    guard !redirected, let http = response as? HTTPURLResponse, origin?.holds(http.url) == true,
      !(300..<400).contains(http.statusCode)
    else { return nil }
    return http.value(forHTTPHeaderField: "Set-Cookie")
  }

  /// What a finished task means for the page. An answer over the cap is `tooLarge` so large exports can direct the owner
  /// to the web app without loosening the cap; a redirect or non-HTTP answer is `failed`; a network error is `offline`.
  static func outcome(
    response: URLResponse?, error: Error?, redirected: Bool, tooLarge: Bool, data: Data
  ) -> Result<(HTTPURLResponse, Data), ApiRefusal> {
    if tooLarge { return .failure(.tooLarge) }
    if redirected { return .failure(.failed) }
    if let error { return .failure(refusal(error)) }
    guard let http = response as? HTTPURLResponse else { return .failure(.failed) }
    if (300..<400).contains(http.statusCode) { return .failure(.failed) }
    return .success((http, data))
  }

  static func refusal(_ error: Error) -> ApiRefusal {
    guard let error = error as? URLError else { return .failed }
    switch error.code {
    case .notConnectedToInternet, .networkConnectionLost, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed,
      .timedOut, .internationalRoamingOff, .dataNotAllowed, .callIsActive:
      return .offline
    default:
      return .failed
    }
  }
}
